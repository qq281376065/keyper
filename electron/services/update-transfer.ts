import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, readdir, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'

interface TransferOptions {
  sha512?: string
  headers?: Record<string, string>
  cancellationToken: {
    cancelled: boolean
    on(event: 'cancel', handler: () => void): void
    removeListener(event: 'cancel', handler: () => void): void
  }
  onProgress?: (progress: {
    transferred: number; total: number; percent: number; delta: number; bytesPerSecond: number; resumedFrom: number
  }) => void
}

type Request = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>
type Download = (url: URL, destination: string, options: TransferOptions) => Promise<string>

function artifactId(digest: string): string | null {
  if (/^[\da-f]{128}$/i.test(digest)) return digest.toLowerCase()
  if (!/^[a-zA-Z0-9+/]{86}==$/.test(digest)) return null
  const bytes = Buffer.from(digest, 'base64')
  return bytes.toString('base64') === digest ? bytes.toString('hex') : null
}

async function partialLength(file: string): Promise<number> {
  try {
    const stat = await lstat(file)
    if (!stat.isFile()) throw new Error('Invalid update cache')
    return stat.size
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0
    throw error
  }
}

async function verify(file: string, expected: string, signal: AbortSignal) {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk)
  return hash.digest('hex') === expected
}

/** 只接管有可信摘要和长度的整包传输。签名检查、差分更新与安装仍由更新器负责。 */
export async function transferPackage(
  url: URL, destination: string, options: TransferOptions, total: number, request: Request,
): Promise<string> {
  const digest = artifactId(options.sha512 ?? '')
  if (!digest || !Number.isSafeInteger(total) || total <= 0) throw new Error('Invalid update metadata')
  // electron-updater 在失败时会清空 pending。相邻目录保留同卷临时文件，校验后才移入 pending。
  const dir = path.join(path.dirname(destination), '..', 'keyper-transfer')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const name = digest + '.part'
  const file = path.join(dir, name)
  for (const entry of await readdir(dir)) {
    if (entry !== name && /^[a-f0-9]{128}\.part$/.test(entry)) await unlink(path.join(dir, entry)).catch(() => {})
  }

  const controller = new AbortController()
  const { signal } = controller
  const cancel = () => controller.abort()
  const token = options.cancellationToken
  token.on('cancel', cancel)
  let timer: NodeJS.Timeout | undefined
  const arm = () => {
    clearTimeout(timer)
    timer = setTimeout(cancel, 60_000)
  }
  try {
    if (token.cancelled) cancel()
    let offset = await partialLength(file)
    if (offset >= total) {
      if (offset === total && await verify(file, digest, signal)) {
        await rename(file, destination)
        return destination
      }
      await unlink(file)
      offset = 0
    }

    // 只允许一次从头回退。响应的起点和总大小必须与本地片段和发布清单一致。
    for (;;) {
      signal.throwIfAborted()
      const headers = { ...options.headers }
      if (offset) headers.Range = 'bytes=' + offset + '-'
      arm()
      const response = await request(url.href, { headers, signal })
      if (url.protocol === 'https:' && response.url.startsWith('http:')) throw new Error('Insecure update redirect')
      if (offset && (response.status === 416 || (response.status === 206 &&
          response.headers.get('content-range') !== 'bytes ' + offset + '-' + (total - 1) + '/' + total))) {
        await response.body?.cancel()
        await unlink(file)
        offset = 0
        continue
      }
      if (response.status === 200) offset = 0
      else if (response.status !== 206 || !offset) throw new Error('Update HTTP ' + response.status)
      if (!response.body) throw new Error('Empty update response')
      const length = response.headers.get('content-length')
      if (length && !response.headers.get('content-encoding') && Number(length) !== total - offset) {
        throw new Error('Invalid update length')
      }
      const reader = response.body.getReader()
      let transferred = offset
      let last = offset
      let timestamp = Date.now()
      const report = () => {
        const now = Date.now()
        const delta = transferred - last
        options.onProgress?.({
          transferred, total, percent: transferred * 100 / total, delta, resumedFrom: offset,
          bytesPerSecond: Math.round(delta * 1000 / Math.max(1, now - timestamp)),
        })
        timestamp = now
        last = transferred
      }
      report()
      async function* chunks() {
        while (true) {
          const { value, done } = await reader.read()
          if (done) return
          timer?.refresh()
          transferred += value.length
          if (transferred > total) throw new Error('Update exceeds declared size')
          yield value
          if (Date.now() - timestamp >= 250) report()
        }
      }
      await pipeline(chunks(), createWriteStream(file, { flags: offset ? 'a' : 'w', mode: 0o600 }), { signal })
      clearTimeout(timer)
      if (transferred !== total) throw new Error('Incomplete update')
      if (await verify(file, digest, signal)) {
        signal.throwIfAborted()
        await rename(file, destination)
        report()
        return destination
      }
      await unlink(file)
      if (!offset) throw Object.assign(new Error('Update SHA-512 mismatch'), { code: 'ERR_CHECKSUM_MISMATCH' })
      offset = 0
    }
  } finally {
    clearTimeout(timer)
    token.removeListener('cancel', cancel)
    cancel()
  }
}

/** 隔离 electron-updater 的内部适配点。没有可识别的执行器时沿用原下载器。 */
export async function withUpdateTransfer<T>(
  updater: object, sizes: ReadonlyMap<string, number>, request: Request, download: () => Promise<T>,
): Promise<T> {
  const executor = (updater as { httpExecutor?: { download: Download } }).httpExecutor
  if (!executor || typeof executor.download !== 'function' || !sizes.size) return download()
  const original = executor.download
  executor.download = function (url, destination, options) {
    const digest = options.sha512 ?? ''
    const size = sizes.get(digest)
    if (!size || !artifactId(digest) || !destination.toLowerCase().endsWith('.exe') ||
        !['http:', 'https:'].includes(url.protocol)) return original.call(this, url, destination, options)
    return transferPackage(url, destination, options, size, request)
  }
  try {
    return await download()
  } finally {
    executor.download = original
  }
}
