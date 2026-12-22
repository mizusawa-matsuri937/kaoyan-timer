import { afterEach, describe, expect, it, vi } from 'vitest'
import { isMotionEnabled, prefersReducedMotion } from './reducedMotion'

const origWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')

function setWindow(value: unknown) {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value,
  })
}

afterEach(() => {
  if (origWindowDescriptor) {
    Object.defineProperty(globalThis, 'window', origWindowDescriptor)
  } else {
    delete (globalThis as { window?: unknown }).window
  }
})

describe('reducedMotion', () => {
  it('window 缺失时 prefersReducedMotion 为 false，isMotionEnabled 为 false', () => {
    setWindow(undefined)
    expect(prefersReducedMotion()).toBe(false)
    expect(isMotionEnabled()).toBe(false)
  })

  it('window.matchMedia 缺失时 prefersReducedMotion 为 false，isMotionEnabled 为 false', () => {
    setWindow({})
    expect(prefersReducedMotion()).toBe(false)
    expect(isMotionEnabled()).toBe(false)
  })

  it('matchMedia 返回 undefined 时返回严格布尔值', () => {
    setWindow({ matchMedia: () => undefined })
    expect(prefersReducedMotion()).toBe(false)
    expect(isMotionEnabled()).toBe(true)
  })

  it('prefers-reduced-motion: reduce 命中时返回 true / false', () => {
    const matchMedia = vi.fn(() => ({ matches: true }))
    setWindow({ matchMedia })
    expect(prefersReducedMotion()).toBe(true)
    expect(isMotionEnabled()).toBe(false)
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')
  })

  it('prefers-reduced-motion: reduce 未命中时返回 false / true', () => {
    const matchMedia = vi.fn(() => ({ matches: false }))
    setWindow({ matchMedia })
    expect(prefersReducedMotion()).toBe(false)
    expect(isMotionEnabled()).toBe(true)
  })
})
