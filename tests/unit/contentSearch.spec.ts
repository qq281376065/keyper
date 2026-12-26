// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import {
  buildContentSnippet,
  buildPrefixPattern,
  escapeGlobLiteral,
  matchesKeyword,
} from '@shared/content-search'
import type { ContentSearchProgress } from '@shared/types'

/* @/api/mock 加载时会读构建期注入的 __APP_VERSION__ */
vi.hoisted(() => {
  ;(globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = 'test'
})

const { mockApi } = await import('@/api/mock')

describe('content-search helpers', () => {
  it('escapes glob metacharacters in prefix', () => {
    expect(escapeGlobLiteral('PARTY:')).toBe('PARTY:')
    expect(escapeGlobLiteral('a*b?c[d]\\e')).toBe('a\\*b\\?c\\[d\\]\\\\e')
    expect(buildPrefixPattern('  PARTY:  ')).toBe('PARTY:*')
    expect(buildPrefixPattern('   ')).toBe('*')
  })

  it('matches keyword case-insensitively', () => {
    expect(matchesKeyword('Hello 598153', '598153')).toBe(true)
    expect(matchesKeyword('hello WORLD', 'world')).toBe(true)
    expect(matchesKeyword('hello', 'world')).toBe(false)
  })

  it('builds a one-line snippet around the first keyword with ellipses', () => {
    const text = `prefix ${'x'.repeat(80)} 598153 ${'y'.repeat(80)} suffix`
    const snippet = buildContentSnippet(text, '598153', 10)
    expect(snippet).toContain('598153')
    expect(snippet?.startsWith('…')).toBe(true)
    expect(snippet?.endsWith('…')).toBe(true)
    expect(snippet).not.toContain('\n')
    expect(buildContentSnippet('no match', '598153')).toBeNull()
  })
})

describe('mockApi.redis.contentSearch (Scheme A)', () => {
  it('finds key-name and value matches across all six types and streams new hits', async () => {
    const progress: ContentSearchProgress[] = []
    const off = mockApi.redis.onContentSearchProgress((item) => progress.push(item))
    try {
      const res = await mockApi.redis.contentSearch('local', {
        db: 0,
        prefix: 'PARTY:',
        keyword: '598153',
        scope: 'all',
        searchId: 'spec-all',
      })
      expect(res.ok).toBe(true)
      if (!res.ok) return
      const data = res.data
      expect(data.searchId).toBe('spec-all')
      expect(data.cancelled).toBe(false)
      expect(data.capped).toBe(false)
      expect(data.hits).toHaveLength(9)
      expect(data.hits.filter((hit) => hit.keyHit)).toHaveLength(2)
      expect(data.hits.filter((hit) => hit.dataHits.length > 0)).toHaveLength(7)
      expect(new Set(data.hits.map((hit) => hit.type))).toEqual(
        new Set(['string', 'hash', 'list', 'set', 'zset', 'stream']),
      )
      const keyOnly = data.hits.find((hit) => hit.key === 'PARTY:598153:settings')
      expect(keyOnly?.keyHit).toBe(true)
      expect(keyOnly?.dataHits).toEqual([])
      const dataHit = data.hits.find((hit) => hit.key === 'PARTY:20261231:profile')
      expect(dataHit?.dataHits[0]?.where.startsWith('hash.')).toBe(true)

      const forThisSearch = progress.filter((item) => item.searchId === 'spec-all')
      expect(forThisSearch.some((item) => item.done)).toBe(true)
      const streamed = forThisSearch.flatMap((item) => item.newHits ?? []).map((hit) => hit.key)
      expect(new Set(streamed).size).toBe(9)
      expect(forThisSearch.every((item) => item.connectionId === 'local')).toBe(true)
    } finally {
      off()
    }
  })

  it('supports scope=key and scope=data', async () => {
    const keyRes = await mockApi.redis.contentSearch('local', {
      prefix: 'PARTY:',
      keyword: '598153',
      scope: 'key',
      searchId: 'spec-key',
    })
    expect(keyRes.ok).toBe(true)
    if (keyRes.ok) {
      expect(keyRes.data.hits.map((hit) => hit.key).sort()).toEqual([
        'PARTY:598153:invite',
        'PARTY:598153:settings',
      ])
      expect(keyRes.data.hits.every((hit) => hit.keyHit)).toBe(true)
    }

    const dataRes = await mockApi.redis.contentSearch('local', {
      prefix: 'PARTY:',
      keyword: '598153',
      scope: 'data',
      searchId: 'spec-data',
    })
    expect(dataRes.ok).toBe(true)
    if (dataRes.ok) {
      expect(dataRes.data.hits).toHaveLength(7)
      expect(dataRes.data.hits.every((hit) => !hit.keyHit)).toBe(true)
    }
  })

  it('keeps data hits for keys that also match the key name in scope=all', async () => {
    const allRes = await mockApi.redis.contentSearch('local', {
      prefix: 'user',
      keyword: '100',
      scope: 'all',
      searchId: 'spec-both-all',
    })
    expect(allRes.ok).toBe(true)
    if (allRes.ok) {
      const hit = allRes.data.hits.find((item) => item.key === 'user:1001:profile')
      expect(hit?.keyHit).toBe(true)
      expect(hit?.dataHits.length ?? 0).toBeGreaterThan(0)
      expect(hit?.dataHits[0]?.where.startsWith('hash.')).toBe(true)
    }

    const dataRes = await mockApi.redis.contentSearch('local', {
      prefix: 'user',
      keyword: '100',
      scope: 'data',
      searchId: 'spec-both-data',
    })
    expect(dataRes.ok).toBe(true)
    if (dataRes.ok) {
      const hit = dataRes.data.hits.find((item) => item.key === 'user:1001:profile')
      expect(hit?.keyHit).toBe(false)
      expect(hit?.dataHits.length ?? 0).toBeGreaterThan(0)
    }
  })

  it('stops on cancel and keeps already streamed hits', async () => {
    const running = mockApi.redis.contentSearch('local', {
      prefix: 'PARTY:',
      keyword: '598153',
      scope: 'all',
      searchId: 'spec-cancel',
    })
    await new Promise((resolve) => setTimeout(resolve, 85))
    await mockApi.redis.contentSearchCancel('local')
    const res = await running
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.cancelled).toBe(true)
    expect(res.data.hits.length).toBeLessThan(9)
  })
})