export function safeVibrate(ms = 6): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return
  if (!navigator.userActivation?.hasBeenActive) return
  try {
    navigator.vibrate(ms)
  } catch {
    /* ignore */
  }
}
