import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectionManager } from '@electron/services/connection-manager'

// 只替换传输层，执行实际连接管理器的切库队列、查询与结果校验。无需 Redis 实例。
const id = 'unit-zset-lookup'
const key = 'ranking'
const member = ' Team::42 '
const pool = (connectionManager as unknown as { pool: Map<string, unknown> }).pool

function setup() {
  let activeDb = 0
  const score = () => activeDb === 0 ? '101' : '202'
  const exec = vi.fn(async (): Promise<Array<[Error | null, unknown]>> => [
    [null, score()], [null, 0], [null, 1],
  ])
  const client = {
    select: vi.fn(async (db: number) => { activeDb = db }),
    type: vi.fn(async () => 'zset'),
    pipeline: () => ({
      zscore() { return this },
      zrevrank() { return this },
      zcard() { return this },
      type() { return this },
      ttl() { return this },
      exec,
    }),
    zrevrangeBuffer: vi.fn(async () => [Buffer.from(member), Buffer.from(score())]),
  }
  const managed = { client, db: activeDb }
  pool.set(id, managed)
  return { client, exec, managed }
}

afterEach(() => { pool.delete(id) })

describe('ZSet 精确查成员 · 主进程', () => {
  it('收藏夹临时占用 DB 1 时，DB 0 同名成员与附近查询等待还原后再读', async () => {
    const { exec, client } = setup()
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let entered!: () => void
    const switched = new Promise<void>((resolve) => { entered = resolve })
    exec.mockImplementationOnce(async () => {
      entered()
      await gate
      return [[null, 'zset'], [null, -1]]
    })
    const favorite = connectionManager.lookupKey(id, key, 1)
    await switched
    const pending = connectionManager.zsetLookup(id, key, member, { db: 0, neighborsRadius: 5 })
    release()
    await favorite
    expect(await pending).toMatchObject({
      status: 'found', score: '101', rank: 1, neighbors: [{ member, score: '101', rank: 1 }],
    })
    expect(client.select.mock.calls).toEqual([[1], [0]])
    expect(client.zrevrangeBuffer).toHaveBeenCalledWith(key, 0, 0, 'WITHSCORES')
  })

  it('显式查另一个库后恢复原库，读取失败也恢复', async () => {
    const { client, managed } = setup()
    const lookup = () => connectionManager.zsetLookup(id, key, member, { db: 1 })
    expect(await lookup()).toMatchObject({ status: 'found', score: '202' })
    expect(managed.db).toBe(0)
    client.type.mockRejectedValueOnce(new Error('NOPERM'))
    expect(await lookup()).toMatchObject({ status: 'permission' })
    expect(managed.db).toBe(0)
    expect(client.select.mock.calls).toEqual([[1], [0], [1], [0]])
  })

  it('TYPE 后键过期与单个成员未命中有不同结果', async () => {
    const { exec } = setup()
    for (const [count, status] of [[0, 'key-missing'], [3, 'missing']] as const) {
      exec.mockResolvedValueOnce([[null, null], [null, null], [null, count]])
      expect((await connectionManager.zsetLookup(id, key, member, { db: 0 })).status).toBe(status)
    }
  })

  it('请求中途更换库，不返回可能来自另一库的分数', async () => {
    const { managed, exec } = setup()
    exec.mockImplementationOnce(async () => {
      managed.db = 1
      return [[null, '202'], [null, 0], [null, 1]]
    })
    expect(await connectionManager.zsetLookup(id, key, member, { db: 0 }))
      .toMatchObject({ status: 'changed', rank: null })
  })

  it('排名超出集合总量，或附近窗口的目标分数已改变时提示重新查询', async () => {
    const { client, exec } = setup()
    const lookup = () => connectionManager.zsetLookup(id, key, member, { db: 0, neighborsRadius: 5 })
    exec.mockResolvedValueOnce([[null, '101'], [null, 5], [null, 2]])
    expect((await lookup()).status).toBe('changed')
    expect(client.zrevrangeBuffer).not.toHaveBeenCalled()
    client.zrevrangeBuffer.mockResolvedValueOnce([Buffer.from(member), Buffer.from('102')])
    expect((await lookup()).status).toBe('changed')
  })
})
