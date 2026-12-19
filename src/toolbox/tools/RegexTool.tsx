import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { useToastCopy } from './common'

interface RegexTemplate {
  id: string
  label: MsgKey
  src: string
  flags: string
  ex: string
}

const TEMPLATES: RegexTemplate[] = [
  { id: 'mobile', label: 'toolbox.rexTplMobile', src: '^1[3-9]\\d{9}$', flags: 'gm', ex: '13812345678\nabc\n15987654321\n12345' },
  { id: 'email', label: 'toolbox.rexTplEmail', src: '^[\\w.+-]+@[\\w-]+(\\.[\\w.-]+)+$', flags: 'gm', ex: 'admin@example.com\nbad@@x.cn\ntest_x@sub.cn' },
  { id: 'url', label: 'toolbox.rexTplUrl', src: '^https?://[^\\s]+$', flags: 'gm', ex: 'https://example.com/path\nftp://x.cn\nhttp://a.b' },
  { id: 'ipv4', label: 'toolbox.rexTplIpv4', src: '^(\\d{1,3}\\.){3}\\d{1,3}$', flags: 'gm', ex: '192.168.1.1\n999.1.1.1\n10.0.0.8' },
  { id: 'date', label: 'toolbox.rexTplDate', src: '^(\\d{4})-(\\d{2})-(\\d{2})$', flags: 'gm', ex: '2026-09-14\n2026-9-4\n20260914' },
  { id: 'idcard', label: 'toolbox.rexTplIdcard', src: '^\\d{17}[\\dXx]$', flags: 'gm', ex: '110101199003077758\n12345\n11010119900307775X' },
  { id: 'hexcolor', label: 'toolbox.rexTplHexcolor', src: '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$', flags: 'gm', ex: '#fff\n#FF2E93\n#ff00\n#00F0FF' },
  { id: 'chinese', label: 'toolbox.rexTplChinese', src: '[\\u4e00-\\u9fa5]+', flags: 'g', ex: 'Hello 开发工具箱 regex 正则测试' },
  { id: 'qq', label: 'toolbox.rexTplQq', src: '^[1-9]\\d{4,10}$', flags: 'gm', ex: '10001\n123\n123456789012' },
  { id: 'zip', label: 'toolbox.rexTplZip', src: '^\\d{6}$', flags: 'gm', ex: '410000\n41000\n100000' },
  { id: 'username', label: 'toolbox.rexTplUsername', src: '^[a-zA-Z]\\w{4,15}$', flags: 'gm', ex: 'dev_01\nab\nxiaoming_2026' },
  { id: 'htmltag', label: 'toolbox.rexTplHtmltag', src: '</?([a-z][a-z0-9]*)\\b[^>]*>', flags: 'gi', ex: '<div class="x"><p>hi</p></div>' },
  { id: 'blankline', label: 'toolbox.rexTplBlankline', src: '^\\s*$', flags: 'gm', ex: 'line1\n\n  \nline2\n' },
  { id: 'intnum', label: 'toolbox.rexTplIntnum', src: '^-?\\d+(\\.\\d+)?$', flags: 'gm', ex: '-3.14\n42\n1e5\n+7' },
]

const FLAGS = ['g', 'i', 'm', 's', 'u', 'y']
const MAX_MATCHES = 200
const NO_TEMPLATE = ''

interface MatchItem {
  index: number
  value: string
  groups: string[]
  start: number
}

export function RegexTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const textRef = useRef<HTMLTextAreaElement | null>(null)
  const copiedTimer = useRef<number | null>(null)

  const [pattern, setPattern] = useState('')
  const [flags, setFlags] = useState('g')
  const [text, setText] = useState('')
  const [replacement, setReplacement] = useState('')
  const [tab, setTab] = useState<'matches' | 'replace'>('matches')
  const [tplPick, setTplPick] = useState(NO_TEMPLATE)
  const [copied, setCopied] = useState(false)

  const compiled = useMemo(() => {
    if (!pattern) return { ok: true as const, re: null }
    try {
      const re = new RegExp(pattern, flags)
      return { ok: true as const, re }
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) }
    }
  }, [pattern, flags])

  const analysis = useMemo(() => {
    if (!compiled.ok) {
      return {
        matches: [] as MatchItem[],
        total: 0,
        truncated: false,
        nodes: (text ? [text] : null) as ReactNode[] | null,
      }
    }
    if (!compiled.re || !text) {
      return {
        matches: [] as MatchItem[],
        total: 0,
        truncated: false,
        nodes: (text ? [text] : null) as ReactNode[] | null,
      }
    }
    const re = compiled.re
    const matches: MatchItem[] = []
    const nodes: ReactNode[] = []
    let last = 0
    let m: RegExpExecArray | null
    let count = 0
    let truncated = false
    const global = re.global || re.sticky
    let guard = 0
    while ((m = re.exec(text)) !== null) {
      guard++
      const start = m.index
      const value = m[0]
      count++
      if (matches.length < MAX_MATCHES) {
        matches.push({ index: count, value, groups: m.slice(1).map((g) => g ?? ''), start })
      } else {
        truncated = true
      }
      if (start >= last) {
        if (start > last) nodes.push(text.slice(last, start))
        if (value) nodes.push(<mark key={`m${count}`}>{value}</mark>)
        last = start + value.length
      }
      if (!global) break
      if (value.length === 0) {
        re.lastIndex += 1
        if (re.lastIndex > text.length) break
      }
      if (guard > 20000) break
    }
    if (last < text.length) nodes.push(text.slice(last))
    return { matches, total: count, truncated, nodes }
  }, [compiled, text])

  const replaced = useMemo(() => {
    if (!compiled.ok || !compiled.re || !pattern) return { ok: false as const, text: '' }
    try {
      return { ok: true as const, text: text.replace(compiled.re, replacement) }
    } catch (e) {
      return { ok: false as const, text: e instanceof Error ? e.message : '' }
    }
  }, [compiled, text, replacement, pattern])

  useEffect(
    () => () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    },
    [],
  )

  const markCopied = useCallback(() => {
    setCopied(true)
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600)
  }, [])

  const toggleFlag = (flag: string) => {
    setFlags((cur) => {
      const set = new Set(cur.split(''))
      if (set.has(flag)) set.delete(flag)
      else set.add(flag)
      return 'gimsuy'.split('').filter((f) => set.has(f)).join('')
    })
    setCopied(false)
  }

  const applyTemplate = (id: string) => {
    const tpl = TEMPLATES.find((x) => x.id === id)
    if (!tpl) return
    setPattern(tpl.src)
    setFlags(tpl.flags)
    setText(tpl.ex)
    setTab('matches')
    setCopied(false)
  }

  const applyText = useCallback((value: string) => {
    setText(value)
    setCopied(false)
  }, [])

  const pasteText = useCallback(async () => {
    try {
      const val = await navigator.clipboard.readText()
      applyText(val)
      textRef.current?.focus()
    } catch {
      globalActions.notify('err', t('toolbox.pasteFailed'))
    }
  }, [applyText, t])

  const clearText = useCallback(() => {
    applyText('')
    textRef.current?.focus()
  }, [applyText])

  const copyValue = tab === 'matches'
    ? analysis.matches.map((m) => m.value).join('\n')
    : replaced.ok
      ? replaced.text
      : ''
  const canCopy = !!pattern && compiled.ok && copyValue.length > 0

  const copyOut = useCallback(async () => {
    if (!canCopy) return
    const ok = await copy(copyValue)
    if (ok) markCopied()
  }, [canCopy, copy, copyValue, markCopied])

  const errText = compiled.ok ? '' : compiled.error
  const resultSub = !compiled.ok
    ? t('toolbox.rexErr', { msg: errText })
    : !pattern
      ? t('toolbox.rexNeedPattern')
      : !text
        ? t('toolbox.rexNeedText')
        : t('toolbox.rexResultSub', { n: analysis.total })

  const badgeState = !pattern ? ' is-idle' : !compiled.ok ? ' is-error' : ''
  const badgeText = !pattern
    ? t('toolbox.rexWait')
    : !compiled.ok
      ? t('toolbox.rexBadgeErr')
      : t('toolbox.rexBadgeHits', { n: analysis.total })

  const footStatus = !compiled.ok ? (
    <span className="tk-rx-soft-badge is-error">{t('toolbox.rexBadgeErr')}</span>
  ) : !pattern ? (
    <span className="tk-rx-soft-badge is-idle">{t('toolbox.rexWait')}</span>
  ) : !text ? (
    <span className="tk-rx-soft-badge is-idle">{t('toolbox.rexNeedText')}</span>
  ) : tab === 'matches' ? (
    <span className="tk-rx-soft-badge">{t('toolbox.rexDone', { n: analysis.total })}</span>
  ) : (
    <span className="tk-rx-soft-badge">{t('toolbox.rexReplaceDone')}</span>
  )

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app tk-rx-app">
        <section className="tk-s2t-shell tk-rx-console" aria-label={t('toolbox.rexGroupPattern')}>
          <div className="tk-s2t-face tk-rx-console-face">
            <div className="tk-rx-console-row">
              <div className="tk-s2t-brand tk-rx-brand">
                <span className="tk-s2t-mark" aria-hidden="true">
                  <DialogIcon name="search" size={18} />
                </span>
                <div className="tk-s2t-brand-text">
                  <span className="tk-s2t-kicker">REGEX · MATCH</span>
                  <h1>{t('toolbox.regex')}</h1>
                </div>
              </div>

              <span className={`tk-rx-badge${badgeState}`}>{badgeText}</span>

              <div className={`tk-rx-rule${compiled.ok ? '' : ' is-error'}`}>
                <span className="tk-rx-slash" aria-hidden="true">/</span>
                <input
                  className="tk-rx-pattern"
                  value={pattern}
                  onChange={(e) => {
                    setPattern(e.target.value)
                    setCopied(false)
                  }}
                  placeholder={t('toolbox.rexPatternPh')}
                  aria-label={t('toolbox.rexPattern')}
                  spellCheck={false}
                  autoComplete="off"
                />
                <span className="tk-rx-slash" aria-hidden="true">/{flags}</span>
              </div>

              <div className="tk-rx-flags" role="group" aria-label={t('toolbox.rexFlags')}>
                {FLAGS.map((flag) => (
                  <button
                    key={flag}
                    type="button"
                    className={`tk-rx-flag${flags.includes(flag) ? ' on' : ''}`}
                    aria-pressed={flags.includes(flag)}
                    onClick={() => toggleFlag(flag)}
                  >
                    {flag}
                  </button>
                ))}
              </div>

              <div className="tk-rx-tpl" role="group" aria-label={t('toolbox.rexGroupTpl')}>
                <Select
                  value={tplPick}
                  onValueChange={(id) => {
                    applyTemplate(id)
                    setTplPick(NO_TEMPLATE)
                  }}
                >
                  <SelectTrigger className="tk-rx-select-trigger" aria-label={t('toolbox.rexTemplate')}>
                    <SelectValue placeholder={t('toolbox.rexTemplatePick')} />
                  </SelectTrigger>
                  <SelectContent className="tk-rx-select-menu" position="popper" align="end">
                    {TEMPLATES.map((tpl) => (
                      <SelectItem key={tpl.id} value={tpl.id}>
                        {t(tpl.label)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        </section>

        <div className="tk-rx-split">
          <section className="tk-s2t-shell tk-s2t-card tk-rx-card">
            <div className="tk-s2t-face tk-s2t-card-face tk-rx-card-face">
              <header className="tk-s2t-card-head tk-rx-card-head">
                <span className="tk-s2t-card-ic">
                  <DialogIcon name="text" size={15} />
                </span>
                <div className="tk-rx-card-titles">
                  <h3>{t('toolbox.rexTestTitle')}</h3>
                  <p>{t('toolbox.rexTestSub')}</p>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-rx-actions">
                  <button type="button" className="tk-rx-pill" onClick={() => void pasteText()}>
                    <DialogIcon name="import" size={12} />
                    <span>{t('toolbox.paste')}</span>
                  </button>
                  <button type="button" className="tk-rx-pill is-danger" onClick={clearText}>
                    <DialogIcon name="trash" size={12} />
                    <span>{t('toolbox.clear')}</span>
                  </button>
                </div>
              </header>

              <div className="tk-rx-body">
                <textarea
                  ref={textRef}
                  className="tk-rx-textarea is-editor"
                  value={text}
                  onChange={(e) => applyText(e.target.value)}
                  placeholder={t('toolbox.rexTestPh')}
                  aria-label={t('toolbox.rexTestTitle')}
                  spellCheck={false}
                  wrap="soft"
                />
                <div
                  className={`tk-rx-highlight${compiled.ok ? '' : ' is-error'}`}
                  aria-live="polite"
                >
                  {analysis.nodes && analysis.nodes.length ? (
                    analysis.nodes
                  ) : (
                    <span className="tk-rx-muted">{t('toolbox.rexEmpty')}</span>
                  )}
                </div>
              </div>

              <footer className="tk-s2t-card-foot tk-rx-card-foot">
                <span className="tk-rx-foot-note" {...tipProps(t('toolbox.rexFlagsNote'))}>
                  {t('toolbox.rexFlagsNote')}
                </span>
              </footer>
            </div>
          </section>

          <section className="tk-s2t-shell tk-s2t-card tk-rx-card">
            <div className="tk-s2t-face tk-s2t-card-face tk-rx-card-face">
              <header className="tk-s2t-card-head tk-rx-card-head">
                <span className="tk-s2t-card-ic is-purple">
                  <DialogIcon name="search" size={15} />
                </span>
                <div className="tk-rx-card-titles">
                  <h3>{t('toolbox.rexResultTitle')}</h3>
                  <p {...tipProps(resultSub)}>{resultSub}</p>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-rx-actions">
                  <div className="tk-rx-seg" role="tablist" aria-label={t('toolbox.rexResultTitle')}>
                    <button
                      type="button"
                      role="tab"
                      className={tab === 'matches' ? 'on' : ''}
                      aria-selected={tab === 'matches'}
                      onClick={() => {
                        setTab('matches')
                        setCopied(false)
                      }}
                    >
                      <span>{t('toolbox.rexTabMatches')}</span>
                      {compiled.ok && pattern ? <em>{analysis.total}</em> : null}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      className={tab === 'replace' ? 'on' : ''}
                      aria-selected={tab === 'replace'}
                      onClick={() => {
                        setTab('replace')
                        setCopied(false)
                      }}
                    >
                      <span>{t('toolbox.rexTabReplace')}</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    className={`tk-rx-copy${copied ? ' is-copied' : ''}`}
                    disabled={!canCopy}
                    onClick={() => void copyOut()}
                  >
                    <DialogIcon name={copied ? 'check' : 'copy'} size={13} />
                    <span>{copied ? t('toolbox.copied') : t('toolbox.copy')}</span>
                  </button>
                </div>
              </header>

              <div className="tk-rx-body" role="tabpanel">
                {!compiled.ok ? (
                  <div className="tk-rx-empty is-error" role="alert">
                    {t('toolbox.rexErr', { msg: errText })}
                  </div>
                ) : !pattern ? (
                  <div className="tk-rx-empty">{t('toolbox.rexNeedPattern')}</div>
                ) : tab === 'matches' ? (
                  !text ? (
                    <div className="tk-rx-empty">{t('toolbox.rexNeedText')}</div>
                  ) : analysis.matches.length ? (
                    <>
                      <div className="tk-rx-match-list">
                        {analysis.matches.map((m) => (
                          <div key={m.index} className="tk-rx-match-card">
                            <span className="tk-rx-idx">#{m.index}</span>
                            <code className="tk-rx-val">{m.value || '∅'}</code>
                            <span className="tk-rx-pos">@{m.start}</span>
                            {m.groups.length ? (
                              <div className="tk-rx-groups">
                                {m.groups.map((g, gi) => (
                                  <span key={gi} className="tk-rx-group-chip">
                                    ${gi + 1} = {g || '∅'}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        ))}
                      </div>
                      {analysis.truncated ? (
                        <div className="tk-rx-truncated">{t('toolbox.rexTruncated')}</div>
                      ) : null}
                    </>
                  ) : (
                    <div className="tk-rx-empty">{t('toolbox.rexNoMatch')}</div>
                  )
                ) : (
                  <div className="tk-rx-replace-pane" role="group" aria-label={t('toolbox.rexGroupReplace')}>
                    <input
                      className="tk-rx-replace-input"
                      value={replacement}
                      onChange={(e) => {
                        setReplacement(e.target.value)
                        setCopied(false)
                      }}
                      placeholder={`${t('toolbox.rexReplaceWith')} · ${t('toolbox.rexReplaceHint')}`}
                      aria-label={t('toolbox.rexReplaceWith')}
                      spellCheck={false}
                      autoComplete="off"
                    />
                    <textarea
                      className="tk-rx-textarea is-result"
                      value={replaced.ok ? replaced.text : ''}
                      readOnly
                      placeholder={t('toolbox.rexReplaceEmpty')}
                      aria-label={t('toolbox.rexTabReplace')}
                      spellCheck={false}
                      wrap="soft"
                    />
                  </div>
                )}
              </div>

              <footer className="tk-s2t-card-foot tk-rx-card-foot">
                {footStatus}
                <span className="tk-rx-foot-note is-hint" {...tipProps(t('toolbox.rexNote'))}>
                  {t('toolbox.rexNote')}
                </span>
              </footer>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}