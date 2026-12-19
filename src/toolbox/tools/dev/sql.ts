/* 开发工具箱 · SQL 解析 / 格式化 / 压缩 / 校验 / 结构分析 / 高亮 */

export type SqlDialect = 'standard' | 'mysql' | 'postgres' | 'sqlserver' | 'oracle'
export type SqlKwCase = 'upper' | 'lower' | 'keep'
export type SqlTokenType =
  | 'ws'
  | 'comment'
  | 'str'
  | 'num'
  | 'id'
  | 'kw'
  | 'fn'
  | 'ph'
  | 'op'
  | 'punct'

export interface SqlToken {
  t: SqlTokenType
  v: string
  pos: number
  line: number
  col: number
}

export interface SqlHighlightToken {
  t: SqlTokenType
  v: string
}

const SQL_KW: Record<string, number> = {}
;(
  'SELECT FROM WHERE GROUP ORDER BY HAVING LIMIT OFFSET UNION ALL EXCEPT INTERSECT ' +
  'INSERT INTO VALUES UPDATE SET DELETE RETURNING WITH AS DISTINCT RECURSIVE ' +
  'JOIN INNER LEFT RIGHT FULL OUTER CROSS NATURAL USING ' +
  'AND OR NOT NULL IS IN ON BETWEEN LIKE ILIKE EXISTS ANY SOME ' +
  'CASE WHEN THEN ELSE END ' +
  'ASC DESC TABLE CREATE DROP ALTER INDEX VIEW PRIMARY KEY FOREIGN REFERENCES DEFAULT UNIQUE CHECK CONSTRAINT ' +
  'BEGIN COMMIT ROLLBACK TRANSACTION WORK TRAN DECLARE ' +
  'GRANT REVOKE EXPLAIN ANALYZE ' +
  'OVER PARTITION ROWS RANGE PRECEDING FOLLOWING CURRENT ROW UNBOUNDED ' +
  'INT INTEGER VARCHAR CHAR TEXT DATE DATETIME TIMESTAMP BOOLEAN DECIMAL NUMERIC FLOAT DOUBLE BIGINT SMALLINT ' +
  'TRUE FALSE UNKNOWN WINDOW STRAIGHT ' +
  'TOP FETCH FOR NEXT ONLY MERGE CONFLICT DO NOTHING MATERIALIZED LATERAL ' +
  'MINUS CONNECT START PRIOR ROWNUM SHOW DESCRIBE USE REGEXP RLIKE BINARY UNSIGNED ' +
  'AUTO_INCREMENT ENGINE CHARSET COLLATE DUPLICATE IGNORE PIVOT UNPIVOT NOLOCK TRY CATCH THROW ' +
  'IF LOOP WHILE REPEAT PROCEDURE FUNCTION TRIGGER CALL REPLACE TRUNCATE COMMENT TEMPORARY TEMP ' +
  'ISOLATION READ SERIALIZABLE REPEATABLE DEFERRABLE DEFERRED IMMEDIATE EXCLUSIVE'
)
  .split(/\s+/)
  .forEach((w) => {
    if (w) SQL_KW[w] = 1
  })

const SQL_FUNCS: Record<string, number> = {}
;(
  'COUNT SUM AVG MIN MAX COALESCE NULLIF CAST CONVERT ROUND ABS LOWER UPPER LENGTH TRIM NOW ' +
  'IFNULL ISNULL NVL GREATEST LEAST SUBSTR SUBSTRING REPLACE CONCAT CONCAT_WS ' +
  'DATE_FORMAT STR_TO_DATE TO_CHAR TO_DATE TO_NUMBER EXTRACT DATE_TRUNC ' +
  'ROW_NUMBER RANK DENSE_RANK LAG LEAD FIRST_VALUE LAST_VALUE NTILE ' +
  'GROUP_CONCAT STRING_AGG ARRAY_AGG LISTAGG JSON_EXTRACT JSON_OBJECT JSON_ARRAY JSON_VALUE JSON_QUERY ' +
  'SPLIT_PART REGEXP_REPLACE REGEXP_MATCHES HEX UNHEX MD5 SHA1 SHA2 GENERATE_SERIES ' +
  'LPAD RPAD INSTR CHAR_LENGTH OCTET_LENGTH MOD POWER SQRT CEIL FLOOR SIGN RANDOM RAND ' +
  'DECODE GREATEST LEAST'
)
  .split(/\s+/)
  .forEach((w) => {
    if (w) {
      SQL_FUNCS[w] = 1
      SQL_KW[w] = 1
    }
  })

const SQL_PHRASES: string[][] = [
  ['LEFT', 'OUTER', 'JOIN'],
  ['RIGHT', 'OUTER', 'JOIN'],
  ['FULL', 'OUTER', 'JOIN'],
  ['LEFT', 'OUTER'],
  ['RIGHT', 'OUTER'],
  ['FULL', 'OUTER'],
  ['GROUP', 'BY'],
  ['ORDER', 'BY'],
  ['UNION', 'ALL'],
  ['UNION', 'DISTINCT'],
  ['INSERT', 'INTO'],
  ['DELETE', 'FROM'],
  ['MERGE', 'INTO'],
  ['LEFT', 'JOIN'],
  ['RIGHT', 'JOIN'],
  ['FULL', 'JOIN'],
  ['INNER', 'JOIN'],
  ['CROSS', 'JOIN'],
  ['NATURAL', 'JOIN'],
  ['STRAIGHT', 'JOIN'],
  ['IS', 'NOT', 'NULL'],
  ['IS', 'NOT'],
  ['IS', 'NULL'],
  ['NOT', 'IN'],
  ['NOT', 'LIKE'],
  ['NOT', 'EXISTS'],
  ['NOT', 'BETWEEN'],
  ['PRIMARY', 'KEY'],
  ['FOREIGN', 'KEY'],
].sort((a, b) => b.length - a.length)

const SQL_CLAUSE: Record<string, number> = {}
;[
  'SELECT',
  'FROM',
  'WHERE',
  'GROUP BY',
  'ORDER BY',
  'HAVING',
  'LIMIT',
  'OFFSET',
  'UNION',
  'UNION ALL',
  'UNION DISTINCT',
  'EXCEPT',
  'INTERSECT',
  'INSERT INTO',
  'VALUES',
  'UPDATE',
  'SET',
  'DELETE FROM',
  'RETURNING',
  'WITH',
  'WINDOW',
  'MERGE INTO',
].forEach((k) => {
  SQL_CLAUSE[k] = 1
})

const SQL_JOINP: Record<string, number> = {}
;[
  'JOIN',
  'INNER JOIN',
  'LEFT JOIN',
  'RIGHT JOIN',
  'FULL JOIN',
  'CROSS JOIN',
  'NATURAL JOIN',
  'STRAIGHT JOIN',
  'LEFT OUTER JOIN',
  'RIGHT OUTER JOIN',
  'FULL OUTER JOIN',
  'LEFT OUTER',
  'RIGHT OUTER',
  'FULL OUTER',
].forEach((k) => {
  SQL_JOINP[k] = 1
})
Object.keys(SQL_CLAUSE)
  .concat(Object.keys(SQL_JOINP))
  .forEach((p) =>
    p.split(' ').forEach((w) => {
      if (w) SQL_KW[w] = 1
    }),
  )
SQL_PHRASES.forEach((ph) =>
  ph.forEach((w) => {
    if (w) SQL_KW[w] = 1
  }),
)

const SQL_OPS = [
  '->>',
  '#>>',
  '<=>',
  '!~*',
  '~~*',
  '::',
  '->',
  '#>',
  '>=',
  '<=',
  '<>',
  '!=',
  '||',
  '&&',
  ':=',
  '=>',
  '!~',
  '~*',
  '~~',
  '@>',
  '<@',
]

export type SqlIssueCode =
  | 'unterminated-string'
  | 'unterminated-comment'
  | 'unterminated-identifier'
  | 'unclosed-paren'
  | 'extra-paren'
  | 'unclosed-bracket'
  | 'extra-bracket'
  | 'unclosed-case'
  | 'unclosed-begin'
  | 'unmatched-end'

export interface SqlIssue {
  code: SqlIssueCode
  pos: number
  line: number
  col: number
}

interface SqlLexResult {
  tokens: SqlToken[]
  errors: SqlIssue[]
}

function sqlLex(sql: string, dialect: SqlDialect = 'standard'): SqlLexResult {
  const out: SqlToken[] = []
  const errors: SqlIssue[] = []
  let i = 0
  let line = 1
  let col = 1
  const push = (t: SqlTokenType, end: number) => {
    const v = sql.slice(i, end)
    if (v) out.push({ t, v, pos: i, line, col })
    for (let k = i; k < end; k++) {
      if (sql[k] === '\n') {
        line++
        col = 1
      } else {
        col++
      }
    }
    i = end
  }
  const error = (code: SqlIssueCode, pos = i, ln = line, cl = col) => {
    errors.push({ code, pos, line: ln, col: cl })
  }
  const scanQuoted = (
    qIndex: number,
    quote: string,
    allowBackslash: boolean,
    code: 'unterminated-string' | 'unterminated-identifier',
    errPos = i,
    errLine = line,
    errCol = col,
  ): number => {
    let k = qIndex + 1
    let closed = false
    while (k < sql.length) {
      const ch = sql[k]
      if (ch === '\\' && allowBackslash && k + 1 < sql.length) {
        k += 2
        continue
      }
      if (ch === quote) {
        if (sql[k + 1] === quote) {
          k += 2
          continue
        }
        k++
        closed = true
        break
      }
      k++
    }
    if (!closed) error(code, errPos, errLine, errCol)
    return k
  }
  const scanBracketId = (): number => {
    let k = i + 1
    let closed = false
    while (k < sql.length) {
      if (sql[k] === ']') {
        if (sql[k + 1] === ']') {
          k += 2
          continue
        }
        k++
        closed = true
        break
      }
      k++
    }
    if (!closed) error('unterminated-identifier')
    return k
  }
  while (i < sql.length) {
    const c = sql[i]
    const next = sql[i + 1] ?? ''
    const two = sql.slice(i, i + 2)
    if (/\s/.test(c)) {
      let j = i
      while (j < sql.length && /\s/.test(sql[j])) j++
      push('ws', j)
      continue
    }
    // MyBatis / 模板占位符优先识别，避免 #{...} 被当成 # 注释
    if ((c === '#' || c === '$') && next === '{') {
      const eb = sql.indexOf('}', i + 2)
      push('ph', eb < 0 ? i + 2 : eb + 1)
      continue
    }
    if (c === '?' && next !== '|' && next !== '&') {
      push('ph', i + 1)
      continue
    }
    if (c === ':' && next !== ':' && next !== '=') {
      const m = /^:[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i))
      if (m) {
        push('ph', i + m[0].length)
        continue
      }
    }
    // 单行注释
    if (two === '--' || (c === '#' && dialect === 'mysql')) {
      let j = i + (two === '--' ? 2 : 1)
      while (j < sql.length && sql[j] !== '\n') j++
      push('comment', j)
      continue
    }
    // 块注释（PostgreSQL 支持嵌套）
    if (two === '/*') {
      let j = i + 2
      let depth = 1
      while (j < sql.length && depth > 0) {
        if (dialect === 'postgres' && sql.startsWith('/*', j)) {
          depth++
          j += 2
        } else if (sql.startsWith('*/', j)) {
          depth--
          j += 2
        } else {
          j++
        }
      }
      if (depth > 0) error('unterminated-comment')
      push('comment', j)
      continue
    }
    // PostgreSQL dollar-quoted string: $$...$$ / $tag$...$tag$
    if (c === '$' && dialect === 'postgres') {
      const m = /^\$[A-Za-z_0-9]*\$/.exec(sql.slice(i))
      if (m) {
        const delim = m[0]
        const close = sql.indexOf(delim, i + delim.length)
        if (close < 0) {
          error('unterminated-string')
          push('str', sql.length)
        } else {
          push('str', close + delim.length)
        }
        continue
      }
    }
    // 带前缀字符串：E'...' / N'...' / X'...' / B'...'
    if (/[eEnNxXbB]/.test(c) && next === "'") {
      const allowBs = c.toLowerCase() === 'e' || dialect === 'mysql'
      const end = scanQuoted(i + 1, "'", allowBs, 'unterminated-string')
      push('str', end)
      continue
    }
    if (c === "'") {
      const end = scanQuoted(i, "'", dialect === 'mysql', 'unterminated-string')
      push('str', end)
      continue
    }
    if (c === '"') {
      if (dialect === 'mysql') {
        const end = scanQuoted(i, '"', true, 'unterminated-string')
        push('str', end)
      } else {
        const end = scanQuoted(i, '"', false, 'unterminated-identifier')
        push('id', end)
      }
      continue
    }
    if (c === '`') {
      const end = scanQuoted(i, '`', false, 'unterminated-identifier')
      push('id', end)
      continue
    }
    if (c === '[') {
      if (dialect === 'sqlserver') {
        const end = scanBracketId()
        push('id', end)
        continue
      }
      push('punct', i + 1)
      continue
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(sql[i + 1] ?? ''))) {
      const rest = sql.slice(i)
      const mh = /^0[xX][0-9a-fA-F]+/.exec(rest)
      const md = /^[0-9]*\.?[0-9]+([eE][+-]?[0-9]+)?/.exec(rest)
      const pick = mh && (!md || mh[0].length >= md[0].length) ? mh[0] : md ? md[0] : c
      push('num', i + pick.length)
      continue
    }
    if (/[A-Za-z_@$]/.test(c) || /[\u4e00-\u9fff]/.test(c)) {
      const m = /^[A-Za-z_@$\u4e00-\u9fff][A-Za-z0-9_$#\u4e00-\u9fff]*/.exec(sql.slice(i))
      const w = m ? m[0] : c
      const j = i + w.length
      let k = j
      while (k < sql.length && /\s/.test(sql[k])) k++
      const up = w.toUpperCase()
      const type: SqlTokenType =
        SQL_FUNCS[up] && sql[k] === '(' ? 'fn' : SQL_KW[up] ? 'kw' : 'id'
      push(type, j)
      continue
    }
    let hit: string | null = null
    for (const op of SQL_OPS) {
      if (sql.startsWith(op, i)) {
        hit = op
        break
      }
    }
    if (hit) {
      push('op', i + hit.length)
      continue
    }
    push('punct', i + 1)
  }
  return { tokens: out, errors }
}

export function sqlHighlight(sql: string, dialect: SqlDialect = 'standard'): SqlHighlightToken[] {
  return sqlLex(sql, dialect).tokens.map(({ t, v }) => ({ t, v }))
}

function sqlMergePhrases(toks: SqlToken[]): SqlToken[] {
  const arr = toks.filter((t) => t.t !== 'ws')
  const res: SqlToken[] = []
  let i = 0
  while (i < arr.length) {
    let matched: string[] | null = null
    if (arr[i].t === 'kw') {
      for (const ph of SQL_PHRASES) {
        if (i + ph.length > arr.length) continue
        let ok = true
        for (let qi = 0; qi < ph.length; qi++) {
          const tk = arr[i + qi]
          if (tk.t !== 'kw' && !(tk.t === 'punct' && ph[qi] === '(')) {
            ok = false
            break
          }
          if (tk.v.toUpperCase() !== ph[qi]) {
            ok = false
            break
          }
        }
        if (ok) {
          matched = ph
          break
        }
      }
    }
    if (matched) {
      const first = arr[i]
      res.push({
        t: 'kw',
        v: arr
          .slice(i, i + matched.length)
          .map((x) => x.v)
          .join(' '),
        pos: first.pos,
        line: first.line,
        col: first.col,
      })
      i += matched.length
    } else {
      res.push({ ...arr[i] })
      i++
    }
  }
  return res
}

function sqlCaseWord(word: string, mode: SqlKwCase): string {
  if (mode === 'upper') return word.toUpperCase()
  if (mode === 'lower') return word.toLowerCase()
  return word
}

function sqlSubAhead(toks: SqlToken[], idx: number): boolean {
  for (let i = idx + 1; i < toks.length; i++) {
    if (toks[i].t === 'comment') continue
    const u = toks[i].v.toUpperCase()
    return u === 'SELECT' || u === 'WITH'
  }
  return false
}

function sqlStatementCount(toks: SqlToken[]): number {
  let count = 0
  let segHas = false
  let depth = 0
  for (const t of toks) {
    if (t.t === 'ws' || t.t === 'comment') continue
    if (t.v === '(') depth++
    else if (t.v === ')') depth = Math.max(0, depth - 1)
    if (t.t === 'punct' && t.v === ';' && depth === 0) {
      if (segHas) count++
      segHas = false
    } else {
      segHas = true
    }
  }
  if (segHas) count++
  return count
}

export interface SqlFormatOptions {
  indent: number | 'tab'
  kwCase: SqlKwCase
  fnCase?: SqlKwCase
  comma: 'after' | 'before'
  dialect?: SqlDialect
  clauseBreak?: boolean
  andOrBreak?: boolean
  joinOnBreak?: boolean
  caseBreak?: boolean
  keepComment?: boolean
  shortQuery?: boolean
  multiStmtBlank?: boolean
  ensureSemicolon?: boolean
}

export function sqlFormat(sql: string, o: SqlFormatOptions): string {
  const dialect = o.dialect ?? 'standard'
  const fnCase = o.fnCase ?? o.kwCase
  const lex = sqlLex(sql, dialect)
  const hasComment = lex.tokens.some((t) => t.t === 'comment')
  const compactLen = sql.trim().length
  if (
    o.shortQuery &&
    !hasComment &&
    compactLen > 0 &&
    compactLen <= 180 &&
    sqlStatementCount(lex.tokens) <= 1
  ) {
    let inline = sqlInline(sql, {
      kwCase: o.kwCase,
      fnCase,
      keepComment: false,
      dialect,
    })
    if (o.ensureSemicolon && inline && !inline.endsWith(';')) inline += ';'
    return inline
  }

  const toks = sqlMergePhrases(lex.tokens)
  const out: string[] = []
  let line = ''
  let ind = 0
  let baseInd = 0
  let glue = false
  const subStack: boolean[] = []
  const caseStack: number[] = []
  const indentUnit = o.indent === 'tab' ? '\t' : ' '.repeat(Math.max(1, Number(o.indent) || 2))
  const pad = (n: number) => indentUnit.repeat(Math.max(0, n))
  const flush = () => {
    const s = line.replace(/[ \t]+/g, ' ').replace(/\s+$/, '')
    if (s.trim()) out.push(pad(ind) + s.trim())
    line = ''
  }
  const brk = (newInd?: number) => {
    flush()
    if (typeof newInd === 'number') ind = Math.max(0, newInd)
  }
  const put = (txt: string, noBefore = false, noAfter = false) => {
    if (!noBefore && !glue && line.length > 0 && !/\s$/.test(line)) line += ' '
    line += txt
    glue = !!noAfter
  }
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    const up = t.v.toUpperCase()
    if (t.t === 'comment') {
      if (o.keepComment === false) continue
      const oneLine = !t.v.includes('\n')
      if (oneLine && t.v.startsWith('/*') && line.trim()) put(t.v)
      else {
        brk(ind)
        line = t.v
        brk(ind)
      }
      continue
    }
    if (t.v === '(') {
      if (sqlSubAhead(toks, i)) {
        put('(', false, true)
        subStack.push(true)
        baseInd += 2
        brk(baseInd + 1)
      } else {
        const prev = toks[i - 1]
        const glueBefore =
          !!prev &&
          (prev.t === 'id' || prev.t === 'fn' || !!SQL_FUNCS[prev.v.toUpperCase()])
        put('(', glueBefore, true)
        subStack.push(false)
      }
      continue
    }
    if (t.v === ')') {
      const wasSub = subStack.pop()
      if (wasSub) {
        brk(ind)
        baseInd = Math.max(0, baseInd - 2)
        ind = Math.max(0, ind - 2)
      }
      put(')', true)
      continue
    }
    const inPlainParen = subStack.length > 0 && !subStack[subStack.length - 1]
    if (t.v === ',') {
      if (inPlainParen) {
        put(',', true)
        continue
      }
      if (o.comma === 'before') {
        brk(baseInd + 1)
        put(',', true)
      } else {
        put(',', true)
        brk(baseInd + 1)
      }
      continue
    }
    if (t.v === ';') {
      put(';', true)
      brk(0)
      if (o.multiStmtBlank !== false) out.push('')
      baseInd = 0
      caseStack.length = 0
      continue
    }
    if (t.v === '.' || t.v === '::') {
      put(t.v, true, true)
      continue
    }
    if (t.v === '[') {
      put(t.v, true, true)
      continue
    }
    if (t.v === ']') {
      put(t.v, true)
      continue
    }
    if (t.t === 'fn') {
      put(sqlCaseWord(t.v, fnCase))
      continue
    }
    if (t.t === 'kw') {
      if ((SQL_CLAUSE[up] || SQL_JOINP[up]) && inPlainParen) {
        put(sqlCaseWord(t.v, o.kwCase))
        continue
      }
      if (SQL_CLAUSE[up] || SQL_JOINP[up]) {
        brk(baseInd)
        put(sqlCaseWord(t.v, o.kwCase))
        if (o.clauseBreak !== false) brk(baseInd + 1)
        continue
      }
      if (up === 'AND' || up === 'OR') {
        if (inPlainParen || o.andOrBreak === false) {
          put(sqlCaseWord(t.v, o.kwCase))
          continue
        }
        brk(baseInd + 1)
        put(sqlCaseWord(t.v, o.kwCase))
        continue
      }
      if (up === 'ON') {
        if (inPlainParen || o.joinOnBreak === false) {
          put(sqlCaseWord(t.v, o.kwCase))
          continue
        }
        brk(baseInd + 1)
        put(sqlCaseWord(t.v, o.kwCase))
        continue
      }
      if (up === 'CASE') {
        if (o.caseBreak === false) {
          put(sqlCaseWord(t.v, o.kwCase))
          continue
        }
        brk(ind)
        put(sqlCaseWord(t.v, o.kwCase))
        caseStack.push(ind)
        brk(ind + 1)
        continue
      }
      if (up === 'WHEN' || up === 'ELSE') {
        if (o.caseBreak === false) {
          put(sqlCaseWord(t.v, o.kwCase))
          continue
        }
        brk(caseStack.length ? caseStack[caseStack.length - 1] + 1 : ind)
        put(sqlCaseWord(t.v, o.kwCase))
        continue
      }
      if (up === 'END') {
        if (caseStack.length) {
          brk(ind)
          ind = caseStack.pop() as number
        }
        put(sqlCaseWord(t.v, o.kwCase))
        continue
      }
      put(sqlCaseWord(t.v, o.kwCase))
      continue
    }
    if (t.t === 'op' && (t.v === '-' || t.v === '+')) {
      const prev = toks[i - 1]
      const tight =
        !prev ||
        prev.t === 'op' ||
        (prev.t === 'punct' && '([,;'.includes(prev.v)) ||
        (prev.t === 'kw' && !['NULL', 'TRUE', 'FALSE'].includes(prev.v.toUpperCase()))
      if (tight) {
        put(t.v, true, true)
        continue
      }
    }
    put(t.v)
  }
  flush()
  while (out.length && !out[out.length - 1].trim()) out.pop()
  let text = out.join('\n')
  if (o.ensureSemicolon && text && !/;\s*$/.test(text)) text += ';'
  return text
}

export interface SqlMinifyOptions {
  kwCase: SqlKwCase
  fnCase?: SqlKwCase
  keepComment?: boolean
  dialect?: SqlDialect
}

function sqlInline(sql: string, o: SqlMinifyOptions): string {
  const dialect = o.dialect ?? 'standard'
  const fnCase = o.fnCase ?? o.kwCase
  const toks = sqlMergePhrases(sqlLex(sql, dialect).tokens)
  let res = ''
  let prev: SqlToken | null = null
  const needSpace = (a: SqlToken | null, b: SqlToken): boolean => {
    if (!a) return false
    const av = a.v
    const bv = b.v
    if (bv === '.' || av === '.' || bv === '::' || av === '::') return false
    if (bv === ')' || bv === ']' || bv === ',' || bv === ';') return false
    if (av === '(' || av === '[') return false
    if (bv === '(') return !(a.t === 'id' || a.t === 'fn' || !!SQL_FUNCS[av.toUpperCase()])
    if (bv === '[' || av === '[') return false
    if (b.t === 'op' && (bv === '-' || bv === '+')) {
      if (a.t === 'op' || (a.t === 'punct' && '([,;'.includes(av))) return false
    }
    return true
  }
  for (const t of toks) {
    if (t.t === 'ws') continue
    if (t.t === 'comment') {
      if (!o.keepComment) continue
      const raw = t.v
      if (raw.startsWith('--') || raw.startsWith('#')) {
        if (res && !/\s$/.test(res)) res += ' '
        res += raw.trim() + '\n'
        prev = null
      } else {
        const txt = raw.trim()
        if (res && !/\s$/.test(res)) res += ' '
        res += txt
        if (res && !/\s$/.test(res)) res += ' '
        prev = null
      }
      continue
    }
    const txt =
      t.t === 'kw'
        ? sqlCaseWord(t.v, o.kwCase)
        : t.t === 'fn'
          ? sqlCaseWord(t.v, fnCase)
          : t.v
    if (needSpace(prev, t) && res.length > 0 && !/\s$/.test(res)) res += ' '
    res += txt
    prev = t
  }
  return res.trim()
}

export function sqlMinify(sql: string, o: SqlMinifyOptions): string {
  return sqlInline(sql, o)
}

export interface SqlValidateResult {
  ok: boolean
  issues: SqlIssue[]
}

export function validateSql(sql: string, dialect: SqlDialect = 'standard'): SqlValidateResult {
  const lex = sqlLex(sql, dialect)
  const issues: SqlIssue[] = [...lex.errors]
  const toks = lex.tokens.filter((t) => t.t !== 'ws' && t.t !== 'comment')

  const pstack: { ch: '(' | '['; tok: SqlToken }[] = []
  for (const t of toks) {
    if (t.v === '(' || t.v === '[') {
      pstack.push({ ch: t.v, tok: t })
    } else if (t.v === ')' || t.v === ']') {
      const want = t.v === ')' ? '(' : '['
      const top = pstack[pstack.length - 1]
      if (top && top.ch === want) {
        pstack.pop()
      } else {
        issues.push({
          code: t.v === ')' ? 'extra-paren' : 'extra-bracket',
          pos: t.pos,
          line: t.line,
          col: t.col,
        })
      }
    }
  }
  for (const item of pstack) {
    issues.push({
      code: item.ch === '(' ? 'unclosed-paren' : 'unclosed-bracket',
      pos: item.tok.pos,
      line: item.tok.line,
      col: item.tok.col,
    })
  }

  const blocks: { kind: 'case' | 'begin'; tok: SqlToken }[] = []
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    if (t.t !== 'kw') continue
    const U = t.v.toUpperCase()
    if (U === 'CASE') {
      blocks.push({ kind: 'case', tok: t })
    } else if (U === 'BEGIN') {
      const next = toks[i + 1]
      const nextU = next ? next.v.toUpperCase() : ''
      const skip =
        !next ||
        next.v === ';' ||
        [
          'TRANSACTION',
          'WORK',
          'TRAN',
          'DEFERRED',
          'IMMEDIATE',
          'EXCLUSIVE',
          'ISOLATION',
          'READ',
          'SERIALIZABLE',
          'REPEATABLE',
          'DEFERRABLE',
        ].includes(nextU)
      if (!skip) blocks.push({ kind: 'begin', tok: t })
    } else if (U === 'END') {
      const next = toks[i + 1]
      const nextU = next ? next.v.toUpperCase() : ''
      if (blocks.length) {
        blocks.pop()
      } else if (!['IF', 'LOOP', 'WHILE', 'REPEAT'].includes(nextU)) {
        issues.push({ code: 'unmatched-end', pos: t.pos, line: t.line, col: t.col })
      }
    }
  }
  for (const item of blocks) {
    issues.push({
      code: item.kind === 'case' ? 'unclosed-case' : 'unclosed-begin',
      pos: item.tok.pos,
      line: item.tok.line,
      col: item.tok.col,
    })
  }

  issues.sort((a, b) => a.pos - b.pos)
  const seen = new Set<string>()
  const unique = issues.filter((x) => {
    const k = `${x.code}:${x.pos}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  return { ok: unique.length === 0, issues: unique }
}

export type SqlTableKind = 'FROM' | 'JOIN' | 'CTE' | 'UPDATE' | 'INSERT' | 'DELETE'

export interface SqlTableRef {
  kind: SqlTableKind
  name: string
  alias?: string
  count: number
  pos: number
  line: number
  col: number
}

export interface SqlColumnRef {
  name: string
  expr: string
  pos: number
  line: number
  col: number
}

export type SqlWarningCode =
  | 'select-star'
  | 'update-no-where'
  | 'delete-no-where'
  | 'duplicate-alias'

export interface SqlWarning {
  code: SqlWarningCode
  detail?: string
  pos: number
  line: number
  col: number
}

export interface SqlAnalysis {
  stmts: number
  cols: number | null
  tables: SqlTableRef[]
  columns: SqlColumnRef[]
  ctes: string[]
  unions: number
  subqueries: number
  windows: number
  warnings: SqlWarning[]
}

export function analyzeSql(
  sql: string,
  subqLabel: string,
  dialect: SqlDialect = 'standard',
): SqlAnalysis {
  const raw = sqlLex(sql, dialect).tokens.filter((t) => t.t !== 'ws' && t.t !== 'comment')
  const toks = sqlMergePhrases(raw)
  const N = toks.length
  const depth = new Array<number>(N)
  let d = 0
  for (let i = 0; i < N; i++) {
    const t = toks[i]
    if (t.v === '(') {
      depth[i] = d
      d++
    } else if (t.v === ')') {
      d = Math.max(0, d - 1)
      depth[i] = d
    } else {
      depth[i] = d
    }
  }

  // CTE 名称
  const cteSet = new Set<string>()
  const ctes: string[] = []
  for (let i = 0; i < N; i++) {
    const t = toks[i]
    if (!(t.t === 'kw' && t.v.toUpperCase() === 'WITH')) continue
    let j = i + 1
    if (toks[j]?.t === 'kw' && toks[j].v.toUpperCase() === 'RECURSIVE') j++
    let guard = 0
    while (j < N && guard++ < 40) {
      const nt = toks[j]
      if (nt.t !== 'id') break
      const key = nt.v.toLowerCase()
      if (!cteSet.has(key)) {
        cteSet.add(key)
        ctes.push(nt.v)
      }
      j++
      if (toks[j]?.v === '(') {
        let dd = 1
        j++
        while (j < N && dd > 0) {
          if (toks[j].v === '(') dd++
          else if (toks[j].v === ')') dd--
          j++
        }
      }
      if (toks[j]?.t === 'kw' && toks[j].v.toUpperCase() === 'AS') j++
      if (toks[j]?.v === '(') {
        let dd = 1
        j++
        while (j < N && dd > 0) {
          if (toks[j].v === '(') dd++
          else if (toks[j].v === ')') dd--
          j++
        }
      } else {
        break
      }
      if (toks[j]?.v === ',') {
        j++
        continue
      }
      break
    }
  }

  const tables: SqlTableRef[] = []
  const tableSeen: Record<string, SqlTableRef> = {}
  const aliasSeen: Record<string, string> = {}
  const warnings: SqlWarning[] = []

  const parseTableRef = (
    start: number,
  ): { ref?: { name: string; alias?: string }; next: number } => {
    let j = start
    if (j >= N) return { next: j }
    const t = toks[j]
    if (t.v === '(') {
      let dd = 1
      let k = j + 1
      while (k < N && dd > 0) {
        if (toks[k].v === '(') dd++
        else if (toks[k].v === ')') dd--
        k++
      }
      let inner = ''
      for (let q = j + 1; q < k - 1; q++) {
        if (toks[q].t === 'kw' && toks[q].v.toUpperCase() === 'FROM') {
          const r = parseTableRef(q + 1)
          if (r.ref) inner = r.ref.name
          break
        }
      }
      const name = inner ? `${inner}（${subqLabel}）` : `（${subqLabel}）`
      let after = k
      if (after < N && toks[after].t === 'kw' && toks[after].v.toUpperCase() === 'AS') after++
      let alias: string | undefined
      if (after < N && toks[after].t === 'id') {
        alias = toks[after].v
        after++
      }
      return { ref: { name, alias }, next: after }
    }
    if (t.t !== 'id') return { next: j }
    let name = t.v
    let k = j + 1
    while (k + 1 < N && toks[k].v === '.' && toks[k + 1].t === 'id') {
      name += '.' + toks[k + 1].v
      k += 2
    }
    let after = k
    if (after < N && toks[after].t === 'kw' && toks[after].v.toUpperCase() === 'AS') after++
    let alias: string | undefined
    if (
      after < N &&
      toks[after].t === 'id' &&
      !SQL_KW[toks[after].v.toUpperCase()]
    ) {
      alias = toks[after].v
      after++
    }
    return { ref: { name, alias }, next: after }
  }

  const pushTable = (
    kind: SqlTableKind,
    name: string,
    alias: string | undefined,
    at: number,
  ) => {
    const posTok = toks[at] ?? toks[0]
    if (!posTok) return
    const effKind: SqlTableKind = cteSet.has(name.toLowerCase()) ? 'CTE' : kind
    const key = `${effKind}|${name.toLowerCase()}|${(alias || '').toLowerCase()}`
    if (tableSeen[key]) {
      tableSeen[key].count++
    } else {
      const ref: SqlTableRef = {
        kind: effKind,
        name,
        alias,
        count: 1,
        pos: posTok.pos,
        line: posTok.line,
        col: posTok.col,
      }
      tableSeen[key] = ref
      tables.push(ref)
    }
    if (alias) {
      const ak = alias.toLowerCase()
      if (aliasSeen[ak] && aliasSeen[ak].toLowerCase() !== name.toLowerCase()) {
        warnings.push({
          code: 'duplicate-alias',
          detail: alias,
          pos: posTok.pos,
          line: posTok.line,
          col: posTok.col,
        })
      } else {
        aliasSeen[ak] = name
      }
    }
  }

  for (let i = 0; i < N; i++) {
    const t = toks[i]
    if (t.t !== 'kw') continue
    const U = t.v.toUpperCase()
    if (U === 'FROM') {
      let j = i + 1
      while (j < N) {
        const r = parseTableRef(j)
        if (!r.ref) break
        pushTable('FROM', r.ref.name, r.ref.alias, j)
        j = r.next
        if (toks[j]?.v === ',') {
          j++
          continue
        }
        break
      }
    } else if (U === 'JOIN' || U.endsWith(' JOIN')) {
      const r = parseTableRef(i + 1)
      if (r.ref) pushTable('JOIN', r.ref.name, r.ref.alias, i + 1)
    } else if (U === 'UPDATE' || U === 'INSERT INTO' || U === 'INSERT' || U === 'DELETE FROM' || U === 'DELETE') {
      const prev = i > 0 ? toks[i - 1] : null
      const prevU = prev ? prev.v.toUpperCase() : ''
      if (U === 'UPDATE' && ['FOR', 'DO', 'KEY', 'ON'].includes(prevU)) continue
      let kind: SqlTableKind = U.startsWith('UPDATE')
        ? 'UPDATE'
        : U.startsWith('INSERT')
          ? 'INSERT'
          : 'DELETE'
      let j = i + 1
      if (U === 'INSERT') {
        while (
          j < N &&
          toks[j].t === 'kw' &&
          ['INTO', 'IGNORE', 'LOW_PRIORITY', 'DELAYED', 'HIGH_PRIORITY'].includes(
            toks[j].v.toUpperCase(),
          )
        ) {
          j++
        }
      }
      if (U === 'DELETE' && toks[j]?.t === 'kw' && toks[j].v.toUpperCase() === 'FROM') j++
      const r = parseTableRef(j)
      if (r.ref) pushTable(kind, r.ref.name, r.ref.alias, j)
    }
  }

  // 第一个顶层 SELECT 的列列表
  const columns: SqlColumnRef[] = []
  let selectIdx = -1
  for (let i = 0; i < N; i++) {
    if (toks[i].t === 'kw' && toks[i].v.toUpperCase() === 'SELECT' && depth[i] === 0) {
      selectIdx = i
      break
    }
  }
  if (selectIdx >= 0) {
    let start = selectIdx + 1
    if (toks[start]?.t === 'kw' && toks[start].v.toUpperCase() === 'DISTINCT') start++
    let end = start
    while (end < N) {
      const t = toks[end]
      if (depth[end] === 0 && t.t === 'punct' && t.v === ';') break
      if (depth[end] === 0 && t.t === 'kw') {
        const U = t.v.toUpperCase()
        if (
          U === 'FROM' ||
          U === 'UNION' ||
          U === 'UNION ALL' ||
          U === 'UNION DISTINCT' ||
          U === 'EXCEPT' ||
          U === 'INTERSECT'
        ) {
          break
        }
      }
      end++
    }
    const pushCol = (a: number, b: number) => {
      if (a >= b) return
      const first = toks[a]
      const last = toks[b - 1]
      const expr = sql.slice(first.pos, last.pos + last.v.length).replace(/\s+/g, ' ').trim()
      if (!expr) return
      let name = ''
      for (let k = b - 1; k > a; k--) {
        if (toks[k].t === 'kw' && toks[k].v.toUpperCase() === 'AS' && toks[k + 1]) {
          name = toks[k + 1].v
          break
        }
      }
      if (!name && last.v === '*') {
        const prev = toks[b - 2]
        if (prev && prev.v === '.' && toks[b - 3]) name = `${toks[b - 3].v}.*`
        else name = '*'
      }
      if (!name && last.t === 'id') {
        const prev = toks[b - 2]
        if (b - a === 1) name = last.v
        else if (!prev || prev.v !== '.') name = last.v
        else name = last.v
      }
      if (!name) name = expr
      const cleanName = name.length > 26 ? name.slice(0, 25) + '…' : name
      columns.push({
        name: cleanName,
        expr,
        pos: first.pos,
        line: first.line,
        col: first.col,
      })
      const trimmedExpr = expr.trim()
      if (
        trimmedExpr === '*' ||
        trimmedExpr.endsWith('.*') ||
        /^(?:[A-Za-z_][\w$]*|"[^"]+"|`[^`]+`|\[[^\]]+\])\.\*$/.test(trimmedExpr)
      ) {
        warnings.push({
          code: 'select-star',
          detail: trimmedExpr,
          pos: first.pos,
          line: first.line,
          col: first.col,
        })
      }
    }
    let segStart = start
    for (let i = start; i <= end; i++) {
      if (i === end || (toks[i].v === ',' && toks[i].t === 'punct' && depth[i] === 0)) {
        pushCol(segStart, i)
        segStart = i + 1
      }
    }
  }

  // 语句数 / UPDATE / DELETE 缺少 WHERE
  let stmts = 0
  let segHas = false
  let segStart = 0
  const checkSegment = (a: number, b: number) => {
    if (a >= b) return
    let mainIdx = -1
    let mainKind = ''
    for (let i = a; i < b; i++) {
      if (depth[i] !== 0) continue
      const t = toks[i]
      if (t.t !== 'kw') continue
      const U = t.v.toUpperCase()
      if (U === 'SELECT') {
        mainKind = 'SELECT'
        mainIdx = i
        break
      }
      if (U === 'UPDATE') {
        mainKind = 'UPDATE'
        mainIdx = i
        break
      }
      if (U === 'DELETE FROM' || U === 'DELETE') {
        mainKind = 'DELETE'
        mainIdx = i
        break
      }
      if (U === 'INSERT INTO' || U === 'INSERT') {
        mainKind = 'INSERT'
        mainIdx = i
        break
      }
    }
    if (mainIdx < 0 || (mainKind !== 'UPDATE' && mainKind !== 'DELETE')) return
    let hasWhere = false
    for (let i = mainIdx + 1; i < b; i++) {
      if (depth[i] === 0 && toks[i].t === 'kw' && toks[i].v.toUpperCase() === 'WHERE') {
        hasWhere = true
        break
      }
    }
    if (!hasWhere) {
      const t = toks[mainIdx]
      warnings.push({
        code: mainKind === 'UPDATE' ? 'update-no-where' : 'delete-no-where',
        pos: t.pos,
        line: t.line,
        col: t.col,
      })
    }
  }
  for (let i = 0; i < N; i++) {
    const t = toks[i]
    if (depth[i] === 0 && t.t === 'punct' && t.v === ';') {
      if (segHas) stmts++
      checkSegment(segStart, i)
      segHas = false
      segStart = i + 1
    } else {
      segHas = true
    }
  }
  if (segHas) stmts++
  checkSegment(segStart, N)

  let unions = 0
  let subqueries = 0
  let windows = 0
  for (let i = 0; i < N; i++) {
    const t = toks[i]
    if (t.t === 'kw' && t.v.toUpperCase().startsWith('UNION')) unions++
    if (t.t === 'kw' && t.v.toUpperCase() === 'OVER' && toks[i + 1]?.v === '(') windows++
    if (t.v === '(' && toks[i + 1]?.t === 'kw') {
      const U = toks[i + 1].v.toUpperCase()
      if (U === 'SELECT' || U === 'WITH') subqueries++
    }
  }

  warnings.sort((a, b) => a.pos - b.pos)
  return {
    stmts,
    cols: selectIdx >= 0 ? columns.length : null,
    tables,
    columns,
    ctes,
    unions,
    subqueries,
    windows,
    warnings,
  }
}

export interface SqlPairInfo {
  openChar: '(' | '['
  closeChar: ')' | ']'
  role: 'open' | 'close'
  openPos: number
  openLine: number
  openCol: number
  closePos: number
  closeLine: number
  closeCol: number
}

/** 查找光标所在或紧邻括号的配对信息，用于输入框括号配对提示 */
export function findSqlPair(src: string, cursor: number): SqlPairInfo | null {
  if (!src.trim()) return null
  const toks = sqlLex(src).tokens.filter(
    (t) => t.v === '(' || t.v === ')' || t.v === '[' || t.v === ']',
  )
  const pairs = new Map<number, number>()
  const stack: number[] = []
  for (let i = 0; i < toks.length; i++) {
    const v = toks[i].v
    if (v === '(' || v === '[') {
      stack.push(i)
    } else if (v === ')' || v === ']') {
      const want = v === ')' ? '(' : '['
      for (let k = stack.length - 1; k >= 0; k--) {
        if (toks[stack[k]].v === want) {
          const open = stack.splice(k, 1)[0]
          pairs.set(open, i)
          pairs.set(i, open)
          break
        }
      }
    }
  }
  let hit = -1
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    if (cursor >= t.pos && cursor <= t.pos + 1) {
      hit = i
      break
    }
  }
  if (hit < 0) return null
  const other = pairs.get(hit)
  if (other === undefined) return null
  const openIdx = toks[hit].v === '(' || toks[hit].v === '[' ? hit : other
  const closeIdx = openIdx === hit ? other : hit
  const ot = toks[openIdx]
  const ct = toks[closeIdx]
  return {
    openChar: ot.v as '(' | '[',
    closeChar: ct.v as ')' | ']',
    role: hit === openIdx ? 'open' : 'close',
    openPos: ot.pos,
    openLine: ot.line,
    openCol: ot.col,
    closePos: ct.pos,
    closeLine: ct.line,
    closeCol: ct.col,
  }
}