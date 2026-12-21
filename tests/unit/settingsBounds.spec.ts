import { describe, expect, it } from 'vitest'
import {
  clampProbeIntervalSec,
  clampSearchResultLimit,
  clampSlowlogWindow,
  clampValueAutoRefreshSec,
  PROBE_INTERVAL_DEFAULT,
  SEARCH_RESULT_LIMIT_DEFAULT,
  SLOWLOG_WINDOW_DEFAULT,
  VALUE_AUTO_REFRESH_DEFAULT,
} from '../../shared/settings-bounds'

describe('settings-bounds', () => {
  it('returns defaults for invalid or missing values', () => {
    expect(clampSearchResultLimit(undefined)).toBe(SEARCH_RESULT_LIMIT_DEFAULT)
    expect(clampSearchResultLimit(Number.NaN)).toBe(SEARCH_RESULT_LIMIT_DEFAULT)
    expect(clampValueAutoRefreshSec(undefined)).toBe(VALUE_AUTO_REFRESH_DEFAULT)
    expect(clampProbeIntervalSec(undefined)).toBe(PROBE_INTERVAL_DEFAULT)
    expect(clampSlowlogWindow(undefined)).toBe(SLOWLOG_WINDOW_DEFAULT)
  })

  it('clamps search result limit to 100..5000 and rounds fractions', () => {
    expect(clampSearchResultLimit(1)).toBe(100)
    expect(clampSearchResultLimit(99999)).toBe(5000)
    expect(clampSearchResultLimit(1999.6)).toBe(2000)
    expect(clampSearchResultLimit(5000)).toBe(5000)
  })

  it('clamps value auto-refresh interval to 1..300 seconds', () => {
    expect(clampValueAutoRefreshSec(0)).toBe(1)
    expect(clampValueAutoRefreshSec(999)).toBe(300)
    expect(clampValueAutoRefreshSec(10)).toBe(10)
  })

  it('keeps 0 (off) as a valid probe interval and clamps other values', () => {
    expect(clampProbeIntervalSec(0)).toBe(0)
    expect(clampProbeIntervalSec(-5)).toBe(0)
    expect(clampProbeIntervalSec(99999)).toBe(3600)
    expect(clampProbeIntervalSec(30)).toBe(30)
  })

  it('clamps slow log window to 10..1000 entries', () => {
    expect(clampSlowlogWindow(0)).toBe(10)
    expect(clampSlowlogWindow(99999)).toBe(1000)
    expect(clampSlowlogWindow(500)).toBe(500)
  })
})