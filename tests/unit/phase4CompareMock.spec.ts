// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { compareSnapshots } from '@shared/compare'

vi.hoisted(() => {
  ;(globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = 'test'
})

const { mockApi } = await import('@/api/mock')

describe('第四阶段 R06 · Mock 双引擎只读对比快照', () => {
  it('Redis JSON 文本：生产只读连接可正常读取，测试环境演示覆盖形成内容差异', async () => {
    const leftRes = await mockApi.compare.read({ connectionId: 'prod', key: 'cache:home:feed' })
    const rightRes = await mockApi.compare.read({ connectionId: 'staging', key: 'cache:home:feed' })
    expect(leftRes.ok).toBe(true)
    expect(rightRes.ok).toBe(true)
    if (!leftRes.ok || !rightRes.ok) return

    const left = leftRes.data
    const right = rightRes.data
    expect(left.status).toBe('found')
    expect(right.status).toBe('found')
    expect(left.source.environment).toBe('production')
    expect(left.source.readOnlyProtected).toBe(true)
    expect(left.source.db).toBe(0)
    expect(right.source.db).toBe(2)
    expect(left.valueKind).toBe('json')
    expect(right.valueKind).toBe('json')
    expect(left.completeness).toBe('complete')
    expect(right.completeness).toBe('complete')
    expect(typeof left.readAt).toBe('number')

    const result = compareSnapshots(left, right)
    expect(result.verdict).toBe('different')
    expect(result.valueMode).toBe('json')
    expect(result.differences).toContain('content')
    expect(result.jsonDiffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '$.items', state: 'changed', left: '24', right: '23' }),
      ]),
    )
  })

  it('Redis Hash：字段级差异可定位到具体字段（staging 覆盖项对环境差异）', async () => {
    const localRes = await mockApi.compare.read({ connectionId: 'local', key: 'user:1001:profile' })
    const stagingRes = await mockApi.compare.read({ connectionId: 'staging', key: 'user:1001:profile' })
    expect(localRes.ok && stagingRes.ok).toBe(true)
    if (!localRes.ok || !stagingRes.ok) return
    expect(localRes.data.valueKind).toBe('hash')
    expect(stagingRes.data.valueKind).toBe('hash')
    expect(localRes.data.completeness).toBe('complete')
    expect(stagingRes.data.ttl).toBe(-1)

    const result = compareSnapshots(localRes.data, stagingRes.data)
    expect(result.verdict).toBe('different')
    expect(result.valueMode).toBe('hash')
    const city = result.fields?.find((item) => item.field === 'city')
    expect(city?.state).toBe('changed')
    expect(city?.left).toBe('长沙')
    expect(city?.right).toBe('武汉')
  })

  it('Memcached：JSON 内容与 flags 元数据差异都会展示，且生产只读连接不被拦截', async () => {
    const prodRes = await mockApi.compare.read({ connectionId: 'mc-session', key: 'session:8f2a1c' })
    const localRes = await mockApi.compare.read({ connectionId: 'mc-local', key: 'session:8f2a1c' })
    expect(prodRes.ok && localRes.ok).toBe(true)
    if (!prodRes.ok || !localRes.ok) return

    expect(prodRes.data.status).toBe('found')
    expect(prodRes.data.valueKind).toBe('memcached-json')
    expect(prodRes.data.meta?.flags).toBe(7)
    expect(localRes.data.meta?.flags).toBe(0)
    expect(prodRes.data.meta?.ttlSupported).toBe(true)
    expect(prodRes.data.ttl).toBeGreaterThanOrEqual(0)
    expect(prodRes.data.source.environment).toBe('production')
    expect(prodRes.data.source.readOnlyProtected).toBe(true)
    expect(localRes.data.source.db).toBeUndefined()

    const result = compareSnapshots(prodRes.data, localRes.data)
    expect(result.verdict).toBe('different')
    expect(result.differences).toContain('content')
    expect(result.differences).toContain('meta')
    expect(result.jsonDiffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '$.region', state: 'only-left', left: '"cn-east"' }),
      ]),
    )
    expect(result.metaDiffs).toEqual(
      expect.arrayContaining([{ key: 'flags', left: '7', right: '0' }]),
    )
  })

  it('不支持的 Redis 类型、缺失键与缺失 Memcached 键各有明确快照状态', async () => {
    const listRes = await mockApi.compare.read({ connectionId: 'local', key: 'queue:email:pending' })
    expect(listRes.ok).toBe(true)
    if (listRes.ok) {
      expect(listRes.data.status).toBe('found')
      expect(listRes.data.dataType).toBe('list')
      expect(listRes.data.valueKind).toBe('unsupported')
      expect(listRes.data.completeness).toBe('unknown')
      expect(listRes.data.completenessReason).toBe('unsupported-type')
      expect(listRes.data.value).toBeNull()
      const sameList = compareSnapshots(listRes.data, listRes.data)
      expect(sameList.verdict).toBe('unknown')
      expect(sameList.reasons).toEqual(
        expect.arrayContaining(['left-unsupported', 'right-unsupported']),
      )
    }

    const missingRedis = await mockApi.compare.read({ connectionId: 'local', key: 'no:such:key' })
    const missingMc = await mockApi.compare.read({ connectionId: 'mc-local', key: 'no:such:key' })
    expect(missingRedis.ok && missingMc.ok).toBe(true)
    if (missingRedis.ok && missingMc.ok) {
      expect(missingRedis.data.status).toBe('missing')
      expect(missingMc.data.status).toBe('missing')
      const result = compareSnapshots(missingRedis.data, missingMc.data)
      expect(result.verdict).toBe('both-missing')
    }
  })

  it('空键名、未知连接返回失败响应，但不影响只读连接读取', async () => {
    const empty = await mockApi.compare.read({ connectionId: 'local', key: '' })
    expect(empty.ok).toBe(false)
    const unknown = await mockApi.compare.read({ connectionId: 'not-exist', key: 'cache:home:feed' })
    expect(unknown.ok).toBe(false)

    const prod = await mockApi.compare.read({
      connectionId: 'prod',
      key: 'cache:home:feed',
      db: 4,
    })
    expect(prod.ok).toBe(true)
    if (prod.ok) expect(prod.data.source.db).toBe(4)
  })
})