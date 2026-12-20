/* ==========================================================================
 * MD5（RFC 1321）纯 TypeScript 实现：按 UTF-8 字节计算，返回 32 位小写十六进制。
 * 不引入外部依赖，满足工具箱本地、离线计算。
 * ========================================================================== */

export const MD5_MAX_BYTES = 2 * 1024 * 1024

const SHIFT = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
] as const

let md5K: Uint32Array | null = null

function getK(): Uint32Array {
  if (!md5K) {
    md5K = new Uint32Array(64)
    for (let k = 0; k < 64; k++) {
      md5K[k] = Math.floor(Math.abs(Math.sin(k + 1)) * 0x100000000) >>> 0
    }
  }
  return md5K
}

/** 对已编码的字节数组计算 MD5 */
export function md5Bytes(bytes: Uint8Array): string {
  const len = bytes.length
  const bitLenLo = (len << 3) >>> 0
  const bitLenHi = Math.floor(len / 0x20000000) >>> 0
  const paddedLen = (((len + 8) >>> 6) + 1) * 64
  const buf = new Uint8Array(paddedLen)
  buf.set(bytes)
  buf[len] = 0x80
  const dv = new DataView(buf.buffer)
  dv.setUint32(paddedLen - 8, bitLenLo, true)
  dv.setUint32(paddedLen - 4, bitLenHi, true)

  const K = getK()
  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476
  const M = new Uint32Array(16)

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getUint32(off + i * 4, true)
    let A = a0
    let B = b0
    let C = c0
    let D = d0
    for (let j = 0; j < 64; j++) {
      let F: number
      let g: number
      if (j < 16) {
        F = (B & C) | (~B & D)
        g = j
      } else if (j < 32) {
        F = (D & B) | (~D & C)
        g = (5 * j + 1) % 16
      } else if (j < 48) {
        F = B ^ C ^ D
        g = (3 * j + 5) % 16
      } else {
        F = C ^ (B | ~D)
        g = (7 * j) % 16
      }
      F = (F + A + K[j] + M[g]) >>> 0
      A = D
      D = C
      C = B
      const s = SHIFT[j]
      B = (B + ((F << s) | (F >>> (32 - s)))) >>> 0
    }
    a0 = (a0 + A) >>> 0
    b0 = (b0 + B) >>> 0
    c0 = (c0 + C) >>> 0
    d0 = (d0 + D) >>> 0
  }

  const wordHex = (w: number): string =>
    [w & 255, (w >>> 8) & 255, (w >>> 16) & 255, (w >>> 24) & 255]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')

  return wordHex(a0) + wordHex(b0) + wordHex(c0) + wordHex(d0)
}

/** 对文本按 UTF-8 编码后计算 MD5，返回小写十六进制摘要 */
export function md5Utf8(text: string): string {
  return md5Bytes(new TextEncoder().encode(text))
}

/** 将 32 位连续摘要按 4 × 8 分组展示 */
export function groupMd5(hash: string): string[] {
  return hash.match(/.{1,8}/g) ?? []
}