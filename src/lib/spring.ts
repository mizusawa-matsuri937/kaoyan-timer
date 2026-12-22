const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** UI Moments `interaction.mjs` 欠阻尼简谐振子解析解（默认 exp(-15t), ω=13） */
export function sampleDampedSpring(
  from: number,
  to: number,
  velocity: number,
  timeSec: number,
  decayRate = 15,
  omega = 13,
): number {
  if (timeSec >= 0.48) return to
  const distance = from - to
  const speed = clamp(velocity, -1100, 1100)
  const decay = Math.exp(-decayRate * timeSec)
  return (
    to +
    decay * (distance * Math.cos(omega * timeSec) + ((speed + decayRate * distance) / omega) * Math.sin(omega * timeSec))
  )
}

export interface SpringOptions {
  decayRate?: number
  omega?: number
  onRest?: () => void
}

export interface SpringConfig {
  missingFrom?: 'end' | 'zero'
}

export interface ArraySpringController {
  readonly value: number[]
  set: (next: number[]) => void
  to: (target: number[], velocity?: number[], opts?: SpringOptions) => void
  stop: () => void
}

export function createSpringValue(
  initial: number[],
  paint: (val: number[]) => void,
  motionEnabled: () => boolean,
  config?: SpringConfig,
): ArraySpringController {
  const missingFrom = config?.missingFrom ?? 'end'
  let value = initial.slice()
  let frame = 0

  function stop() {
    if (frame && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(frame)
    }
    frame = 0
  }

  function set(next: number[]) {
    stop()
    value = next.slice()
    paint(value)
  }

  function to(target: number[], velocity: number[] = [], opts?: SpringOptions) {
    stop()
    if (!motionEnabled() || typeof requestAnimationFrame !== 'function' || typeof performance === 'undefined') {
      value = target.slice()
      paint(value)
      opts?.onRest?.()
      return
    }
    const from = value.slice()
    const start = performance.now()
    const decayRate = opts?.decayRate ?? 15
    const omega = opts?.omega ?? 13

    function tick(now: number) {
      const timeSec = Math.max(0, now - start) / 1000
      if (!motionEnabled() || timeSec >= 0.48) {
        frame = 0
        value = target.slice()
        paint(value)
        opts?.onRest?.()
        return
      }
      value = target.map((end, i) => {
        const startVal = from[i] ?? (missingFrom === 'zero' ? 0 : end)
        return sampleDampedSpring(startVal, end, velocity[i] ?? 0, timeSec, decayRate, omega)
      })
      paint(value)
      frame = requestAnimationFrame(tick)
    }

    frame = requestAnimationFrame(tick)
  }

  return {
    get value() {
      return value
    },
    set,
    to,
    stop,
  }
}
