import { useEffect, useState } from 'react'
import { api } from '@/api'
import { DialogShell } from '@/components/DialogShell'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useI18n, LOCALES, LOCALE_NAMES, type LocaleCode } from '@/i18n'
import type { MsgKey } from '@shared/i18n'
import {
  settingsHolder,
  useSettings,
  UI_FONTS,
  MONO_FONTS,
  KEY_BROWSER_MIN_WIDTH,
  EXPANDED_PATHS_CLEARED_EVENT,
  effectiveLocale,
} from '@/services/settings'
import { clearToolDraftsAndHistory, resetToolFormatterPrefs } from '@/services/toolbox-storage'
import { setThemeMode, SKIN_OPTIONS, useTheme, type ThemeMode } from '@/services/theme'
import { useRedis } from '@/store/useRedis'
import { useObservable } from '@/store/subscription'
import { globalHolder } from '@/store/global'
import {
  PROBE_INTERVAL_OPTIONS,
  SEARCH_RESULT_LIMIT_OPTIONS,
  SLOWLOG_WINDOW_OPTIONS,
  VALUE_AUTO_REFRESH_OPTIONS,
} from '@shared/settings-bounds'
import type { ProxyMode } from '@shared/types'

const FONT_SIZES = [12, 13, 14, 15, 16]
const PAGE_SIZES = [100, 200, 500, 1000]
/*
 * 常见键名分隔符。
 *
 * `_` 与 `-` 都属于「扁平命名」场景：`user_profile_name`、`order-2024-01`。
 * 它们不是层级结构的分隔符，但用户确实按这个粒度组织键名 —— 用它们建树
 * 能把一长串同族键归到一个目录下，比平铺更容易扫读。
 *
 * 注意 tree 侧对这两种字符没有特殊处理：buildKeyTree 只是按分隔符切段，
 * 空段（如 `a__b`）会退化成根级节点，不会产生错误的层级。
 */
const SEPARATORS = [':', '/', '.', '-', '_']
const RETENTIONS = [7, 30, 90, 180]
const POOL_SIZES = [2, 4, 8, 16]
const CONNECT_TIMEOUTS = [3, 5, 8, 15, 30]
const COMMAND_TIMEOUTS = [5, 10, 15, 30, 60]
const METRICS_INTERVALS = [1, 2, 5, 10]
const SLOWLOG_INTERVALS = [5, 15, 30, 60]
/* 明暗档位与配色皮肤分开显示。 */
const THEMES: Array<{ value: ThemeMode; label: MsgKey }> = [
  { value: 'system', label: 'theme.followSystem' },
  { value: 'light', label: 'theme.light' },
  { value: 'dark', label: 'theme.dark' },
]

/**
 * 侧栏导航分组（方案 A · side-panel）。
 * count 是该组设置项数量，徽标展示；新增设置项时同步更新。
 */
type GroupId =
  | 'appearance'
  | 'browser'
  | 'connection'
  | 'security'
  | 'layout'
  | 'toolbox'
  | 'network'
  | 'logs'
const GROUPS: Array<{ id: GroupId; icon: DialogIconName; label: MsgKey; sub: MsgKey; count: number }> = [
  { id: 'appearance', icon: 'theme', label: 'settingsDialog.appearance', sub: 'settingsDialog.groupAppearanceSub', count: 7 },
  { id: 'browser', icon: 'list', label: 'settingsDialog.dataBrowser', sub: 'settingsDialog.groupBrowserSub', count: 8 },
  { id: 'connection', icon: 'server', label: 'settingsDialog.connectionDefaults', sub: 'settingsDialog.groupConnectionSub', count: 4 },
  { id: 'security', icon: 'shield', label: 'settingsDialog.security', sub: 'settingsDialog.groupSecuritySub', count: 1 },
  { id: 'layout', icon: 'tree', label: 'settingsDialog.layoutAndState', sub: 'settingsDialog.groupLayoutSub', count: 4 },
  { id: 'toolbox', icon: 'sliders', label: 'settingsDialog.toolboxDefaults', sub: 'settingsDialog.groupToolboxSub', count: 2 },
  { id: 'network', icon: 'globe', label: 'settingsDialog.networkProxy', sub: 'settingsDialog.groupNetworkSub', count: 3 },
  { id: 'logs', icon: 'document', label: 'common.activityLog', sub: 'settingsDialog.groupLogsSub', count: 3 },
]

/**
 * 全局设置弹窗 —— 侧栏导航布局（方案 A）。
 *
 * 左侧分组导航（图标 + 计数徽标 + 强调色指示条），右侧只显示当前组：
 * 每组一屏，不再四组长滚动。头尾仍是 DialogShell（拖拽 / 页脚 / 居中不变），
 * 正文用负外边距抵消 .dlg-body 的内边距，让侧栏底色贴到弹窗边缘。
 */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const { settings, save } = useSettings()
  const { mode } = useTheme()
  const { notify } = useRedis()
  useObservable(settingsHolder)
  useObservable(globalHolder)

  const [group, setGroup] = useState<GroupId>('appearance')
  const [logPath, setLogPath] = useState('')

  /* 配置文件位置（便携模式可能回退到系统目录，需要如实展示） */
  const [configDir, setConfigDir] = useState('')
  const [configPortable, setConfigPortable] = useState(false)
  const [configReason, setConfigReason] = useState<string | null>(null)

  const configNote = !configDir
    ? t('common.loading')
    : configPortable
      ? t('settingsDialog.portableMode')
      : t('settingsDialog.fellBackSystemDirectory', { reason: configReason ?? t('settingsDialog.appDirectoryNotWritable') })

  useEffect(() => {
    void (async () => {
      const [dirRes, infoRes] = await Promise.all([api.log.dir(), api.settings.configInfo()])
      if (dirRes.ok) setLogPath(dirRes.data)
      if (infoRes.ok) {
        setConfigDir(infoRes.data.dir)
        setConfigPortable(infoRes.data.portable)
        setConfigReason(infoRes.data.reason ?? null)
      }
    })()
  }, [])

  async function update(patch: Parameters<typeof save>[0]): Promise<void> {
    await save(patch)
  }

  async function openLogDir(): Promise<void> {
    const res = await api.log.openDir()
    if (res.ok) notify('ok', res.data.message ?? t('common.openedLogDirectory'))
    else notify('err', res.error)
  }

  async function runAction(action: () => Promise<void> | void, okKey: MsgKey): Promise<void> {
    try {
      await action()
      notify('ok', t(okKey))
    } catch (error) {
      notify('err', error instanceof Error ? error.message : String(error))
    }
  }

  async function setLocaleChoice(next: string): Promise<void> {
    if (next === 'system') await update({ followSystemLocale: true })
    else await update({ locale: next as LocaleCode, followSystemLocale: false })
  }

  async function resetAll(): Promise<void> {
    await save({
      fontSize: 13,
      uiFont: 'system',
      monoFont: 'jetbrains-mono',
      density: 'compact',
      reduceMotion: false,
      pageSize: 200,
      keySeparator: ':',
      confirmDelete: true,
      logRetentionDays: 30,
      confirmDangerousCommands: true,
      metricsIntervalSec: 2,
      slowlogAutoSec: 15,
      searchResultLimit: 1000,
      valueAutoRefreshSec: 5,
      probeIntervalSec: 15,
      slowlogWindow: 100,
      defaultPoolSize: 4,
      connectTimeoutSec: 8,
      commandTimeoutSec: 15,
      autoCheckUpdates: true,
      proxy: { mode: 'off', url: '' },
      viewMode: 'tree',
      cliCollapsed: true,
      sidebarCollapsed: false,
      keyBrowserWidth: KEY_BROWSER_MIN_WIDTH,
      lastConnectionId: null,
      lastDb: 0,
      expandedPaths: {},
      toolboxOrder: [],
    })
    setThemeMode('system')
    window.dispatchEvent(new Event(EXPANDED_PATHS_CLEARED_EVENT))
    notify('ok', t('settingsDialog.defaultSettingsRestored'))
  }

  /* ---------------------------------------------------- 网络代理（更新通道） */
  /* 地址草稿：输入过程不落盘，失焦 / 回车才提交（避免每键一次 IPC + 代理重配） */
  const [proxyDraft, setProxyDraft] = useState(settings.proxy.url)
  const [detecting, setDetecting] = useState(false)
  const [detectNote, setDetectNote] = useState<string | null>(null)
  /* 外部保存（如自动检测填充）后同步草稿；用户正在输入时不覆盖 */
  const [proxyFocused, setProxyFocused] = useState(false)
  useEffect(() => {
    if (!proxyFocused) setProxyDraft(settings.proxy.url)
  }, [settings.proxy.url, proxyFocused])

  async function setProxyMode(next: ProxyMode): Promise<void> {
    /* 切到手动时带上当前草稿地址；切走时保留地址以便切回 */
    await save({ proxy: { mode: next, url: next === 'manual' ? proxyDraft : settings.proxy.url } })
  }

  async function commitProxyUrl(): Promise<void> {
    const url = proxyDraft.trim()
    if (url === settings.proxy.url) return
    await save({ proxy: { mode: settings.proxy.mode, url } })
  }

  async function detectProxy(): Promise<void> {
    setDetecting(true)
    setDetectNote(null)
    try {
      const res = await api.settings.detectProxy()
      if (!res.ok) throw new Error(res.error)
      if (res.data.found && res.data.url) {
        /* 检测到代理：自动填充并切到手动模式（用户可再改回关闭/系统） */
        setProxyDraft(res.data.url)
        await save({ proxy: { mode: 'manual', url: res.data.url } })
        setDetectNote(
          res.data.source === 'system'
            ? t('settingsDialog.proxyDetectedSystem')
            : res.data.source === 'env'
              ? t('settingsDialog.proxyDetectedEnv')
              : t('settingsDialog.proxyDetectedSession'),
        )
        notify('ok', t('settingsDialog.proxyDetectedFilled'))
      } else {
        setDetectNote(t('settingsDialog.proxyNotFound'))
      }
    } catch (error) {
      notify('err', error instanceof Error ? error.message : t('settingsDialog.proxyDetectFailed'))
    } finally {
      setDetecting(false)
    }
  }

  /* ---------------------------------------------------- 行渲染助手 */
  /** 单行设置：左标签（可带副标题），右控件；底部分隔线 */
  function row(label: string, control: React.ReactNode, sub?: string, block = false) {
    return (
      <div className={`set-nav-row${block ? ' is-block' : ''}`}>
        <div className="set-nav-label">
          {label}
          {sub ? <small>{sub}</small> : null}
        </div>
        <div className="set-nav-control">{control}</div>
      </div>
    )
  }

  const active = GROUPS.find((g) => g.id === group) ?? GROUPS[0]!

  return (
    <DialogShell
      icon="settings"
      title={t('app.settings')}
      description={t('settingsDialog.appearanceBrowsingLogging')}
      className="settings-dialog"
      closeOnOverlay
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" className="foot-btn" onClick={() => void resetAll()}>
            <DialogIcon name="reset" size={13} />
            {t('settingsDialog.restoreDefaults')}
          </Button>
          <span className="spacer" />
          <Button type="button" className="foot-btn foot-primary" onClick={onClose}>
            <DialogIcon name="check" size={13} />
            {t('bulkOpsPanel.done')}
          </Button>
        </>
      }
    >
      <div className="set-layout">
        {/* ---------------- 左侧分组导航 ---------------- */}
        <nav className="set-nav" aria-label={t('app.settings')}>
          {GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              className={`set-nav-item${group === g.id ? ' on' : ''}`}
              onClick={() => setGroup(g.id)}
            >
              <DialogIcon name={g.icon} size={13} />
              <span className="set-nav-name">{t(g.label)}</span>
              <span className="set-nav-count mono">{g.count}</span>
            </button>
          ))}
        </nav>

        {/* ---------------- 右侧当前组 ---------------- */}
        <div className="set-main">
          <h4 className="set-main-title">{t(active.label)}</h4>
          <p className="set-main-sub">{t(active.sub)}</p>

          {group === 'appearance' ? (
            <>
              {row(t('settingsDialog.language'), (
                <Select
                  value={settings.followSystemLocale ? 'system' : effectiveLocale()}
                  onValueChange={(next) => void setLocaleChoice(next)}
                >
                  <SelectTrigger className="dlg-select set-select">
                    <SelectValue placeholder={t('settingsDialog.selectLanguage')} />
                  </SelectTrigger>
                  <SelectContent className="dlg-select-menu">
                    <SelectItem value="system">{t('settingsDialog.followSystemLocale')}</SelectItem>
                    {LOCALES.map((code) => (
                      <SelectItem key={code} value={code}>
                        {LOCALE_NAMES[code]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ), t('settingsDialog.languageHint'))}
              {row(t('settingsDialog.theme'), (
                <div className="segmented">
                  {THEMES.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={mode === item.value ? 'on' : ''}
                      onClick={() => setThemeMode(item.value)}
                    >
                      {t(item.label)}
                    </button>
                  ))}
                </div>
              ))}
              {row(t('settingsDialog.themeSkin'), (
                <div className="segmented skin-options">
                  {SKIN_OPTIONS.map((item) => (
                    <button
                      data-skin={item.value}
                      aria-pressed={mode === item.value}
                      key={item.value}
                      type="button"
                      className={mode === item.value ? 'on' : ''}
                      onClick={() => setThemeMode(item.value)}
                    >
                      {t(item.label)}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.eachSkinLightDarkVariants'), true)}
              {row(t('settingsDialog.fontSize'), (
                <div className="segmented">
                  {FONT_SIZES.map((size) => (
                    <button
                      key={size}
                      type="button"
                      className={settings.fontSize === size ? 'on' : ''}
                      onClick={() => void update({ fontSize: size })}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.baseFontSizeOtherSizes'))}
              {row(t('settingsDialog.uiFont'), (
                <Select value={settings.uiFont} onValueChange={(next) => void update({ uiFont: next })}>
                  <SelectTrigger className="dlg-select set-select">
                    <SelectValue placeholder={t('settingsDialog.selectFont')} />
                  </SelectTrigger>
                  <SelectContent className="dlg-select-menu">
                    {UI_FONTS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {t(item.label)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ))}
              {row(t('settingsDialog.codeFont'), (
                <Select value={settings.monoFont} onValueChange={(next) => void update({ monoFont: next })}>
                  <SelectTrigger className="dlg-select set-select">
                    <SelectValue placeholder={t('settingsDialog.selectFont')} />
                  </SelectTrigger>
                  <SelectContent className="dlg-select-menu">
                    {MONO_FONTS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {t(item.label)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ))}
              {row(t('settingsDialog.uiDensity'), (
                <div className="segmented">
                  {([
                    ['compact', t('settingsDialog.compact')],
                    ['standard', t('settingsDialog.standard')],
                    ['cozy', t('settingsDialog.comfortable')],
                  ] as const).map(([density, label]) => (
                    <button
                      key={density}
                      type="button"
                      className={settings.density === density ? 'on' : ''}
                      aria-pressed={settings.density === density}
                      onClick={() => void update({ density })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ))}
              {row(t('settingsDialog.reduceMotion'), (
                <div className="segmented">
                  {[true, false].map((reduceMotion) => (
                    <button
                      key={String(reduceMotion)}
                      type="button"
                      className={settings.reduceMotion === reduceMotion ? 'on' : ''}
                      aria-pressed={settings.reduceMotion === reduceMotion}
                      onClick={() => void update({ reduceMotion })}
                    >
                      {reduceMotion ? t('settingsDialog.on') : t('settingsDialog.followMotion')}
                    </button>
                  ))}
                </div>
              ))}
            </>
          ) : null}

          {group === 'browser' ? (
            <>
              {row(t('settingsDialog.keysLoadedPerPage'), (
                <div className="segmented">
                  {PAGE_SIZES.map((size) => (
                    <button
                      key={size}
                      type="button"
                      className={settings.pageSize === size ? 'on' : ''}
                      onClick={() => void update({ pageSize: size })}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.countPerScan'))}
              {row(t('settingsDialog.keyNameDelimiter'), (
                <div className="segmented sep-segmented">
                  {SEPARATORS.map((sep) => (
                    <button
                      key={sep}
                      type="button"
                      className={`mono${settings.keySeparator === sep ? ' on' : ''}`}
                      onClick={() => void update({ keySeparator: sep })}
                    >
                      {sep}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.defaultHierarchySymbolForTree'))}
              {row(t('settingsDialog.confirmBeforeDeletingKeys'), (
                <div className="segmented">
                  <button
                    type="button"
                    className={settings.confirmDelete ? 'on' : ''}
                    onClick={() => void update({ confirmDelete: true })}
                  >
                    {t('settingsDialog.on')}
                  </button>
                  <button
                    type="button"
                    className={!settings.confirmDelete ? 'on' : ''}
                    onClick={() => void update({ confirmDelete: false })}
                  >
                    {t('settingsDialog.off')}
                  </button>
                </div>
              ), t('settingsDialog.afterClosingDeletionApplies'))}
              {row(t('settingsDialog.searchResultLimit'), (
                <div className="segmented">
                  {SEARCH_RESULT_LIMIT_OPTIONS.map((limit) => (
                    <button
                      key={limit}
                      type="button"
                      className={settings.searchResultLimit === limit ? 'on' : ''}
                      onClick={() => void update({ searchResultLimit: limit })}
                    >
                      {limit}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.searchResultLimitHint'))}
              {row(t('settingsDialog.valueAutoRefreshInterval'), (
                <div className="segmented">
                  {VALUE_AUTO_REFRESH_OPTIONS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      className={settings.valueAutoRefreshSec === sec ? 'on' : ''}
                      onClick={() => void update({ valueAutoRefreshSec: sec })}
                    >
                      {t('settingsDialog.seconds', { n: sec })}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.valueAutoRefreshIntervalHint'))}
              {row(t('settingsDialog.metricsInterval'), (
                <div className="segmented">
                  {METRICS_INTERVALS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      className={settings.metricsIntervalSec === sec ? 'on' : ''}
                      onClick={() => void update({ metricsIntervalSec: sec })}
                    >
                      {t('settingsDialog.seconds', { n: sec })}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.metricsIntervalHint'))}
              {row(t('settingsDialog.slowlogAutoInterval'), (
                <div className="segmented">
                  {SLOWLOG_INTERVALS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      className={settings.slowlogAutoSec === sec ? 'on' : ''}
                      onClick={() => void update({ slowlogAutoSec: sec })}
                    >
                      {t('settingsDialog.seconds', { n: sec })}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.slowlogAutoIntervalHint'))}
              {row(t('settingsDialog.slowlogWindow'), (
                <div className="segmented">
                  {SLOWLOG_WINDOW_OPTIONS.map((count) => (
                    <button
                      key={count}
                      type="button"
                      className={settings.slowlogWindow === count ? 'on' : ''}
                      onClick={() => void update({ slowlogWindow: count })}
                    >
                      {count}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.slowlogWindowHint'))}
            </>
          ) : null}

          {group === 'connection' ? (
            <>
              {row(t('settingsDialog.defaultPoolSize'), (
                <div className="segmented">
                  {POOL_SIZES.map((size) => (
                    <button
                      key={size}
                      type="button"
                      className={settings.defaultPoolSize === size ? 'on' : ''}
                      onClick={() => void update({ defaultPoolSize: size })}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.defaultPoolSizeHint'))}
              {row(t('settingsDialog.connectTimeout'), (
                <div className="segmented">
                  {CONNECT_TIMEOUTS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      className={settings.connectTimeoutSec === sec ? 'on' : ''}
                      onClick={() => void update({ connectTimeoutSec: sec })}
                    >
                      {t('settingsDialog.seconds', { n: sec })}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.connectTimeoutHint'))}
              {row(t('settingsDialog.commandTimeout'), (
                <div className="segmented">
                  {COMMAND_TIMEOUTS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      className={settings.commandTimeoutSec === sec ? 'on' : ''}
                      onClick={() => void update({ commandTimeoutSec: sec })}
                    >
                      {t('settingsDialog.seconds', { n: sec })}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.commandTimeoutHint'))}
              {row(t('settingsDialog.probeInterval'), (
                <div className="segmented">
                  {PROBE_INTERVAL_OPTIONS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      className={settings.probeIntervalSec === sec ? 'on' : ''}
                      onClick={() => void update({ probeIntervalSec: sec })}
                    >
                      {sec === 0 ? t('settingsDialog.off') : t('settingsDialog.seconds', { n: sec })}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.probeIntervalHint'))}
            </>
          ) : null}

          {group === 'security' ? (
            <>
              {row(t('settingsDialog.confirmDangerousCommands'), (
                <div className="segmented">
                  <button
                    type="button"
                    className={settings.confirmDangerousCommands ? 'on' : ''}
                    onClick={() => void update({ confirmDangerousCommands: true })}
                  >
                    {t('settingsDialog.on')}
                  </button>
                  <button
                    type="button"
                    className={!settings.confirmDangerousCommands ? 'on' : ''}
                    onClick={() => void update({ confirmDangerousCommands: false })}
                  >
                    {t('settingsDialog.off')}
                  </button>
                </div>
              ), t('settingsDialog.confirmDangerousCommandsHint'))}
            </>
          ) : null}

          {group === 'layout' ? (
            <>
              {row(t('settingsDialog.resetLayout'), (
                <Button
                  type="button"
                  variant="outline"
                  className="foot-btn"
                  onClick={() =>
                    void runAction(
                      () =>
                        update({
                          viewMode: 'tree',
                          cliCollapsed: true,
                          sidebarCollapsed: false,
                          keyBrowserWidth: KEY_BROWSER_MIN_WIDTH,
                        }),
                      'settingsDialog.layoutReset',
                    )
                  }
                >
                  <DialogIcon name="reset" size={12} />
                  {t('settingsDialog.resetAction')}
                </Button>
              ), t('settingsDialog.resetLayoutHint'))}
              {row(t('settingsDialog.clearExpandedPaths'), (
                <Button
                  type="button"
                  variant="outline"
                  className="foot-btn"
                  onClick={() =>
                    void runAction(async () => {
                      await update({ expandedPaths: {} })
                      window.dispatchEvent(new Event(EXPANDED_PATHS_CLEARED_EVENT))
                    }, 'settingsDialog.expandedCleared')
                  }
                >
                  <DialogIcon name="clear" size={12} />
                  {t('settingsDialog.clearAction')}
                </Button>
              ), t('settingsDialog.clearExpandedPathsHint'))}
              {row(t('settingsDialog.resetToolboxOrder'), (
                <Button
                  type="button"
                  variant="outline"
                  className="foot-btn"
                  onClick={() => void runAction(() => update({ toolboxOrder: [] }), 'settingsDialog.toolboxOrderReset')}
                >
                  <DialogIcon name="reset" size={12} />
                  {t('settingsDialog.resetAction')}
                </Button>
              ), t('settingsDialog.resetToolboxOrderHint'))}
              {row(t('settingsDialog.clearRecentConnection'), (
                <Button
                  type="button"
                  variant="outline"
                  className="foot-btn"
                  onClick={() => void runAction(() => update({ lastConnectionId: null, lastDb: 0 }), 'settingsDialog.recentCleared')}
                >
                  <DialogIcon name="clear" size={12} />
                  {t('settingsDialog.clearAction')}
                </Button>
              ), t('settingsDialog.clearRecentConnectionHint'))}
            </>
          ) : null}

          {group === 'toolbox' ? (
            <>
              {row(t('settingsDialog.clearToolDrafts'), (
                <Button
                  type="button"
                  variant="outline"
                  className="foot-btn"
                  onClick={() => void runAction(() => { clearToolDraftsAndHistory() }, 'settingsDialog.toolStorageCleared')}
                >
                  <DialogIcon name="trash" size={12} />
                  {t('settingsDialog.clearAction')}
                </Button>
              ), t('settingsDialog.clearToolDraftsHint'))}
              {row(t('settingsDialog.resetToolFormatterPrefs'), (
                <Button
                  type="button"
                  variant="outline"
                  className="foot-btn"
                  onClick={() => void runAction(() => { resetToolFormatterPrefs() }, 'settingsDialog.toolFormatterReset')}
                >
                  <DialogIcon name="reset" size={12} />
                  {t('settingsDialog.resetAction')}
                </Button>
              ), t('settingsDialog.resetToolFormatterPrefsHint'))}
            </>
          ) : null}

          {group === 'network' ? (
            <>
              {row(t('settingsDialog.autoCheckUpdates'), (
                <div className="segmented">
                  <button
                    type="button"
                    className={settings.autoCheckUpdates ? 'on' : ''}
                    onClick={() => void update({ autoCheckUpdates: true })}
                  >
                    {t('settingsDialog.on')}
                  </button>
                  <button
                    type="button"
                    className={!settings.autoCheckUpdates ? 'on' : ''}
                    onClick={() => void update({ autoCheckUpdates: false })}
                  >
                    {t('settingsDialog.off')}
                  </button>
                </div>
              ), t('settingsDialog.autoCheckUpdatesHint'))}
              {row(t('settingsDialog.proxyMode'), (
                <div className="segmented">
                  <button
                    type="button"
                    className={settings.proxy.mode === 'off' ? 'on' : ''}
                    onClick={() => void setProxyMode('off')}
                  >
                    {t('settingsDialog.proxyOff')}
                  </button>
                  <button
                    type="button"
                    className={settings.proxy.mode === 'system' ? 'on' : ''}
                    onClick={() => void setProxyMode('system')}
                  >
                    {t('settingsDialog.proxySystem')}
                  </button>
                  <button
                    type="button"
                    className={settings.proxy.mode === 'manual' ? 'on' : ''}
                    onClick={() => void setProxyMode('manual')}
                  >
                    {t('settingsDialog.proxyManual')}
                  </button>
                </div>
              ), t('settingsDialog.proxyScopeHint'))}
              {settings.proxy.mode === 'manual' ? (
                <div className="set-nav-row is-block">
                  <div className="set-nav-label">{t('settingsDialog.proxyAddress')}</div>
                  <div className="set-nav-control is-block">
                    <div className="proxy-address-row">
                      <Input
                        value={proxyDraft}
                        onChange={(event) => setProxyDraft(event.target.value)}
                        onFocus={() => setProxyFocused(true)}
                        onBlur={() => {
                          setProxyFocused(false)
                          void commitProxyUrl()
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            void commitProxyUrl()
                          }
                        }}
                        className="mono proxy-input"
                        placeholder="http://127.0.0.1:7890"
                        spellCheck={false}
                        autoComplete="off"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        className="foot-btn proxy-detect"
                        disabled={detecting}
                        onClick={() => void detectProxy()}
                        {...tipProps(t('settingsDialog.proxyDetectHint'))}
                      >
                        <DialogIcon name={detecting ? 'refresh' : 'search'} size={12} className={detecting ? 'spin' : undefined} />
                        {detecting ? t('settingsDialog.proxyDetecting') : t('settingsDialog.proxyDetect')}
                      </Button>
                    </div>
                    <span className="set-hint">
                      {detectNote ?? t('settingsDialog.proxyAddressHint')}
                    </span>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}

          {group === 'logs' ? (
            <>
              {row(t('settingsDialog.retentionDays'), (
                <div className="segmented">
                  {RETENTIONS.map((days) => (
                    <button
                      key={days}
                      type="button"
                      className={settings.logRetentionDays === days ? 'on' : ''}
                      onClick={() => void update({ logRetentionDays: days })}
                    >
                      {t('settingsDialog.days', { days })}
                    </button>
                  ))}
                </div>
              ), t('settingsDialog.expiredFilesCleanedUp'))}
              <div className="set-nav-row is-block">
                <div className="set-nav-label">{t('serverOverview.configFile')}</div>
                <div className="set-nav-control is-block">
                  <div className="path-box">
                    <span className="path mono" {...tipProps(configDir)}>
                      {configDir || '—'}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      className="foot-btn path-open"
                      onClick={() => void openLogDir()}
                    >
                      <DialogIcon name="folder-open" size={12} />
                      {t('settingsDialog.openDirectory')}
                    </Button>
                  </div>
                  <span className="set-hint">{configNote}</span>
                </div>
              </div>
              <div className="set-nav-row is-block">
                <div className="set-nav-label">{t('settingsDialog.logDirectory')}</div>
                <div className="set-nav-control is-block">
                  <div className="path-box">
                    <span className="path mono" {...tipProps(logPath)}>
                      {logPath || '—'}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      className="foot-btn path-open"
                      onClick={() => void openLogDir()}
                    >
                      <DialogIcon name="folder-open" size={12} />
                      {t('settingsDialog.openDirectory')}
                    </Button>
                  </div>
                  <span className="set-hint">
                    {t('settingsDialog.logsManualActionsOnly')}{' '}
                    <code className="mono">yyyymmdd.log</code>
                    {t('settingsDialog.onePerLineForEasy')}
                  </span>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </DialogShell>
  )
}

export default SettingsDialog