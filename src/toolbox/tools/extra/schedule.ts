import { Cron } from 'croner'
import cronstrue from 'cronstrue'
import 'cronstrue/locales/zh_CN'
import 'cronstrue/locales/zh_TW'

export function schedule(expression: string, locale: string, from: Date) {
  const pattern = expression.trim().replace(/\s+/g, ' ')
  if (
    pattern.length > 200 ||
    ![5, 6].includes(pattern.split(' ').length) ||
    !/^[a-zA-Z0-9 *,/-]+$/.test(pattern)
  )
    return null
  try {
    const timer = new Cron(pattern, { paused: true, legacyMode: true })
    const dates = timer.nextRuns(10, from)
    if (!dates.length) return null
    const description = cronstrue.toString(pattern, {
      locale: locale.replace('-', '_'),
      use24HourTimeFormat: true,
    })
    return { description, dates }
  } catch {
    return null
  }
}
