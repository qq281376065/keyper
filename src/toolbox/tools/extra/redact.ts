import { isLosslessNumber, parse, stringify } from 'lossless-json'

export const rules = { phone: true, email: true, identity: true, bank: true }
export type RedactRuleKey = keyof typeof rules

export type RedactConfig = typeof rules & {
  customEnabled?: boolean
  customPattern?: string
  customReplacement?: string
  customIgnoreCase?: boolean
}

export type RedactHitKey = RedactRuleKey | 'field' | 'custom'
export type RedactHits = Record<RedactHitKey, number>

export interface RedactResult {
  text: string
  hits: RedactHits
  total: number
}

export class RedactPatternError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RedactPatternError'
  }
}

function emptyHits(): RedactHits {
  return { phone: 0, email: 0, identity: 0, bank: 0, field: 0, custom: 0 }
}

function escapeForCount(pattern: RegExp): RegExp {
  return new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g')
}

export function redactWithStats(
  input: string,
  options: RedactConfig,
  json: boolean,
  fields: string,
): RedactResult {
  const hits = emptyHits()
  const selected = new Set(
    fields
      .split(/[,，\n]/)
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean),
  )

  let customRegex: RegExp | null = null
  const customPattern = options.customEnabled ? (options.customPattern ?? '') : ''
  if (customPattern !== '') {
    try {
      customRegex = new RegExp(customPattern, options.customIgnoreCase ? 'gi' : 'g')
    } catch (error) {
      throw new RedactPatternError(error instanceof Error ? error.message : String(error))
    }
  }
  const customReplacement = options.customReplacement ?? '***'

  function applyCounted(
    value: string,
    pattern: RegExp,
    key: RedactRuleKey | 'custom',
    replacer: (match: string, ...rest: unknown[]) => string,
  ): string {
    const re = escapeForCount(pattern)
    return value.replace(re, (match, ...rest) => {
      hits[key]++
      return replacer(match, ...rest)
    })
  }

  function clean(value: string): string {
    if (options.email) {
      value = applyCounted(
        value,
        /[\w.%+-]{1,64}@[\w.-]+\.[A-Za-z]{2,}/g,
        'email',
        (email) => '***' + email.slice(email.indexOf('@')),
      )
    }
    if (options.identity) {
      value = applyCounted(
        value,
        /(?<!\d)(\d{6})\d{8}(\d{3}[\dxX])(?!\d)/g,
        'identity',
        (_match, ...rest) => `${rest[0]}********${rest[1]}`,
      )
    }
    if (options.phone) {
      value = applyCounted(
        value,
        /(?<!\d)(?:\+?86[ -]?)?(1[3-9]\d)[ -]?\d{4}[ -]?(\d{4})(?!\d)/g,
        'phone',
        (match, ...rest) => {
          // 保留 +86 前缀（如有），仅遮罩中间四位
          const prefixMatch = /^(\+?86[ -]?)/.exec(match)
          return `${prefixMatch?.[1] ?? ''}${rest[0]}****${rest[1]}`
        },
      )
    }
    if (options.bank) {
      value = applyCounted(
        value,
        /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g,
        'bank',
        (n) => {
          const digits = n.replace(/\D/g, '')
          return digits.slice(0, 4) + '*'.repeat(digits.length - 8) + digits.slice(-4)
        },
      )
    }
    if (customRegex) {
      const re = escapeForCount(customRegex)
      const groupCount = new RegExp(re.source + '|').exec('')!.length - 1
      value = value.replace(re, (whole, ...args) => {
        hits.custom++
        const groups = args.slice(0, groupCount)
        return customReplacement.replace(/\$(\$|&|\d{1,2})/g, (token, code: string) => {
          if (code === '$') return '$'
          if (code === '&') return whole
          const index = Number(code)
          if (Number.isInteger(index) && index >= 1) {
            const groupValue = groups[index - 1]
            return groupValue === undefined ? '' : String(groupValue)
          }
          return token
        })
      })
    }
    return value
  }

  if (!json) {
    return { text: clean(input), hits, total: Object.values(hits).reduce((a, b) => a + b, 0) }
  }
  if (!input.trim()) {
    return { text: '', hits, total: 0 }
  }

  function visit(value: unknown): unknown {
    if (typeof value === 'string') return clean(value)
    if (isLosslessNumber(value)) {
      const raw = value.toString()
      const masked = clean(raw)
      return masked === raw ? value : masked
    }
    if (Array.isArray(value)) return value.map(visit)
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => {
          if (selected.has(k.toLowerCase())) {
            hits.field++
            return [k, '***']
          }
          return [k, visit(v)]
        }),
      )
    }
    return value
  }
  const text = stringify(visit(parse(input)), null, 2) ?? ''
  return { text, hits, total: Object.values(hits).reduce((a, b) => a + b, 0) }
}

export function redact(input: string, options: typeof rules | RedactConfig, json: boolean, fields: string) {
  return redactWithStats(input, options, json, fields).text
}