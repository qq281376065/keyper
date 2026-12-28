export type OpenTab = { kind: 'tool'; id: string } | { kind: 'conn'; id: string }
export type TabRef = { kind: 'home' } | OpenTab

export function tabKey(tab: OpenTab): string {
  return `${tab.kind}:${tab.id}`
}

/** 从响应式数组复制普通数据，避免把旧位置的代理写回新数组。 */
function snapshot(order: OpenTab[]): OpenTab[] {
  return order.map(({ kind, id }) => ({ kind, id }))
}

/** 新工具沿用原入口位置，插入最后一个工具之后。新连接追加到末尾。 */
export function addTab(order: OpenTab[], tab: OpenTab): OpenTab[] {
  const next = snapshot(order)
  let index = next.length
  if (tab.kind === 'tool') {
    while (index > 0 && next[index - 1].kind !== 'tool') index--
  }
  next.splice(index, 0, tab)
  return next
}

/** 目标指向拖动后的最终位置，两种页签即便同名也按类型隔离。 */
export function moveTab(order: OpenTab[], sourceKey: string, targetKey: string): OpenTab[] {
  const from = order.findIndex((tab) => tabKey(tab) === sourceKey)
  const to = order.findIndex((tab) => tabKey(tab) === targetKey)
  if (from < 0 || to < 0 || from === to) return order
  const next = snapshot(order)
  const [source] = next.splice(from, 1)
  next.splice(to, 0, source)
  return next
}

export function removeTab(order: OpenTab[], tab: OpenTab): OpenTab[] {
  return snapshot(order).filter((item) => item.kind !== tab.kind || item.id !== tab.id)
}
