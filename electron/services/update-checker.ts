import { t } from '@shared/i18n'
import type { UpdateCheckResult } from '../../shared/types'
import { checkForAutoUpdate, isAutoUpdateEnabled, getUpdateState } from './auto-update'
import { checkForUpdate } from './update-service'

/**
 * 统一版本检查入口（IPC 手动检查与启动后台自动检查共用）。
 *
 * 打包版优先走 electron-updater（能拿到完整 release notes、能下载安装）；
 * 开发态或更新源不可达时回退到 GitHub tags 兜底检查。
 *
 * 同一个检查进行中时复用同一个 Promise，避免启动自动检查与用户立刻点
 * 「检查更新」同时发出两次网络请求（尤其 electron-updater 并发检查会互相干扰）。
 * 失败原样抛出，由调用方决定展示错误还是静默忽略。
 */
let latest: UpdateCheckResult | null = null

export function lastUpdateCheck(): UpdateCheckResult | null {
  return latest
}

let inFlight: Promise<UpdateCheckResult> | null = null

export function runUpdateCheck(): Promise<UpdateCheckResult> {
  if (inFlight) return inFlight

  // 已绑定的安装包不能被另一轮检查悄悄替换。
  const { phase, version } = getUpdateState()
  if (latest && version === latest.latestVersion && ['downloading', 'downloaded', 'installing'].includes(phase)) {
    return Promise.resolve(latest)
  }
  const task = (async (): Promise<UpdateCheckResult> => {
    if (!isAutoUpdateEnabled()) return checkForUpdate()

    try {
      return await checkForAutoUpdate()
    } catch (error) {
      if (process.env.KEYPER_UPDATE_URL?.trim() || process.env.REDISDOCTER_UPDATE_URL?.trim()) throw error
      console.error('[updater] 自动更新检查失败，回退到版本页:', error)
      const fallback = await checkForUpdate()
      return {
        ...fallback,
        notice: t('updateService.autoUpdateUnavailable'),
        canAutoUpdate: false,
      }
    }
  })()

  inFlight = task
  /* 用 then 的双回调清理，避免 finally 派生出的 rejected Promise 触发 unhandledRejection */
  void task.then(
    (result) => {
      latest = result
      if (inFlight === task) inFlight = null
    },
    () => {
      if (inFlight === task) inFlight = null
    },
  )
  return task
}