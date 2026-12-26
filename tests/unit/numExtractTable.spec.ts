import { describe, expect, it } from 'vitest'
import {
  extractFieldsFromText,
  parseFieldNames,
  tableToCsv,
  tableToTsv,
  tableToXlsxBytes,
} from '../../src/toolbox/tools/numExtractTable'

describe('数字提取 · 字段提取', () => {
  it('parses comma-separated fields and removes blanks/duplicates', () => {
    expect(parseFieldNames(' id, amount ,, id , user.name ')).toEqual(['id', 'amount', 'user.name'])
  })

  it('returns a flat list for a single field', () => {
    const outcome = extractFieldsFromText('[{"id":"A1"},{"id":"A2"}]', ['id'], 'none', false)
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      expect(outcome.list).toEqual(['A1', 'A2'])
      expect(outcome.table).toBeNull()
      expect(outcome.total).toBe(2)
    }
  })

  it('returns a table with headers and rows for multiple fields', () => {
    const text = '[{"id":"A1","amount":12,"user":{"name":"陈晨"}},{"id":"A2","amount":30,"user":{"name":"林夏"}}]'
    const outcome = extractFieldsFromText(text, ['id', 'amount', 'user.name'], 'none', false)
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      expect(outcome.list).toEqual([])
      expect(outcome.table).toEqual({
        headers: ['id', 'amount', 'user.name'],
        rows: [
          ['A1', '12', '陈晨'],
          ['A2', '30', '林夏'],
        ],
      })
    }
  })

  it('deduplicates and sorts rows when requested', () => {
    const text = '[{"id":"10","name":"B"},{"id":"2","name":"A"},{"id":"10","name":"B"}]'
    const outcome = extractFieldsFromText(text, ['id', 'name'], 'asc', true)
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      expect(outcome.table?.rows).toEqual([
        ['2', 'A'],
        ['10', 'B'],
      ])
    }
  })

  it('supports single JSON objects and wrapped arrays', () => {
    const single = extractFieldsFromText('{"id":1,"name":"A"}', ['id'], 'none', false)
    expect(single.ok).toBe(true)
    if (single.ok) expect(single.list).toEqual(['1'])

    const wrapped = extractFieldsFromText(
      '{"code":0,"data":{"list":[{"id":"A1","amount":12},{"id":"A2","amount":30}]}}',
      ['id', 'amount'],
      'none',
      false,
    )
    expect(wrapped.ok).toBe(true)
    if (wrapped.ok) {
      expect(wrapped.table?.rows).toEqual([
        ['A1', '12'],
        ['A2', '30'],
      ])
    }
  })

  it('supports JSON Lines and JSON embedded in surrounding text', () => {
    const lines = extractFieldsFromText(
      '{"id":"A1","amount":12}\n{"id":"A2","amount":30}',
      ['id', 'amount'],
      'none',
      false,
    )
    expect(lines.ok).toBe(true)
    if (lines.ok) {
      expect(lines.table?.rows).toEqual([
        ['A1', '12'],
        ['A2', '30'],
      ])
    }

    const embedded = extractFieldsFromText(
      '接口返回： [{"id":"A1","amount":12}] 完成',
      ['id', 'amount'],
      'none',
      false,
    )
    expect(embedded.ok).toBe(true)
    if (embedded.ok) {
      expect(embedded.table?.rows).toEqual([['A1', '12']])
    }
  })

  it('supports loose JS object literals without valid JSON quoting', () => {
    const text = "[{ id: 'A1', amount: 12 }, { id: 'A2', amount: 30 }]"
    const outcome = extractFieldsFromText(text, ['id', 'amount'], 'none', false)
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      expect(outcome.table).toEqual({
        headers: ['id', 'amount'],
        rows: [
          ['A1', '12'],
          ['A2', '30'],
        ],
      })
    }
  })

  it('supports non-JSON key-value text in blocks or inline pairs', () => {
    const blocks = extractFieldsFromText(
      'id: 1\nname: 张三\namount: 12\n\nid: 2\nname: 李四\namount: 30',
      ['id', 'name', 'amount'],
      'none',
      false,
    )
    expect(blocks.ok).toBe(true)
    if (blocks.ok) {
      expect(blocks.table?.rows).toEqual([
        ['1', '张三', '12'],
        ['2', '李四', '30'],
      ])
    }

    const inline = extractFieldsFromText(
      'id=1, name=张三, amount=12\nid=2, name=李四, amount=30',
      ['id', 'name', 'amount'],
      'none',
      false,
    )
    expect(inline.ok).toBe(true)
    if (inline.ok) {
      expect(inline.table?.rows).toEqual([
        ['1', '张三', '12'],
        ['2', '李四', '30'],
      ])
    }
  })

  it('reports format errors, empty sources and missing fields', () => {
    expect(extractFieldsFromText('plain text without fields', ['id'], 'none', false)).toMatchObject({
      ok: false,
      error: 'format',
    })
    expect(extractFieldsFromText('{}', ['id'], 'none', false)).toMatchObject({
      ok: false,
      error: 'empty',
    })
    expect(extractFieldsFromText('[]', ['id'], 'none', false)).toMatchObject({
      ok: false,
      error: 'empty',
    })
    expect(extractFieldsFromText('[{"name":"A"}]', ['id'], 'none', false)).toMatchObject({
      ok: false,
      error: 'missing',
      missing: ['id'],
    })
  })

  it('formats table as TSV/CSV and builds an XLSX container', () => {
    const table = {
      headers: ['id', 'remark'],
      rows: [
        ['A1', 'a,b'],
        ['A2', 'line1\n"line2"'],
      ],
    }
    expect(tableToTsv(table)).toBe('id\tremark\nA1\ta,b\nA2\tline1 "line2"')
    expect(tableToCsv(table)).toBe('id,remark\nA1,"a,b"\nA2,"line1\n""line2"""')

    const bytes = tableToXlsxBytes(table)
    expect(bytes[0]).toBe(0x50)
    expect(bytes[1]).toBe(0x4b)
    const text = new TextDecoder().decode(bytes)
    expect(text).toContain('[Content_Types].xml')
    expect(text).toContain('xl/worksheets/sheet1.xml')
    expect(text).toContain('A1')
    expect(text).toContain('a,b')
  })
})