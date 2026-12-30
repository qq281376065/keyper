import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { api, isElectron } from '@/api'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { useToastCopy } from './common'
import {
  analyzeSql,
  findSqlPair,
  sqlFormat,
  sqlHighlight,
  sqlMinify,
  validateSql,
  type SqlAnalysis,
  type SqlColumnRef,
  type SqlDialect,
  type SqlIssue,
  type SqlIssueCode,
  type SqlKwCase,
  type SqlTableRef,
  type SqlHighlightToken,
  type SqlWarning,
  type SqlWarningCode,
} from './dev/sql'

const MAX_SQL_FILE = 5 * 1024 * 1024
const MAX_PAIR_SCAN = 300_000
const MAX_HIGHLIGHT = 120_000
const MAX_SEARCH_MARKS = 300
const SQL_PREFS_KEY = 'toolbox.sql.prefs.v1'

const SQL_SAMPLE = `-- 统计活跃用户的下单情况（示例）
select u.id, u.name, u.email, count(o.id) as order_count, sum(o.amount) as total_amount,
case when sum(o.amount) > 10000 then 'VIP' when sum(o.amount) > 1000 then 'GOLD' else 'NORMAL' end as level
from users u
left join orders o on o.user_id = u.id and o.status in ('paid', 'shipped')
where u.status = 'active' and u.created_at >= '2024-01-01'
and (u.city = 'Beijing' or u.city = 'Shanghai')
group by u.id, u.name, u.email
having count(o.id) > 0
order by total_amount desc, u.id asc
limit 50;`

type SqlMode = 'format' | 'minify'
type SqlIndent = 2 | 4 | 'tab'
type SqlTemplate = 'select' | 'join' | 'cte' | 'page' | 'upsert'

interface SqlPrefs {
  dialect: SqlDialect
  indent: SqlIndent
  kwCase: SqlKwCase
  fnCase: SqlKwCase
  comma: 'after' | 'before'
  andOrBreak: boolean
  joinOnBreak: boolean
  caseBreak: boolean
  shortQuery: boolean
  multiStmtBlank: boolean
  formatKeepComment: boolean
  ensureSemicolon: boolean
  minifyKeepComment: boolean
}

const DEFAULT_PREFS: SqlPrefs = {
  dialect: 'standard',
  indent: 2,
  kwCase: 'upper',
  fnCase: 'upper',
  comma: 'after',
  andOrBreak: true,
  joinOnBreak: true,
  caseBreak: true,
  shortQuery: false,
  multiStmtBlank: true,
  formatKeepComment: true,
  ensureSemicolon: false,
  minifyKeepComment: false,
}

function loadSqlPrefs(): SqlPrefs {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_PREFS
    const raw = localStorage.getItem(SQL_PREFS_KEY)
    if (!raw) return DEFAULT_PREFS
    const p = JSON.parse(raw) as Partial<SqlPrefs>
    const dialect: SqlDialect = ['standard', 'mysql', 'postgres', 'sqlserver', 'oracle'].includes(
      p.dialect as string,
    )
      ? (p.dialect as SqlDialect)
      : DEFAULT_PREFS.dialect
    const kwCase: SqlKwCase = ['upper', 'lower', 'keep'].includes(p.kwCase as string)
      ? (p.kwCase as SqlKwCase)
      : DEFAULT_PREFS.kwCase
    const fnCase: SqlKwCase = ['upper', 'lower', 'keep'].includes(p.fnCase as string)
      ? (p.fnCase as SqlKwCase)
      : DEFAULT_PREFS.fnCase
    return {
      ...DEFAULT_PREFS,
      ...p,
      dialect,
      indent: p.indent === 4 || p.indent === 'tab' ? p.indent : 2,
      kwCase,
      fnCase,
      comma: p.comma === 'before' ? 'before' : 'after',
      andOrBreak: p.andOrBreak !== undefined ? !!p.andOrBreak : DEFAULT_PREFS.andOrBreak,
      joinOnBreak: p.joinOnBreak !== undefined ? !!p.joinOnBreak : DEFAULT_PREFS.joinOnBreak,
      caseBreak: p.caseBreak !== undefined ? !!p.caseBreak : DEFAULT_PREFS.caseBreak,
      shortQuery: !!p.shortQuery,
      multiStmtBlank: p.multiStmtBlank !== undefined ? !!p.multiStmtBlank : DEFAULT_PREFS.multiStmtBlank,
      formatKeepComment:
        p.formatKeepComment !== undefined ? !!p.formatKeepComment : DEFAULT_PREFS.formatKeepComment,
      ensureSemicolon: !!p.ensureSemicolon,
      minifyKeepComment: !!p.minifyKeepComment,
    }
  } catch {
    return DEFAULT_PREFS
  }
}

function saveSqlPrefs(prefs: SqlPrefs) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SQL_PREFS_KEY, JSON.stringify(prefs))
    }
  } catch {
    // 忽略存储配额/隐私模式错误
  }
}

const CASE_OPTIONS: Array<{ value: SqlKwCase; label: MsgKey }> = [
  { value: 'upper', label: 'toolbox.sqlCaseUpper' },
  { value: 'lower', label: 'toolbox.sqlCaseLower' },
  { value: 'keep', label: 'toolbox.sqlCaseKeep' },
]

const DIALECT_OPTIONS: Array<{ value: SqlDialect; label: MsgKey }> = [
  { value: 'standard', label: 'toolbox.sqlDialectStandard' },
  { value: 'mysql', label: 'toolbox.sqlDialectMysql' },
  { value: 'postgres', label: 'toolbox.sqlDialectPostgres' },
  { value: 'sqlserver', label: 'toolbox.sqlDialectSqlserver' },
  { value: 'oracle', label: 'toolbox.sqlDialectOracle' },
]

const INDENT_OPTIONS: Array<{ value: SqlIndent; label: MsgKey }> = [
  { value: 2, label: 'toolbox.sqlIndent2' },
  { value: 4, label: 'toolbox.sqlIndent4' },
  { value: 'tab', label: 'toolbox.sqlIndentTab' },
]

const TEMPLATE_OPTIONS: Array<{ id: SqlTemplate; label: MsgKey }> = [
  { id: 'select', label: 'toolbox.sqlTplSelect' },
  { id: 'join', label: 'toolbox.sqlTplJoin' },
  { id: 'cte', label: 'toolbox.sqlTplCte' },
  { id: 'page', label: 'toolbox.sqlTplPage' },
  { id: 'upsert', label: 'toolbox.sqlTplUpsert' },
]

type FormatToggleKey =
  | 'andOrBreak'
  | 'joinOnBreak'
  | 'caseBreak'
  | 'shortQuery'
  | 'multiStmtBlank'
  | 'formatKeepComment'
  | 'ensureSemicolon'

const FORMAT_TOGGLES: Array<{ key: FormatToggleKey; label: MsgKey }> = [
  { key: 'andOrBreak', label: 'toolbox.sqlOptAndOr' },
  { key: 'joinOnBreak', label: 'toolbox.sqlOptJoinOn' },
  { key: 'caseBreak', label: 'toolbox.sqlOptCaseBreak' },
  { key: 'shortQuery', label: 'toolbox.sqlOptShortQuery' },
  { key: 'multiStmtBlank', label: 'toolbox.sqlOptMultiBlank' },
  { key: 'formatKeepComment', label: 'toolbox.sqlOptFormatKeepComment' },
  { key: 'ensureSemicolon', label: 'toolbox.sqlOptSemicolon' },
]

const ISSUE_LABEL: Record<SqlIssueCode, MsgKey> = {
  'unterminated-string': 'toolbox.sqlIssueUnterminatedString',
  'unterminated-comment': 'toolbox.sqlIssueUnterminatedComment',
  'unterminated-identifier': 'toolbox.sqlIssueUnterminatedIdentifier',
  'unclosed-paren': 'toolbox.sqlIssueUnclosedParen',
  'extra-paren': 'toolbox.sqlIssueExtraParen',
  'unclosed-bracket': 'toolbox.sqlIssueUnclosedBracket',
  'extra-bracket': 'toolbox.sqlIssueExtraBracket',
  'unclosed-case': 'toolbox.sqlIssueUnclosedCase',
  'unclosed-begin': 'toolbox.sqlIssueUnclosedBegin',
  'unmatched-end': 'toolbox.sqlIssueUnmatchedEnd',
}

const WARNING_LABEL: Record<SqlWarningCode, MsgKey> = {
  'select-star': 'toolbox.sqlWarnSelectStar',
  'update-no-where': 'toolbox.sqlWarnUpdateNoWhere',
  'delete-no-where': 'toolbox.sqlWarnDeleteNoWhere',
  'duplicate-alias': 'toolbox.sqlWarnDuplicateAlias',
}

const AUTO_PAIRS: Record<string, string> = {
  '(': ')',
  '[': ']',
  "'": "'",
  '"': '"',
  '`': '`',
}

function buildTemplate(kind: SqlTemplate, dialect: SqlDialect): string {
  if (kind === 'select') {
    return `SELECT
  u.id,
  u.name,
  u.email
FROM users u
WHERE u.status = 'active'
ORDER BY u.id DESC;`
  }
  if (kind === 'join') {
    return `SELECT
  u.id,
  u.name,
  COUNT(o.id) AS order_count
FROM users u
LEFT JOIN orders o ON o.user_id = u.id
WHERE u.status = 'active'
GROUP BY u.id, u.name
ORDER BY order_count DESC;`
  }
  if (kind === 'cte') {
    return `WITH active_users AS (
  SELECT
    id,
    name,
    email
  FROM users
  WHERE status = 'active'
)
SELECT
  a.id,
  a.name,
  COUNT(o.id) AS order_count
FROM active_users a
LEFT JOIN orders o ON o.user_id = a.id
GROUP BY a.id, a.name;`
  }
  if (kind === 'page') {
    if (dialect === 'sqlserver' || dialect === 'oracle') {
      return `SELECT
  id,
  name,
  email
FROM users
ORDER BY id DESC
OFFSET 0 ROWS FETCH NEXT 20 ROWS ONLY;`
    }
    return `SELECT
  id,
  name,
  email
FROM users
ORDER BY id DESC
LIMIT 20 OFFSET 0;`
  }
  if (dialect === 'mysql') {
    return `INSERT INTO users (id, name, email)
VALUES (1, 'Alice', 'alice@example.com')
ON DUPLICATE KEY UPDATE
  name = VALUES(name),
  email = VALUES(email);`
  }
  if (dialect === 'postgres') {
    return `INSERT INTO users (id, name, email)
VALUES (1, 'Alice', 'alice@example.com')
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email;`
  }
  if (dialect === 'sqlserver') {
    return `MERGE INTO users AS t
USING (SELECT 1 AS id, 'Alice' AS name, 'alice@example.com' AS email) AS s
ON t.id = s.id
WHEN MATCHED THEN UPDATE SET t.name = s.name, t.email = s.email
WHEN NOT MATCHED THEN INSERT (id, name, email) VALUES (s.id, s.name, s.email);`
  }
  if (dialect === 'oracle') {
    return `MERGE INTO users t
USING (SELECT 1 AS id, 'Alice' AS name, 'alice@example.com' AS email FROM dual) s
ON (t.id = s.id)
WHEN MATCHED THEN UPDATE SET t.name = s.name, t.email = s.email
WHEN NOT MATCHED THEN INSERT (t.id, t.name, t.email) VALUES (s.id, s.name, s.email);`
  }
  return `INSERT INTO users (id, name, email)
VALUES (1, 'Alice', 'alice@example.com')
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email;`
}

function lineSnippet(src: string, line: number): string {
  const raw = src.split(/\r?\n/)[Math.max(0, line - 1)] ?? ''
  const s = raw.replace(/\s+/g, ' ').trim()
  return s.length > 64 ? s.slice(0, 63) + '…' : s
}

function countMatches(text: string, query: string): number {
  if (!text || !query) return 0
  const lower = text.toLowerCase()
  const q = query.toLowerCase()
  let pos = 0
  let n = 0
  let idx = lower.indexOf(q, pos)
  while (idx >= 0) {
    n++
    pos = idx + q.length
    idx = lower.indexOf(q, pos)
  }
  return n
}

export function SqlFormatTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const outputPreRef = useRef<HTMLPreElement | null>(null)

  const [prefs, setPrefs] = useState<SqlPrefs>(loadSqlPrefs)
  const [input, setInput] = useState(SQL_SAMPLE)
  const [mode, setMode] = useState<SqlMode>('format')
  const [cursorPos, setCursorPos] = useState(0)
  const [dragOver, setDragOver] = useState(false)
  const [outSearch, setOutSearch] = useState('')
  const [wrap, setWrap] = useState(true)

  useEffect(() => {
    saveSqlPrefs(prefs)
  }, [prefs])

  const updatePrefs = useCallback((patch: Partial<SqlPrefs>) => {
    setPrefs((prev) => ({ ...prev, ...patch }))
  }, [])

  const resetPrefs = useCallback(() => {
    setPrefs(DEFAULT_PREFS)
    globalActions.notify('ok', t('toolbox.sqlToastReset'))
  }, [t])

  const deferredInput = useDeferredValue(input)
  const processing = input !== deferredInput
  const hasInput = deferredInput.trim().length > 0

  const result = useMemo<
    { ok: true; out: string } | { ok: false; out: string; error: string }
  >(() => {
    if (!hasInput) return { ok: true, out: '' }
    try {
      const out =
        mode === 'format'
          ? sqlFormat(deferredInput, {
              indent: prefs.indent,
              kwCase: prefs.kwCase,
              fnCase: prefs.fnCase,
              comma: prefs.comma,
              dialect: prefs.dialect,
              andOrBreak: prefs.andOrBreak,
              joinOnBreak: prefs.joinOnBreak,
              caseBreak: prefs.caseBreak,
              keepComment: prefs.formatKeepComment,
              shortQuery: prefs.shortQuery,
              multiStmtBlank: prefs.multiStmtBlank,
              ensureSemicolon: prefs.ensureSemicolon,
            })
          : sqlMinify(deferredInput, {
              kwCase: prefs.kwCase,
              fnCase: prefs.fnCase,
              keepComment: prefs.minifyKeepComment,
              dialect: prefs.dialect,
            })
      return { ok: true, out }
    } catch (e) {
      return { ok: false, out: '', error: e instanceof Error ? e.message : String(e) }
    }
  }, [hasInput, deferredInput, mode, prefs])

  const validation = useMemo(
    () =>
      hasInput
        ? validateSql(deferredInput, prefs.dialect)
        : { ok: true, issues: [] as SqlIssue[] },
    [deferredInput, hasInput, prefs.dialect],
  )
  const issues = validation.issues

  const analysis = useMemo<SqlAnalysis>(
    () => analyzeSql(deferredInput, t('toolbox.sqlSubq'), prefs.dialect),
    [deferredInput, t, prefs.dialect],
  )

  const out = !processing && result.ok ? result.out : ''
  const inputLines = input ? input.split('\n').length : 0
  const outputLines = out ? out.split('\n').length : 0
  const modeName = mode === 'format' ? t('toolbox.sqlModeFormat') : t('toolbox.sqlModeMinify')

  const indentDesc =
    prefs.indent === 'tab'
      ? t('toolbox.sqlTabIndentLabel')
      : t('toolbox.sqlSpacesIndentLabel', { n: prefs.indent })
  const commaLabel =
    prefs.comma === 'after' ? t('toolbox.sqlCommaAfter') : t('toolbox.sqlCommaBefore')
  const outputSub =
    mode === 'format'
      ? t('toolbox.sqlOutputSubFormat2', { indent: indentDesc, comma: commaLabel })
      : prefs.minifyKeepComment
        ? t('toolbox.sqlOutputSubMinifyKeep')
        : t('toolbox.sqlOutputSubMinify')

  const status = useMemo<{ kind: 'ok' | 'err'; text: string } | null>(() => {
    if (!hasInput) return null
    if (!result.ok) {
      return { kind: 'err', text: t('toolbox.sqlErr', { msg: result.error || '' }) }
    }
    if (issues.length) {
      const first = issues[0]
      return {
        kind: 'err',
        text: t('toolbox.sqlIssueStatus', {
          line: first.line,
          col: first.col,
          msg: t(ISSUE_LABEL[first.code]),
        }),
      }
    }
    const done =
      mode === 'format'
        ? t('toolbox.sqlDone', { lines: out ? out.split('\n').length : 0, chars: out.length })
        : t('toolbox.sqlDoneMinify', { n: out.length })
    return { kind: 'ok', text: `${done} · ${t('toolbox.sqlValidateOk')}` }
  }, [hasInput, result, issues, mode, out, t])

  const statusText = status
    ? status.text
    : !hasInput
      ? t('toolbox.sqlStatusEmpty', { mode: modeName })
      : t('toolbox.sqlStatusIdle', { mode: modeName })

  const badgeTone = !hasInput || !status ? '' : status.kind === 'ok' ? ' is-ok' : ' is-err'
  const badgeText =
    !hasInput || !status
      ? t('toolbox.sqlBadgeReady')
      : status.kind === 'ok'
        ? t('toolbox.sqlBadgeDone')
        : t('toolbox.sqlBadgeErr')
  const tone = status ? (status.kind === 'ok' ? ' is-ok' : ' is-err') : ''
  const statusIcon: DialogIconName = status
    ? status.kind === 'err'
      ? 'warning'
      : 'check'
    : 'shield'

  const pairInfo = useMemo(() => {
    if (!input || input.length > MAX_PAIR_SCAN) return null
    return findSqlPair(input, cursorPos)
  }, [input, cursorPos])

  const outputTooLarge = out.length > MAX_HIGHLIGHT
  const highlightTokens = useMemo<SqlHighlightToken[] | null>(() => {
    if (!out || outputTooLarge) return null
    return sqlHighlight(out, prefs.dialect)
  }, [out, outputTooLarge, prefs.dialect])

  const searchQuery = outSearch.trim()
  const searchCount = useMemo(() => {
    if (!searchQuery || !out) return 0
    if (!highlightTokens) return countMatches(out, searchQuery)
    let n = 0
    for (const tk of highlightTokens) n += countMatches(tk.v, searchQuery)
    return n
  }, [searchQuery, out, highlightTokens])

  useEffect(() => {
    if (!searchQuery) return
    const el = outputPreRef.current?.querySelector('mark.tk-sql-hit') as HTMLElement | null
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [searchQuery, out, wrap])

  const focusInput = useCallback(() => {
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [])

  const applyInput = useCallback((text: string) => {
    setInput(text)
    setCursorPos(0)
    setOutSearch('')
    requestAnimationFrame(() => {
      const el = inputRef.current
      if (el) {
        el.scrollTop = 0
        el.scrollLeft = 0
      }
    })
  }, [])

  const jumpToPosition = useCallback(
    (pos: number, line: number, len = 1) => {
      const el = inputRef.current
      if (!el) return
      const start = Math.max(0, Math.min(input.length, pos))
      const end = Math.min(input.length, start + Math.max(1, len))
      el.focus()
      el.setSelectionRange(start, end)
      setCursorPos(start)
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 18
      el.scrollTop = Math.max(0, (line - 1) * lineHeight - el.clientHeight / 3)
    },
    [input],
  )

  const jumpToIssue = useCallback(
    (issue: SqlIssue) => {
      const nl = input.indexOf('\n', issue.pos)
      const end = nl < 0 ? input.length : nl
      jumpToPosition(issue.pos, issue.line, Math.max(1, end - issue.pos))
    },
    [input, jumpToPosition],
  )

  const jumpToTable = useCallback(
    (tb: SqlTableRef) => {
      const base = tb.name.split('（')[0]
      jumpToPosition(tb.pos, tb.line, Math.max(1, base.length))
    },
    [jumpToPosition],
  )

  const jumpToColumn = useCallback(
    (col: SqlColumnRef) => {
      jumpToPosition(col.pos, col.line, Math.max(1, col.expr.length))
    },
    [jumpToPosition],
  )

  const jumpToWarning = useCallback(
    (w: SqlWarning) => {
      jumpToPosition(w.pos, w.line, Math.max(1, w.detail ? w.detail.length : 1))
    },
    [jumpToPosition],
  )

  const jumpToPair = useCallback(() => {
    if (!pairInfo) return
    if (pairInfo.role === 'open') {
      jumpToPosition(pairInfo.closePos, pairInfo.closeLine, 1)
    } else {
      jumpToPosition(pairInfo.openPos, pairInfo.openLine, 1)
    }
  }, [pairInfo, jumpToPosition])

  const warningText = useCallback(
    (w: SqlWarning) => {
      const base = t(WARNING_LABEL[w.code])
      return w.detail ? `${base} · ${w.detail}` : base
    },
    [t],
  )

  const pasteInput = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text) {
        globalActions.notify('err', t('toolbox.dcToastPasteEmpty'))
        return
      }
      applyInput(text)
      globalActions.notify('ok', t('toolbox.dcToastPasted'))
      focusInput()
    } catch {
      globalActions.notify('err', t('toolbox.pasteFailed'))
    }
  }, [applyInput, focusInput, t])

  const fillSample = useCallback(() => {
    applyInput(SQL_SAMPLE)
    setMode('format')
    globalActions.notify('ok', t('toolbox.dcToastSample'))
    focusInput()
  }, [applyInput, focusInput, t])

  const clearInput = useCallback(() => {
    applyInput('')
    focusInput()
  }, [applyInput, focusInput])

  const loadFile = useCallback(
    async (file: File) => {
      if (file.size > MAX_SQL_FILE) {
        globalActions.notify('err', t('toolbox.sqlFileTooLarge'))
        return
      }
      try {
        const text = await file.text()
        applyInput(text)
        globalActions.notify('ok', t('toolbox.sqlToastImported', { name: file.name }))
        focusInput()
      } catch {
        globalActions.notify('err', t('toolbox.sqlImportFail'))
      }
    },
    [applyInput, focusInput, t],
  )

  const pickFile = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const handleFileChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0]
      if (f) void loadFile(f)
      e.target.value = ''
    },
    [loadFile],
  )

  const onDragOver = useCallback((e: ReactDragEvent<HTMLElement>) => {
    if (e.dataTransfer.types?.includes('Files')) {
      e.preventDefault()
      setDragOver(true)
    }
  }, [])

  const onDragLeave = useCallback((e: ReactDragEvent<HTMLElement>) => {
    const next = e.relatedTarget as Node | null
    if (next && e.currentTarget.contains(next)) return
    setDragOver(false)
  }, [])

  const onDrop = useCallback(
    (e: ReactDragEvent<HTMLElement>) => {
      if (!e.dataTransfer.files?.length) return
      e.preventDefault()
      setDragOver(false)
      const f = e.dataTransfer.files[0]
      if (f) void loadFile(f)
    },
    [loadFile],
  )

  const exportResult = useCallback(async () => {
    if (!out) return
    const name = mode === 'format' ? 'formatted.sql' : 'minified.sql'
    try {
      const res = await api.file.saveText({
        suggestedName: name,
        content: out,
        filters: [
          { name: 'SQL', extensions: ['sql'] },
          { name: t('ipc.allFiles'), extensions: ['*'] },
        ],
      })
      if (!res.ok) {
        globalActions.notify('err', res.error || t('toolbox.sqlExportFail'))
        return
      }
      if (!res.data.saved) {
        globalActions.notify('ok', t('common.exportCancelled'))
        return
      }
      if (isElectron) {
        globalActions.notify(
          'ok',
          t('common.exportedPath', { path: res.data.path ?? t('common.localFile') }),
        )
      } else {
        globalActions.notify('ok', t('toolbox.sqlToastDownloaded', { name }))
      }
    } catch {
      globalActions.notify('err', t('toolbox.sqlExportFail'))
    }
  }, [mode, out, t])

  const applyTemplate = useCallback(
    (kind: SqlTemplate) => {
      const sql = buildTemplate(kind, prefs.dialect)
      applyInput(sql)
      setMode('format')
      const opt = TEMPLATE_OPTIONS.find((x) => x.id === kind)
      if (opt) globalActions.notify('ok', t('toolbox.sqlToastTemplate', { name: t(opt.label) }))
      focusInput()
    },
    [applyInput, focusInput, prefs.dialect, t],
  )

  const handleInputKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (e.nativeEvent.isComposing) return
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault()
        setMode('format')
        globalActions.notify('ok', t('toolbox.sqlToastFormatted'))
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const ta = e.currentTarget
      const start = ta.selectionStart
      const end = ta.selectionEnd
      const closing = [')', ']', "'", '"', '`']
      if (start === end && closing.includes(e.key) && input[start] === e.key) {
        e.preventDefault()
        const pos = start + 1
        ta.setSelectionRange(pos, pos)
        setCursorPos(pos)
        return
      }
      const close = AUTO_PAIRS[e.key]
      if (!close) return
      e.preventDefault()
      if (start !== end) {
        const next = input.slice(0, start) + e.key + input.slice(start, end) + close + input.slice(end)
        setInput(next)
        setCursorPos(start + 1)
        requestAnimationFrame(() => {
          const el = inputRef.current
          if (!el) return
          el.focus()
          el.setSelectionRange(start + 1, end + 1)
        })
        return
      }
      const prevChar = input[start - 1] ?? ''
      const nextChar = input[start] ?? ''
      if (
        ["'", '"', '`'].includes(e.key) &&
        /[A-Za-z0-9_$]/.test(prevChar) &&
        /[A-Za-z0-9_$]/.test(nextChar)
      ) {
        return
      }
      if (!['(', '['].includes(e.key) && /[A-Za-z0-9_$]/.test(nextChar)) {
        return
      }
      const next = input.slice(0, start) + e.key + close + input.slice(end)
      setInput(next)
      setCursorPos(start + 1)
      requestAnimationFrame(() => {
        const el = inputRef.current
        if (!el) return
        el.focus()
        el.setSelectionRange(start + 1, start + 1)
      })
    },
    [input, t],
  )

  const renderSearchText = useCallback(
    (text: string, keyPrefix: string): ReactNode => {
      if (!searchQuery || !text) return text
      const lower = text.toLowerCase()
      const q = searchQuery.toLowerCase()
      let idx = lower.indexOf(q)
      if (idx < 0) return text
      const nodes: ReactNode[] = []
      let pos = 0
      let hit = 0
      while (idx >= 0 && hit < MAX_SEARCH_MARKS) {
        if (idx > pos) nodes.push(text.slice(pos, idx))
        nodes.push(
          <mark key={`${keyPrefix}-m${hit}`} className="tk-sql-hit">
            {text.slice(idx, idx + q.length)}
          </mark>,
        )
        pos = idx + q.length
        hit++
        idx = lower.indexOf(q, pos)
      }
      if (pos < text.length) nodes.push(text.slice(pos))
      return nodes
    },
    [searchQuery],
  )

  const renderOutput = (): ReactNode => {
    if (!out) return null
    if (!highlightTokens) return <span key="raw">{renderSearchText(out, 'raw')}</span>
    return highlightTokens.map((tk, idx) => {
      const inner = renderSearchText(tk.v, `t${idx}`)
      if (tk.t === 'ws' || tk.t === 'id') return <span key={idx}>{inner}</span>
      return (
        <span key={idx} className={`tk-sql-tok is-${tk.t}`}>
          {inner}
        </span>
      )
    })
  }

  const shownTables = analysis.tables.slice(0, 2)
  const pairTargetChar = pairInfo
    ? pairInfo.role === 'open'
      ? pairInfo.closeChar
      : pairInfo.openChar
    : ''
  const pairTargetLine = pairInfo
    ? pairInfo.role === 'open'
      ? pairInfo.closeLine
      : pairInfo.openLine
    : 1
  const pairTargetCol = pairInfo
    ? pairInfo.role === 'open'
      ? pairInfo.closeCol
      : pairInfo.openCol
    : 1

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-dc-app tk-sql-app">
        <div className="tk-sql-layout">
          <div className="tk-s2t-shell tk-sql-side-shell">
            <aside className="tk-s2t-face tk-sql-side">
              <div className="tk-dc-brand">
                <span className="tk-dc-mark" aria-hidden="true">
                  <DialogIcon name="database" size={20} />
                </span>
                <div className="tk-dc-brand-text">
                  <span className="tk-dc-kicker">QUERY · FORMAT</span>
                  <h1>{t('toolbox.sqlfmt')}</h1>
                </div>
                <span className={`tk-dc-badge${badgeTone}`}>{badgeText}</span>
              </div>

              <div className="tk-sql-side-scroll">
                <section className="tk-dc-group">
                  <div className="tk-dc-group-head">
                    <DialogIcon name="sliders" size={13} />
                    <span>{t('toolbox.sqlGroupMode')}</span>
                  </div>
                  <div className="tk-s2t-pair" role="group" aria-label={t('toolbox.sqlGroupMode')}>
                    <button
                      type="button"
                      className={mode === 'format' ? 'on' : ''}
                      aria-pressed={mode === 'format'}
                      onClick={() => setMode('format')}
                    >
                      <DialogIcon name="text" size={13} />
                      <span>{t('toolbox.sqlModeFormat')}</span>
                    </button>
                    <button
                      type="button"
                      className={mode === 'minify' ? 'on' : ''}
                      aria-pressed={mode === 'minify'}
                      onClick={() => setMode('minify')}
                    >
                      <DialogIcon name="collapse" size={13} />
                      <span>{t('toolbox.sqlModeMinify')}</span>
                    </button>
                  </div>
                </section>

                <section className="tk-dc-group">
                  <div className="tk-dc-group-head">
                    <DialogIcon name="globe" size={13} />
                    <span>{t('toolbox.sqlDialectGroup')}</span>
                    <span className="tk-dc-group-aside">
                      {t(DIALECT_OPTIONS.find((x) => x.value === prefs.dialect)?.label ?? 'toolbox.sqlDialectStandard')}
                    </span>
                  </div>
                  <div
                    className="tk-s2t-region tk-sql-dialect-grid"
                    style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
                    role="group"
                    aria-label={t('toolbox.sqlDialectGroup')}
                  >
                    {DIALECT_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={prefs.dialect === opt.value}
                        className={prefs.dialect === opt.value ? 'on' : ''}
                        onClick={() => updatePrefs({ dialect: opt.value })}
                      >
                        {t(opt.label)}
                      </button>
                    ))}
                  </div>
                </section>

                {mode === 'format' ? (
                  <>
                    <section className="tk-dc-group">
                      <div className="tk-dc-group-head">
                        <DialogIcon name="list" size={13} />
                        <span>{t('toolbox.sqlGroupIndent')}</span>
                        <span className="tk-dc-group-aside">
                          {prefs.indent === 'tab'
                            ? 'TAB'
                            : t('toolbox.sqlSpacesTag', { n: prefs.indent })}
                        </span>
                      </div>
                      <div
                        className="tk-s2t-region"
                        style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}
                        role="group"
                        aria-label={t('toolbox.sqlGroupIndent')}
                      >
                        {INDENT_OPTIONS.map((opt) => (
                          <button
                            key={String(opt.value)}
                            type="button"
                            aria-pressed={prefs.indent === opt.value}
                            className={prefs.indent === opt.value ? 'on' : ''}
                            onClick={() => updatePrefs({ indent: opt.value })}
                          >
                            {t(opt.label)}
                          </button>
                        ))}
                      </div>
                    </section>

                    <section className="tk-dc-group">
                      <div className="tk-dc-group-head">
                        <DialogIcon name="list" size={13} />
                        <span>{t('toolbox.sqlGroupComma')}</span>
                        <span className="tk-dc-group-aside">{commaLabel}</span>
                      </div>
                      <div
                        className="tk-s2t-region"
                        style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
                        role="group"
                        aria-label={t('toolbox.sqlGroupComma')}
                      >
                        <button
                          type="button"
                          aria-pressed={prefs.comma === 'after'}
                          className={prefs.comma === 'after' ? 'on' : ''}
                          onClick={() => updatePrefs({ comma: 'after' })}
                        >
                          {t('toolbox.sqlCommaAfter')}
                        </button>
                        <button
                          type="button"
                          aria-pressed={prefs.comma === 'before'}
                          className={prefs.comma === 'before' ? 'on' : ''}
                          onClick={() => updatePrefs({ comma: 'before' })}
                        >
                          {t('toolbox.sqlCommaBefore')}
                        </button>
                      </div>
                    </section>

                    <section className="tk-dc-group">
                      <div className="tk-dc-group-head">
                        <DialogIcon name="sliders" size={13} />
                        <span>{t('toolbox.sqlGroupFormatOpt')}</span>
                      </div>
                      <div className="tk-sql-switch-grid">
                        {FORMAT_TOGGLES.map((item) => (
                          <label key={item.key} className="tk-s2t-check tk-sql-check">
                            <span className="tk-s2t-check-text">
                              <strong>{t(item.label)}</strong>
                            </span>
                            <input
                              type="checkbox"
                              checked={prefs[item.key]}
                              onChange={(e) =>
                                setPrefs(
                                  (prev) =>
                                    ({ ...prev, [item.key]: e.target.checked }) as SqlPrefs,
                                )
                              }
                            />
                            <span className="tk-s2t-switch" aria-hidden="true" />
                          </label>
                        ))}
                      </div>
                    </section>
                  </>
                ) : (
                  <section className="tk-dc-group">
                    <div className="tk-dc-group-head">
                      <DialogIcon name="sliders" size={13} />
                      <span>{t('toolbox.sqlGroupOpt')}</span>
                    </div>
                    <label className="tk-s2t-check tk-sql-check">
                      <span className="tk-s2t-check-text tk-sql-check-text">
                        <strong>{t('toolbox.sqlKeepComment')}</strong>
                        <small>{t('toolbox.sqlKeepCommentSub')}</small>
                      </span>
                      <input
                        type="checkbox"
                        checked={prefs.minifyKeepComment}
                        onChange={(e) => updatePrefs({ minifyKeepComment: e.target.checked })}
                      />
                      <span className="tk-s2t-switch" aria-hidden="true" />
                    </label>
                  </section>
                )}

                <section className="tk-dc-group">
                  <div className="tk-dc-group-head">
                    <DialogIcon name="text" size={13} />
                    <span>{t('toolbox.sqlKeywordCase')}</span>
                  </div>
                  <div className="tk-s2t-region" role="group" aria-label={t('toolbox.sqlKeywordCase')}>
                    {CASE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={prefs.kwCase === opt.value}
                        className={prefs.kwCase === opt.value ? 'on' : ''}
                        onClick={() => updatePrefs({ kwCase: opt.value })}
                      >
                        {t(opt.label)}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="tk-dc-group">
                  <div className="tk-dc-group-head">
                    <DialogIcon name="text" size={13} />
                    <span>{t('toolbox.sqlGroupFnCase')}</span>
                  </div>
                  <div className="tk-s2t-region" role="group" aria-label={t('toolbox.sqlGroupFnCase')}>
                    {CASE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={prefs.fnCase === opt.value}
                        className={prefs.fnCase === opt.value ? 'on' : ''}
                        onClick={() => updatePrefs({ fnCase: opt.value })}
                      >
                        {t(opt.label)}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="tk-dc-group">
                  <div className="tk-dc-group-head">
                    <DialogIcon name="braces" size={13} />
                    <span>{t('toolbox.sqlGroupTemplates')}</span>
                  </div>
                  <div className="tk-sql-tpl-grid">
                    {TEMPLATE_OPTIONS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="tk-sql-tpl"
                        onClick={() => applyTemplate(item.id)}
                      >
                        {t(item.label)}
                      </button>
                    ))}
                  </div>
                </section>

                {analysis.columns.length ? (
                  <section className="tk-dc-group">
                    <div className="tk-dc-group-head">
                      <DialogIcon name="list" size={13} />
                      <span>{t('toolbox.sqlGroupColumns')}</span>
                      <span className="tk-dc-group-aside">{analysis.columns.length}</span>
                    </div>
                    <div className="tk-dc-table-list">
                      {analysis.columns.slice(0, 14).map((col, idx) => (
                        <button
                          key={`${col.pos}-${idx}`}
                          type="button"
                          className="tk-dc-table-chip tk-sql-chip-btn"
                          onClick={() => jumpToColumn(col)}
                          {...tipProps(col.expr)}
                        >
                          <b>{col.name}</b>
                        </button>
                      ))}
                      {analysis.columns.length > 14 ? (
                        <span className="tk-dc-table-chip">
                          <b>+{analysis.columns.length - 14}</b>
                        </span>
                      ) : null}
                    </div>
                  </section>
                ) : null}

                {analysis.tables.length ? (
                  <section className="tk-dc-group">
                    <div className="tk-dc-group-head">
                      <DialogIcon name="database" size={13} />
                      <span>{t('toolbox.sqlGroupTables')}</span>
                      <span className="tk-dc-group-aside">{analysis.tables.length}</span>
                    </div>
                    <div className="tk-dc-table-list">
                      {analysis.tables.map((tb, idx) => (
                        <button
                          key={`${tb.kind}-${tb.name}-${tb.alias || ''}-${idx}`}
                          type="button"
                          className={`tk-dc-table-chip tk-sql-chip-btn${
                            tb.kind === 'JOIN' ? ' is-join' : ''
                          }${tb.kind === 'CTE' ? ' is-cte' : ''}${
                            tb.kind === 'UPDATE' ? ' is-update' : ''
                          }${tb.kind === 'INSERT' ? ' is-insert' : ''}${
                            tb.kind === 'DELETE' ? ' is-delete' : ''
                          }`}
                          onClick={() => jumpToTable(tb)}
                          {...tipProps(
                            `${tb.kind} · ${tb.name}${tb.alias ? ` AS ${tb.alias}` : ''}`,
                          )}
                        >
                          <em>{tb.kind}</em>
                          <b>{tb.alias ? `${tb.name} ${tb.alias}` : tb.name}</b>
                          {tb.count > 1 ? (
                            <span className="tk-sql-chip-count">×{tb.count}</span>
                          ) : null}
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}

                {analysis.warnings.length ? (
                  <section className="tk-dc-group">
                    <div className="tk-dc-group-head">
                      <DialogIcon name="warning" size={13} />
                      <span>{t('toolbox.sqlGroupWarnings')}</span>
                      <span className="tk-dc-group-aside">{analysis.warnings.length}</span>
                    </div>
                    <div className="tk-sql-warn-list">
                      {analysis.warnings.slice(0, 6).map((w, idx) => (
                        <button
                          key={`${w.code}-${w.pos}-${idx}`}
                          type="button"
                          className="tk-sql-warn"
                          onClick={() => jumpToWarning(w)}
                          {...tipProps(warningText(w))}
                        >
                          <DialogIcon name="warning" size={12} />
                          <span>{warningText(w)}</span>
                        </button>
                      ))}
                      {analysis.warnings.length > 6 ? (
                        <span className="tk-dc-foot-meta">
                          +{analysis.warnings.length - 6}
                        </span>
                      ) : null}
                    </div>
                  </section>
                ) : null}

                <section className="tk-dc-group">
                  <div className="tk-dc-group-head">
                    <DialogIcon name="chart" size={13} />
                    <span>{t('toolbox.sqlGroupStat')}</span>
                  </div>
                  <div className="tk-dc-stat-grid tk-sql-stat-grid">
                    <div className="tk-dc-stat">
                      <span>{t('toolbox.sqlStatStmt')}</span>
                      <strong>{hasInput ? analysis.stmts : '—'}</strong>
                    </div>
                    <div className="tk-dc-stat">
                      <span>{t('toolbox.sqlStatCols')}</span>
                      <strong>{hasInput && analysis.cols !== null ? analysis.cols : '—'}</strong>
                    </div>
                    <div className="tk-dc-stat">
                      <span>{t('toolbox.sqlStatTables')}</span>
                      <strong>{hasInput ? analysis.tables.length : '—'}</strong>
                    </div>
                    <div className="tk-dc-stat">
                      <span>{t('toolbox.sqlStatCte')}</span>
                      <strong>{hasInput ? analysis.ctes.length : '—'}</strong>
                    </div>
                    <div className="tk-dc-stat">
                      <span>{t('toolbox.sqlStatUnion')}</span>
                      <strong>{hasInput ? analysis.unions : '—'}</strong>
                    </div>
                    <div className="tk-dc-stat">
                      <span>{t('toolbox.sqlStatSubq')}</span>
                      <strong>{hasInput ? analysis.subqueries : '—'}</strong>
                    </div>
                    {hasInput && analysis.windows > 0 ? (
                      <div className="tk-dc-stat">
                        <span>{t('toolbox.sqlStatWindow')}</span>
                        <strong>{analysis.windows}</strong>
                      </div>
                    ) : null}
                  </div>
                </section>
              </div>

              <div className="tk-sql-side-foot">
                <button
                  type="button"
                  className="tk-dc-mini tk-sql-reset"
                  onClick={resetPrefs}
                >
                  <DialogIcon name="reset" size={12} />
                  <span>{t('toolbox.sqlResetPrefs')}</span>
                </button>
                <button
                  type="button"
                  className="tk-halo"
                  disabled={!out}
                  onClick={() => void copy(out)}
                >
                  <span className="tk-halo-layer" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="tk-halo-face">
                    <DialogIcon name="copy" size={14} />
                    <span>{t('toolbox.sqlCopyModeResult', { name: modeName })}</span>
                  </span>
                </button>
              </div>
            </aside>
          </div>

          <div className="tk-sql-main">
            <div className="tk-sql-duo">
              <section
                className={`tk-s2t-shell tk-dc-card${dragOver ? ' is-drop' : ''}`}
                onDragOver={onDragOver}
                onDragLeave={onDragLeave}
                onDrop={onDrop}
              >
                <div className="tk-s2t-face tk-dc-face">
                  <header className="tk-dc-card-head">
                    <span className="tk-dc-card-ic is-blue">
                      <DialogIcon name="text" size={15} />
                    </span>
                    <div className="tk-dc-card-titles">
                      <h3>{t('toolbox.sqlInputTitle')}</h3>
                      <p>{t('toolbox.sqlInputSub')}</p>
                    </div>
                    <span className="tk-dc-grow" />
                    <div className="tk-dc-card-actions">
                      <button
                        type="button"
                        className="tk-dc-mini"
                        onClick={pickFile}
                        {...tipProps(t('toolbox.sqlImport'))}
                      >
                        <DialogIcon name="folder-open" size={12} />
                        <span>{t('toolbox.sqlImport')}</span>
                      </button>
                      <button type="button" className="tk-dc-mini" onClick={() => void pasteInput()}>
                        <DialogIcon name="import" size={12} />
                        <span>{t('toolbox.paste')}</span>
                      </button>
                      <button type="button" className="tk-dc-mini" onClick={fillSample}>
                        <DialogIcon name="bolt" size={12} />
                        <span>{t('toolbox.devSample')}</span>
                      </button>
                      <button
                        type="button"
                        className="tk-dc-mini is-danger"
                        onClick={clearInput}
                      >
                        <DialogIcon name="trash" size={12} />
                        <span>{t('toolbox.clear')}</span>
                      </button>
                    </div>
                  </header>

                  <input
                    ref={fileInputRef}
                    type="file"
                    className="tk-dc-file"
                    accept=".sql,.txt,text/plain,application/sql"
                    onChange={handleFileChange}
                  />

                  <textarea
                    ref={inputRef}
                    className="tk-dc-code"
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value)
                      setCursorPos(e.target.selectionStart)
                    }}
                    onKeyDown={handleInputKeyDown}
                    onSelect={(e) => setCursorPos(e.currentTarget.selectionStart)}
                    onClick={(e) => setCursorPos(e.currentTarget.selectionStart)}
                    onKeyUp={(e) => setCursorPos(e.currentTarget.selectionStart)}
                    placeholder={t('toolbox.sqlInputPh')}
                    aria-label={t('toolbox.sqlInputTitle')}
                    spellCheck={false}
                    wrap="soft"
                  />

                  <footer className="tk-dc-card-foot">
                    <span className="tk-dc-charcount">
                      <DialogIcon name="text" size={12} />
                      <span>{t('toolbox.sqlCharsN', { n: input.length.toLocaleString() })}</span>
                    </span>
                    {pairInfo ? (
                      <button
                        type="button"
                        className="tk-sql-pair"
                        onClick={jumpToPair}
                        {...tipProps(t('toolbox.sqlPairJump'))}
                      >
                        <DialogIcon name="link" size={11} />
                        <span>
                          {t('toolbox.sqlPairAt', {
                            char: pairTargetChar,
                            line: pairTargetLine,
                            col: pairTargetCol,
                          })}
                        </span>
                      </button>
                    ) : null}
                    {processing ? (
                      <span className="tk-dc-foot-meta">{t('toolbox.sqlProcessing')}</span>
                    ) : null}
                    {hasInput && analysis.tables.length
                      ? shownTables.map((tb, idx) => (
                          <span
                            key={`${tb.kind}-${tb.name}-${tb.alias || ''}-${idx}`}
                            className={`tk-dc-table-chip${
                              tb.kind === 'JOIN' ? ' is-join' : ''
                            }${tb.kind === 'CTE' ? ' is-cte' : ''}`}
                          >
                            <em>{tb.kind}</em>
                            <b>{tb.alias ? `${tb.name} ${tb.alias}` : tb.name}</b>
                          </span>
                        ))
                      : null}
                    {hasInput && analysis.tables.length > 2 ? (
                      <span className="tk-dc-mini">+{analysis.tables.length - 2}</span>
                    ) : null}
                    <span className="tk-dc-foot-meta">{t('toolbox.sqlFootMeta', { n: inputLines })}</span>
                  </footer>
                </div>
              </section>

              <section className="tk-s2t-shell tk-dc-card">
                <div className={`tk-s2t-face tk-dc-face tk-dc-result-face${tone}`}>
                  <header className="tk-dc-card-head">
                    <span className="tk-dc-card-ic">
                      <DialogIcon name="document" size={15} />
                    </span>
                    <div className="tk-dc-card-titles">
                      <h3>{t('toolbox.sqlOutputTitle')}</h3>
                      <p>{outputSub}</p>
                    </div>
                    <span className="tk-dc-grow" />
                    <div className="tk-dc-card-actions">
                      <button
                        type="button"
                        className="tk-dc-mini is-accent"
                        disabled={!out}
                        onClick={() => void copy(out)}
                      >
                        <DialogIcon name="copy" size={12} />
                        <span>{t('toolbox.dcCopyResult')}</span>
                      </button>
                      <button
                        type="button"
                        className="tk-dc-mini"
                        disabled={!out}
                        onClick={() => void exportResult()}
                      >
                        <DialogIcon name="export" size={12} />
                        <span>{t('toolbox.sqlExport')}</span>
                      </button>
                    </div>
                  </header>

                  {hasInput && issues.length ? (
                    <div className="tk-sql-issues" role="alert">
                      <div className="tk-sql-issues-head">
                        <DialogIcon name="warning" size={13} />
                        <span>{t('toolbox.sqlIssueCount', { n: issues.length })}</span>
                      </div>
                      <div className="tk-sql-issues-list">
                        {issues.slice(0, 5).map((issue, idx) => (
                          <button
                            key={`${issue.code}-${issue.pos}-${idx}`}
                            type="button"
                            className="tk-sql-issue"
                            onClick={() => jumpToIssue(issue)}
                            {...tipProps(t('toolbox.sqlIssueJump'))}
                          >
                            <span className="tk-sql-issue-pos">
                              {t('toolbox.sqlIssueAt', { line: issue.line, col: issue.col })}
                            </span>
                            <span className="tk-sql-issue-msg">{t(ISSUE_LABEL[issue.code])}</span>
                            <code>{lineSnippet(input, issue.line)}</code>
                          </button>
                        ))}
                        {issues.length > 5 ? (
                          <span className="tk-sql-issues-more">
                            {t('toolbox.sqlIssueMore', { n: issues.length - 5 })}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  <div className="tk-dc-toolbar tk-sql-toolbar">
                    <label className="tk-sql-search">
                      <DialogIcon name="search" size={12} />
                      <input
                        type="search"
                        value={outSearch}
                        disabled={!out}
                        onChange={(e) => setOutSearch(e.target.value)}
                        placeholder={t('toolbox.sqlSearchPh')}
                        aria-label={t('toolbox.sqlSearchPh')}
                        spellCheck={false}
                      />
                      {searchQuery ? (
                        <span
                          className={`tk-sql-search-count${
                            searchCount === 0 ? ' is-empty' : ''
                          }`}
                        >
                          {searchCount > 0
                            ? t('toolbox.sqlSearchHits', { n: searchCount })
                            : t('toolbox.sqlSearchNone')}
                        </span>
                      ) : null}
                      {outSearch ? (
                        <button
                          type="button"
                          className="tk-sql-search-clear"
                          aria-label={t('toolbox.sqlSearchClear')}
                          onClick={() => setOutSearch('')}
                          {...tipProps(t('toolbox.sqlSearchClear'))}
                        >
                          <DialogIcon name="close" size={11} />
                        </button>
                      ) : null}
                    </label>
                    <button
                      type="button"
                      className={`tk-dc-mini tk-sql-wrap${wrap ? ' is-on' : ''}`}
                      aria-pressed={wrap}
                      onClick={() => setWrap((v) => !v)}
                      {...tipProps(t('toolbox.sqlWrap'))}
                    >
                      <DialogIcon name="text" size={12} />
                      <span>{t('toolbox.sqlWrap')}</span>
                    </button>
                  </div>

                  {out ? (
                    <pre
                      ref={outputPreRef}
                      className={`tk-sql-pre${wrap ? ' is-wrap' : ''}`}
                      aria-label={t('toolbox.sqlOutputTitle')}
                    >
                      <code>{renderOutput()}</code>
                    </pre>
                  ) : (
                    <div className="tk-sql-placeholder">
                      <DialogIcon name="document" size={16} />
                      <span>{t('toolbox.sqlOutputPh')}</span>
                    </div>
                  )}

                  <footer className="tk-dc-card-foot">
                    <div className={`tk-dc-status${tone}`}>
                      <span className="tk-dc-status-ic">
                        <DialogIcon name={statusIcon} size={13} />
                      </span>
                      <span>{statusText}</span>
                    </div>
                    <span className="tk-dc-foot-meta">
                      {out
                        ? t('toolbox.sqlFootMetaOut', {
                            chars: out.length.toLocaleString(),
                            n: outputLines,
                          })
                        : '—'}
                    </span>
                  </footer>
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}