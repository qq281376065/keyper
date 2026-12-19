import { describe, expect, it } from 'vitest'
import { parseReleaseNotes } from '../../src/utils/updateNotes'

describe('parseReleaseNotes', () => {
  it('returns an empty list for null or empty notes', () => {
    expect(parseReleaseNotes(null, '1.2.1')).toEqual([])
    expect(parseReleaseNotes('   \n  ', '1.2.1')).toEqual([])
  })

  it('parses prefixed lines and strips version title', () => {
    const notes = [
      'Keyper v1.2.1',
      '',
      '- 新增：文本对比工具',
      '- 优化: 启动检查改为后台异步',
      '- 修复 - 弱网下重复检查闪烁',
    ].join('\n')
    expect(parseReleaseNotes(notes, '1.2.1')).toEqual([
      { kind: 'new', text: '文本对比工具' },
      { kind: 'improve', text: '启动检查改为后台异步' },
      { kind: 'fix', text: '弱网下重复检查闪烁' },
    ])
  })

  it('inherits group kind from markdown headings', () => {
    const notes = [
      '## 新增',
      '- **文本对比**工具',
      '- 连接分组',
      '## 优化',
      '- 启动速度提升',
      '## 修复',
      '- 修复闪退',
    ].join('\n')
    expect(parseReleaseNotes(notes, '1.2.1')).toEqual([
      { kind: 'new', text: '文本对比工具' },
      { kind: 'new', text: '连接分组' },
      { kind: 'improve', text: '启动速度提升' },
      { kind: 'fix', text: '修复闪退' },
    ])
  })

  it('supports bracket tags and falls back to note for unclassified lines', () => {
    const notes = ['【新增】中文标签', '[fix] bracket tag', '普通说明一行'].join('\n')
    expect(parseReleaseNotes(notes, '1.2.1')).toEqual([
      { kind: 'new', text: '中文标签' },
      { kind: 'fix', text: 'bracket tag' },
      { kind: 'note', text: '普通说明一行' },
    ])
  })

  it('skips generic headings and markdown links keep text', () => {
    const notes = ['# 更新日志', '- 详见 [发布页](https://github.com/a/b)', '---', '1.2.1'].join('\n')
    expect(parseReleaseNotes(notes, '1.2.1')).toEqual([
      { kind: 'note', text: '详见 发布页' },
    ])
  })
})