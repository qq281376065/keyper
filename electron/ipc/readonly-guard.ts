import { IPC } from '../../shared/api'
import { classifyRedisCliCommand } from '../../shared/cli-readonly'
import { isReadonlyLocked } from '../../shared/connection-policy'
import { t } from '@shared/i18n'
import type { BulkOpOptions, CacheConnectionConfig } from '../../shared/types'

/**
 * 主进程只读保护守卫（独立模块，便于在 vitest 中直接验证「写入口零派发」）。
 *
 * 约束：
 *   · 每次请求都用目标连接的最新配置判断，不缓存保护开关；
 *   · 所有写入/变更通道在调用真实业务方法之前先过这里；
 *   · 拦截错误带结构化 code = 'readonly-protected'，渲染层无需解析文案；
 *   · CLI 只放行严格只读命令，脚本/未知/写命令拒绝并给出原因。
 */
export class ReadonlyProtectedError extends Error {
  readonly code = 'readonly-protected' as const

  constructor(message: string) {
    super(message)
    this.name = 'ReadonlyProtectedError'
  }
}

/** 受限操作提示里的命令/动作名：用稳定的技术名，避免随界面语言漂移 */
const WRITE_COMMAND_LABELS: Record<string, string> = {
  [IPC.redisSetValue]: 'SET',
  [IPC.redisCreateKey]: 'CREATE KEY',
  [IPC.redisDelete]: 'DEL',
  [IPC.redisSetTtl]: 'EXPIRE',
  [IPC.redisRename]: 'RENAME',
  [IPC.redisDelHashField]: 'HDEL',
  [IPC.redisSetHashField]: 'HSET',
  [IPC.redisSetHashFieldTtl]: 'HEXPIRE',
  [IPC.redisSetListElement]: 'LSET',
  [IPC.redisDelListElement]: 'LDEL',
  [IPC.redisInsertListElement]: 'LINSERT',
  [IPC.redisAppendListElement]: 'RPUSH',
  [IPC.redisSetSetMember]: 'SREM/SADD',
  [IPC.redisDelSetMember]: 'SREM',
  [IPC.redisAddSetMember]: 'SADD',
  [IPC.redisSetZsetMember]: 'ZREM/ZADD',
  [IPC.redisDelZsetMember]: 'ZREM',
  [IPC.redisAddZsetMember]: 'ZADD',
  [IPC.redisXaddEntry]: 'XADD',
  [IPC.redisStreamGroupCreate]: 'XGROUP CREATE',
  [IPC.redisStreamGroupDestroy]: 'XGROUP DESTROY',
  [IPC.redisStreamGroupSetId]: 'XGROUP SETID',
  [IPC.redisStreamAck]: 'XACK',
  [IPC.redisStreamClaim]: 'XCLAIM',
  [IPC.redisStreamDel]: 'XDEL',
  [IPC.redisStreamTrim]: 'XTRIM',
  [IPC.redisEval]: 'EVAL',
  [IPC.redisScriptKill]: 'SCRIPT KILL',
  [IPC.redisSlowlogReset]: 'SLOWLOG RESET',
  [IPC.redisKeyspaceSetConfig]: 'CONFIG SET notify-keyspace-events',
  [IPC.pubsubPublish]: 'PUBLISH',
  [IPC.memcachedSet]: 'set',
  [IPC.memcachedRemove]: 'delete',
  [IPC.memcachedTouch]: 'touch',
  [IPC.memcachedRename]: 'rename',
  [IPC.memcachedFlush]: 'flush_all',
}

/** 需要在校验通过后才允许调用业务层/发送命令的通道 */
export const GUARDED_WRITE_CHANNELS: ReadonlySet<string> = new Set([
  ...Object.keys(WRITE_COMMAND_LABELS),
  IPC.redisBulk,
])

export function guardedWriteCommandLabel(channel: string, args: unknown[] = []): string {
  if (channel === IPC.redisBulk) {
    const action = (args[1] as BulkOpOptions | undefined)?.action
    return action === 'delete'
      ? t('bulkOpsPanel.bulkDeleteKeys')
      : action === 'ttl'
        ? t('bulkOpsPanel.bulkSetTtl')
        : t('bulkOpsPanel.bulkRename')
  }
  return WRITE_COMMAND_LABELS[channel] ?? channel
}

export function assertWriteAllowed(
  target: Pick<CacheConnectionConfig, 'name' | 'readOnlyProtected'> | undefined,
  channel: string,
  args: unknown[] = [],
): void {
  if (!isReadonlyLocked(target)) return
  throw new ReadonlyProtectedError(
    t('readonly.blocked', {
      command: guardedWriteCommandLabel(channel, args),
      name: target?.name ?? String(args[0] ?? ''),
    }),
  )
}

export function assertCliAllowed(
  target: Pick<CacheConnectionConfig, 'name' | 'readOnlyProtected'> | undefined,
  raw: string,
): void {
  if (!isReadonlyLocked(target)) return
  const verdict = classifyRedisCliCommand(raw)
  if (verdict.readOnly) return
  const command = verdict.command || String(raw ?? '').trim() || '(empty)'
  const key =
    verdict.reason === 'script'
      ? 'readonly.blockedScript'
      : verdict.reason === 'write'
        ? 'readonly.blockedCliWrite'
        : 'readonly.blockedCliUnknown'
  throw new ReadonlyProtectedError(
    t(key, { command, name: target?.name ?? '' }),
  )
}

/**
 * 写入通道统一入口：先按目标连接最新配置校验，再决定是否调用 dispatch。
 * 保护开启时 dispatch（业务方法 / 实际命令发送）调用次数严格为 0。
 */
export async function withWriteGuard<T>(
  channel: string,
  args: unknown[],
  loadConnections: () => CacheConnectionConfig[],
  dispatch: () => T | Promise<T>,
): Promise<T> {
  const connId = args[0]
  if (GUARDED_WRITE_CHANNELS.has(channel) && typeof connId === 'string') {
    const target = loadConnections().find((item) => item.id === connId)
    assertWriteAllowed(target, channel, args)
  }
  return dispatch()
}