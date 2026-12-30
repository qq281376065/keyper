import { reducedMotion } from '@/utils/motion'
import { useEffect, type RefObject } from 'react'
import { hideTip } from '@/components/tip'

const DRAG_THRESHOLD = 5
const SCROLL_EDGE = 36

/** 预览仅平移页签，松手后才修改顺序。布局坐标不受 translate 影响。 */
export function useTabDrag(
  stripRef: RefObject<HTMLDivElement | null>,
  reorder: (source: string, target: string) => void,
): void {
  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    let cancel: (() => void) | undefined
    let suppressClick = false

    function onClick(event: MouseEvent): void {
      if (!suppressClick || event.detail === 0) return
      suppressClick = false
      event.preventDefault()
      event.stopPropagation()
    }

    function onDown(event: PointerEvent): void {
      if (!strip || cancel || !event.isPrimary || event.button !== 0) return
      suppressClick = false
      const target = event.target
      if (!(target instanceof Element) || target.closest('.tab-close')) return
      const source = target.closest<HTMLButtonElement>('[data-tab-key]')
      if (!source) return

      const tabs = Array.from(strip.querySelectorAll<HTMLButtonElement>('[data-tab-key]'))
      if (tabs.length < 2) return
      const from = tabs.indexOf(source)
      const { pointerId, clientX: startX } = event
      const startScroll = strip.scrollLeft
      const bounds = strip.getBoundingClientRect()
      const rects = tabs.map((tab) => tab.getBoundingClientRect())
      const gap = rects[1].left - rects[0].right
      const step = rects[from].width + gap
      let x = startX
      let to = from
      let frame = 0
      let dragging = false

      const render = (): void => {
        const dx = x - startX + strip.scrollLeft - startScroll
        const left = rects[from].left + dx
        const right = rects[from].right + dx
        let next = from
        while (dx < 0 && next > 0 && left < rects[next - 1].left + rects[next - 1].width / 2) next--
        while (dx > 0 && next < tabs.length - 1 && right > rects[next + 1].left + rects[next + 1].width / 2) next++
        const min = rects[0].left - rects[from].left
        const max = rects[rects.length - 1].right - rects[from].right
        source.style.translate = `${Math.max(min, Math.min(max, dx))}px`
        const landing = next > from ? rects[next].right - rects[from].width : rects[next].left
        strip.style.setProperty('--drop-x', landing - bounds.left + startScroll + 'px')
        if (next === to) return
        to = next
        tabs.forEach((tab, index) => {
          if (index === from) return
          const shift = index >= to && index < from ? step : index > from && index <= to ? -step : 0
          tab.style.translate = shift ? `${shift}px` : ''
        })
      }

      const scroll = (): void => {
        frame = 0
        const edge = x < bounds.left + SCROLL_EDGE
          ? x - bounds.left - SCROLL_EDGE
          : Math.max(0, x - bounds.right + SCROLL_EDGE)
        if (!edge) return
        const before = strip.scrollLeft
        strip.scrollLeft += Math.sign(edge) * Math.min(16, Math.ceil(Math.abs(edge) / 3))
        if (strip.scrollLeft === before) return
        render()
        frame = requestAnimationFrame(scroll)
      }

      const move = (e: PointerEvent): void => {
        if (e.pointerId !== pointerId) return
        x = e.clientX
        if (!dragging) {
          if (Math.abs(x - startX) < DRAG_THRESHOLD) return
          dragging = true
          suppressClick = true
          hideTip(true)
          strip.style.setProperty('--drop-w', rects[from].width + 'px')
          strip.classList.add('is-reordering')
          source.classList.add('is-dragging')
        }
        render()
        if (!frame) frame = requestAnimationFrame(scroll)
      }

      const finish = (commit: boolean): void => {
        cancel = undefined
        cancelAnimationFrame(frame)
        source.removeEventListener('pointermove', move)
        source.removeEventListener('pointerup', up)
        source.removeEventListener('pointercancel', abort)
        source.removeEventListener('lostpointercapture', abort)
        window.removeEventListener('keydown', onKey, true)
        window.removeEventListener('blur', abort)
        window.removeEventListener('resize', abort)
        if (source.hasPointerCapture(pointerId)) source.releasePointerCapture(pointerId)
        if (!dragging) return
        const releaseX = source.getBoundingClientRect().left
        strip.style.removeProperty('--drop-x')
        strip.style.removeProperty('--drop-w')
        strip.classList.remove('is-reordering')
        source.classList.remove('is-dragging')
        for (const tab of tabs) tab.style.removeProperty('translate')
        if (!commit) strip.scrollLeft = startScroll
        else if (to !== from) reorder(source.dataset.tabKey!, tabs[to].dataset.tabKey!)
        if (reducedMotion()) return
        requestAnimationFrame(() => {
          if (!source.isConnected || strip.classList.contains('is-reordering')) return
          const delta = releaseX - source.getBoundingClientRect().left
          if (Math.abs(delta) > 1) source.animate(
            [{ translate: delta + 'px' }, { translate: '0px' }],
            { duration: 160, easing: 'cubic-bezier(.2,.75,.27,1)' },
          )
        })
      }

      const abort = (): void => finish(false)
      const up = (e: PointerEvent): void => {
        if (e.pointerId === pointerId) finish(true)
      }
      const onKey = (e: KeyboardEvent): void => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        abort()
      }
      source.setPointerCapture(pointerId)
      cancel = abort
      source.addEventListener('pointermove', move)
      source.addEventListener('pointerup', up)
      source.addEventListener('pointercancel', abort)
      source.addEventListener('lostpointercapture', abort)
      window.addEventListener('keydown', onKey, true)
      window.addEventListener('blur', abort)
      window.addEventListener('resize', abort)
    }

    // 断线或批量关闭会改变节点列表，旧的拖动坐标随即失效。
    const observer = new MutationObserver(() => cancel?.())
    observer.observe(strip, { childList: true })
    strip.addEventListener('pointerdown', onDown)
    strip.addEventListener('click', onClick, true)
    return () => {
      cancel?.()
      observer.disconnect()
      strip.removeEventListener('pointerdown', onDown)
      strip.removeEventListener('click', onClick, true)
    }
  }, [stripRef, reorder])
}
