/**
 * 工具箱磁贴 hover 的「图标线条特效」—— 描边重绘（line draw）。
 *
 * 做法：对 SVG 里每个图形按 getTotalLength() 取真实路径长度，用 Web Animations API
 * 把 stroke-dashoffset 从「整段隐藏」描到 0，多条路径依次错开几十毫秒依次亮起，
 * 像一笔一笔重新画出来；实心小点（stroke: none 的圆点等）没有可描的线，只做淡入。
 *
 * 为什么用 JS 而不是纯 CSS：
 *   · 纯 CSS 画线需要 pathLength 归一化成 1 才能用统一 dash 值，但 DialogIcon 是
 *     全站共用组件（reset 图标自身带 strokeDasharray="2.2 2" 虚线，不能被归一化改坏）；
 *   · 各图标的路径长度不一，只有 getTotalLength 才能让每笔都恰好从头描到尾。
 *
 * 返回值是「取消函数」：指针移出磁贴时调用，WAAPI cancel 会自动清掉内联样式，
 * 图标立刻回到静息态；重复进入先 cancel 上一次，避免动画叠加。
 */
export function playIconStrokeDraw(svg: SVGSVGElement): () => void {
  const reduce =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (reduce || typeof svg.animate !== 'function') return () => {}

  const shapes = Array.from(
    svg.querySelectorAll<SVGGeometryElement>('path, circle, rect, ellipse, line, polyline, polygon'),
  )
  const anims: Animation[] = []
  let strokeIndex = 0

  shapes.forEach((shape, index) => {
    const stroke = getComputedStyle(shape).stroke
    const strokeOnlyFill = !stroke || stroke === 'none' || stroke === 'transparent'
    if (strokeOnlyFill) {
      /* 实心图形（如骰子圆点）：无描边可描，用淡入代替并跟描边节奏错开 */
      anims.push(
        shape.animate([{ opacity: 0.2 }, { opacity: 1 }], {
          duration: 360,
          delay: index * 70,
          easing: 'ease-out',
          fill: 'both',
        }),
      )
      return
    }
    let len = 0
    try {
      len = shape.getTotalLength()
    } catch {
      return
    }
    if (!Number.isFinite(len) || len <= 0) return
    const dash = `${len} ${len}`
    anims.push(
      shape.animate(
        [
          { strokeDasharray: dash, strokeDashoffset: `${len}`, opacity: 0.35 },
          { strokeDasharray: dash, strokeDashoffset: '0', opacity: 1, offset: 0.72 },
          { strokeDasharray: dash, strokeDashoffset: '0', opacity: 1 },
        ],
        {
          duration: 720,
          delay: strokeIndex * 80,
          easing: 'cubic-bezier(.33, 0, .2, 1)',
          fill: 'both',
        },
      ),
    )
    strokeIndex += 1
  })

  return () => {
    for (const anim of anims) anim.cancel()
  }
}