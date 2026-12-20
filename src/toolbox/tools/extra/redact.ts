import { isLosslessNumber, parse, stringify } from 'lossless-json'
export const rules = { phone: true, email: true, identity: true, bank: true }
export function redact(input: string, options: typeof rules, json: boolean, fields: string) {
  const selected = new Set(
    fields
      .split(/[,，\n]/)
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean),
  )
  function clean(value: string) {
    if (options.email)
      value = value.replace(
        /[\w.%+-]{1,64}@[\w.-]+\.[A-Za-z]{2,}/g,
        (email) => '***' + email.slice(email.indexOf('@')),
      )
    if (options.identity) value = value.replace(/(?<!\d)(\d{6})\d{8}(\d{3}[\dxX])(?!\d)/g, '$1********$2')
    if (options.phone)
      value = value.replace(/(?<!\d)(?:\+?86[ -]?)?(1[3-9]\d)[ -]?\d{4}[ -]?(\d{4})(?!\d)/g, '$1****$2')
    if (options.bank)
      value = value.replace(/(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g, (n) => {
        const digits = n.replace(/\D/g, '')
        return digits.slice(0, 4) + '*'.repeat(digits.length - 8) + digits.slice(-4)
      })
    return value
  }
  if (!json) return clean(input)
  if (!input.trim()) return ''
  function visit(value: unknown): unknown {
    if (typeof value === 'string') return clean(value)
    if (isLosslessNumber(value)) {
      const raw = value.toString(),
        masked = clean(raw)
      return masked === raw ? value : masked
    }
    if (Array.isArray(value)) return value.map(visit)
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, selected.has(k.toLowerCase()) ? '***' : visit(v)]),
      )
    }
    return value
  }
  return stringify(visit(parse(input)), null, 2) ?? ''
}
