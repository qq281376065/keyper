import type { MsgKey } from './i18n'
import type { ConnectionEnvironment } from './types'

/**
 * 连接环境与只读保护的共享策略。
 *
 * 主进程、渲染层与 Mock 必须共用同一份判定，避免出现
 * 「界面放行、主进程拦截」或「Mock 能把保护关掉」这类漂移。
 */
export const CONNECTION_ENVIRONMENTS: readonly ConnectionEnvironment[] = [
  'production',
  'staging',
  'testing',
  'development',
]

export const CONNECTION_ENV_LABEL_KEYS: Record<ConnectionEnvironment, MsgKey> = {
  production: 'connectionEnv.production',
  staging: 'connectionEnv.staging',
  testing: 'connectionEnv.testing',
  development: 'connectionEnv.development',
}

export function isConnectionEnvironment(value: unknown): value is ConnectionEnvironment {
  return typeof value === 'string' && (CONNECTION_ENVIRONMENTS as readonly string[]).includes(value)
}

/** 目标连接是否处于只读保护。缺省/false 均为未开启（旧连接保持旧行为）。 */
export function isReadonlyLocked(config: { readOnlyProtected?: boolean } | null | undefined): boolean {
  return config?.readOnlyProtected === true
}

/**
 * 合并导入覆盖时的保护状态：
 * 已有保护或导入项带保护 → 保持开启，绝不因覆盖导入静默解除；
 * 两者都未开启时沿用导入项的显式值/缺省。
 */
export function mergeImportedReadonlyProtection(
  existingProtected: boolean | undefined,
  incomingProtected: boolean | undefined,
): boolean | undefined {
  if (existingProtected === true || incomingProtected === true) return true
  return incomingProtected ?? existingProtected
}