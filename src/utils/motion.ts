export function reducedMotion(): boolean {
  return typeof document !== 'undefined' && (
    document.documentElement.dataset.motion === 'reduce' ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  )
}

/** CSS scroll-behavior 无法覆盖显式指定的 smooth。 */
export function scrollBehavior(): ScrollBehavior {
  return reducedMotion() ? 'instant' : 'smooth'
}
