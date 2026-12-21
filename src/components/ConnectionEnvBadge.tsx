import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import { CONNECTION_ENV_LABEL_KEYS } from '@shared/connection-policy'
import type { ConnectionEnvironment } from '@shared/types'

interface ConnectionEnvBadgeProps {
  environment?: ConnectionEnvironment
  readOnlyProtected?: boolean
  /** 附加类名：用于连接列表/标签页/值区/CLI 的局部间距微调 */
  className?: string
  /** 是否展示环境文字（CLI 等宽场景可只显示锁标时传 false） */
  showEnv?: boolean
}

/**
 * 连接环境与只读保护标识：
 * 环境文字 + 锁图标（仅靠颜色无法传达“这是生产/受保护连接”，必须有文字与可读提示）。
 * 未标记且未保护的旧连接不渲染任何内容，保持旧界面不变。
 */
export function ConnectionEnvBadge({
  environment,
  readOnlyProtected,
  className,
  showEnv = true,
}: ConnectionEnvBadgeProps) {
  const { t } = useI18n()
  const protectedOn = readOnlyProtected === true
  if (!environment && !protectedOn) return null

  const parts: string[] = []
  if (environment) {
    parts.push(
      t('connectionEnv.envTooltip', {
        env: t(CONNECTION_ENV_LABEL_KEYS[environment]),
      }),
    )
  }
  if (protectedOn) parts.push(t('connectionEnv.protectedTooltip'))

  return (
    <span
      className={`conn-env-badge s-env-badge${protectedOn ? ' is-protected' : ''}${className ? ` ${className}` : ''}`}
      {...tipProps(parts.join(' · '))}
    >
      {environment && showEnv ? (
        <span className="conn-env-text">{t(CONNECTION_ENV_LABEL_KEYS[environment])}</span>
      ) : null}
      {protectedOn ? (
        <span className="conn-env-lock" aria-label={t('connectionDialog.readOnlyProtection')}>
          <DialogIcon name="lock" size={11} />
        </span>
      ) : null}
    </span>
  )
}

export default ConnectionEnvBadge