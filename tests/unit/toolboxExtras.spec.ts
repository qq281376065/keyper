import { describe, expect, it } from 'vitest'
import { resolveToolOrder, TOOLBOX_TOOLS } from '../../src/toolbox/tools'
import { compareJson, compareLines } from '../../src/toolbox/tools/extra/difference'
import { processLines, defaults, makeKeys, setResults } from '../../src/toolbox/tools/extra/lists'
import { capacity, expiry } from '../../src/toolbox/tools/extra/calculations'
import { redact, rules } from '../../src/toolbox/tools/extra/redact'
import { convertFormat } from '../../src/toolbox/tools/extra/conversion'
import { schedule } from '../../src/toolbox/tools/extra/schedule'

describe('toolbox catalog', () => {
  it('keeps custom ordering and appends the twelve additional tools once', () => {
    const order = resolveToolOrder(TOOLBOX_TOOLS, ['md5', 'json', 'md5'])
    expect(order.slice(0, 2).map((tool) => tool.id)).toEqual(['md5', 'json'])
    expect(new Set(order.map((tool) => tool.id)).size).toBe(order.length)
    expect(order.filter((tool) => tool.ready).map((tool) => tool.id)).toEqual(
      expect.arrayContaining([
        'textdiff',
        'jsondiff',
        'cron',
        'uuid',
        'batchtext',
        'yamljson',
        'mask',
        'qrcode',
        'ttl',
        'sets',
        'capacity',
        'keygen',
      ]),
    )
  })
})

describe('comparisons', () => {
  it('aligns changed lines and preserves line numbers', () => {
    const rows = compareLines('A\nBC\nD', 'A\nBX\nE\nD', false)!
    expect(rows.map((r) => r.kind)).toEqual(['equal', 'change', 'add', 'equal'])
    expect(rows[1].parts?.filter((part) => part.added).map((part) => part.value)).toEqual(['X'])
    expect(rows[3]).toMatchObject({ lineA: 3, lineB: 4 })
  })
  it('ignores spaces without rewriting the source', () => {
    expect(compareLines('a b', 'ab', true)).toMatchObject([{ kind: 'equal', a: 'a b', b: 'ab' }])
    expect(compareLines('a\n', 'a', false)?.[1].kind).toBe('drop')
  })
  it('compares objects structurally and keeps large identifiers exact', () => {
    expect(
      compareJson('{"z":1,"b":[{"a.b":9007199254740992}]}', '{"b":[{"a.b":9007199254740993}],"z":1}'),
    ).toEqual([{ kind: 'change', path: '$.b[0]["a.b"]', a: '9007199254740992', b: '9007199254740993' }])
    expect(compareJson('{"a":null}', '{"b":false}').map((r) => r.kind)).toEqual(['drop', 'add'])
  })
  it('compares equal numeric representations by value', () => {
    expect(compareJson('{"val":1.0}', '{"val":1}')).toEqual([])
  })
  it('preserves special property names', () => {
    expect(compareJson('{}', '{"__proto__":1,"constructor":false}').map((r) => r.kind)).toEqual([
      'add',
      'add',
    ])
  })
  it('rejects malformed JSON', () => expect(() => compareJson('{', '{}')).toThrow())
})

describe('batch transforms', () => {
  it('supports escaped separators, natural sorting, prefixes and suffixes', () => {
    expect(
      processLines(' x11 \tx2\t\tx11', {
        ...defaults,
        input: '\\t',
        output: ',',
        prefix: '[',
        suffix: ']',
        order: 'up',
      }),
    ).toBe('[x2],[x11]')
  })
  it('preserves the first spelling of each set member', () => {
    expect(setResults(' A\na\nb', 'a\nc', true, true)).toEqual({
      both: ['A'],
      all: ['A', 'b', 'c'],
      onlyA: ['b'],
      onlyB: ['c'],
      xor: ['b', 'c'],
    })
  })
  const spec = {
    template: '{date}:{id}:{i}',
    start: '9',
    end: '10',
    first: '2024-02-28',
    last: '2024-02-29',
    pad: '2',
    ids: 'a\nb',
  }
  it('combines dates, literal IDs and inclusive ranges', () => {
    const keys = makeKeys(spec)!
    expect(keys).toHaveLength(8)
    expect(keys[0]).toBe('2024-02-28:a:09')
    expect(keys[7]).toBe('2024-02-29:b:10')
    expect(makeKeys({ ...spec, template: '{id}', ids: '{i}' })).toEqual(['{i}'])
  })
  it('rejects reversed and oversized ranges', () => {
    expect(makeKeys({ ...spec, end: '2' })).toBeNull()
    expect(makeKeys({ ...spec, end: '10000' })).toBeNull()
  })
  it('masks nested fields, email, card, ID and numeric phone', () => {
    const data = redact(
      '{"items":[{"Token":"secret","n":13800000000}],"mail":"user@example.org"}',
      rules,
      true,
      'token',
    )
    expect(JSON.parse(data)).toEqual({ items: [{ Token: '***', n: '138****0000' }], mail: '***@example.org' })
    expect(redact('11010119900101000X\n6222 0000 0000 1234', rules, false, '')).toBe(
      '110101********000X\n6222********1234',
    )
  })
  it('masks adjacent numbers separated by spaces', () => {
    expect(redact('13800000000 13911112222', rules, false, '')).toBe('138****0000 139****2222')
  })
  it('preserves large integer IDs between YAML and JSON', () => {
    const json = convertFormat('id: 9007199254740993\nitems: [true, null]', true, 2)
    expect(json).toContain('9007199254740993')
    expect(convertFormat(json, false, 2)).toContain('id: 9007199254740993')
  })
  it('rejects duplicate keys and malformed input', () => {
    expect(() => convertFormat('key: 1\nkey: 2', true, 2)).toThrow()
    expect(() => convertFormat('{', false, 2)).toThrow()
  })
})

describe('calculators', () => {
  it('uses exact base ten and binary factors', () => {
    expect(capacity('1', 'GiB', 'B')).toBe('1073741824')
    expect(capacity('0.1', 'GB', 'MB')).toBe('100')
    expect(capacity('9007199254740993', 'B', 'KB')).toBe('9007199254740.993')
    expect(capacity('-1', 'KB', 'B')).toBeNull()
  })
  it('rounds seconds up, quotes keys and rejects expired targets', () => {
    const r = expiry(1000, 2001, 'a "b"')!
    expect(r.seconds).toBe(2)
    expect(r.commands[0][1]).toBe('EXPIRE "a \\"b\\"" 2')
    expect(r.commands[3][1]).toBe('PEXPIREAT "a \\"b\\"" 2001')
    expect(expiry(1000, 1000, 'bad')).toBeNull()
  })
  it('previews five and six field cron schedules in local time', () => {
    const now = new Date(2026, 1, 2, 9, 1, 0)
    const plan = schedule('*/5 * * * *', 'zh-CN', now)!
    expect(plan.dates).toHaveLength(10)
    expect(plan.dates[0].getMinutes()).toBe(5)
    expect(plan.description).toContain('分钟')
    expect(schedule('*/10 * * * * *', 'en', now)?.dates[0].getSeconds()).toBe(10)
    expect(schedule('99 * * * *', 'en', now)).toBeNull()
  })
})
