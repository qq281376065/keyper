import { classifyCompareText } from '../../shared/compare'
import { COMPARE_HASH_MAX_FIELDS } from '../../shared/limits'
import type {
  CacheConnectionConfig,
  CompareReadTarget,
  CompareSnapshot,
  CompareSourceInfo,
  KeyValue,
  MemcachedValue,
  RedisConnectionConfig,
} from '../../shared/types'

/**
 * 同引擎只读对比（R06）的单侧快照读取服务。
 *
 * 只调用现有读取路径（Redis getValue / Memcached get），不触碰任何写入通道。
 * 通过依赖注入与 Electron 解耦，便于用假的读取实现做边界单测。
 */
export interface CompareReadDeps {
  findConnection: (id: string) => CacheConnectionConfig | undefined
  redisGetValue: (
    id: string,
    key: string,
    options: { limit?: number; whole?: boolean },
    db?: number,
  ) => Promise<KeyValue>
  memcachedGet: (id: string, key: string) => Promise<MemcachedValue>
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorSnapshot(
  source: CompareSourceInfo,
  key: string,
  error: unknown,
): CompareSnapshot {
  return {
    source,
    key,
    readAt: Date.now(),
    status: 'error',
    error: errorText(error),
    completeness: 'unknown',
    completenessReason: 'error',
    value: null,
  }
}

function normalizeDb(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null) {
    return typeof fallback === 'number' && Number.isInteger(fallback) && fallback >= 0 ? fallback : 0
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
    throw new Error('库号不合法')
  }
  return raw
}

export async function readCompareSnapshot(
  target: CompareReadTarget,
  deps: CompareReadDeps,
): Promise<CompareSnapshot> {
  const connectionId = typeof target?.connectionId === 'string' ? target.connectionId : ''
  const key = typeof target?.key === 'string' ? target.key : ''
  if (!connectionId) throw new Error('缺少连接 ID')
  if (!key) throw new Error('键名不能为空')

  const config = deps.findConnection(connectionId)
  if (!config) throw new Error(`连接不存在：${connectionId}`)

  const engine = config.engine ?? 'redis'
  const redisDb =
    engine === 'redis'
      ? normalizeDb(target.db, (config as RedisConnectionConfig).db ?? 0)
      : undefined

  const source: CompareSourceInfo = {
    connectionId: config.id,
    connectionName: config.name || `${config.host}:${config.port}`,
    engine,
    ...(config.environment ? { environment: config.environment } : {}),
    readOnlyProtected: config.readOnlyProtected === true,
    host: config.host,
    port: config.port,
    ...(redisDb !== undefined ? { db: redisDb } : {}),
  }

  if (engine === 'memcached') {
    try {
      const value = await deps.memcachedGet(connectionId, key)
      const readAt = Date.now()
      if (!value.found) {
        return {
          source,
          key,
          readAt,
          status: 'missing',
          completeness: 'complete',
          value: null,
        }
      }
      const data = typeof value.data === 'string' ? value.data : ''
      const ttlSupported = value.ttl !== undefined
      return {
        source,
        key,
        readAt,
        status: 'found',
        dataType: 'memcached',
        valueKind: classifyCompareText(data, true),
        ...(ttlSupported ? { ttl: value.ttl } : {}),
        completeness: 'complete',
        value: data,
        size: value.bytes,
        meta: {
          bytes: value.bytes,
          flags: value.flags,
          ttlSupported,
        },
      }
    } catch (error) {
      return errorSnapshot(source, key, error)
    }
  }

  try {
    const kv = await deps.redisGetValue(
      connectionId,
      key,
      { limit: COMPARE_HASH_MAX_FIELDS },
      redisDb,
    )
    const readAt = Date.now()
    if (kv.type === 'none' || kv.ttl === -2) {
      return {
        source,
        key,
        readAt,
        status: 'missing',
        completeness: 'complete',
        value: null,
      }
    }

    const base = {
      source,
      key,
      readAt,
      status: 'found' as const,
      dataType: kv.type,
      ttl: typeof kv.ttl === 'number' ? kv.ttl : undefined,
    }

    if (kv.type === 'string') {
      const text = typeof kv.value === 'string' ? kv.value : ''
      const truncated = kv.truncated === true
      return {
        ...base,
        valueKind: classifyCompareText(text),
        value: text,
        size: typeof kv.length === 'number' ? kv.length : undefined,
        completeness: truncated ? 'partial' : 'complete',
        ...(truncated ? { completenessReason: 'size-limit' as const } : {}),
      }
    }

    if (kv.type === 'hash') {
      const record: Record<string, string> =
        kv.value && typeof kv.value === 'object' && !Array.isArray(kv.value)
          ? { ...(kv.value as Record<string, string>) }
          : {}
      const loaded = Object.keys(record).length
      const total = typeof kv.length === 'number' ? kv.length : loaded
      const partial = kv.nextCursor != null || total > loaded
      return {
        ...base,
        valueKind: 'hash',
        value: record,
        size: total,
        completeness: partial ? 'partial' : 'complete',
        ...(partial ? { completenessReason: 'field-limit' as const } : {}),
      }
    }

    return {
      ...base,
      valueKind: 'unsupported',
      value: null,
      size: typeof kv.length === 'number' ? kv.length : undefined,
      completeness: 'unknown',
      completenessReason: 'unsupported-type',
    }
  } catch (error) {
    return errorSnapshot(source, key, error)
  }
}