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
  /**
   * 连接列表的悬浮面板已经展示完整只读保护说明时传 true：
   * 锁标不再弹全局 tooltip，环境文字仍保留自己的环境提示。
   */
  protectedTipInPanel?: boolean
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
  protectedTipInPanel = false,
}: ConnectionEnvBadgeProps) {
  const { t } = useI18n()
  const protectedOn = readOnlyProtected === true
  if (!environment && !protectedOn) return null

  const envTip = environment
    ? t('connectionEnv.envTooltip', {
        env: t(CONNECTION_ENV_LABEL_KEYS[environment]),
      })
    : ''
  const protectedTip = protectedOn ? t('connectionEnv.protectedTooltip') : ''
  const tipOnParent = protectedTipInPanel
    ? protectedOn
      ? ''
      : envTip
    : [envTip, protectedTip].filter(Boolean).join(' · ')
  const tipOnEnvText = protectedTipInPanel && protectedOn ? envTip : ''

  return (
    <span
      className={`conn-env-badge s-env-badge${protectedOn ? ' is-protected' : ''}${className ? ` ${className}` : ''}`}
      {...(tipOnParent ? tipProps(tipOnParent) : {})}
    >
      {environment && showEnv ? (
        <span className="conn-env-text" {...(tipOnEnvText ? tipProps(tipOnEnvText) : {})}>
          {t(CONNECTION_ENV_LABEL_KEYS[environment])}
        </span>
      ) : null}
      {protectedOn ? (
        <span className="conn-env-lock" aria-label={t('connectionDialog.readOnlyProtection')}>
          <DialogIcon name="lock" size={11} />
        </span>
      ) : null}
    </span>
  )
}

/** 确认弹窗和批量操作面板共用。库号来自操作目标，不能使用连接配置中的默认库。 */
export function ConnectionTarget({ connection, db }: {
  connection: Pick<ConnectionEnvBadgeProps, 'environment' | 'readOnlyProtected'> & { name: string; engine?: 'redis' | 'memcached' }
  db?: number | 'all'
}) {
  const { t } = useI18n()
  const isMc = connection.engine === 'memcached'
  const production = connection.environment === 'production'
  return (
    <div className={production ? 's-connection-target is-production' : 's-connection-target'}>
      <DialogIcon name={isMc ? 'server' : 'database'} size={14} />
      <span className="target-name">{connection.name}</span>
      <ConnectionEnvBadge environment={connection.environment} readOnlyProtected={connection.readOnlyProtected} />
      <span className="target-db mono">
        {isMc ? 'Memcached' : db === 'all' ? t('confirm.allDatabases') : db == null ? 'Redis' : 'db' + db}
      </span>
      {production && (
        <strong className="production-note">
          <DialogIcon name="shield" size={13} />{t('confirm.production')}
        </strong>
      )}
    </div>
  )
}

export default ConnectionEnvBadge
