/*
 * 全局设置里「数值型上限/间隔」的统一档位与钳制规则。
 *
 * 主进程（settings-store / IPC）、渲染层（设置面板 / 组件）和 mock 共用同一份，
 * 避免各写一套 Math.min/Math.max 导致选项与落盘值漂移。
 */

export const SEARCH_RESULT_LIMIT_OPTIONS = [200, 500, 1000, 2000, 5000] as const
export const SEARCH_RESULT_LIMIT_DEFAULT = 1000
export const SEARCH_RESULT_LIMIT_MIN = 100
export const SEARCH_RESULT_LIMIT_MAX = 5000

export const VALUE_AUTO_REFRESH_OPTIONS = [3, 5, 10, 30] as const
export const VALUE_AUTO_REFRESH_DEFAULT = 5
export const VALUE_AUTO_REFRESH_MIN = 1
export const VALUE_AUTO_REFRESH_MAX = 300

/** 0 表示关闭连接探活（保留 15 秒作为默认值） */
export const PROBE_INTERVAL_OPTIONS = [0, 15, 30, 60, 120] as const
export const PROBE_INTERVAL_DEFAULT = 15
export const PROBE_INTERVAL_MIN = 0
export const PROBE_INTERVAL_MAX = 3600

export const SLOWLOG_WINDOW_OPTIONS = [100, 200, 500] as const
export const SLOWLOG_WINDOW_DEFAULT = 100
export const SLOWLOG_WINDOW_MIN = 10
export const SLOWLOG_WINDOW_MAX = 1000

function roundedOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function clampSearchResultLimit(value: unknown): number {
  return clamp(
    roundedOr(value, SEARCH_RESULT_LIMIT_DEFAULT),
    SEARCH_RESULT_LIMIT_MIN,
    SEARCH_RESULT_LIMIT_MAX,
  )
}

export function clampValueAutoRefreshSec(value: unknown): number {
  return clamp(
    roundedOr(value, VALUE_AUTO_REFRESH_DEFAULT),
    VALUE_AUTO_REFRESH_MIN,
    VALUE_AUTO_REFRESH_MAX,
  )
}

/** 注意 0 是合法值（关闭探活），不能走 `|| default` */
export function clampProbeIntervalSec(value: unknown): number {
  return clamp(
    roundedOr(value, PROBE_INTERVAL_DEFAULT),
    PROBE_INTERVAL_MIN,
    PROBE_INTERVAL_MAX,
  )
}

export function clampSlowlogWindow(value: unknown): number {
  return clamp(
    roundedOr(value, SLOWLOG_WINDOW_DEFAULT),
    SLOWLOG_WINDOW_MIN,
    SLOWLOG_WINDOW_MAX,
  )
}