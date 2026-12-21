import { classifyRedisCliCommand } from '@shared/cli-readonly'

export { classifyRedisCliCommand }

/**
 * CLI 命令是否只读（严格版）。
 *
 * 与主进程只读保护共用 shared/cli-readonly.ts 的分类器：
 * 容器命令只放行显式只读子命令，脚本/未知命令一律不算只读。
 */
export function isReadonlyCliCommand(command: string): boolean {
  return classifyRedisCliCommand(command).readOnly
}