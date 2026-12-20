import { parse as readJson, parseNumberAndBigInt, stringify as writeJson } from 'lossless-json'
import { parseAllDocuments, parseDocument, stringify as writeYaml } from 'yaml'

export type MultiDocMode = 'merge' | 'first' | 'all'

export interface ConvertOptions {
  /** YAML → JSON 时遇到多文档的处理方式，默认 merge（合并为数组） */
  multiDoc?: MultiDocMode
}

export class ToolFormatError extends Error {
  line: number | null
  col: number | null
  lineText: string
  docIndex: number | null
  constructor(
    message: string,
    details: { line?: number | null; col?: number | null; lineText?: string; docIndex?: number | null } = {},
  ) {
    super(message)
    this.name = 'ToolFormatError'
    this.line = details.line ?? null
    this.col = details.col ?? null
    this.lineText = details.lineText ?? ''
    this.docIndex = details.docIndex ?? null
  }
}

export interface ConvertResult {
  text: string
  docCount: number
  outputKind: 'json' | 'yaml'
  /** YAML→JSON「全部文档」时保留每篇 JSON 文档，便于联动到 JSON 查看器 */
  jsonDocs?: string[]
}

export function lineColFromOffset(text: string, offset: number): { line: number; col: number; lineText: string } {
  const safe = Math.max(0, Math.min(text.length, offset))
  const before = text.slice(0, safe)
  const line = before.split(/\r?\n/).length
  const lineStart = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r')) + 1
  const lineEndRaw = text.slice(lineStart).search(/\r?\n/)
  const lineEnd = lineEndRaw === -1 ? text.length : lineStart + lineEndRaw
  const col = safe - lineStart + 1
  return { line, col, lineText: text.slice(lineStart, lineEnd) }
}

function lineTextAt(text: string, line: number | null | undefined): string {
  if (!line || line < 1) return ''
  return text.split(/\r?\n/)[line - 1] ?? ''
}

function jsonStringify(data: unknown, indent: number): string {
  return (
    writeJson(
      data,
      (_, value) => {
        if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('NaN / Infinity → JSON')
        return value
      },
      indent,
    ) ?? ''
  )
}

function fromJson(text: string, indent: number): ConvertResult {
  let data: unknown
  try {
    data = readJson(text, null, parseNumberAndBigInt)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const match = /position (\d+)/.exec(message)
    if (match) {
      const pos = lineColFromOffset(text, Number(match[1]))
      throw new ToolFormatError(message, pos)
    }
    throw new ToolFormatError(message)
  }
  return { text: writeYaml(data, { indent, lineWidth: 0 }), docCount: 1, outputKind: 'yaml' }
}

function fromYamlText(text: string, indent: number, options: ConvertOptions): ConvertResult {
  const docs = parseAllDocuments(text, { intAsBigInt: true, strict: true })
  const parsed: unknown[] = []
  let firstError: unknown = null
  let firstLinePos: { line?: number; col?: number } | null = null
  let firstDocIndex: number | null = null

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i]
    const issue = doc.errors[0] ?? doc.warnings[0]
    if (issue) {
      if (!firstError) {
        firstError = issue
        firstLinePos = issue.linePos?.[0] ?? null
        firstDocIndex = docs.slice(0, i).filter((d) => d.contents !== null && d.contents !== undefined).length
      }
      continue
    }
    if (doc.contents === null || doc.contents === undefined) continue
    parsed.push(doc.toJS({ maxAliasCount: 20 }))
  }

  const nonEmptyDocCount = docs.filter((d) => d.contents !== null && d.contents !== undefined).length
  if (firstError) {
    const message = firstError instanceof Error ? firstError.message : String(firstError)
    const line = firstLinePos?.line ?? null
    const col = firstLinePos?.col ?? null
    throw new ToolFormatError(message, {
      line,
      col,
      lineText: lineTextAt(text, line),
      docIndex: nonEmptyDocCount > 1 ? firstDocIndex : null,
    })
  }
  if (!parsed.length) return { text: '', docCount: 0, outputKind: 'json' }
  if (parsed.length === 1) {
    return { text: jsonStringify(parsed[0], indent), docCount: 1, outputKind: 'json' }
  }
  const mode = options.multiDoc ?? 'merge'
  if (mode === 'first') {
    return { text: jsonStringify(parsed[0], indent), docCount: parsed.length, outputKind: 'json' }
  }
  if (mode === 'all') {
    const jsonDocs = parsed.map((item) => jsonStringify(item, indent))
    return {
      text: jsonDocs.join('\n---\n'),
      docCount: parsed.length,
      outputKind: 'json',
      jsonDocs,
    }
  }
  return { text: jsonStringify(parsed, indent), docCount: parsed.length, outputKind: 'json' }
}

/** 转换并返回文档数量等元信息；错误会抛出带行列信息的 ToolFormatError */
export function convertFormatDetailed(
  text: string,
  fromYaml: boolean,
  indent: number,
  options: ConvertOptions = {},
): ConvertResult {
  if (!text.trim()) return { text: '', docCount: 0, outputKind: fromYaml ? 'json' : 'yaml' }
  if (!fromYaml) return fromJson(text, indent)
  return fromYamlText(text, indent, options)
}

export function convertFormat(
  text: string,
  fromYaml: boolean,
  indent: number,
  options: ConvertOptions = {},
): string {
  return convertFormatDetailed(text, fromYaml, indent, options).text
}

/** 供旧调用方或简单校验使用的单文档解析（保留兼容导出） */
export function validateYaml(text: string) {
  const doc = parseDocument(text, { intAsBigInt: true, strict: true })
  if (doc.errors.length) throw doc.errors[0]
  if (doc.warnings.length) throw doc.warnings[0]
  return doc.toJS({ maxAliasCount: 20 })
}