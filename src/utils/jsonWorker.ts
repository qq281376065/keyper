import { processJson, type JsonJob, type JsonReply } from './jsonWork'

/** 每次只处理一个大任务。取消、超时、错误和完成都立即释放 Worker 及其输入。 */
export function runJsonWorker(job: JsonJob, signal?: AbortSignal): Promise<JsonReply | null> {
  if (signal?.aborted) return Promise.resolve(null)
  if (typeof Worker === 'undefined') return Promise.resolve(processJson(job))
  return new Promise((resolve) => {
    let worker: Worker
    let timeout: ReturnType<typeof setTimeout>
    const abort = () => finish(null)
    function finish(reply: JsonReply | null) {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
      worker?.terminate()
      resolve(reply)
    }
    try {
      worker = new Worker(new URL('./json.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (event: MessageEvent<JsonReply>) => finish(event.data)
      worker.onerror = (event) => finish({ action: 'error', message: event.message })
      worker.onmessageerror = () => finish({ action: 'error', message: 'DataCloneError' })
      signal?.addEventListener('abort', abort, { once: true })
      timeout = setTimeout(() => finish({ action: 'error', message: 'Timeout' }), job.action === 'search' ? 8000 : 60000)
      worker.postMessage(job)
    } catch (error) {
      finish({ action: 'error', message: String(error) })
    }
  })
}
