/**
 * 版本说明解析：把发布者写的纯文本 / 简单 Markdown release notes
 * 转成主页更新面板可用的「标签 + 正文」条目。
 *
 * 发布说明常见几种写法：
 *   · `新增：xxx` / `【新增】xxx`
 *   · `## 新增` 分组标题 + 下面若干条无序列表
 *   · 纯段落（无标签）
 *
 * 解析失败时不应让面板空白：无法归类的行按「说明」保留原文。
 */

export type ReleaseNoteKind = 'new' | 'improve' | 'fix' | 'note'

export interface ReleaseNoteItem {
  kind: ReleaseNoteKind
  text: string
}

const GENERIC_HEADING_RE =
  /^(更新日志|更新内容|更新说明|版本说明|更新记录|changelog|what'?s changed|release notes)$/i

const VERSION_TITLE_RE =
  /^(?:keyper\s*)?v?\d+(?:\.\d+){1,3}(?:\s*[-–—]\s*\d{4}[-/.]\d{1,2}[-/.]\d{1,2})?$/i

function classify(word: string): ReleaseNoteKind | null {
  const w = word.trim().toLowerCase().replace(/\s+/g, ' ')
  if (['新增', '新功能', '新增功能', '特性', 'feature', 'features'].includes(w)) return 'new'
  if (['优化', '改进', '调整', '体验优化', 'improve', 'improvements', 'enhancement'].includes(w)) {
    return 'improve'
  }
  if (['修复', '修正', '问题修复', 'bug fix', 'bugfix', 'fix', 'fixes'].includes(w)) return 'fix'
  return null
}

function cleanInline(text: string): string {
  return text
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .trim()
}

function isVersionTitle(line: string, latestVersion: string): boolean {
  const text = cleanInline(line).replace(/^#+\s*/, '').trim()
  if (VERSION_TITLE_RE.test(text)) return true
  const version = latestVersion.replace(/^v/i, '').trim()
  if (!version) return false
  return text.toLowerCase() === `keyper v${version.toLowerCase()}`
}

export function parseReleaseNotes(
  notes: string | null,
  latestVersion: string,
): ReleaseNoteItem[] {
  if (!notes) return []

  const items: ReleaseNoteItem[] = []
  let group: ReleaseNoteKind | null = null

  for (const raw of notes.replace(/\r\n?/g, '\n').split('\n')) {
    let line = raw.replace(/\u00a0/g, ' ').trim()
    if (!line) continue
    if (/^[-*_]{3,}$/.test(line)) continue

    const heading = /^#{1,6}\s*(.+?)\s*#*$/.exec(line)
    if (heading) {
      const title = cleanInline(heading[1]).replace(/[：:]\s*$/, '').trim()
      if (!title) continue
      if (GENERIC_HEADING_RE.test(title)) {
        group = null
        continue
      }
      if (isVersionTitle(title, latestVersion)) continue
      const kind = classify(title)
      if (kind) {
        group = kind
        continue
      }
      line = title
    } else {
      line = cleanInline(line)
      /* 去掉 Markdown 无序列表 / 有序列表前缀 */
      line = line.replace(/^(?:[-*•·]|\d+[.)、])\s*/, '').trim()
      if (!line) continue
    }

    if (isVersionTitle(line, latestVersion)) continue

    let kind: ReleaseNoteKind | null = group
    let text = line

    const bracket = /^[【[]\s*(新增功能|新增|新功能|特性|优化|改进|调整|修复|修正|问题修复|bug\s*fix|fix)\s*[】\]]\s*(.+)$/i.exec(
      text,
    )
    if (bracket) {
      kind = classify(bracket[1]) ?? kind
      text = bracket[2].trim()
    } else {
      const prefix = /^(新增功能|新增|新功能|特性|优化|改进|调整|修复|修正|问题修复|bug\s*fix|fix)\s*[：:\-—]\s*(.+)$/i.exec(
        text,
      )
      if (prefix) {
        kind = classify(prefix[1]) ?? kind
        text = prefix[2].trim()
      } else {
        const spaced = /^(新增|优化|修复|改进|修正)\s+(.+)$/.exec(text)
        if (spaced) {
          kind = classify(spaced[1]) ?? kind
          text = spaced[2].trim()
        }
      }
    }

    text = cleanInline(text).replace(/\s+/g, ' ').trim()
    if (!text) continue
    items.push({ kind: kind ?? 'note', text })
  }

  return items
}