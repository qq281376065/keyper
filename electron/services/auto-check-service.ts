import type { UpdateCheckResult } from '../../shared/types'
import { runUpdateCheck, lastUpdateCheck } from './update-checker'

/**
 * 启动后的后台自动版本检查。
 *
 * 设计目标：
 *   · 不阻塞主窗口创建与首屏渲染：延迟一小段时间再发请求；
 *   · 全程异步、永不向外抛错：断网 / 限流 / 更新源异常都静默忽略，只写一条 warn；
 *   · 结果缓存到内存：如果检查早于渲染层挂载完成，渲染层挂载后可通过
 *     autoResult() 取到；否则由 onAutoCheckResult 广播推给渲染层。
 *   · 启动检查后每 24 小时复查一次，失败退避，关闭设置后取消定时器。
 *
 * 额外提供 KEYPER_DISABLE_AUTO_CHECK=1 用于自动化测试 / 排障时关闭。
 */

const DEFAULT_DELAY_MS = 3200

type AutoCheckListener = (result: UpdateCheckResult) => void

let timer: NodeJS.Timeout | null = null
let enabled = false
let failures = 0
const DAY = 24 * 60 * 60 * 1000
let running = false
const listeners = new Set<AutoCheckListener>()

export function getAutoCheckResult(): UpdateCheckResult | null {
  return lastUpdateCheck()
}

/** 注册自动检查结果监听；返回取消函数（IPC 层启动时注册一次） */
export function onAutoCheckResult(listener: AutoCheckListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

async function runAutoCheck(): Promise<void> {
  if (running) return
  running = true

  try {
    const result = await runUpdateCheck()
    failures = 0
    if (!enabled) return
    for (const listener of listeners) {
      try {
        listener(result)
      } catch (error) {
        console.error('[updater] 自动检查结果推送失败:', error)
      }
    }
  } catch (error) {
    failures++
    /* 自动检查失败不打扰用户，也不影响手动检查；只记录到主进程日志 */
    console.warn('[updater] 启动自动检查更新失败（已忽略）:', error)
  } finally {
    running = false
    if (enabled) {
      const delay = failures ? Math.min(DAY, 15 * 60_000 * 2 ** Math.min(7, failures - 1)) : DAY
      scheduleAutoUpdateCheck(delay)
    }
  }
}

/** 安排一次启动后台自动检查（幂等：重复调用不会重复安排） */
export function scheduleAutoUpdateCheck(delayMs: number = DEFAULT_DELAY_MS): void {
  if (process.env.KEYPER_DISABLE_AUTO_CHECK === '1') return
  enabled = true
  if (timer || running) return
  /* 不在主进程事件循环上挂一个阻碍退出的计时器 */
  const wait = Math.max(0, delayMs)
  timer = setTimeout(() => {
    timer = null
    void runAutoCheck()
  }, wait)
  timer.unref?.()
}

/** 退出前取消尚未触发的定时器（正在进行的请求无需强杀，进程退出即结束） */
export function cancelScheduledAutoCheck(): void {
  /* 取消后允许再次安排（设置里关掉又打开时能恢复本次启动检查） */
  enabled = false
  failures = 0
  if (!timer) return
  clearTimeout(timer)
  timer = null
}