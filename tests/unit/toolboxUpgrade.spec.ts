import { describe, expect, it } from 'vitest'
import {
  createMd5,
  formatBytes,
  md5File,
  md5Utf8,
  normalizeMd5,
} from '../../src/toolbox/tools/dev/md5'
import {
  buildJsonPatch,
  buildUnifiedPatch,
  compareJson,
  compareLines,
  diffCounts,
  stringifyJsonPatch,
} from '../../src/toolbox/tools/extra/difference'
import { processLinesDetailed, defaults } from '../../src/toolbox/tools/extra/lists'
import { parseZonedDateTime, expiry } from '../../src/toolbox/tools/extra/calculations'
import {
  cronFieldErrorIndex,
  crontabLine,
  formatCountdown,
  formatZoned,
  schedule,
} from '../../src/toolbox/tools/extra/schedule'
import { convertFormatDetailed, ToolFormatError } from '../../src/toolbox/tools/extra/conversion'
import { redactWithStats, rules, RedactPatternError } from '../../src/toolbox/tools/extra/redact'

describe('md5 incremental and file hashing', () => {
  it('matches one-shot hashing across arbitrary chunk boundaries', () => {
    const text = 'Keyper 工具箱 · 分片 MD5 🚀 '.repeat(37)
    const bytes = new TextEncoder().encode(text)
    const incremental = createMd5()
    let offset = 0
    for (const size of [1, 7, 55, 56, 57, 63, 64, 65, 128, 1000]) {
      incremental.update(bytes.subarray(offset, offset + size))
      offset += size
      if (offset >= bytes.length) break
    }
    incremental.update(bytes.subarray(offset))
    expect(incremental.digest()).toBe(md5Utf8(text))
    expect(md5Utf8('')).toBe('d41d8cd98f00b204e9800998ecf8427e')
  })

  it('normalizes expected digests and reports size labels', () => {
    expect(normalizeMd5('D41D8CD9-8F00B204E980-0998ECF8427E')).toBe('d41d8cd98f00b204e9800998ecf8427e')
    expect(normalizeMd5('xyz')).toBeNull()
    expect(normalizeMd5('d41d8cd98f00b204e9800998ecf8427')).toBeNull()
    expect(formatBytes(1024)).toBe('1.00 KB')
    expect(formatBytes(512 * 1024 * 1024)).toBe('512 MB')
  })

  it('hashes blobs with progress and supports cancellation', async () => {
    const blob = new Blob(['hello world'])
    const progress: number[] = []
    await expect(md5File(blob, { onProgress: (loaded) => progress.push(loaded) })).resolves.toBe(
      '5eb63bbbe01eeed093cb22bb8f5acdc3',
    )
    expect(progress.at(-1)).toBe(11)
    const controller = new AbortController()
    controller.abort()
    await expect(md5File(blob, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('diff upgrades', () => {
  it('builds a unified patch with context and headers', () => {
    const rows = compareLines('a\nb\nc', 'a\nB\nc', false)!
    expect(diffCounts(rows)).toEqual({ add: 0, drop: 0, change: 1 })
    const patch = buildUnifiedPatch(rows, { context: 1, leftLabel: 'a/x', rightLabel: 'b/x' })
    expect(patch).toContain('--- a/x')
    expect(patch).toContain('+++ b/x')
    expect(patch).toContain('@@ -1,3 +1,3 @@')
    expect(patch).toContain('-b')
    expect(patch).toContain('+B')
    expect(buildUnifiedPatch(compareLines('same', 'same', false)!, {})).toBe('')
  })

  it('supports line diff options', () => {
    expect(compareLines('A\n\nb', 'a\nb', { ignoreCase: true, ignoreBlank: true })).toMatchObject([
      { kind: 'equal' },
      { kind: 'equal' },
    ])
  })

  it('matches JSON arrays by key and builds RFC 6902 patches', () => {
    const rows = compareJson(
      '[{"id":1,"v":"a"},{"id":2,"v":"b"}]',
      '[{"id":2,"v":"B"},{"id":1,"v":"a"}]',
      { arrayKey: 'id' },
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'change', path: '$[id=2].v' })
    const ops = JSON.parse(stringifyJsonPatch(buildJsonPatch('{"a":1,"b":[1,2]}', '{"a":2,"b":[1]}')))
    expect(ops).toEqual(
      expect.arrayContaining([
        { op: 'replace', path: '/a', value: 2 },
        { op: 'remove', path: '/b/1' },
      ]),
    )
  })
})

describe('cron and TTL upgrades', () => {
  it('reports the invalid field and builds crontab lines', () => {
    expect(cronFieldErrorIndex('0 61 * * *')).toBe(2)
    expect(cronFieldErrorIndex('99 * * * *')).toBe(1)
    expect(cronFieldErrorIndex('*/61 * * * *')).toBe(1)
    expect(cronFieldErrorIndex('0 9 * * 1-5')).toBeNull()
    expect(crontabLine('*/5 * * * *', '/usr/local/bin/task.sh')).toBe('*/5 * * * * /usr/local/bin/task.sh')
  })

  it('schedules in a selected time zone with a count and countdown', () => {
    const from = new Date('2026-01-01T00:00:00Z')
    const plan = schedule('0 9 * * *', 'en', from, 'Asia/Shanghai', 3)!
    expect(plan.timezone).toBe('Asia/Shanghai')
    expect(plan.dates).toHaveLength(3)
    expect(plan.dates[0].toISOString()).toBe('2026-01-01T01:00:00.000Z')
    expect(formatZoned(plan.dates[0].getTime(), 'Asia/Shanghai')).toBe('2026-01-01 09:00:00')
    expect(formatCountdown(3661000)).toBe('01:01:01')
    expect(formatCountdown(90061000)).toBe('1d 01:01:01')
  })

  it('parses zoned wall-clock times and keeps expiry calculations intact', () => {
    expect(parseZonedDateTime('2026-01-01T09:00:00', 'Asia/Shanghai')).toBe(Date.UTC(2026, 0, 1, 1, 0, 0))
    expect(parseZonedDateTime('2026-01-01 09:00', 'Asia/Shanghai')).toBe(Date.UTC(2026, 0, 1, 1, 0, 0))
    expect(parseZonedDateTime('2026-03-08T02:30', 'America/New_York')).toBeNaN()
    expect(parseZonedDateTime('', 'UTC')).toBeNaN()
    expect(expiry(1000, 2001, 'k')!.seconds).toBe(2)
  })
})

describe('YAML multi-document and error location', () => {
  it('merges, picks first or keeps all documents', () => {
    const src = 'a: 1\n---\nb: 2\n'
    const merged = convertFormatDetailed(src, true, 2, { multiDoc: 'merge' })
    expect(merged.docCount).toBe(2)
    expect(JSON.parse(merged.text)).toEqual([{ a: 1 }, { b: 2 }])
    expect(JSON.parse(convertFormatDetailed(src, true, 2, { multiDoc: 'first' }).text)).toEqual({ a: 1 })
    const all = convertFormatDetailed(src, true, 2, { multiDoc: 'all' })
    expect(all.text).toContain('\n---\n')
    expect(all.jsonDocs?.map((doc) => JSON.parse(doc))).toEqual([{ a: 1 }, { b: 2 }])
  })

  it('reports line and column details in ToolFormatError', () => {
    try {
      convertFormatDetailed('a: 1\na: 2\n', true, 2)
      throw new Error('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(ToolFormatError)
      const formatError = error as ToolFormatError
      expect(formatError.line).toBeGreaterThanOrEqual(2)
      expect(formatError.col).toBeGreaterThanOrEqual(1)
      expect(formatError.lineText).toBeTruthy()
    }
  })
})

describe('redaction hits and custom rules', () => {
  it('counts built-in, JSON field and custom rule hits', () => {
    const result = redactWithStats(
      'mail a@b.com phone 13800000000 EMP-1024 EMP-2048',
      {
        ...rules,
        customEnabled: true,
        customPattern: 'EMP-(\\d{4})',
        customReplacement: 'ID-$1',
      },
      false,
      '',
    )
    expect(result.text).toBe('mail ***@b.com phone 138****0000 ID-1024 ID-2048')
    expect(result.hits.email).toBe(1)
    expect(result.hits.phone).toBe(1)
    expect(result.hits.custom).toBe(2)
    expect(result.total).toBe(4)
  })

  it('counts JSON field masks and rejects invalid custom regex', () => {
    const result = redactWithStats('{"token":"abc","note":"x"}', rules, true, 'token')
    expect(JSON.parse(result.text)).toEqual({ token: '***', note: 'x' })
    expect(result.hits.field).toBe(1)
    expect(() =>
      redactWithStats('x', { ...rules, customEnabled: true, customPattern: '(' }, false, ''),
    ).toThrow(RedactPatternError)
  })
})

describe('batch regex filter and replace', () => {
  it('replaces, filters and reports statistics', () => {
    const result = processLinesDetailed('user:1\nother\nuser:22', {
      ...defaults,
      replacePattern: 'user:(\\d+)',
      replaceWith: 'id=$1',
      filterPattern: '^id=',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.text).toBe('id=1\nid=22')
    expect(result.stats).toEqual({
      inputLines: 3,
      outputLines: 2,
      removedLines: 1,
      replacedLines: 2,
      filteredLines: 1,
    })
  })

  it('inverts filters, honours case and surfaces invalid regex', () => {
    const result = processLinesDetailed('keep\nSKIP\nskip', {
      ...defaults,
      unique: false,
      filterPattern: '^skip$',
      filterInvert: true,
      regexIgnoreCase: true,
    })
    expect(result.ok && result.text).toBe('keep')
    const failed = processLinesDetailed('a', { ...defaults, replacePattern: '(' })
    expect(failed).toMatchObject({ ok: false, error: 'regex' })
  })
})