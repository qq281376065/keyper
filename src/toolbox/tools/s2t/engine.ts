import { S2T_RAW, EXTRA_T2S, TW2HK_PAIRS, HK2TW_PAIRS, TERM_MAP } from './data'

export type S2tDirection = 's2t' | 's2tw' | 's2hk' | 't2s' | 'tw2s' | 'hk2s'

export interface S2tOptions {
  terms: boolean
  quotes: boolean
  clean: boolean
  protect: string
}

const S2T: Record<string, string> = Object.create(null)
const T2S: Record<string, string> = Object.create(null)

for (let i = 0; i < S2T_RAW.length; i += 2) {
  const s = S2T_RAW.charAt(i)
  const ty = S2T_RAW.charAt(i + 1)
  if (s && ty) {
    S2T[s] = ty
    if (!T2S[ty]) T2S[ty] = s
  }
}
for (let i = 0; i < EXTRA_T2S.length; i += 2) {
  const ty = EXTRA_T2S.charAt(i)
  const s = EXTRA_T2S.charAt(i + 1)
  if (ty && s) T2S[ty] = s
}

const TERM_MAP_SORTED = TERM_MAP.slice().sort((a, b) => b[0].length - a[0].length)

export function isS2X(dir: S2tDirection): boolean {
  return dir === 's2t' || dir === 's2tw' || dir === 's2hk'
}

function escapeReg(s: string): string {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function charConvert(text: string, dir: 's2t' | 't2s'): string {
  const map = dir === 's2t' ? S2T : T2S
  let out = ''
  for (let i = 0; i < text.length; i++) {
    let ch = text.charAt(i)
    const u = text.charCodeAt(i)
    if (u >= 0xd800 && u <= 0xdbff && i + 1 < text.length) {
      const u2 = text.charCodeAt(i + 1)
      if (u2 >= 0xdc00 && u2 <= 0xdfff) {
        ch = text.substr(i, 2)
        i++
      }
    }
    out += map[ch] || ch
  }
  return out
}

export function diffCount(a: string, b: string): number {
  let n = 0
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i++) {
    if (a.charAt(i) !== b.charAt(i)) n++
  }
  return n
}

function applyPairs(text: string, pairs: string[][]): string {
  let out = text
  for (const pair of pairs) out = out.split(pair[0]).join(pair[1])
  return out
}

/** 主转换：保护词 → 术语 → 字形 → 清理空格 → 直角引号 → 还原保护词 */
export function convertS2t(
  text: string,
  dir: S2tDirection,
  cfg: S2tOptions,
): { text: string; changed: number } {
  let work = text
  const guards: string[] = []
  const pw = String(cfg.protect || '').trim()

  if (pw) {
    const words = pw.split(/[,，;；\s]+/).filter(Boolean)
    for (const word of words) {
      const token = `\u0001${guards.length}\u0001`
      work = work.replace(new RegExp(escapeReg(word), 'g'), token)
      guards.push(word)
    }
  }

  if (cfg.terms) {
    if (isS2X(dir)) {
      const col = dir === 's2hk' ? 2 : 1
      for (const term of TERM_MAP_SORTED) {
        work = work.split(term[0]).join(term[col])
      }
    } else {
      const col = dir === 'hk2s' ? 2 : 1
      for (const term of TERM_MAP_SORTED) {
        work = work.split(term[col]).join(term[0])
      }
    }
  }

  let res: string
  if (dir === 's2t' || dir === 's2tw') {
    res = charConvert(work, 's2t')
  } else if (dir === 's2hk') {
    res = applyPairs(charConvert(work, 's2t'), TW2HK_PAIRS)
  } else if (dir === 't2s' || dir === 'tw2s') {
    res = charConvert(work, 't2s')
  } else if (dir === 'hk2s') {
    res = charConvert(applyPairs(work, HK2TW_PAIRS), 't2s')
  } else {
    res = work
  }

  if (cfg.clean) {
    res = res
      .split('\n')
      .map((line) => line.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/, ''))
      .join('\n')
  }

  if (cfg.quotes) {
    res = res
      .replace(/[“”]/g, (m) => (m === '“' ? '「' : '」'))
      .replace(/[‘’]/g, (m) => (m === '‘' ? '『' : '』'))
  }

  for (let i = 0; i < guards.length; i++) {
    res = res.split(`\u0001${i}\u0001`).join(guards[i])
  }

  return { text: res, changed: diffCount(text, res) }
}