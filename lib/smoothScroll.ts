'use client'

// Temporarily release CSS scroll-snap and instant-smooth so JS animation is in full control
const STYLE_OVERRIDES = [
  ['scroll-snap-type', 'none'],
  ['scroll-behavior', 'auto'],
] as const

// Inline values that were on <html> before the first override, kept until they are restored
let savedStyles: { name: string; value: string; priority: string }[] | null = null

// Ends the running animation without restoring the styles, so that another one can take over
let stopRunning: (() => void) | null = null

function overrideStyles() {
  if (savedStyles) return
  const { style } = document.documentElement
  savedStyles = STYLE_OVERRIDES.map(([name]) => ({
    name,
    value: style.getPropertyValue(name),
    priority: style.getPropertyPriority(name),
  }))
  STYLE_OVERRIDES.forEach(([name, value]) => style.setProperty(name, value))
}

function restoreStyles() {
  if (!savedStyles) return
  const html = document.documentElement
  savedStyles.forEach(({ name, value, priority }) => html.style.setProperty(name, value, priority))
  savedStyles = null
  if (!html.getAttribute('style')) html.removeAttribute('style')
}

function findElement(target: string | HTMLElement): HTMLElement | null {
  if (typeof target !== 'string') return target
  const byId = document.getElementById(target)
  if (byId) return byId
  try {
    return document.querySelector<HTMLElement>(target)
  } catch {
    // Not a valid selector
    return null
  }
}

// Smooth cubic bezier easing: slow start, gentle acceleration, prolonged slow deceleration
function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

export function isScrollAnimating(): boolean {
  return stopRunning !== null
}

/** Stops the running animation where it is and gives scrolling back to the browser. */
export function cancelSmoothScroll(): void {
  stopRunning?.()
  restoreStyles()
}

/**
 * Custom smooth scroll with configurable duration and luxury easing curve
 * Slows down the transition between sections for a calm, cinematic feel.
 *
 * A new call replaces a running animation. The promise always resolves; onComplete
 * runs only when the target was reached.
 */
export function smoothScrollTo(
  target: string | HTMLElement,
  duration = 1200,
  onComplete?: () => void
): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve()
      return
    }

    const element = findElement(target)

    if (!element) {
      resolve()
      return
    }

    const targetY = element.offsetTop
    const startY = window.scrollY
    const diff = targetY - startY

    if (!(Math.abs(diff) >= 2)) {
      // Already there: a running animation must not carry the page away again
      if (stopRunning) cancelSmoothScroll()
      resolve()
      return
    }

    stopRunning?.()

    let frame = 0
    let settleTimer: number | undefined
    let watchdog: number | undefined

    const stop = () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(settleTimer)
      window.clearTimeout(watchdog)
      stopRunning = null
      resolve()
    }

    const settle = () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(watchdog)
      // Wait a moment before re-engaging scroll snap to prevent backward jump
      settleTimer = window.setTimeout(() => {
        restoreStyles()
        stop()
        onComplete?.()
      }, 60)
      window.scrollTo(0, targetY)
    }

    stopRunning = stop
    overrideStyles()

    const startTime = performance.now()

    const step = (currentTime: number) => {
      try {
        const elapsed = currentTime - startTime
        const progress = Math.min(elapsed / duration, 1)

        if (progress < 1) {
          window.scrollTo(0, startY + diff * easeInOutCubic(progress))
          frame = requestAnimationFrame(step)
        } else {
          settle()
        }
      } catch (err) {
        cancelSmoothScroll()
        throw err
      }
    }

    frame = requestAnimationFrame(step)
    // Frames stop while the tab is hidden, timers do not
    watchdog = window.setTimeout(settle, duration + 500)
  })
}
