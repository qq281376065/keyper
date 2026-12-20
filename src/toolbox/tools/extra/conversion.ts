import { parse as readJson, parseNumberAndBigInt, stringify as writeJson } from 'lossless-json'
import { parseDocument, stringify as writeYaml } from 'yaml'

export function convertFormat(text: string, fromYaml: boolean, indent: number) {
  if (!text.trim()) return ''
  if (!fromYaml) {
    const data = readJson(text, null, parseNumberAndBigInt)
    return writeYaml(data, { indent, lineWidth: 0 })
  }
  const doc = parseDocument(text, { intAsBigInt: true, strict: true })
  if (doc.errors.length) throw doc.errors[0]
  if (doc.warnings.length) throw doc.warnings[0]
  const data = doc.toJS({ maxAliasCount: 20 })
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
