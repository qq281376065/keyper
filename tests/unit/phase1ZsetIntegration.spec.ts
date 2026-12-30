import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'

/**
 * 第一阶段数据准确性 · 主进程 <-> 真实 Redis 集成回归。
 *
 * 覆盖 R01（成员/分数原样与无法无损解码标记）、R02（分页方向、全局降序排名、
 * 同分跨页次序、499/500/501 边界）、R03（20,001 条超过单页上限时不能误判完整）、
 * R04（10 万成员精确查找与范围查询、请求次数、零分/同分/特殊成员、时间边界、权限不足）。
 * 需要 KEYPER_TEST_REDIS_PORT 指向一次性测试实例，默认 6390；无实例时整组跳过。
 */

const require = createRequire(import.meta.url)
const Redis = require('ioredis') as typeof import('ioredis').default

const PORT = Number(process.env.KEYPER_TEST_REDIS_PORT ?? 6390)
const DB = 14

let available = false
try {
  const probe = new Redis({
    host: '127.0.0.1',
    port: PORT,
    lazyConnect: true,
    connectTimeout: 1500,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  })
  await probe.connect()
  await probe.ping()
  await probe.quit()
  available = true
} catch {
  available = false
}

const describeIf = available ? describe : describe.skip

import {
  classifyZsetQueryError,
  connectionManager,
  zsetScoreBoundArg,
} from '@electron/services/connection-manager'
import { ZSET_LOOKUP_NEIGHBORS_MAX, ZSET_QUERY_PAGE_SIZE } from '@shared/limits'
import type { RedisConnectionConfig, KeyValue, ZsetEntry } from '@shared/types'

const CONN_ID = 'phase1-zset-conn'
const config: RedisConnectionConfig = {
  id: CONN_ID,
  name: 'phase1-zset',
  engine: 'redis',
  host: '127.0.0.1',
  port: PORT,
  db: DB,
} as RedisConnectionConfig

let verify: InstanceType<typeof Redis>

function entriesOf(value: Pick<KeyValue, 'value'>): ZsetEntry[] {
  return value.value as ZsetEntry[]
}

async function zaddMany(key: string, pairs: Array<[number, string]>): Promise<void> {
  const CHUNK = 2000
  for (let i = 0; i < pairs.length; i += CHUNK) {
    const args: Array<string | number> = []
    for (const [score, member] of pairs.slice(i, i + CHUNK)) {
      args.push(score, member)
    }
    await verify.zadd(key, ...args)
  }
}

beforeAll(async () => {
  if (!available) return
  verify = new Redis({ host: '127.0.0.1', port: PORT, db: DB })
  await verify.flushdb()
  const state = await connectionManager.connect(config)
  expect(state.status).toBe('connected')
})

afterAll(async () => {
  if (!available) return
  await connectionManager.disconnect(CONN_ID)
  await verify.flushdb()
  await verify.quit()
})

describeIf('phase1 · R01 ZSet 原样读取与无损标记', () => {
  it('特殊成员与分数字符串原样返回，不拆 ::、不 trim 空格、保留换行和空成员', async () => {
    const key = 'phase1:special'
    const members = ['team', 'team::42', ' team ', '', '中文', 'quote"x', 'line\nbreak']
    for (let i = 0; i < members.length; i++) {
      const score = i === 1 ? '1.2345678901234567' : String(i + 1)
      await verify.zadd(key, score, members[i])
    }

    const first = await connectionManager.getValue(CONN_ID, key)
    expect(first.type).toBe('zset')
    expect(first.order).toBe('desc')
    expect(first.length).toBe(members.length)
    expect(first.nextCursor).toBeNull()
    const firstEntries = entriesOf(first)
    expect(firstEntries).toHaveLength(members.length)
    for (const member of members) {
      const entry = firstEntries.find((item) => item.member === member)
      expect(entry, `member ${JSON.stringify(member)}`).toBeTruthy()
      expect(entry?.score).toBe(await verify.zscore(key, member))
    }
    expect(firstEntries.find((entry) => entry.member === 'team::42')?.score).toBe(
      '1.2345678901234567',
    )
    expect(firstEntries.map((entry) => entry.rank)).toEqual([1, 2, 3, 4, 5, 6, 7])

    // 刷新（再次 getValue）仍返回结构化原样记录
    const refreshed = await connectionManager.getValue(CONN_ID, key)
    expect(entriesOf(refreshed).map((entry) => entry.member)).toEqual(
      firstEntries.map((entry) => entry.member),
    )
  })

  it('成员字节无法无损解码为 UTF-8 时标记 memberLossy，且不影响同键其他成员', async () => {
    const key = 'phase1:lossy'
    await verify.zadd(key, '2', 'normal')
    await verify.call('ZADD', key, '1', Buffer.from([0x66, 0xff, 0xfe]))

    const value = await connectionManager.getValue(CONN_ID, key)
    const entries = entriesOf(value)
    expect(entries).toHaveLength(2)
    const lossy = entries.find((entry) => entry.score === '1')
    const normal = entries.find((entry) => entry.score === '2')
    expect(lossy?.memberLossy).toBe(true)
    expect(lossy?.member).toContain('\uFFFD')
    expect(normal?.member).toBe('normal')
    expect(normal?.memberLossy).toBeUndefined()
  })

  it('新增/改名/改分/删除精确作用于目标成员，空成员与高分精度保持原样', async () => {
    const key = 'phase1:crud'
    const high = '1.2345678901234567'
    for (const [member, score] of [
      ['team', '1'],
      ['team::42', high],
      [' team ', '3'],
      ['', '4'],
    ] as const) {
      const res = await connectionManager.addZsetMember(CONN_ID, key, member, score)
      expect(res.ok).toBe(true)
    }

    const loaded = entriesOf(await connectionManager.getValue(CONN_ID, key))
    expect(loaded.find((entry) => entry.member === '')?.score).toBe('4')
    expect(loaded.find((entry) => entry.member === ' team ')?.score).toBe('3')
    expect(loaded.find((entry) => entry.member === 'team::42')?.score).toBe(high)

    const renameTarget = ' renamed "x"\n2 '
    const renamed = await connectionManager.setZsetMember(
      CONN_ID,
      key,
      ' team ',
      renameTarget,
      '7.123456789012345',
    )
    expect(renamed.ok).toBe(true)
    expect(await verify.zscore(key, ' team ')).toBeNull()
    expect(await verify.zscore(key, renameTarget)).toBe('7.123456789012345')
    expect(await verify.zscore(key, 'team')).toBe('1')

    const emptyScore = await connectionManager.setZsetMember(CONN_ID, key, '', '', '9')
    expect(emptyScore.ok).toBe(true)
    expect(await verify.zscore(key, '')).toBe('9')
    expect(await verify.zcard(key)).toBe(4)

    const removed = await connectionManager.deleteZsetMember(CONN_ID, key, renameTarget)
    expect(removed.ok).toBe(true)
    expect(await verify.zscore(key, renameTarget)).toBeNull()
    expect(await verify.zscore(key, 'team')).toBe('1')
    expect(await verify.zscore(key, 'team::42')).toBe(high)

    // 改名冲突：双方原始值与分数一律保留
    const conflict = await connectionManager.setZsetMember(CONN_ID, key, 'team', 'team::42', '7')
    expect(conflict.ok).toBe(false)
    expect(await verify.zscore(key, 'team')).toBe('1')
    expect(await verify.zscore(key, 'team::42')).toBe(high)
    expect(await verify.zcard(key)).toBe(3)
  })

  it('分数非法时拒绝写入且不误删旧成员', async () => {
    const key = 'phase1:bad-score'
    await verify.zadd(key, '1', 'a')
    const res = await connectionManager.setZsetMember(CONN_ID, key, 'a', 'b', 'not-a-number')
    expect(res.ok).toBe(false)
    expect(await verify.zscore(key, 'a')).toBe('1')
    expect(await verify.zscore(key, 'b')).toBeNull()
  })
})

describeIf('phase1 · R03 分段 String 与完整性边界', () => {
  it('小字符串的 length 使用 UTF-8 字节数（STRLEN），与截断分支口径一致', async () => {
    const key = 'phase1:utf8-string'
    const text = 'hello 世界 😀'
    await verify.set(key, text)
    const loaded = await connectionManager.getValue(CONN_ID, key)
    expect(loaded.type).toBe('string')
    expect(loaded.truncated).toBeUndefined()
    expect(loaded.nextCursor).toBeNull()
    expect(loaded.value).toBe(text)
    expect(loaded.length).toBe(Buffer.byteLength(text, 'utf8'))

    const whole = await connectionManager.getValue(CONN_ID, key, { whole: true })
    expect(whole.length).toBe(Buffer.byteLength(text, 'utf8'))
  })
})

describeIf('phase1 · R02 全局排名与分页方向', () => {
  it('1,200 条：降序从高分端分页，升序从低分端分页但名次仍为全局降序', async () => {
    const key = 'phase1:rank1200'
    const pairs: Array<[number, string]> = []
    for (let score = 1; score <= 1200; score++) pairs.push([score, `m:${score}`])
    await zaddMany(key, pairs)

    const desc1 = await connectionManager.getValue(CONN_ID, key, { limit: 500 })
    expect(desc1.length).toBe(1200)
    expect(desc1.order).toBe('desc')
    expect(desc1.nextCursor).toBe('500')
    const d1 = entriesOf(desc1)
    expect(d1).toHaveLength(500)
    expect(d1[0]).toMatchObject({ member: 'm:1200', score: '1200', rank: 1 })
    expect(d1[499]).toMatchObject({ member: 'm:701', score: '701', rank: 500 })

    const descPage = await connectionManager.valuePage(CONN_ID, key, {
      type: 'zset',
      cursor: desc1.nextCursor!,
      order: desc1.order,
      limit: 500,
    })
    expect(descPage.order).toBe('desc')
    expect(descPage.nextCursor).toBe('1000')
    const dp1 = entriesOf(descPage)
    expect(dp1[0]).toMatchObject({ member: 'm:700', score: '700', rank: 501 })
    expect(dp1[499]).toMatchObject({ member: 'm:201', score: '201', rank: 1000 })

    const descPage2 = await connectionManager.valuePage(CONN_ID, key, {
      type: 'zset',
      cursor: descPage.nextCursor!,
      order: descPage.order,
      limit: 500,
    })
    expect(descPage2.nextCursor).toBeNull()
    const dp2 = entriesOf(descPage2)
    expect(dp2[0]).toMatchObject({ member: 'm:200', score: '200', rank: 1001 })
    expect(dp2[199]).toMatchObject({ member: 'm:1', score: '1', rank: 1200 })

    const asc1 = await connectionManager.getValue(CONN_ID, key, { limit: 500, order: 'asc' })
    expect(asc1.order).toBe('asc')
    expect(asc1.nextCursor).toBe('500')
    const a1 = entriesOf(asc1)
    expect(a1[0]).toMatchObject({ member: 'm:1', score: '1', rank: 1200 })
    expect(a1[499]).toMatchObject({ member: 'm:500', score: '500', rank: 701 })

    const ascPage = await connectionManager.valuePage(CONN_ID, key, {
      type: 'zset',
      cursor: asc1.nextCursor!,
      order: 'asc',
      limit: 500,
    })
    expect(ascPage.order).toBe('asc')
    expect(ascPage.nextCursor).toBe('1000')
    const ap1 = entriesOf(ascPage)
    expect(ap1[0]).toMatchObject({ member: 'm:501', score: '501', rank: 700 })
    expect(ap1[499]).toMatchObject({ member: 'm:1000', score: '1000', rank: 201 })

    const ascPage2 = await connectionManager.valuePage(CONN_ID, key, {
      type: 'zset',
      cursor: ascPage.nextCursor!,
      order: 'asc',
      limit: 500,
    })
    expect(ascPage2.nextCursor).toBeNull()
    const ap2 = entriesOf(ascPage2)
    expect(ap2[0]).toMatchObject({ member: 'm:1001', score: '1001', rank: 200 })
    expect(ap2[199]).toMatchObject({ member: 'm:1200', score: '1200', rank: 1 })
  })

  it('同分 520 条跨页：升降序次序沿用服务端，名次连续不重复', async () => {
    const key = 'phase1:ties'
    const pairs: Array<[number, string]> = []
    for (let i = 0; i < 520; i++) pairs.push([5, `tie:${String(i).padStart(3, '0')}`])
    await zaddMany(key, pairs)

    const serverDesc = await verify.zrevrange(key, 0, -1)
    const serverAsc = await verify.zrange(key, 0, -1)
    expect(serverDesc).toEqual([...serverAsc].reverse())

    const desc1 = await connectionManager.getValue(CONN_ID, key, { limit: 500 })
    const desc2 = await connectionManager.valuePage(CONN_ID, key, {
      type: 'zset',
      cursor: desc1.nextCursor!,
      order: 'desc',
      limit: 500,
    })
    expect(entriesOf(desc1).map((entry) => entry.member)).toEqual(serverDesc.slice(0, 500))
    expect(entriesOf(desc1).map((entry) => entry.rank)).toEqual(
      Array.from({ length: 500 }, (_, i) => i + 1),
    )
    expect(entriesOf(desc2).map((entry) => entry.member)).toEqual(serverDesc.slice(500))
    expect(entriesOf(desc2).map((entry) => entry.rank)).toEqual([501, 502, 503, 504, 505, 506, 507, 508, 509, 510, 511, 512, 513, 514, 515, 516, 517, 518, 519, 520])
    expect(desc2.nextCursor).toBeNull()

    const asc1 = await connectionManager.getValue(CONN_ID, key, { limit: 500, order: 'asc' })
    const asc2 = await connectionManager.valuePage(CONN_ID, key, {
      type: 'zset',
      cursor: asc1.nextCursor!,
      order: 'asc',
      limit: 500,
    })
    const expectedRank = (member: string) => serverDesc.indexOf(member) + 1
    const ascEntries = [...entriesOf(asc1), ...entriesOf(asc2)]
    expect(ascEntries.map((entry) => entry.member)).toEqual(serverAsc)
    expect(ascEntries.map((entry) => entry.rank)).toEqual(serverAsc.map(expectedRank))
    expect(new Set(ascEntries.map((entry) => entry.rank)).size).toBe(520)
    expect(ascEntries[0].rank).toBe(520)
    expect(ascEntries[519].rank).toBe(1)
  })

  it('499/500/501 边界：游标是否结束以真实总数为准', async () => {
    for (const count of [499, 500, 501]) {
      const key = `phase1:size:${count}`
      const pairs: Array<[number, string]> = []
      for (let i = 1; i <= count; i++) pairs.push([i, `m:${i}`])
      await zaddMany(key, pairs)

      const first = await connectionManager.getValue(CONN_ID, key, { limit: 500 })
      expect(first.length).toBe(count)
      expect(entriesOf(first)).toHaveLength(Math.min(count, 500))
      expect(first.nextCursor).toBe(count > 500 ? '500' : null)
      expect(entriesOf(first)[0].score).toBe(String(count))
      expect(entriesOf(first)[0].rank).toBe(1)

      if (count === 501) {
        const page = await connectionManager.valuePage(CONN_ID, key, {
          type: 'zset',
          cursor: first.nextCursor!,
          order: 'desc',
          limit: 500,
        })
        expect(entriesOf(page)).toHaveLength(1)
        expect(entriesOf(page)[0]).toMatchObject({ member: 'm:1', score: '1', rank: 501 })
        expect(page.nextCursor).toBeNull()
      }
    }
  })

  it('20,001 条：单页上限 20,000 条，未结束游标把剩余 1 条补读回来', async () => {
    const key = 'phase1:size:20001'
    const pairs: Array<[number, string]> = []
    for (let i = 1; i <= 20001; i++) pairs.push([i, `m:${i}`])
    await zaddMany(key, pairs)

    // 请求超过上限的 limit 需被主进程钳制到 20,000
    const first = await connectionManager.getValue(CONN_ID, key, { limit: 25000 })
    expect(first.length).toBe(20001)
    expect(first.nextCursor).toBe('20000')
    const firstEntries = entriesOf(first)
    expect(firstEntries).toHaveLength(20000)
    expect(firstEntries[0]).toMatchObject({ member: 'm:20001', score: '20001', rank: 1 })
    expect(firstEntries[19999]).toMatchObject({ member: 'm:2', score: '2', rank: 20000 })

    const rest = await connectionManager.valuePage(CONN_ID, key, {
      type: 'zset',
      cursor: first.nextCursor!,
      order: 'desc',
      limit: 20000,
    })
    expect(entriesOf(rest)).toHaveLength(1)
    expect(entriesOf(rest)[0]).toMatchObject({ member: 'm:1', score: '1', rank: 20001 })
    expect(rest.nextCursor).toBeNull()
  })
})

/* ------------------------------------------------------------------ R04 */

/*
 * 只统计当前测试连接实际发出的查询命令，不使用服务端全局 INFO commandstats，
 * 避免全量测试并行执行其他文件时互相干扰。pipeline 内的命令通过代理记录。
 */
async function measureCommands<T>(run: () => Promise<T>): Promise<{
  result: T
  counts: Record<string, number>
}> {
  const counts: Record<string, number> = {}
  const managed = (
    connectionManager as unknown as {
      pool: Map<string, { client: Record<string, unknown> }>
    }
  ).pool.get(CONN_ID)
  if (!managed) throw new Error('test connection missing')
  const client = managed.client
  const tracked = [
    'type',
    'zscore',
    'zrevrank',
    'zcard',
    'zrevrange',
    'zrange',
    'zrevrangeBuffer',
    'zcount',
    'zrevrangebyscoreBuffer',
    'zrangebyscoreBuffer',
    'zrevrangebyscore',
    'zrangebyscore',
  ]
  const originals = new Map<string, unknown>()
  for (const name of tracked) {
    const original = client[name]
    if (typeof original !== 'function') continue
    originals.set(name, original)
    const fn = original as (...args: unknown[]) => unknown
    client[name] = (...args: unknown[]) => {
      counts[name] = (counts[name] ?? 0) + 1
      return fn.apply(client, args)
    }
  }
  const pipelineOriginal = client.pipeline as (...args: unknown[]) => unknown
  const pipelineBound = pipelineOriginal.bind(client)
  originals.set('pipeline', pipelineOriginal)
  client.pipeline = (...args: unknown[]) => {
    const pipeline = pipelineBound(...args) as Record<string, unknown>
    let proxy: Record<string, unknown>
    proxy = new Proxy(pipeline, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && tracked.includes(prop)) {
          return (...callArgs: unknown[]) => {
            counts[prop] = (counts[prop] ?? 0) + 1
            const method = target[prop] as (...inner: unknown[]) => unknown
            method.apply(target, callArgs)
            return proxy
          }
        }
        const value = Reflect.get(target, prop, receiver)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    return proxy
  }
  try {
    return { result: await run(), counts }
  } finally {
    for (const [name, original] of originals) client[name] = original
  }
}

describe('R04 · 查询错误分类与边界构造（纯逻辑）', () => {
  it('NOPERM / 超时 / 其他错误分类，边界参数保留排除前缀', () => {
    expect(classifyZsetQueryError(new Error('NOPERM this user has no permissions'))).toMatchObject({
      status: 'permission',
    })
    expect(classifyZsetQueryError(new Error('ERR permission denied')).status).toBe('permission')
    expect(classifyZsetQueryError(new Error('Command timed out')).status).toBe('timeout')
    expect(classifyZsetQueryError(new Error('connect ETIMEDOUT 1.2.3.4:6379')).status).toBe('timeout')
    expect(classifyZsetQueryError(new Error('WRONGTYPE Operation against a key')).status).toBe('error')
    expect(classifyZsetQueryError('timeout')).toMatchObject({ status: 'timeout', message: 'timeout' })

    expect(zsetScoreBoundArg('', true, '-inf')).toBe('-inf')
    expect(zsetScoreBoundArg('  ', false, '+inf')).toBe('+inf')
    expect(zsetScoreBoundArg('2', true, '-inf')).toBe('2')
    expect(zsetScoreBoundArg('2', false, '-inf')).toBe('(2')
    expect(zsetScoreBoundArg('-inf', false, '-inf')).toBe('-inf')
    expect(zsetScoreBoundArg('+inf', false, '+inf')).toBe('+inf')
  })
})

describeIf('phase2 · R04 全局精确查找与范围查询（真实 Redis）', () => {
  it('10 万成员：首屏外目标一次 ZSCORE+ZREVRANK 定位，附近 11 条与请求次数可控', async () => {
    const key = 'phase2:big'
    const TOTAL = 100000
    const pairs: Array<[number, string]> = []
    for (let i = 1; i <= TOTAL; i++) pairs.push([i, `m:${i}`])
    await zaddMany(key, pairs)

    const { result: lookup, counts: lookupCounts } = await measureCommands(() =>
      connectionManager.zsetLookup(CONN_ID, key, 'm:12345', { neighborsRadius: 5 }),
    )

    expect(lookup.status).toBe('found')
    expect(lookup.member).toBe('m:12345')
    expect(lookup.score).toBe('12345')
    expect(lookup.rank).toBe(TOTAL - 12345 + 1)
    expect(lookup.total).toBe(TOTAL)
    expect(lookup.readAt).toBeGreaterThan(0)
    expect(lookup.neighbors).toHaveLength(11)
    expect(lookup.neighbors?.[0].rank).toBe(lookup.rank! - 5)
    expect(lookup.neighbors?.[5]).toMatchObject({ member: 'm:12345', rank: lookup.rank })
    expect(lookup.neighbors?.[10].rank).toBe(lookup.rank! + 5)
    expect(lookup.neighbors?.[0].member).toBe('m:12350')

    expect(lookupCounts).toMatchObject({
      type: 1,
      zscore: 1,
      zrevrank: 1,
      zcard: 1,
      zrevrangeBuffer: 1,
    })
    expect(lookupCounts.zrange ?? 0).toBe(0)
    expect(lookupCounts.zrevrange ?? 0).toBe(0)
    expect(lookupCounts.zrevrangebyscoreBuffer ?? 0).toBe(0)
    expect(lookupCounts.zrangebyscoreBuffer ?? 0).toBe(0)
    expect(lookupCounts.zcount ?? 0).toBe(0)

    // 独立读取核对分数与全局名次
    expect(await verify.zscore(key, 'm:12345')).toBe(lookup.score)
    expect((await verify.zrevrank(key, 'm:12345'))! + 1).toBe(lookup.rank)

    // 不传半径时只返回精确结果，不发 ZREVRANGE
    const { result: bare, counts: bareCounts } = await measureCommands(() =>
      connectionManager.zsetLookup(CONN_ID, key, 'm:99999'),
    )
    expect(bare).toMatchObject({ status: 'found', score: '99999', rank: 2, total: TOTAL })
    expect(bare.neighbors).toBeUndefined()
    expect(bareCounts.zrevrangeBuffer ?? 0).toBe(0)
    expect(bareCounts.zscore).toBe(1)
    expect(bareCounts.zrevrank).toBe(1)
  })

  it('10 万成员：ZCOUNT 统计 + 服务端分段读取默认 100 条，不整集合加载', async () => {
    const key = 'phase2:big'
    const TOTAL = 100000

    const { result: first, counts: rangeCounts } = await measureCommands(() =>
      connectionManager.zsetRange(CONN_ID, key, { min: '', max: '' }),
    )

    expect(first.status).toBe('ok')
    expect(first.order).toBe('desc')
    expect(first.total).toBe(TOTAL)
    expect(first.offset).toBe(0)
    expect(first.entries).toHaveLength(ZSET_QUERY_PAGE_SIZE)
    expect(first.nextOffset).toBe(ZSET_QUERY_PAGE_SIZE)
    expect(first.entries[0]).toMatchObject({ member: 'm:100000', score: '100000' })
    expect(first.entries[99]).toMatchObject({ member: 'm:99901', score: '99901' })
    expect(first.readAt).toBeGreaterThan(0)
    expect(rangeCounts).toMatchObject({
      type: 1,
      zcount: 1,
      zrevrangebyscoreBuffer: 1,
    })
    expect(rangeCounts.zrevrangeBuffer ?? 0).toBe(0)
    expect(rangeCounts.zrange ?? 0).toBe(0)
    expect(rangeCounts.zrevrange ?? 0).toBe(0)
    expect(rangeCounts.zrangebyscoreBuffer ?? 0).toBe(0)
    expect(rangeCounts.zscore ?? 0).toBe(0)

    const second = await connectionManager.zsetRange(CONN_ID, key, {
      min: '',
      max: '',
      offset: first.nextOffset!,
      limit: 100,
    })
    expect(second.entries).toHaveLength(100)
    expect(second.offset).toBe(100)
    expect(second.nextOffset).toBe(200)
    expect(second.entries[0]).toMatchObject({ member: 'm:99900', score: '99900' })
    expect(second.entries[99]).toMatchObject({ member: 'm:99801', score: '99801' })

    const top = await connectionManager.zsetRange(CONN_ID, key, { min: '99950', max: '+inf' })
    expect(top.total).toBe(51)
    expect(top.entries).toHaveLength(51)
    expect(top.nextOffset).toBeNull()
    expect(top.entries[0].score).toBe('100000')
    expect(top.entries[50].score).toBe('99950')

    const clamped = await connectionManager.zsetRange(CONN_ID, key, {
      min: '0',
      max: '+inf',
      limit: 9999,
    })
    expect(clamped.entries).toHaveLength(200)
    expect(clamped.nextOffset).toBe(200)

    const empty = await connectionManager.zsetRange(CONN_ID, key, { min: '200000', max: '300000' })
    expect(empty).toMatchObject({ status: 'ok', total: 0, entries: [], nextOffset: null })

    const beyond = await connectionManager.zsetRange(CONN_ID, key, {
      min: '',
      max: '',
      offset: TOTAL + 10,
    })
    expect(beyond).toMatchObject({ status: 'ok', total: TOTAL, entries: [], nextOffset: null })
  })

  it('零分、同分与特殊成员：精确查找区分 0 与不存在，范围边界包含/排除正确', async () => {
    const key = 'phase2:special'
    const members: Array<[string, string]> = [
      ['team', '0'],
      ['team::42', '5'],
      [' team ', '5'],
      ['', '5'],
      ['中文', '5'],
      ['quote"x', '5'],
      ['line\nbreak', '-5'],
    ]
    for (const [member, score] of members) await verify.zadd(key, score, member)

    const zero = await connectionManager.zsetLookup(CONN_ID, key, 'team')
    expect(zero.status).toBe('found')
    expect(zero.score).toBe('0')
    expect(zero.rank).toBe(6)
    expect(zero.total).toBe(7)

    const spaced = await connectionManager.zsetLookup(CONN_ID, key, ' team ')
    expect(spaced.status).toBe('found')
    expect(spaced.score).toBe('5')
    expect(await verify.zrevrank(key, ' team ')).toBe(spaced.rank! - 1)

    const empty = await connectionManager.zsetLookup(CONN_ID, key, '')
    expect(empty.status).toBe('found')
    expect(empty.score).toBe('5')

    const newline = await connectionManager.zsetLookup(CONN_ID, key, 'line\nbreak')
    expect(newline).toMatchObject({ status: 'found', score: '-5', rank: 7 })

    const missing = await connectionManager.zsetLookup(CONN_ID, key, 'not-there')
    expect(missing).toMatchObject({ status: 'missing', score: null, rank: null, total: 7 })

    const emptyStringMissing = await connectionManager.zsetLookup(CONN_ID, 'phase2:no-empty', '')
    expect(emptyStringMissing.status).toBe('key-missing')

    await verify.set('phase2:string', 'v')
    expect(await connectionManager.zsetLookup(CONN_ID, 'phase2:string', 'x')).toMatchObject({
      status: 'wrong-type',
      message: 'string',
    })
    expect(await connectionManager.zsetLookup(CONN_ID, 'phase2:absent', 'x')).toMatchObject({
      status: 'key-missing',
    })

    const incl = await connectionManager.zsetRange(CONN_ID, key, { min: '5', max: '5' })
    expect(incl.total).toBe(5)
    const excl = await connectionManager.zsetRange(CONN_ID, key, {
      min: '5',
      max: '5',
      minInclusive: false,
    })
    expect(excl.total).toBe(0)
    const lowerInf = await connectionManager.zsetRange(CONN_ID, key, {
      min: '-inf',
      max: '0',
    })
    expect(lowerInf.total).toBe(2)
    expect(lowerInf.entries.map((entry) => entry.score)).toEqual(['0', '-5'])
    const upperExcl = await connectionManager.zsetRange(CONN_ID, key, {
      min: '',
      max: '0',
      maxInclusive: false,
    })
    expect(upperExcl.total).toBe(1)
    expect(upperExcl.entries[0]).toMatchObject({ member: 'line\nbreak', score: '-5' })

    // ZREVRANGEBYSCORE 同分按成员逆字典序；升序同理
    const desc = await connectionManager.zsetRange(CONN_ID, key, { min: '5', max: '5' })
    expect(desc.entries.map((entry) => entry.member)).toEqual([
      '中文',
      'team::42',
      'quote"x',
      ' team ',
      '',
    ])
    const asc = await connectionManager.zsetRange(CONN_ID, key, {
      min: '5',
      max: '5',
      order: 'asc',
    })
    expect(asc.entries.map((entry) => entry.member)).toEqual([
      '',
      ' team ',
      'quote"x',
      'team::42',
      '中文',
    ])

    const wrongRangeType = await connectionManager.zsetRange(CONN_ID, 'phase2:string', {
      min: '',
      max: '',
    })
    expect(wrongRangeType).toMatchObject({ status: 'wrong-type', message: 'string', entries: [] })
    const wrongRangeMissing = await connectionManager.zsetRange(CONN_ID, 'phase2:absent', {
      min: '',
      max: '',
    })
    expect(wrongRangeMissing).toMatchObject({ status: 'key-missing', entries: [] })
  })

  it('秒与毫秒时间范围覆盖跨日边界，按本地零点切分且包含起点不包含终点', async () => {
    const y = 2026
    const mo = 11
    const d = 21
    const startSec = Math.floor(new Date(y, mo, d, 0, 0, 0, 0).getTime() / 1000)
    const endSec = Math.floor(new Date(y, mo, d + 1, 0, 0, 0, 0).getTime() / 1000)
    const startMs = new Date(y, mo, d, 0, 0, 0, 0).getTime()
    const endMs = new Date(y, mo, d + 1, 0, 0, 0, 0).getTime()

    const secKey = 'phase2:time:seconds'
    await verify.zadd(
      secKey,
      startSec - 1,
      'yesterday-last',
      startSec,
      'today-start',
      startSec + 3600,
      'today-noon',
      endSec - 1,
      'today-last',
      endSec,
      'tomorrow-start',
    )
    const secRange = await connectionManager.zsetRange(CONN_ID, secKey, {
      min: String(startSec),
      max: String(endSec),
      minInclusive: true,
      maxInclusive: false,
      order: 'asc',
    })
    expect(secRange.total).toBe(3)
    expect(secRange.entries.map((entry) => entry.member)).toEqual([
      'today-start',
      'today-noon',
      'today-last',
    ])

    const msKey = 'phase2:time:milliseconds'
    await verify.zadd(
      msKey,
      startMs - 1,
      'yesterday-last-ms',
      startMs,
      'today-start-ms',
      startMs + 123,
      'today-early-ms',
      endMs - 1,
      'today-last-ms',
      endMs,
      'tomorrow-start-ms',
    )
    const msRange = await connectionManager.zsetRange(CONN_ID, msKey, {
      min: String(startMs),
      max: String(endMs),
      minInclusive: true,
      maxInclusive: false,
    })
    expect(msRange.total).toBe(3)
    expect(msRange.entries.map((entry) => entry.member)).toEqual([
      'today-last-ms',
      'today-early-ms',
      'today-start-ms',
    ])
    expect(msRange.entries[0].score).toBe(String(endMs - 1))

    // 同一物理时刻：把按秒得到的边界换算成毫秒后，查询毫秒存储得到同一批记录（包含起点、不包含终点）
    const secAsMs = await connectionManager.zsetRange(CONN_ID, msKey, {
      min: String(startSec * 1000),
      max: String(endSec * 1000),
      minInclusive: true,
      maxInclusive: false,
    })
    expect(secAsMs.entries.map((entry) => entry.member).sort()).toEqual([
      'today-early-ms',
      'today-last-ms',
      'today-start-ms',
    ])
  })

  it('权限不足（NOPERM）时精确与范围查询都返回 permission，不伪装成空结果', async () => {
    const key = 'phase2:special'
    const ACL_ID = 'phase2-acl-conn'
    await verify.call(
      'ACL',
      'SETUSER',
      'phase2limited',
      'reset',
      'on',
      '>phase2pass',
      '~*',
      '+@all',
      '-zscore',
      '-zrevrank',
      '-zcount',
    )
    try {
      const state = await connectionManager.connect({
        id: ACL_ID,
        name: 'phase2-acl',
        engine: 'redis',
        host: '127.0.0.1',
        port: PORT,
        db: DB,
        username: 'phase2limited',
        password: 'phase2pass',
      } as RedisConnectionConfig)
      expect(state.status).toBe('connected')

      const lookup = await connectionManager.zsetLookup(ACL_ID, key, 'team')
      expect(lookup.status).toBe('permission')
      expect(lookup.message).toMatch(/NOPERM/i)
      expect(lookup.score).toBeNull()
      expect(lookup.rank).toBeNull()

      const range = await connectionManager.zsetRange(ACL_ID, key, { min: '-inf', max: '+inf' })
      expect(range.status).toBe('permission')
      expect(range.message).toMatch(/NOPERM/i)
      expect(range.entries).toEqual([])
      expect(range.total).toBe(0)
    } finally {
      await connectionManager.disconnect(ACL_ID).catch(() => {})
      await verify.call('ACL', 'DELUSER', 'phase2limited')
    }
  })

  it('附近成员半径按上限钳制，不因大半径拉取整集合', async () => {
    const key = 'phase2:special'
    const manyKey = 'phase2:neighbors:many'
    const pairs: Array<[number, string]> = []
    for (let i = 1; i <= 100; i++) pairs.push([i, `m:${i}`])
    await zaddMany(manyKey, pairs)
    const result = await connectionManager.zsetLookup(CONN_ID, manyKey, 'm:50', {
      neighborsRadius: 999,
    })
    expect(result.status).toBe('found')
    expect(result.neighbors).toHaveLength(ZSET_LOOKUP_NEIGHBORS_MAX * 2 + 1)
    const center = result.neighbors?.find((entry) => entry.member === 'm:50')
    expect(center?.rank).toBe(result.rank)
    expect(center?.score).toBe('50')
    expect(key).toBe('phase2:special')
  })
})
describeIf('写入保护 · 并发、TTL、空白字符', () => {
  it('String 不覆盖新值、不同类型或过期键，成功编辑保留原过期时刻', async () => {
    const key = 'safe:string'
    const save = (expected: string) => connectionManager.setValue(CONN_ID, key, 'string', 'draft', undefined, false, expected)
    await verify.set(key, 'old', 'EX', 90)
    const deadline = await verify.pexpiretime(key)
    expect((await save('old')).ok).toBe(true)
    expect(await verify.pexpiretime(key)).toBe(deadline)
    await verify.set(key, 'changed')
    expect((await save('old')).ok).toBe(false)
    expect(await verify.get(key)).toBe('changed')
    await verify.del(key)
    expect((await save('changed')).ok).toBe(false)
    expect((await connectionManager.setTtl(CONN_ID, key, 5)).ok).toBe(false)
    expect((await connectionManager.setTtl(CONN_ID, key, 0)).ok).toBe(false)
    await verify.hset(key, 'f', 'v')
    expect((await save('old')).ok).toBe(false)
    expect(await verify.hget(key, 'f')).toBe('v')
  })

  it('Hash 保护原值、同名冲突与字段过期时刻', async () => {
    const key = 'safe:hash'
    await verify.hset(key, ' f ', 'old', 'f', 'other')
    const edit = (target: string, expected: string | null) =>
      connectionManager.setHashField(CONN_ID, key, ' f ', 'new', target, expected)
    expect((await edit('f', 'old')).ok).toBe(false)
    expect((await edit(' f ', null)).ok).toBe(false)
    expect((await edit(' f ', 'stale')).ok).toBe(false)
    expect(await verify.hget(key, 'f')).toBe('other')
    const supports = (await verify.call('COMMAND', 'INFO', 'HPEXPIRE') as unknown[])[0]
    if (supports) await verify.call('HPEXPIRE', key, 90000, 'FIELDS', 1, ' f ')
    const deadline = supports && await verify.call('HPEXPIRETIME', key, 'FIELDS', 1, ' f ')
    expect((await edit(' new ', 'old')).ok).toBe(true)
    if (supports) expect(await verify.call('HPEXPIRETIME', key, 'FIELDS', 1, ' new ')).toEqual(deadline)
    expect(await verify.hgetall(key)).toEqual({ f: 'other', ' new ': 'new' })
  })

  it('单成员重命名保留 TTL，拒绝合并或复活已被删除的成员', async () => {
    await verify.sadd('safe:set', 'a')
    await verify.expire('safe:set', 90)
    expect((await connectionManager.setSetMember(CONN_ID, 'safe:set', 'a', '')).ok).toBe(true)
    expect(await verify.ttl('safe:set')).toBeGreaterThan(0)
    await verify.sadd('safe:set', ' a ')
    expect((await connectionManager.setSetMember(CONN_ID, 'safe:set', '', ' a ')).ok).toBe(false)
    expect(await verify.scard('safe:set')).toBe(2)
    await verify.zadd('safe:z', 2, 'a')
    await verify.expire('safe:z', 90)
    const change = (score: string) => connectionManager.setZsetMember(CONN_ID, 'safe:z', 'a', 'b', '3', score)
    expect((await change('1')).ok).toBe(false)
    expect((await change('2')).ok).toBe(true)
    expect((await change('2')).ok).toBe(false)
    expect(await verify.ttl('safe:z')).toBeGreaterThan(0)
  })

  it('新建同名键只有一个成功，列表移位后不覆盖', async () => {
    const key = ' safe:list '
    const results = await Promise.all(['a','b'].map((v) => connectionManager.createKey(CONN_ID, key, 'list', [v], 90)))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(await verify.llen(key)).toBe(1)
    await verify.lpush(key, 'inserted')
    expect((await connectionManager.setListElement(CONN_ID, key, 0, 'new', 'old')).ok).toBe(false)
    expect(await verify.lindex(key, 0)).toBe('inserted')
  })
})

describeIf('特殊字符与过期保护', () => {
  it('Hash 不遗漏与原型同名的字段；空字段改名时保留其他字段', async () => {
    const key = 'safe:hash-reserved'
    await verify.hset(key, '__proto__', 'p', 'toString', 't', 'constructor', 'c', '', 'empty')
    const { value } = await connectionManager.getValue(CONN_ID, key)
    expect(value).toEqual({ ['__proto__']: 'p', toString: 't', constructor: 'c', '': 'empty' })
    expect((await connectionManager.setHashField(CONN_ID, key, '', 'updated', ' ', 'empty')).ok).toBe(true)
    expect(await verify.hget(key, ' ')).toBe('updated')
    expect(await verify.hget(key, '')).toBeNull()
    expect(await verify.hlen(key)).toBe(4)
  })

  it('新建与重名拒绝不改变键名、成员、消息内容或 TTL', async () => {
    const k = ' safe:z '
    expect((await connectionManager.createKey(CONN_ID, k, 'zset', [' a ::2', '::1'], 100)).ok).toBe(true)
    expect(await verify.zrange(k, 0, -1)).toEqual(['', ' a '])
    const deadline = await verify.pexpiretime(k)
    expect((await connectionManager.createKey(CONN_ID, k, 'string', 'new')).ok).toBe(false)
    expect((await connectionManager.createKey(CONN_ID, k, 'hash', { x: '1' })).ok).toBe(false)
    expect(await verify.pexpiretime(k)).toBe(deadline)
    expect((await connectionManager.createKey(CONN_ID, 'safe:stream', 'stream', [' f :: v '])).ok).toBe(true)
    expect((await verify.xrange('safe:stream', '-', '+'))[0][1]).toEqual([' f ', ' v '])
  })
})
