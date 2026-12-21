import { describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/api'
import type { CacheConnectionConfig } from '@shared/types'
import {
  GUARDED_WRITE_CHANNELS,
  ReadonlyProtectedError,
  assertCliAllowed,
  withWriteGuard,
} from '@electron/ipc/readonly-guard'

function redis(id: string, name: string, extra: Partial<CacheConnectionConfig> = {}): CacheConnectionConfig {
  return {
    id,
    engine: 'redis',
    name,
    host: '10.0.0.1',
    port: 6379,
    db: 0,
    ...extra,
  } as CacheConnectionConfig
}

function memcached(id: string, name: string, extra: Partial<CacheConnectionConfig> = {}): CacheConnectionConfig {
  return {
    id,
    engine: 'memcached',
    name,
    host: '10.0.0.2',
    port: 11211,
    ...extra,
  } as CacheConnectionConfig
}

/** 路线图 R05 表格里每一类入口，全部主进程写/变更通道 */
const EXPECTED_CHANNELS: string[] = [
  /* Redis 键与成员 */
  IPC.redisSetValue,
  IPC.redisCreateKey,
  IPC.redisDelete,
  IPC.redisSetTtl,
  IPC.redisRename,
  IPC.redisDelHashField,
  IPC.redisSetHashField,
  IPC.redisSetHashFieldTtl,
  IPC.redisSetListElement,
  IPC.redisDelListElement,
  IPC.redisInsertListElement,
  IPC.redisAppendListElement,
  IPC.redisSetSetMember,
  IPC.redisDelSetMember,
  IPC.redisAddSetMember,
  IPC.redisSetZsetMember,
  IPC.redisDelZsetMember,
  IPC.redisAddZsetMember,
  IPC.redisXaddEntry,
  IPC.redisBulk,
  /* Redis CLI 与 Lua */
  IPC.redisEval,
  IPC.redisScriptKill,
  IPC.redisSlowlogReset,
  IPC.redisKeyspaceSetConfig,
  /* Redis 管理与消息 */
  IPC.redisStreamGroupCreate,
  IPC.redisStreamGroupDestroy,
  IPC.redisStreamGroupSetId,
  IPC.redisStreamAck,
  IPC.redisStreamClaim,
  IPC.redisStreamDel,
  IPC.redisStreamTrim,
  IPC.pubsubPublish,
  /* Memcached */
  IPC.memcachedSet,
  IPC.memcachedRemove,
  IPC.memcachedTouch,
  IPC.memcachedRename,
  IPC.memcachedFlush,
]

function argsFor(channel: string, connId: string): unknown[] {
  if (channel === IPC.redisBulk) {
    return [connId, { action: 'delete', keys: ['k1', 'k2'], ttlSeconds: 60 }]
  }
  if (channel === IPC.redisEval) {
    return [connId, 'return redis.call("set", KEYS[1], ARGV[1])', { readOnly: true }]
  }
  return [connId, 'key', 'arg']
}

describe('R05 · 主进程只读保护守卫（写入口零派发）', () => {
  it('写通道清单覆盖路线图表格全部入口，无遗漏', () => {
    expect([...GUARDED_WRITE_CHANNELS].sort()).toEqual([...EXPECTED_CHANNELS].sort())
    expect(new Set(EXPECTED_CHANNELS).size).toBe(EXPECTED_CHANNELS.length)
  })

  it('受保护连接：每个写通道在调用业务方法前拦截，dispatch 调用次数为 0', async () => {
    const protectedRedis = redis('prod', '生产库', {
      environment: 'production',
      readOnlyProtected: true,
    })
    const protectedMc = memcached('mc-prod', '会话缓存（生产）', {
      environment: 'production',
      readOnlyProtected: true,
    })
    const connections = [protectedRedis, protectedMc]

    /* Redis 通道用 prod，Memcached 通道用 mc-prod；EVAL 即使带 readOnly 选项也拒绝 */
    for (const channel of EXPECTED_CHANNELS) {
      const connId = channel.startsWith('memcached:') ? 'mc-prod' : 'prod'
      const dispatch = vi.fn(() => 'sent')
      const args = argsFor(channel, connId)
      await expect(
        withWriteGuard(channel, args, () => connections, dispatch),
      ).rejects.toBeInstanceOf(ReadonlyProtectedError)
      expect(dispatch, `${channel} 不应派发`).not.toHaveBeenCalled()
    }
  })

  it('拦截错误带结构化 code 与可读原因（连接名、命令、只读保护）', async () => {
    const connections = [
      redis('prod', '生产库', { environment: 'production', readOnlyProtected: true }),
    ]
    try {
      await withWriteGuard(IPC.redisSetValue, ['prod', 'k', 'v'], () => connections, () => 'x')
      throw new Error('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(ReadonlyProtectedError)
      const err = error as ReadonlyProtectedError
      expect(err.code).toBe('readonly-protected')
      expect(err.message).toContain('SET')
      expect(err.message).toContain('生产库')
      expect(err.message).toContain('只读保护')
    }
    /* Redis 管理/消息入口用技术命令名说明原因 */
    try {
      await withWriteGuard(IPC.redisStreamAck, ['prod'], () => connections, () => 'x')
    } catch (error) {
      expect((error as ReadonlyProtectedError).message).toContain('XACK')
    }
    try {
      await withWriteGuard(
        IPC.redisBulk,
        ['prod', { action: 'ttl', keys: ['k'] }],
        () => connections,
        () => 'x',
      )
    } catch (error) {
      expect((error as ReadonlyProtectedError).message).toContain('只读保护')
    }
  })

  it('解除保护后原有写入可用；未受保护连接与旧未标记连接不受影响', async () => {
    let connections: CacheConnectionConfig[] = [
      redis('prod', '生产库', { environment: 'production', readOnlyProtected: true }),
      redis('dev', '测试环境', { environment: 'development', readOnlyProtected: false }),
      redis('legacy', '旧连接'),
      memcached('mc-prod', '会话缓存', { environment: 'production', readOnlyProtected: true }),
      memcached('mc-dev', '本地缓存', { environment: 'development' }),
    ]

    for (const channel of EXPECTED_CHANNELS) {
      const protectedId = channel.startsWith('memcached:') ? 'mc-prod' : 'prod'
      const unprotectedIds = channel.startsWith('memcached:')
        ? ['mc-dev']
        : ['dev', 'legacy']

      /* 未受保护连接照常派发一次 */
      for (const id of unprotectedIds) {
        const dispatch = vi.fn(() => `ok:${id}`)
        const args = argsFor(channel, id)
        await expect(
          withWriteGuard(channel, args, () => connections, dispatch),
        ).resolves.toBe(`ok:${id}`)
        expect(dispatch).toHaveBeenCalledTimes(1)
      }

      /* 保护连接：拦截；在连接设置中显式解除后同一通道恢复可用 */
      const blockedDispatch = vi.fn(() => 'blocked')
      const protectedArgs = argsFor(channel, protectedId)
      await expect(
        withWriteGuard(channel, protectedArgs, () => connections, blockedDispatch),
      ).rejects.toBeInstanceOf(ReadonlyProtectedError)
      expect(blockedDispatch).not.toHaveBeenCalled()

      connections = connections.map((item) =>
        item.id === protectedId ? { ...item, readOnlyProtected: false } : item,
      )
      const allowedDispatch = vi.fn(() => 'allowed')
      await expect(
        withWriteGuard(channel, protectedArgs, () => connections, allowedDispatch),
      ).resolves.toBe('allowed')
      expect(allowedDispatch).toHaveBeenCalledTimes(1)

      /* 重新开启保护后下一次请求立即再次拦截（每次读最新配置） */
      connections = connections.map((item) =>
        item.id === protectedId ? { ...item, readOnlyProtected: true } : item,
      )
      const reblockedDispatch = vi.fn(() => 'reblocked')
      await expect(
        withWriteGuard(channel, protectedArgs, () => connections, reblockedDispatch),
      ).rejects.toBeInstanceOf(ReadonlyProtectedError)
      expect(reblockedDispatch).not.toHaveBeenCalled()
    }
  })

  it('只拦目标连接：同引擎另一连接未受保护时写入不受影响', async () => {
    const connections = [
      redis('prod', '生产库', { readOnlyProtected: true }),
      redis('dev', '测试环境'),
    ]
    await expect(
      withWriteGuard(IPC.redisDelete, ['prod', ['k']], () => connections, () => 'prod-sent'),
    ).rejects.toBeInstanceOf(ReadonlyProtectedError)
    await expect(
      withWriteGuard(IPC.redisDelete, ['dev', ['k']], () => connections, () => 'dev-sent'),
    ).resolves.toBe('dev-sent')
  })
})

describe('R05 · CLI 只读分类与脚本拒绝', () => {
  const prod = redis('prod', '生产库', { readOnlyProtected: true })
  const dev = redis('dev', '测试环境')

  it('受保护连接放行明确只读命令', () => {
    const allowed = [
      'GET user:1001:token',
      'HGETALL user:1001:profile',
      'SCAN 0 MATCH user:* COUNT 20',
      'CLIENT LIST',
      'CLIENT GETNAME',
      'CONFIG GET maxmemory',
      'COMMAND DOCS GET',
      'CLUSTER INFO',
      'SLOWLOG GET 10',
      'OBJECT ENCODING user:1001:token',
      'MEMORY USAGE user:1001:profile',
      'PUBSUB CHANNELS',
      'XINFO STREAM stream:orders:events',
      'MODULE LIST',
      'ACL WHOAMI',
      '   ',
    ]
    for (const command of allowed) {
      expect(() => assertCliAllowed(prod, command), command).not.toThrow()
    }
  })

  it('受保护连接拒绝写命令、容器写子命令与未知命令，并说明原因', () => {
    const blockedWrites = [
      'SET foo bar',
      'DEL foo',
      'FLUSHDB',
      'CONFIG SET maxmemory 1gb',
      'CLIENT KILL ID 123',
      'CLUSTER FAILOVER',
      'SLOWLOG RESET',
      'PUBSUB PUBLISH ch msg',
      'XGROUP CREATE s g $ MKSTREAM',
      'XACK s g 1-0',
      'PUBLISH ch msg',
      'GETDEL foo',
      'GETEX foo',
      'SCRIPT KILL',
    ]
    for (const command of blockedWrites) {
      try {
        assertCliAllowed(prod, command)
        throw new Error(`should block: ${command}`)
      } catch (error) {
        expect(error, command).toBeInstanceOf(ReadonlyProtectedError)
        expect((error as ReadonlyProtectedError).message).toContain('生产库')
      }
    }

    for (const command of ['FOOBAR x', 'CLIENT', 'CONFIG', 'CLIENT UNKNOWN']) {
      try {
        assertCliAllowed(prod, command)
        throw new Error(`should block unknown: ${command}`)
      } catch (error) {
        expect(error, command).toBeInstanceOf(ReadonlyProtectedError)
        expect((error as ReadonlyProtectedError).code).toBe('readonly-protected')
      }
    }
  })

  it('脚本与函数调用一律拒绝（包括 *_RO 变体）', () => {
    const scripts = [
      'EVAL "return 1" 0',
      'EVALSHA abc 0',
      'EVAL_RO "return 1" 0',
      'EVALSHA_RO abc 0',
      'FCALL fn 0',
      'FCALL_RO fn 0',
    ]
    for (const command of scripts) {
      try {
        assertCliAllowed(prod, command)
        throw new Error(`should reject script: ${command}`)
      } catch (error) {
        expect(error, command).toBeInstanceOf(ReadonlyProtectedError)
        expect((error as ReadonlyProtectedError).message, command).toContain('脚本')
      }
    }
  })

  it('未受保护连接 / 旧未标记连接的 CLI 行为不变', () => {
    for (const target of [dev, redis('legacy', '旧连接')]) {
      expect(() => assertCliAllowed(target, 'SET foo bar')).not.toThrow()
      expect(() => assertCliAllowed(target, 'EVAL "return 1" 0')).not.toThrow()
      expect(() => assertCliAllowed(target, 'FOOBAR')).not.toThrow()
    }
  })
})