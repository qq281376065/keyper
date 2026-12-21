// @vitest-environment jsdom
import { createElement } from 'react'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MarkdownTool, isMarkdownImportFile } from '@/toolbox/tools/MarkdownTool'
import { globalActions } from '@/store/global'
import { t } from '@/i18n'

vi.hoisted(() => {
  vi.stubGlobal('__APP_VERSION__', 'test')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Markdown 编辑器拖入文件导入', () => {
  it('识别 Markdown/文本文件并拒绝其他类型', () => {
    expect(isMarkdownImportFile(new File(['x'], 'note.md', { type: '' }))).toBe(true)
    expect(isMarkdownImportFile(new File(['x'], 'note.MARKDOWN', { type: '' }))).toBe(true)
    expect(isMarkdownImportFile(new File(['x'], 'note.txt', { type: 'text/plain' }))).toBe(true)
    expect(isMarkdownImportFile(new File(['x'], 'readme', { type: 'text/markdown' }))).toBe(true)
    expect(isMarkdownImportFile(new File(['x'], 'image.png', { type: 'image/png' }))).toBe(false)
    expect(isMarkdownImportFile(new File(['x'], 'data.json', { type: 'application/json' }))).toBe(false)
  })

  it('拖入 .md 文件显示遮罩，松开后整体覆盖编辑内容', async () => {
    const { container } = render(createElement(MarkdownTool))
    const grid = container.querySelector<HTMLElement>('.tk-md-grid')!
    const area = container.querySelector<HTMLTextAreaElement>('.tk-md-editor')!
    fireEvent.change(area, { target: { value: '旧内容' } })
    expect(area.value).toBe('旧内容')

    const dropped = new File(['# 拖入标题\n\n新的正文'], 'dropped.md', { type: 'text/markdown' })
    const dataTransfer = { types: ['Files'], files: [dropped], dropEffect: '' }

    fireEvent.dragEnter(grid, { dataTransfer })
    expect(grid.classList.contains('is-file-drag')).toBe(true)
    expect(container.querySelector('.tk-md-dropmask')?.textContent).toContain(t('toolbox.mdDropHint'))

    fireEvent.drop(grid, { dataTransfer })
    await waitFor(() => {
      expect(container.querySelector<HTMLTextAreaElement>('.tk-md-editor')?.value).toBe('# 拖入标题\n\n新的正文')
    })
    expect(container.querySelector('.tk-md-dropmask')).toBeNull()
    expect(container.querySelector('.tk-md-grid')?.classList.contains('is-file-drag')).toBe(false)
  })

  it('拖入非 Markdown 文件不修改内容并提示错误', async () => {
    const notify = vi.spyOn(globalActions, 'notify')
    const { container } = render(createElement(MarkdownTool))
    const grid = container.querySelector<HTMLElement>('.tk-md-grid')!
    const area = container.querySelector<HTMLTextAreaElement>('.tk-md-editor')!
    fireEvent.change(area, { target: { value: '保持原样' } })

    const invalid = new File(['binary'], 'photo.png', { type: 'image/png' })
    fireEvent.drop(grid, { dataTransfer: { types: ['Files'], files: [invalid], dropEffect: '' } })

    await waitFor(() => {
      expect(notify).toHaveBeenCalledWith('err', t('toolbox.mdDropInvalid'))
    })
    expect(container.querySelector<HTMLTextAreaElement>('.tk-md-editor')?.value).toBe('保持原样')
  })
})