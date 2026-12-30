// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { ApiResponse, CacheConnectionConfig, MemcachedConnectionConfig } from '@shared/types'

/* @/api/mock 加载时会读构建期注入的 __APP_VERSION__ */
vi.hoisted(() => {
  ;(globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = 'test'
})

const { mockApi } = await import('@/api/mock')

type AnyApi = (...args: unknown[]) => Promise<ApiResponse<unknown>>
const redisAny = mockApi.redis as unknown as Record<string, AnyApi>
const mcAny = mockApi.memcached as unknown as Record<string, AnyApi>

function expectReadonlyBlocked(res: ApiResponse<unknown>, label: string): void {
  expect(res.ok, label).toBe(false)
  if (!res.ok) {
    expect(res.code, label).toBe('readonly-protected')
    expect(res.error, label).toContain('只读保护')
  }
}

function redisConn(overrides: Partial<CacheConnectionConfig> & { id: string; name: string }): CacheConnectionConfig {
  return {
    engine: 'redis',
    host: '127.0.0.1',
    port: 6379,
    db: 0,
    ...overrides,
  } as CacheConnectionConfig
}

function mcConn(overrides: Partial<MemcachedConnectionConfig> & { id: string; name: string }): CacheConnectionConfig {
  return {
    engine: 'memcached',
    host: '127.0.0.1',
    port: 11211,
    ...overrides,
  } as CacheConnectionConfig
}

const PROD_ID = 'r05-prod'
const DEV_ID = 'r05-dev'
const LEGACY_ID = 'r05-legacy'
const MC_PROD_ID = 'r05-mc-prod'
const MC_DEV_ID = 'r05-mc-dev'
const MC_LEGACY_ID = 'r05-mc-legacy'

const prodConfig = redisConn({
  id: PROD_ID,
  name: 'R05 生产库',
  environment: 'production',
  readOnlyProtected: true,
})
const devConfig = redisConn({
  id: DEV_ID,
  name: 'R05 测试库',
  environment: 'testing',
  readOnlyProtected: false,
})
const legacyConfig = redisConn({ id: LEGACY_ID, name: 'R05 旧连接' })
const mcProdConfig = mcConn({
  id: MC_PROD_ID,
  name: 'R05 生产缓存',
  environment: 'production',
  readOnlyProtected: true,
})
const mcDevConfig = mcConn({
  id: MC_DEV_ID,
  name: 'R05 本地缓存',
  environment: 'development',
})
const mcLegacyConfig = mcConn({ id: MC_LEGACY_ID, name: 'R05 旧缓存' })

async function redisKeys(id: string): Promise<string[]> {
  const res = await mockApi.redis.scan(id, { match: '*', cursor: '0', count: 1000 })
  if (!res.ok) throw new Error(res.error)
  return res.data.keys.map((item) => item.key)
}

async function mcKeys(id: string): Promise<string[]> {
  const res = await mockApi.memcached.keys(id, { limit: 200 })
  if (!res.ok) throw new Error(res.error)
  return res.data.items.map((item) => item.key)
}

beforeAll(async () => {
  for (const config of [prodConfig, devConfig, legacyConfig, mcProdConfig, mcDevConfig, mcLegacyConfig]) {
    const res = await mockApi.connection.save(config)
    expect(res.ok).toBe(true)
  }
})

describe('R05 · Mock Redis 写接口只读保护（发送数为 0）', () => {
  /** 与主进程写通道一一对应的 Mock Redis 写/变更入口 */
  const protectedRedisCalls: Array<[string, unknown[]]> = [
    ['setValue', ['user:1001:token', 'string', 'hacked', -1, false]],
    ['createKey', ['r05:new:key', 'string', 'hacked', -1]],
    ['remove', [['user:1001:token'], 0]],
    ['setTtl', ['user:1001:token', 9999, 0]],
    ['rename', ['user:1001:token', 'user:1001:token:renamed', 0]],
    ['delHashField', ['user:1001:profile', 'name']],
    ['setHashField', ['user:1001:profile', 'name', 'hacked']],
    ['setHashFieldTtl', ['user:1001:profile', 'name', 60]],
    ['setListElement', ['queue:email:pending', 0, 'hacked']],
    ['delListElement', ['queue:email:pending', 0]],
    ['insertListElement', ['queue:email:pending', 0, 'hacked', 'before']],
    ['appendListElement', ['queue:email:pending', 'hacked']],
    ['setSetMember', ['online:users:sh', '1001', 'hacked']],
    ['delSetMember', ['online:users:sh', '1001']],
    ['addSetMember', ['online:users:sh', 'hacked']],
    ['setZsetMember', ['ranking:hot:2026-10-16', '8891', 'hacked', '1']],
    ['delZsetMember', ['ranking:hot:2026-10-16', '8891']],
    ['addZsetMember', ['ranking:hot:2026-10-16', 'hacked', '1']],
    ['xaddEntry', ['stream:orders:events', [['f', 'v']]]],
    ['streamGroupCreate', ['stream:orders:events', 'r05-group', '$', true]],
    ['streamGroupDestroy', ['stream:orders:events', 'r05-group']],
    ['streamGroupSetId', ['stream:orders:events', 'r05-group', '0']],
    ['streamAck', ['stream:orders:events', 'r05-group', ['1-0']]],
    ['streamClaim', ['stream:orders:events', 'r05-group', 'consumer', 0, ['1-0']]],
    ['streamDel', ['stream:orders:events', ['1-0']]],
    ['streamTrim', ['stream:orders:events', { strategy: 'MAXLEN', value: '1', approx: true }]],
    ['slowlogReset', []],
    ['setKeyspaceConfig', ['KEA']],
    ['pubsubPublish', ['r05:channel', 'hello']],
    ['scriptKill', []],
    ['evalScript', ['return redis.call("set", "k", "v")', { readOnly: true }]],
    ['cli', ['SET r05:cli:key hacked']],
    ['bulk', [{ action: 'delete', keys: ['user:1001:token'] }]],
  ]

  it('逐项拦截 Redis 写入口：返回 readonly-protected，底层数据零变化', async () => {
    const keysBefore = await redisKeys(PROD_ID)
    const tokenBefore = await mockApi.redis.value(PROD_ID, 'user:1001:token')
    const groupsBefore = await mockApi.redis.streamGroups(PROD_ID, 'stream:orders:events')
    const slowlogBefore = await mockApi.redis.slowlog(PROD_ID, 100)
    expect(tokenBefore.ok).toBe(true)

    for (const [method, args] of protectedRedisCalls) {
      const fn = redisAny[method]
      expect(fn, `mockApi.redis.${method} exists`).toBeTypeOf('function')
      const res = await fn(PROD_ID, ...args)
      expectReadonlyBlocked(res, `redis.${method}`)
    }

    /* 其余 CLI 形态：未知命令、写脚本、容器写子命令也拒绝，只读查询仍可用 */
    for (const command of [
      'CONFIG SET maxmemory 1gb',
      'CLIENT KILL ID 1',
      'PUBLISH ch msg',
      'EVAL "return 1" 0',
      'EVAL_RO "return 1" 0',
      'FCALL fn 0',
      'FOOBAR x',
    ]) {
      const res = await mockApi.redis.cli(PROD_ID, command)
      expectReadonlyBlocked(res, `redis.cli ${command}`)
    }
    const readonlyCli = await mockApi.redis.cli(PROD_ID, 'GET user:1001:token')
    expect(readonlyCli.ok).toBe(true)
    if (readonlyCli.ok) {
      expect(readonlyCli.data.output).toBeTruthy()
      expect(readonlyCli.data.output).not.toBe('(nil)')
    }

    /* 数据快照与调用前一致：没有任何写命令实际落地 */
    expect(await redisKeys(PROD_ID)).toEqual(keysBefore)
    const tokenAfter = await mockApi.redis.value(PROD_ID, 'user:1001:token')
    expect(tokenAfter).toEqual(tokenBefore)
    const groupsAfter = await mockApi.redis.streamGroups(PROD_ID, 'stream:orders:events')
    expect(groupsAfter).toEqual(groupsBefore)
    const slowlogAfter = await mockApi.redis.slowlog(PROD_ID, 100)
    expect(slowlogAfter).toEqual(slowlogBefore)
  })

  it('保护开启时批量删除在派发前整体拒绝；未受保护连接与旧未标记连接不受影响', async () => {
    const before = await redisKeys(PROD_ID)
    const blockedBulk = await mockApi.redis.bulk(PROD_ID, {
      action: 'delete',
      keys: ['user:1001:token', 'cache:home:feed'],
    })
    expectReadonlyBlocked(blockedBulk, 'redis.bulk delete')
    expect(await redisKeys(PROD_ID)).toEqual(before)

    for (const id of [DEV_ID, LEGACY_ID]) {
      const created = await mockApi.redis.createKey(id, `r05:allowed:${id}`, 'string', 'ok', -1)
      expect(created.ok, id).toBe(true)
      const removed = await mockApi.redis.remove(id, [`r05:allowed:${id}`], 0)
      expect(removed.ok, id).toBe(true)
      const cli = await mockApi.redis.cli(id, 'GET user:1001:token')
      expect(cli.ok, id).toBe(true)
    }
    /* 其它连接写入后，受保护连接仍保持拦截 */
    const stillBlocked = await mockApi.redis.setValue(PROD_ID, 'user:1001:token', 'string', 'x', -1, false)
    expectReadonlyBlocked(stillBlocked, 'prod still protected')
  })

  it('显式解除保护后原有写入与只读 CLI 恢复可用（含脚本入口）', async () => {
    const resSave = await mockApi.connection.save({ ...prodConfig, readOnlyProtected: false })
    expect(resSave.ok).toBe(true)

    const existingKey = (await redisKeys(PROD_ID))[0]!
    const created = await mockApi.redis.createKey(PROD_ID, 'r05:unlocked:key', 'string', 'hello')
    expect(created.ok).toBe(true)
    if (created.ok) expect(created.data.ok).toBe(true)
    const ttl = await mockApi.redis.setTtl(PROD_ID, existingKey, 120, 0)
    expect(ttl.ok).toBe(true)
    if (ttl.ok) expect(ttl.data.ok).toBe(true)
    const original = await mockApi.redis.value(PROD_ID, 'user:1001:token')
    if (!original.ok || typeof original.data.value !== 'string') throw new Error('缺少测试用 String')
    const setVal = await mockApi.redis.setValue(PROD_ID, 'user:1001:token', 'string', 'hacked-check', undefined, false, original.data.value)
    expect(setVal.ok).toBe(true)
    if (setVal.ok) expect(setVal.data.ok).toBe(true)
    const removed = await mockApi.redis.remove(PROD_ID, [existingKey], 0)
    expect(removed.ok).toBe(true)
    if (removed.ok) expect(removed.data.ok).toBe(true)

    const cliWrite = await mockApi.redis.cli(PROD_ID, 'SET r05:cli v')
    expect(cliWrite.ok).toBe(true)
    const evalRes = await mockApi.redis.evalScript(PROD_ID, 'return 1', { keys: [], args: [], readOnly: true })
    expect(evalRes.ok).toBe(true)
    if (evalRes.ok) expect(evalRes.data.error).toBeFalsy()

    /* 恢复保护，验证可再次关闭且状态按连接独立保存 */
    const restored = await mockApi.connection.save({ ...prodConfig, readOnlyProtected: true })
    expect(restored.ok).toBe(true)
    const blockedAgain = await mockApi.redis.remove(PROD_ID, ['user:1001:token'], 0)
    expectReadonlyBlocked(blockedAgain, 'prod protected again')
  })
})

describe('R05 · Mock Memcached 写接口只读保护（发送数为 0）', () => {
  it('新增/覆盖/删除/续期/改名/清空逐项拦截，数据零变化；解除保护与其它连接正常', async () => {
    const keysBefore = await mcKeys(MC_PROD_ID)
    const valueBefore = await mockApi.memcached.get(MC_PROD_ID, 'session:8f2a1c')
    expect(valueBefore.ok).toBe(true)
    expect(keysBefore).toContain('session:8f2a1c')

    const protectedWrites: Array<[string, unknown[]]> = [
      ['set', ['session:8f2a1c', 'hacked', { mode: 'set', ttlSeconds: 60 }]],
      ['remove', ['session:8f2a1c']],
      ['touch', ['session:8f2a1c', 30]],
      ['rename', ['session:8f2a1c', 'session:hacked']],
      ['flush', []],
    ]
    for (const [method, args] of protectedWrites) {
      const fn = mcAny[method]
      expect(fn, `mockApi.memcached.${method} exists`).toBeTypeOf('function')
      const res = await fn(MC_PROD_ID, ...args)
      expectReadonlyBlocked(res, `memcached.${method}`)
    }

    expect(await mcKeys(MC_PROD_ID)).toEqual(keysBefore)
    const valueAfter = await mockApi.memcached.get(MC_PROD_ID, 'session:8f2a1c')
    expect(valueAfter.ok).toBe(true)
    if (valueBefore.ok && valueAfter.ok) {
      expect(valueAfter.data.found).toBe(true)
      expect(valueAfter.data.data).toBe(valueBefore.data.data)
    }
    /* 只读能力仍可用 */
    expect((await mockApi.memcached.get(MC_PROD_ID, 'session:8f2a1c')).ok).toBe(true)
    expect((await mockApi.memcached.overview(MC_PROD_ID)).ok).toBe(true)

    /* 未受保护与旧未标记连接照常写入，互不影响 */
    for (const id of [MC_DEV_ID, MC_LEGACY_ID]) {
      const setRes = await mockApi.memcached.set(id, `r05:mc:${id}`, 'ok', { mode: 'set', ttlSeconds: 60 })
      expect(setRes.ok, id).toBe(true)
      if (setRes.ok) expect(setRes.data.ok, id).toBe(true)
      const getRes = await mockApi.memcached.get(id, `r05:mc:${id}`)
      expect(getRes.ok, id).toBe(true)
      if (getRes.ok) expect(getRes.data.data, id).toBe('ok')
      const delRes = await mockApi.memcached.remove(id, `r05:mc:${id}`)
      expect(delRes.ok, id).toBe(true)
      if (delRes.ok) expect(delRes.data.ok, id).toBe(true)
    }
    /* prod 仍然受保护 */
    expectReadonlyBlocked(await mockApi.memcached.remove(MC_PROD_ID, 'session:8f2a1c'), 'mc prod unchanged')

    /* 显式解除保护后恢复写入、改名与清空 */
    await mockApi.connection.save({ ...mcProdConfig, readOnlyProtected: false })
    const created = await mockApi.memcached.set(MC_PROD_ID, 'r05:mc:new', 'hello', { mode: 'set', ttlSeconds: 60 })
    expect(created.ok).toBe(true)
    if (created.ok) expect(created.data.ok).toBe(true)
    const renamed = await mockApi.memcached.rename(MC_PROD_ID, 'r05:mc:new', 'r05:mc:renamed')
    expect(renamed.ok).toBe(true)
    if (renamed.ok) expect(renamed.data.ok).toBe(true)
    const touched = await mockApi.memcached.touch(MC_PROD_ID, 'r05:mc:renamed', 120)
    expect(touched.ok).toBe(true)
    if (touched.ok) expect(touched.data.ok).toBe(true)
    const flushed = await mockApi.memcached.flush(MC_PROD_ID)
    expect(flushed.ok).toBe(true)
    if (flushed.ok) expect(flushed.data.ok).toBe(true)
    const afterFlush = await mockApi.memcached.get(MC_PROD_ID, 'session:8f2a1c')
    expect(afterFlush.ok).toBe(true)
    if (afterFlush.ok) expect(afterFlush.data.found).toBe(false)

    /* 恢复保护 */
    await mockApi.connection.save({ ...mcProdConfig, readOnlyProtected: true })
    expectReadonlyBlocked(await mockApi.memcached.flush(MC_PROD_ID), 'mc protected again')
  })
})

describe('R05 · 批量任务中途开启保护：停止后续批次并区分四态', () => {
  it('Redis 批量删除：首批 20 键成功，保护开启后后续 5 键未执行且无回滚声明', async () => {
    const bulkConn = redisConn({ id: 'r05-bulk', name: 'R05 批量测试' })
    await mockApi.connection.save(bulkConn)

    const before = await redisKeys('r05-bulk')
    expect(before.length).toBeGreaterThanOrEqual(25)
    const keys = before.slice(0, 25)

    const timer = setTimeout(() => {
      void mockApi.connection.save({ ...bulkConn, readOnlyProtected: true })
    }, 80)
    const res = await mockApi.redis.bulk('r05-bulk', { action: 'delete', keys })
    clearTimeout(timer)

    expect(res.ok).toBe(true)
    if (!res.ok) return
    const result = res.data
    expect(result.cancelled).toBe(false)
    expect(result.stoppedByReadonly).toBe(true)
    expect(result.succeeded).toEqual(keys.slice(0, 20))
    expect(result.failed).toEqual([])
    expect(result.unknown).toEqual([])
    expect(result.notExecuted).toEqual(keys.slice(20))
    /* 未执行键仍在库中，成功键已删除；没有任何“已回滚”声明字段 */
    const after = new Set(await redisKeys('r05-bulk'))
    for (const key of keys.slice(0, 20)) expect(after.has(key), key).toBe(false)
    for (const key of keys.slice(20)) expect(after.has(key), key).toBe(true)
    expect('rolledBack' in result).toBe(false)
  })
})