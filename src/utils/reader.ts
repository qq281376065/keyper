// 限制单次排版量，优先按自然行分页，不拆开代理对和 CRLF。
export function readerPages(text: string): number[] {
  const offsets = [0]
  const size = 32768
  let end = size
  while (end < text.length) {
    const start = end - size / 4
    const line = text.slice(start, end).lastIndexOf('\n')
    if (line >= 0) end = start + line + 1
    else if (/[\uD800-\uDBFF\r]/.test(text[end - 1]!)) end--
    offsets.push(end)
    end += size
  }
  return offsets
}
