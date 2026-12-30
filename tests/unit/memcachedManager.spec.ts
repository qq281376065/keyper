import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { memcachedManager } from '../../electron/services/engines/memcached/manager'
import type { MemcachedConnectionConfig } from '../../shared/types'

/*
 * 重命名是组合实现的（Memcached 没有 RENAME）：
 * 读取原值 → add 新键 → 删除旧键。这里用真实 TCP 假服务端验证
 * 语义边界：TTL/flags 保留、目标已存在必须拒绝、旧服务端回退。
 */

const require = createRequire(import.meta.url)
const { createServer } = require('../fixtures/memcached-server.cjs') as {
  createServer: (options?: {
    disableCachedump?: boolean
    disableMeta?: boolean
    disableMetadump?: boolean
    hideFromCachedump?: string[]
  }) => {
    listen: (port?: number) => Promise<number>
    close: () => Promise<void>
    store: Map<string, { flags: number; data: Buffer; expiresAt: number }>
  }
}

let port = 0
let fixture: ReturnType<typeof createServer>

beforeAll(async () => {
  fixture = createServer()
  port = await fixture.listen()
})

afterAll(async () => {
  memcachedManager.disconnectAll()
  await fixture.close()
})

let seq = 0
function config(id: string, target = port): MemcachedConnectionConfig {
  return {
    id,
    name: id,
    engine: 'memcached',
    host: '127.0.0.1',
    port: target,
    poolSize: 1,
  }
}

describe('memcached 管理器 · 重命名键', () => {
  it('保留值、flags 与剩余 TTL', async () => {
    const id = `rename-${++seq}`
    const state = await memcachedManager.connect(config(id))
    expect(state.status).toBe('connected')

    const set = await memcachedManager.set(id, 'rename:src', 'payload', {
      flags: 42,
      ttlSeconds: 600,
    })
    expect(set.ok).toBe(true)

    const res = await memcachedManager.rename(id, 'rename:src', 'rename:dst')
    expect(res.ok).toBe(true)
    expect(res.message).not.toContain('未能读取原 TTL')

    const dst = await memcachedManager.get(id, 'rename:dst')
    expect(dst.found).toBe(true)
    expect(dst.data).toBe('payload')
    expect(dst.flags).toBe(42)
    expect(dst.ttl).toBeGreaterThan(590)

    expect((await memcachedManager.get(id, 'rename:src')).found).toBe(false)
    memcachedManager.disconnect(id)
  })

  it('目标键已存在时拒绝，且不覆盖、不删除源键', async () => {
    const id = `rename-${++seq}`
    await memcachedManager.connect(config(id))
    await memcachedManager.set(id, 'conflict:src', 'source')
    await memcachedManager.set(id, 'conflict:dst', 'target')

    const res = memcachedManager.rename(id, 'conflict:src', 'conflict:dst')
    await expect(res).rejects.toThrow('已存在')

    expect((await memcachedManager.get(id, 'conflict:src')).data).toBe('source')
    expect((await memcachedManager.get(id, 'conflict:dst')).data).toBe('target')
    memcachedManager.disconnect(id)
  })

  it('超长 TTL（>30 天）按绝对时间戳写入，协议语义不丢失', async () => {
    const id = `rename-${++seq}`
    await memcachedManager.connect(config(id))
    const fortyDays = 40 * 24 * 3600
    await memcachedManager.set(id, 'long:src', 'v', { ttlSeconds: fortyDays })

    const before = fixture.store.get('long:src')!.expiresAt
    const res = await memcachedManager.rename(id, 'long:src', 'long:dst')
    expect(res.ok).toBe(true)

    const after = fixture.store.get('long:dst')!.expiresAt
    /* 绝对时间戳换算回来应仍是 40 天左右（允许 5s 误差） */
    expect(Math.abs(after - before)).toBeLessThan(5000)
    expect(after - Date.now()).toBeGreaterThan((fortyDays - 5) * 1000)
    memcachedManager.disconnect(id)
  })

  it('键名含空格时拒绝（协议不允许）', async () => {
    const id = `rename-${++seq}`
    await memcachedManager.connect(config(id))
    await memcachedManager.set(id, 'bad:src', 'v')

    await expect(memcachedManager.rename(id, 'bad:src', 'bad key')).rejects.toThrow('空格')
    await expect(memcachedManager.rename(id, 'bad:src', '   ')).rejects.toThrow('不能为空')

    memcachedManager.disconnect(id)
  })

  it('源键不存在时报错', async () => {
    const id = `rename-${++seq}`
    await memcachedManager.connect(config(id))
    await expect(memcachedManager.rename(id, 'ghost:src', 'ghost:dst')).rejects.toThrow('过期')
    memcachedManager.disconnect(id)
  })

  it('旧服务端不支持 meta 时回退 plain get，并明确提示 TTL 丢失', async () => {
    const old = createServer({ disableMeta: true })
    const oldPort = await old.listen()
    const id = `rename-${++seq}`
    const state = await memcachedManager.connect(config(id, oldPort))
    expect(state.status).toBe('connected')

    await memcachedManager.set(id, 'legacy:src', 'legacy-value', { ttlSeconds: 900 })
    const res = await memcachedManager.rename(id, 'legacy:src', 'legacy:dst')
    expect(res.ok).toBe(true)
    expect(res.message).toContain('未能读取原 TTL')

    const dst = await memcachedManager.get(id, 'legacy:dst')
    expect(dst.found).toBe(true)
    expect(dst.data).toBe('legacy-value')
    expect(dst.ttl).toBeUndefined()

    memcachedManager.disconnect(id)
    await old.close()
  })
})

describe('memcached 管理器 · 键枚举', () => {
  it('分段 LRU 下仍能读到刚写入的键（group:yufei:2030 回归）', async () => {
    /*
     * 库里有 group:yufei:2030，但 cachedump 只遍历 COLD 分段读不到它。
     * metadump 覆盖整条 LRU 链，重新连接后键栏必须能看到这个键。
     */
    const segmented = createServer({ hideFromCachedump: ['group:yufei:2030'] })
    const segmentedPort = await segmented.listen()
    const id = `keys-${++seq}`
    await memcachedManager.connect(config(id, segmentedPort))
    await memcachedManager.set(id, 'group:yufei:2030', 'v')
    await memcachedManager.set(id, 'plain', 'v')

    const page = await memcachedManager.keys(id, { offset: 0, limit: 200 })
    expect(page.source).toBe('metadump')
    expect(page.items.map((item) => item.key)).toContain('group:yufei:2030')
    expect(page.total).toBe(2)
    expect(page.truncated).toBe(false)

    memcachedManager.disconnect(id)
    await segmented.close()
  })

  it('写入 / 删除后快照失效，刷新即可看到变化', async () => {
    const own = createServer()
    const ownPort = await own.listen()
    const id = `keys-${++seq}`
    await memcachedManager.connect(config(id, ownPort))
    await memcachedManager.set(id, 'a', '1')

    const first = await memcachedManager.keys(id, { offset: 0, limit: 200 })
    expect(first.items.map((item) => item.key)).toEqual(['a'])

    await memcachedManager.set(id, 'b', '2')
    /* refresh=true 时不复用旧快照 —— 与界面刷新 / 新建后的行为一致 */
    const second = await memcachedManager.keys(id, { offset: 0, limit: 200, refresh: true })
    expect(second.items.map((item) => item.key)).toEqual(['a', 'b'])

    await memcachedManager.remove(id, 'a')
    const third = await memcachedManager.keys(id, { offset: 0, limit: 200, refresh: true })
    expect(third.items.map((item) => item.key)).toEqual(['b'])

    memcachedManager.disconnect(id)
    await own.close()
  })

  it('旧服务端不支持 metadump 时回退 cachedump，并如实标记不完整', async () => {
    const legacy = createServer({
      disableMetadump: true,
      hideFromCachedump: ['warm:key'],
    })
    const legacyPort = await legacy.listen()
    const id = `keys-${++seq}`
    await memcachedManager.connect(config(id, legacyPort))
    await memcachedManager.set(id, 'cold:key', 'v')
    await memcachedManager.set(id, 'warm:key', 'v')

    const page = await memcachedManager.keys(id, { offset: 0, limit: 200 })
    expect(page.source).toBe('cachedump')
    /* cachedump 只覆盖 COLD 分段：结果必须标记为可能不完整 */
    expect(page.truncated).toBe(true)
    expect(page.items.map((item) => item.key)).toContain('cold:key')
    expect(page.items.map((item) => item.key)).not.toContain('warm:key')

    memcachedManager.disconnect(id)
    await legacy.close()
  })
})

describe('Memcached CAS 编辑', () => {
  async function check(port: number) {
    const id = 'cas-' + ++seq
    await memcachedManager.connect(config(id, port))
    const key = 'safe:cas'
    await memcachedManager.set(id, key, 'a', { flags: 42, ttlSeconds: 300 })
    const original = await memcachedManager.get(id, key)
    expect(original.cas).toMatch(/^\d+$/)
    const save = (text: string) => memcachedManager.set(id, key, text, { expectedCas: original.cas })
    expect((await save('b')).ok).toBe(true)
    expect((await save('c')).ok).toBe(false)
    const latest = await memcachedManager.get(id, key)
    expect(latest.data).toBe('b')
    expect(latest.flags).toBe(42)
    expect(latest.ttl).toBeGreaterThan(0)
    expect(latest.ttl).toBeLessThanOrEqual(300)
    memcachedManager.disconnect(id)
  }
  it('保留精度、过期时间与 flags，拒绝旧版本', async () => check(port))
  it.skipIf(!process.env.KEYPER_TEST_MEMCACHED_PORT)('真实 Memcached', async () => check(Number(process.env.KEYPER_TEST_MEMCACHED_PORT)))
})

it('旧版 Memcached 未知 TTL 时必须明确同意，CAS 仍需匹配', async () => {
  const old = createServer({ disableMeta: true })
  const id = 'old-' + ++seq
  try {
    await memcachedManager.connect(config(id, await old.listen()))
    await memcachedManager.set(id, 'unknown', 'a', { ttlSeconds: 90 })
    const original = await memcachedManager.get(id, 'unknown')
    expect(original.ttl).toBeUndefined()
    expect(original.cas).toMatch(/^\d+$/)
    const options = { expectedCas: original.cas }
    expect((await memcachedManager.set(id, 'unknown', 'b', options)).ok).toBe(false)
    expect((await memcachedManager.get(id, 'unknown')).data).toBe('a')
    expect((await memcachedManager.set(id, 'unknown', 'b', { ...options, allowPermanent: true })).ok).toBe(true)
    expect(old.store.get('unknown')?.expiresAt).toBe(0)
    expect((await memcachedManager.set(id, 'unknown', 'c', { ...options, allowPermanent: true })).ok).toBe(false)
  } finally {
    memcachedManager.disconnect(id)
    await old.close()
  }
})

it('保存前以最新剩余时间为准，且不复活已删除的键', async () => {
  const id = 'ttl-' + ++seq
  await memcachedManager.connect(config(id))
  await memcachedManager.set(id, 'ttl', 'a', { ttlSeconds: 300 })
  const original = await memcachedManager.get(id, 'ttl')
  const item = fixture.store.get('ttl')!
  item.expiresAt = Date.now() + 60000
  const options = { expectedCas: original.cas }
  expect((await memcachedManager.set(id, 'ttl', 'b', options)).ok).toBe(true)
  expect((await memcachedManager.get(id, 'ttl')).ttl).toBeLessThanOrEqual(60)
  fixture.store.delete('ttl')
  expect((await memcachedManager.set(id, 'ttl', 'c', options)).ok).toBe(false)
  expect(fixture.store.has('ttl')).toBe(false)
  memcachedManager.disconnect(id)
})
