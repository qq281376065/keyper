import { memo } from 'react'

/** 成员的装饰性像素图。采样长度有上限，避免在滚动时遍历超长成员。 */
export const MemberMark = memo(function MemberMark({ member }: { member: string }) {
  let seed = member.length
  const count = Math.min(member.length, 64)
  for (let i = 0; i < count; i++) {
    const index = i < 32 ? i : member.length - count + i
    seed = Math.imul(seed ^ member.charCodeAt(index), 16777619)
  }
  seed = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b)
  let path = ''
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 5; x++) {
      const bit = 3 * y + Math.min(x, 4 - x)
      if (bit === 7 || (seed & (1 << bit))) path += `M${x} ${y}h1v1h-1z`
    }
  }
  return (
    <svg className="s-member-mark member-mark" data-tone={(seed >>> 16) % 5}
      viewBox="0 0 5 5" aria-hidden="true" focusable="false">
      <path d={path} fill="currentColor" />
    </svg>
  )
})
