import type { BulkOpOptions } from './types'

/** IPC 使用数组传输，任何 Redis 键名都仅作为字符串处理。 */
export function renameTargets(options: BulkOpOptions) {
  const targets = new Map<string, string>()
  if (options.action !== 'rename') return targets
  const pairs = options.renamePairs ?? Object.entries(options.renameMap ?? {})
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' ||
        typeof pair[1] !== 'string' || !pair[1] || targets.has(pair[0])) {
      throw new Error('Invalid rename target')
    }
    targets.set(pair[0], pair[1])
  }
  return targets
}
