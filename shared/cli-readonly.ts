import { REDIS_COMMANDS } from './redis-commands'

/**
 * Redis CLI 只读保护分类器（主进程 IPC、渲染层与 Mock 共用）。
 *
 * 保护开启后只放行「明确只读」命令：
 *   · 脚本 / 函数调用（EVAL / EVALSHA / EVAL_RO / EVALSHA_RO / FCALL / FCALL_RO）一律拒绝；
 *   · 容器命令（CLIENT / CONFIG / COMMAND / CLUSTER 等）必须命中显式只读子命令白名单，
 *     裸命令与未知子命令一律拒绝，避免 CLIENT KILL、CONFIG SET 之类被容器头放行；
 *   · 普通命令只认目录里明确标为 readonly 的项，未知命令拒绝；
 *   · 空命令保持 true（无任何副作用，不误伤空回车）。
 */

export type CliBlockReason = 'write' | 'script' | 'unknown'

export interface CliReadonlyVerdict {
  readOnly: boolean
  reason?: CliBlockReason
  /** 归一化的大写命令头（用于错误提示），空命令为空串 */
  head: string
  /** 归一化的大写命令（含子命令），空命令为空串 */
  command: string
}

/** 与主进程 parseCommandLine 同语义的轻量切分 */
export function parseCliArgs(input: string): string[] {
  const args: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let started = false

  for (const char of input.trim()) {
    if (quote) {
      if (char === quote) quote = null
      else current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char as '"' | "'"
      started = true
      continue
    }
    if (/\s/.test(char)) {
      if (started || current.length) {
        args.push(current)
        current = ''
        started = false
      }
      continue
    }
    current += char
  }
  if (started || current.length) args.push(current)
  return args
}

/** 脚本执行 / 函数调用：保护开启时一律拒绝（包括 *_RO 变体） */
const SCRIPT_HEADS = new Set([
  'EVAL',
  'EVALSHA',
  'EVAL_RO',
  'EVALSHA_RO',
  'FCALL',
  'FCALL_RO',
])

const READONLY_BY_NAME = new Map(REDIS_COMMANDS.map((item) => [item.name, item.readonly]))

/** 目录中带子命令的容器命令头（裸项不带空格） */
const CONTAINER_HEADS = new Set(
  REDIS_COMMANDS.filter((item) => item.name.includes(' ')).map((item) => item.name.split(' ')[0]!),
)

/**
 * 容器命令的显式只读子命令白名单。
 * 只收不会改服务端状态、不会触发阻塞/驱逐/getdel 的查询类子命令；
 * 未知子命令一律拒绝（保守优先）。
 */
const READONLY_SUBCOMMANDS = new Set([
  'ACL CAT',
  'ACL DRYRUN',
  'ACL GETUSER',
  'ACL LIST',
  'ACL LOG',
  'ACL USERS',
  'ACL WHOAMI',
  'CLIENT GETNAME',
  'CLIENT ID',
  'CLIENT INFO',
  'CLIENT LIST',
  'CLIENT TRACKINGINFO',
  'CLUSTER COUNT-FAILURE-REPORTS',
  'CLUSTER COUNTKEYSINSLOT',
  'CLUSTER GETKEYSINSLOT',
  'CLUSTER INFO',
  'CLUSTER KEYSLOT',
  'CLUSTER LINKS',
  'CLUSTER MYID',
  'CLUSTER NODES',
  'CLUSTER SHARDS',
  'CLUSTER SLOTS',
  'COMMAND COUNT',
  'COMMAND DOCS',
  'COMMAND GETKEYS',
  'COMMAND GETKEYSANDFLAGS',
  'COMMAND INFO',
  'COMMAND LIST',
  'CONFIG GET',
  'CONFIG HELP',
  'FUNCTION HELP',
  'FUNCTION LIST',
  'FUNCTION STATS',
  'LATENCY DOCTOR',
  'LATENCY GRAPH',
  'LATENCY HISTOGRAM',
  'LATENCY HISTORY',
  'LATENCY LATEST',
  'MEMORY DOCTOR',
  'MEMORY HELP',
  'MEMORY MALLOC-STATS',
  'MEMORY STATS',
  'MEMORY USAGE',
  'MODULE LIST',
  'OBJECT ENCODING',
  'OBJECT FREQ',
  'OBJECT HELP',
  'OBJECT IDLETIME',
  'OBJECT REFCOUNT',
  'PUBSUB CHANNELS',
  'PUBSUB NUMPAT',
  'PUBSUB NUMSUB',
  'PUBSUB SHARDCHANNELS',
  'PUBSUB SHARDNUMSUB',
  'SLOWLOG GET',
  'SLOWLOG HELP',
  'SLOWLOG LEN',
  'XINFO CONSUMERS',
  'XINFO GROUPS',
  'XINFO HELP',
  'XINFO STREAM',
])

/** 返回完整分类结果（含拒绝原因与归一化命令名） */
export function classifyRedisCliCommand(raw: string): CliReadonlyVerdict {
  const args = parseCliArgs(raw ?? '')
  const head = (args[0] ?? '').toUpperCase()
  if (!head) return { readOnly: true, head: '', command: '' }

  if (SCRIPT_HEADS.has(head)) {
    return { readOnly: false, reason: 'script', head, command: head }
  }

  const second = (args[1] ?? '').toUpperCase()
  if (CONTAINER_HEADS.has(head)) {
    const full = second ? `${head} ${second}` : head
    if (second && READONLY_SUBCOMMANDS.has(full)) {
      return { readOnly: true, head, command: full }
    }
    const knownSub = second ? READONLY_BY_NAME.has(full) : false
    return {
      readOnly: false,
      reason: knownSub ? 'write' : 'unknown',
      head,
      command: full,
    }
  }

  /* 普通命令：只认目录里明确只读的项；子命令形态不对的容器已在上面拦截 */
  const flag = READONLY_BY_NAME.get(head)
  if (flag === true) return { readOnly: true, head, command: head }
  return {
    readOnly: false,
    reason: flag === false ? 'write' : 'unknown',
    head,
    command: head,
  }
}

export function isReadonlyCliCommandStrict(raw: string): boolean {
  return classifyRedisCliCommand(raw).readOnly
}