export const PW_CHARS = {
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lower: 'abcdefghijklmnopqrstuvwxyz',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.<>?/~',
}

const SIMILAR = 'il1ILO0o'

/** 默认排除的 10 个符号：6 个括号 + = ; : / */
export const PW_DEFAULT_EXCLUDED = ['(', ')', '[', ']', '{', '}', '=', ';', ':', '/']

export const PW_EX_CHARS = [
  '!', '@', '#', '$', '%', '^', '&', '*', '-', '_', '=', '+',
  '(', ')', '[', ']', '{', '}', ';', ':', '<', '>', ',', '.', '/', '?', '~',
]

export interface PasswordOptions {
  length: number
  upper: boolean
  lower: boolean
  digits: boolean
  symbols: boolean
  excludeSimilar: boolean
  requireEach: boolean
  mode: 'exclude' | 'include'
  pickedChars: string[]
}

export type PasswordResult =
  | { error: 'noType' | 'onlyCleared' }
  | { password: string; length: number; poolSize: number }

export interface PasswordPreset {
  id: string
  labelKey:
    | 'toolbox.pwPresetPin'
    | 'toolbox.pwPresetSimple'
    | 'toolbox.pwPresetStandard'
    | 'toolbox.pwPresetReadable'
    | 'toolbox.pwPresetStrong'
    | 'toolbox.pwPresetNosym'
    | 'toolbox.pwPresetMax'
  len: number
  upper: boolean
  lower: boolean
  digits: boolean
  symbols: boolean
  similar: boolean
  each: boolean
}

export const PW_PRESETS: PasswordPreset[] = [
  { id: 'pin', labelKey: 'toolbox.pwPresetPin', len: 6, upper: false, lower: false, digits: true, symbols: false, similar: false, each: false },
  { id: 'simple', labelKey: 'toolbox.pwPresetSimple', len: 8, upper: false, lower: true, digits: true, symbols: false, similar: true, each: false },
  { id: 'standard', labelKey: 'toolbox.pwPresetStandard', len: 12, upper: true, lower: true, digits: true, symbols: true, similar: true, each: true },
  { id: 'readable', labelKey: 'toolbox.pwPresetReadable', len: 16, upper: true, lower: true, digits: true, symbols: true, similar: false, each: true },
  { id: 'strong', labelKey: 'toolbox.pwPresetStrong', len: 16, upper: true, lower: true, digits: true, symbols: true, similar: true, each: true },
  { id: 'nosym', labelKey: 'toolbox.pwPresetNosym', len: 20, upper: true, lower: true, digits: true, symbols: false, similar: true, each: true },
  { id: 'max', labelKey: 'toolbox.pwPresetMax', len: 24, upper: true, lower: true, digits: true, symbols: true, similar: true, each: true },
]

function buildExcluded(opts: PasswordOptions): Record<string, 1> {
  const excluded: Record<string, 1> = {}
  if (opts.excludeSimilar) {
    for (const ch of SIMILAR) excluded[ch] = 1
  }
  if (opts.mode === 'exclude') {
    for (const ch of opts.pickedChars) excluded[ch] = 1
  }
  return excluded
}

function cleanChars(s: string, excluded: Record<string, 1>): string {
  let out = ''
  for (const ch of s) if (!excluded[ch]) out += ch
  return out
}

function pickedOnly(opts: PasswordOptions, excluded: Record<string, 1>): string {
  const seen: Record<string, 1> = {}
  let only = ''
  for (const ch of opts.pickedChars.join('')) {
    if (!seen[ch] && !excluded[ch]) {
      seen[ch] = 1
      only += ch
    }
  }
  return only
}

function secureRandomInt(max: number): number {
  if (max <= 0) throw new Error('max must be > 0')
  const limit = Math.floor(4294967296 / max) * max
  const buffer = new Uint32Array(1)
  let value: number
  do {
    crypto.getRandomValues(buffer)
    value = buffer[0]
  } while (value >= limit)
  return value % max
}

function pickFrom(chars: string): string {
  return chars[secureRandomInt(chars.length)]
}

function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1)
    const tmp = arr[i]
    arr[i] = arr[j]
    arr[j] = tmp
  }
  return arr
}

export function generatePassword(opts: PasswordOptions): PasswordResult {
  const excluded = buildExcluded(opts)
  const hasOnly = opts.mode === 'include' && opts.pickedChars.length > 0
  const only = hasOnly ? pickedOnly(opts, excluded) : ''
  if (hasOnly && opts.symbols && !only.length) return { error: 'onlyCleared' }

  const sets: string[] = []
  if (opts.upper) sets.push(cleanChars(PW_CHARS.upper, excluded))
  if (opts.lower) sets.push(cleanChars(PW_CHARS.lower, excluded))
  if (opts.digits) sets.push(cleanChars(PW_CHARS.digits, excluded))
  if (opts.symbols) sets.push(hasOnly ? only : cleanChars(PW_CHARS.symbols, excluded))

  const valid = sets.filter((s) => s.length > 0)
  if (!valid.length) return { error: 'noType' }

  const poolSeen: Record<string, 1> = {}
  let pool = ''
  for (const seg of valid) {
    for (const ch of seg) {
      if (!poolSeen[ch]) {
        poolSeen[ch] = 1
        pool += ch
      }
    }
  }

  let len = Math.max(1, Math.floor(opts.length) || 1)
  if (opts.requireEach && valid.length > len) len = valid.length

  const chars: string[] = []
  if (opts.requireEach) {
    for (const set of valid) chars.push(pickFrom(set))
  }
  while (chars.length < len) chars.push(pickFrom(pool))
  shuffle(chars)

  return { password: chars.join(''), length: chars.length, poolSize: pool.length }
}

export interface PoolBreakdown {
  upper: number
  lower: number
  digits: number
  symbols: number
  customSymbols: boolean
}

export function poolBreakdown(opts: PasswordOptions): PoolBreakdown {
  const excluded = buildExcluded(opts)
  const hasOnly = opts.mode === 'include' && opts.pickedChars.length > 0
  const only = hasOnly ? pickedOnly(opts, excluded) : ''
  return {
    upper: opts.upper ? cleanChars(PW_CHARS.upper, excluded).length : 0,
    lower: opts.lower ? cleanChars(PW_CHARS.lower, excluded).length : 0,
    digits: opts.digits ? cleanChars(PW_CHARS.digits, excluded).length : 0,
    symbols: opts.symbols ? (hasOnly ? only.length : cleanChars(PW_CHARS.symbols, excluded).length) : 0,
    customSymbols: hasOnly && !!opts.symbols,
  }
}

export function entropyOf(length: number, poolSize: number): number {
  if (!poolSize || poolSize < 2) return 0
  return length * Math.log2(poolSize)
}

export function strengthOf(entropy: number): 0 | 1 | 2 | 3 {
  if (entropy < 40) return 0
  if (entropy < 60) return 1
  if (entropy < 90) return 2
  return 3
}

export type CrackKind =
  | 'universe'
  | 'instant'
  | 'sec'
  | 'min'
  | 'hour'
  | 'day'
  | 'year'
  | 'wan'
  | 'yi'
  | 'wanyi'

export function crackTimeInfo(entropy: number): { kind: CrackKind; n?: string } {
  const YEAR = 31557600
  const secs = Math.pow(2, entropy - 1) / 1e10
  if (!isFinite(secs) || secs >= YEAR * 1e16) return { kind: 'universe' }
  if (secs < 1) return { kind: 'instant' }
  if (secs < 60) return { kind: 'sec', n: secs.toFixed(0) }
  if (secs < 3600) return { kind: 'min', n: (secs / 60).toFixed(0) }
  if (secs < 86400) return { kind: 'hour', n: (secs / 3600).toFixed(0) }
  if (secs < YEAR) return { kind: 'day', n: (secs / 86400).toFixed(0) }
  const y = secs / YEAR
  if (y < 1e4) return { kind: 'year', n: y.toFixed(0) }
  if (y < 1e8) return { kind: 'wan', n: (y / 1e4).toFixed(0) }
  if (y < 1e12) return { kind: 'yi', n: (y / 1e8).toFixed(0) }
  return { kind: 'wanyi', n: (y / 1e12).toFixed(0) }
}

export type BigKind = 'num' | 'wan' | 'yi' | 'wanyi' | 'pow' | 'inf'

export function formatBigParts(n: number): { kind: BigKind; n?: string | number; e?: number } {
  if (!isFinite(n)) return { kind: 'inf' }
  if (n < 1e4) return { kind: 'num', n: Math.round(n).toString() }
  if (n < 1e8) return { kind: 'wan', n: (n / 1e4).toFixed(1) }
  if (n < 1e12) return { kind: 'yi', n: (n / 1e8).toFixed(1) }
  if (n < 1e16) return { kind: 'wanyi', n: (n / 1e12).toFixed(1) }
  const exp = Math.floor(Math.log10(n))
  return { kind: 'pow', n: (n / Math.pow(10, exp)).toFixed(1), e: exp }
}

const SUP_DIGITS: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
}

export function toSuperscript(value: number | string): string {
  return String(value)
    .split('')
    .map((ch) => SUP_DIGITS[ch] || ch)
    .join('')
}

export function sameCharSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  return a.slice().sort().join('') === b.slice().sort().join('')
}