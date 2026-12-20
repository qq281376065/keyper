/* ==========================================================================
 * MD5（RFC 1321）纯 TypeScript 实现：按字节计算，返回 32 位小写十六进制。
 * 同时支持一次性字节数组与增量/分片（文件流）计算，不引入外部依赖。
 * ========================================================================== */

export const MD5_MAX_BYTES = 2 * 1024 * 1024
/** 文件模式可处理的最大体积（避免浏览器内存与主线程压力过大） */
export const MD5_MAX_FILE_BYTES = 512 * 1024 * 1024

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

interface Md5State {
  a: number
  b: number
  c: number
  d: number
}

function compress(state: Md5State, bytes: Uint8Array, offset: number): void {
  const K = getK()
  const dv = new DataView(bytes.buffer, bytes.byteOffset + offset, 64)
  const M = new Uint32Array(16)
  for (let i = 0; i < 16; i++) M[i] = dv.getUint32(i * 4, true)
  let A = state.a
  let B = state.b
  let C = state.c
  let D = state.d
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
  state.a = (state.a + A) >>> 0
  state.b = (state.b + B) >>> 0
  state.c = (state.c + C) >>> 0
  state.d = (state.d + D) >>> 0
}

function wordHex(w: number): string {
  return [w & 255, (w >>> 8) & 255, (w >>> 16) & 255, (w >>> 24) & 255]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function stateHex(state: Md5State): string {
  return wordHex(state.a) + wordHex(state.b) + wordHex(state.c) + wordHex(state.d)
}

export interface Md5Hasher {
  update: (chunk: Uint8Array) => void
  digest: () => string
}

/** 创建可增量更新的 MD5 计算器 */
export function createMd5(): Md5Hasher {
  const state: Md5State = { a: 0x67452301, b: 0xefcdab89, c: 0x98badcfe, d: 0x10325476 }
  const tail = new Uint8Array(64)
  let tailLen = 0
  let totalBytes = 0
  let finished = false

  const update = (chunk: Uint8Array) => {
    if (finished) throw new Error('MD5 hasher already finalized')
    if (!chunk.length) return
    totalBytes += chunk.length
    let pos = 0
    if (tailLen > 0) {
      const take = Math.min(64 - tailLen, chunk.length)
      tail.set(chunk.subarray(0, take), tailLen)
      tailLen += take
      pos += take
      if (tailLen === 64) {
        compress(state, tail, 0)
        tailLen = 0
      }
    }
    while (pos + 64 <= chunk.length) {
      compress(state, chunk, pos)
      pos += 64
    }
    if (pos < chunk.length) {
      tail.set(chunk.subarray(pos), 0)
      tailLen = chunk.length - pos
    }
  }

  const digest = (): string => {
    finished = true
    const finalLen = tailLen < 56 ? 64 : 128
    const final = new Uint8Array(finalLen)
    final.set(tail.subarray(0, tailLen))
    final[tailLen] = 0x80
    const dv = new DataView(final.buffer)
    const bitsLo = (totalBytes * 8) % 0x100000000 >>> 0
    const bitsHi = Math.floor(totalBytes / 0x20000000) >>> 0
    dv.setUint32(finalLen - 8, bitsLo, true)
    dv.setUint32(finalLen - 4, bitsHi, true)
    const copy: Md5State = { ...state }
    for (let off = 0; off < finalLen; off += 64) compress(copy, final, off)
    return stateHex(copy)
  }

  return { update, digest }
}

/** 对已编码的字节数组计算 MD5 */
export function md5Bytes(bytes: Uint8Array): string {
  const hasher = createMd5()
  hasher.update(bytes)
  return hasher.digest()
}

/** 对文本按 UTF-8 编码后计算 MD5，返回小写十六进制摘要 */
export function md5Utf8(text: string): string {
  return md5Bytes(new TextEncoder().encode(text))
}

/** 将 32 位连续摘要按 4 × 8 分组展示 */
export function groupMd5(hash: string): string[] {
  return hash.match(/.{1,8}/g) ?? []
}

/** 规范化用户输入的期望哈希：忽略空白和连字符，必须为 32 位十六进制 */
export function normalizeMd5(input: string): string | null {
  const compact = input.replace(/[\s-]/g, '').toLowerCase()
  return /^[0-9a-f]{32}$/.test(compact) ? compact : null
}

export interface Md5FileOptions {
  onProgress?: (loaded: number, total: number) => void
  signal?: AbortSignal
  /** 每处理约多少字节让出一次主线程（默认 4 MB） */
  yieldEvery?: number
}

function abortError(): Error {
  const error = new Error('Aborted')
  error.name = 'AbortError'
  return error
}

/** 分片读取文件并计算 MD5；支持进度回调与取消 */
export async function md5File(file: Blob, options: Md5FileOptions = {}): Promise<string> {
  const { onProgress, signal, yieldEvery = 4 * 1024 * 1024 } = options
  const hasher = createMd5()
  const total = file.size
  if (signal?.aborted) throw abortError()

  if (typeof file.stream === 'function') {
    const reader = file.stream().getReader()
    let loaded = 0
    let sinceYield = 0
    try {
      for (;;) {
        if (signal?.aborted) throw abortError()
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          hasher.update(value)
          loaded += value.byteLength
          sinceYield += value.byteLength
          onProgress?.(loaded, total)
          if (sinceYield >= yieldEvery) {
            sinceYield = 0
            await new Promise<void>((resolve) => setTimeout(resolve, 0))
          }
        }
      }
    } catch (error) {
      try {
        await reader.cancel()
      } catch {
        /* ignore cancel failure */
      }
      throw error
    }
    onProgress?.(total, total)
    return hasher.digest()
  }

  const buffer = new Uint8Array(await file.arrayBuffer())
  if (signal?.aborted) throw abortError()
  const step = 1024 * 1024
  for (let off = 0; off < buffer.length; off += step) {
    if (signal?.aborted) throw abortError()
    hasher.update(buffer.subarray(off, Math.min(buffer.length, off + step)))
    onProgress?.(Math.min(buffer.length, off + step), total)
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  if (!buffer.length) onProgress?.(0, total)
  return hasher.digest()
}

/** 人类可读的文件体积 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes
  let unit = -1
  do {
    value /= 1024
    unit++
  } while (value >= 1024 && unit < units.length - 1)
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[unit]}`
}