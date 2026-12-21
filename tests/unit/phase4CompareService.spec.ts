import { describe, expect, it, vi } from 'vitest'
import { readCompareSnapshot, type CompareReadDeps } from '@electron/services/compare-service'
import type {
  CacheConnectionConfig,
  KeyValue,
  MemcachedConnectionConfig,
  MemcachedValue,
  RedisConnectionConfig,
} from '@shared/types'

const redisProd: RedisConnectionConfig = {
  id: 'redis-prod',
  engine: 'redis',
  name: '生产只读',
  host: '10.0.0.8',
  port: 6380,
  db: 3,
  environment: 'production',
  readOnlyProtected: true,
}

const mcProd: MemcachedConnectionConfig = {
  id: 'mc-prod',
  engine: 'memcached',
  name: '缓存生产',
  host: '10.0.0.9',
  port: 11211,
  environment: 'production',
  readOnlyProtected: true,
}

function depsWith(overrides: Partial<CompareReadDeps> & { connections?: CacheConnectionConfig[] } = {}): CompareReadDeps {
  const connections = overrides.connections ?? [redisProd, mcProd]
  return {
    findConnection: (id) => connections.find((item) => item.id === id),
    redisGetValue: vi.fn(),
    memcachedGet: vi.fn(),
    ...overrides,
  }
}

function keyValue(overrides: Partial<KeyValue> = {}): KeyValue {
  return {
    key: 'demo:key',
    type: 'string',
    ttl: 60,
    encoding: 'embstr',
    length: 7,
    value: '{"a":1}',
    ...overrides,
  }
}

describe('第四阶段 R06 · 主进程只读快照服务', () => {
  it('Redis String：读取 JSON 文本快照并带来源、默认库号与环境保护标识', async () => {
    const redisGetValue = vi.fn().mockResolvedValue(keyValue())
    const deps = depsWith({ redisGetValue })
    const snap = await readCompareSnapshot({ connectionId: 'redis-prod', key: 'demo:key' }, deps)

    expect(redisGetValue).toHaveBeenCalledWith(
      'redis-prod',
      'demo:key',
      { limit: 2000 },
      3,
    )
    expect(snap.status).toBe('found')
    expect(snap.source).toMatchObject({
      connectionId: 'redis-prod',
      connectionName: '生产只读',
      engine: 'redis',
      environment: 'production',
      readOnlyProtected: true,
      host: '10.0.0.8',
      port: 6380,
      db: 3,
    })
    expect(snap.dataType).toBe('string')
    expect(snap.valueKind).toBe('json')
    expect(snap.value).toBe('{"a":1}')
    expect(snap.ttl).toBe(60)
    expect(snap.size).toBe(7)
    expect(snap.completeness).toBe('complete')
  })

  it('Redis 允许显式覆盖库号，不合法库号或缺少连接/键名时抛出错误', async () => {
    const redisGetValue = vi.fn().mockResolvedValue(keyValue())
    const deps = depsWith({ redisGetValue })
    const snap = await readCompareSnapshot({ connectionId: 'redis-prod', key: 'k', db: 9 }, deps)
    expect(snap.source.db).toBe(9)
    expect(redisGetValue).toHaveBeenCalledWith('redis-prod', 'k', { limit: 2000 }, 9)

    await expect(readCompareSnapshot({ connectionId: 'missing', key: 'k' }, deps)).rejects.toThrow('连接不存在')
    await expect(readCompareSnapshot({ connectionId: 'redis-prod', key: '' }, deps)).rejects.toThrow('键名')
    await expect(readCompareSnapshot({ connectionId: 'redis-prod', key: 'k', db: -1 }, deps)).rejects.toThrow('库号')
    await expect(readCompareSnapshot({ connectionId: 'redis-prod', key: 'k', db: 1.5 }, deps)).rejects.toThrow('库号')
  })

  it('Redis 缺失键（type none / ttl -2）返回 missing，不生成伪造内容', async () => {
    const redisGetValue = vi.fn().mockResolvedValue(keyValue({ type: 'none', ttl: -2, value: null, length: undefined }))
    const snap = await readCompareSnapshot(
      { connectionId: 'redis-prod', key: 'missing' },
      depsWith({ redisGetValue }),
    )
    expect(snap.status).toBe('missing')
    expect(snap.value).toBeNull()
    expect(snap.completeness).toBe('complete')
    expect(snap.ttl).toBeUndefined()
  })

  it('Redis String 被截断时标记 partial / size-limit，保留已读取前缀', async () => {
    const redisGetValue = vi.fn().mockResolvedValue(
      keyValue({ value: 'prefix', truncated: true, length: 9999999 }),
    )
    const snap = await readCompareSnapshot(
      { connectionId: 'redis-prod', key: 'big' },
      depsWith({ redisGetValue }),
    )
    expect(snap.status).toBe('found')
    expect(snap.completeness).toBe('partial')
    expect(snap.completenessReason).toBe('size-limit')
    expect(snap.value).toBe('prefix')
    expect(snap.size).toBe(9999999)
  })

  it('Redis Hash：完整与分页截断两种情况都如实标记', async () => {
    const complete = vi.fn().mockResolvedValue(
      keyValue({ type: 'hash', value: { name: '林工', city: '长沙' }, length: 2, nextCursor: null }),
    )
    const fullSnap = await readCompareSnapshot(
      { connectionId: 'redis-prod', key: 'user:1' },
      depsWith({ redisGetValue: complete }),
    )
    expect(fullSnap.valueKind).toBe('hash')
    expect(fullSnap.value).toEqual({ name: '林工', city: '长沙' })
    expect(fullSnap.completeness).toBe('complete')
    expect(fullSnap.size).toBe(2)

    const partial = vi.fn().mockResolvedValue(
      keyValue({ type: 'hash', value: { name: '林工' }, length: 2500, nextCursor: '173' }),
    )
    const partialSnap = await readCompareSnapshot(
      { connectionId: 'redis-prod', key: 'big:hash' },
      depsWith({ redisGetValue: partial }),
    )
    expect(partialSnap.valueKind).toBe('hash')
    expect(partialSnap.completeness).toBe('partial')
    expect(partialSnap.completenessReason).toBe('field-limit')
    expect(partialSnap.size).toBe(2500)
  })

  it('Redis 列表等不支持对比的类型标记 unknown / unsupported-type，不读取内容', async () => {
    const redisGetValue = vi.fn().mockResolvedValue(
      keyValue({ type: 'list', value: ['a', 'b'], length: 2 }),
    )
    const snap = await readCompareSnapshot(
      { connectionId: 'redis-prod', key: 'queue' },
      depsWith({ redisGetValue }),
    )
    expect(snap.status).toBe('found')
    expect(snap.dataType).toBe('list')
    expect(snap.valueKind).toBe('unsupported')
    expect(snap.value).toBeNull()
    expect(snap.completeness).toBe('unknown')
    expect(snap.completenessReason).toBe('unsupported-type')
    expect(snap.ttl).toBe(60)
    expect(snap.size).toBe(2)
  })

  it('Redis 读取抛错时返回 error 快照（带来源与错误信息），不向上抛', async () => {
    const redisGetValue = vi.fn().mockRejectedValue(new Error('connection timeout'))
    const snap = await readCompareSnapshot(
      { connectionId: 'redis-prod', key: 'k' },
      depsWith({ redisGetValue }),
    )
    expect(snap.status).toBe('error')
    expect(snap.error).toContain('connection timeout')
    expect(snap.completeness).toBe('unknown')
    expect(snap.completenessReason).toBe('error')
    expect(snap.value).toBeNull()
    expect(snap.source.connectionId).toBe('redis-prod')
  })

  it('Memcached：读取文本/JSON、TTL、flags 与字节数；只读保护连接仍允许读取', async () => {
    const payload = '{"uid":1001,"role":"admin"}'
    const memcachedGet = vi.fn().mockResolvedValue({
      found: true,
      data: payload,
      bytes: 27,
      flags: 7,
      ttl: 1800,
    } satisfies MemcachedValue)
    const snap = await readCompareSnapshot(
      { connectionId: 'mc-prod', key: 'session:8f2a1c' },
      depsWith({ memcachedGet }),
    )
    expect(memcachedGet).toHaveBeenCalledWith('mc-prod', 'session:8f2a1c')
    expect(snap.status).toBe('found')
    expect(snap.dataType).toBe('memcached')
    expect(snap.valueKind).toBe('memcached-json')
    expect(snap.value).toBe(payload)
    expect(snap.ttl).toBe(1800)
    expect(snap.size).toBe(27)
    expect(snap.meta).toEqual({ bytes: 27, flags: 7, ttlSupported: true })
    expect(snap.source.db).toBeUndefined()
    expect(snap.source.readOnlyProtected).toBe(true)
  })

  it('Memcached 缺失键返回 missing；旧服务端无 meta 时 TTL 未知但仍标记内容完整', async () => {
    const missingGet = vi.fn().mockResolvedValue({
      found: false,
      data: '',
      bytes: 0,
      flags: 0,
    } satisfies MemcachedValue)
    const missing = await readCompareSnapshot(
      { connectionId: 'mc-prod', key: 'absent' },
      depsWith({ memcachedGet: missingGet }),
    )
    expect(missing.status).toBe('missing')
    expect(missing.completeness).toBe('complete')
    expect(missing.value).toBeNull()

    const oldServerGet = vi.fn().mockResolvedValue({
      found: true,
      data: 'plain text',
      bytes: 10,
      flags: 0,
    } satisfies MemcachedValue)
    const old = await readCompareSnapshot(
      { connectionId: 'mc-prod', key: 'plain' },
      depsWith({ memcachedGet: oldServerGet }),
    )
    expect(old.status).toBe('found')
    expect(old.valueKind).toBe('memcached-text')
    expect(old.ttl).toBeUndefined()
    expect(old.completeness).toBe('complete')
    expect(old.meta).toEqual({ bytes: 10, flags: 0, ttlSupported: false })
  })

  it('Memcached 读取抛错时返回 error 快照', async () => {
    const memcachedGet = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'))
    const snap = await readCompareSnapshot(
      { connectionId: 'mc-prod', key: 'k' },
      depsWith({ memcachedGet }),
    )
    expect(snap.status).toBe('error')
    expect(snap.error).toContain('ECONNREFUSED')
    expect(snap.completeness).toBe('unknown')
    expect(snap.source.engine).toBe('memcached')
  })
})