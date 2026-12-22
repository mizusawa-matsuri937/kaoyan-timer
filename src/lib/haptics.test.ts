import { afterEach, describe, expect, it, vi } from 'vitest'
import { safeVibrate } from './haptics'

const origNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

function setNavigator(value: unknown) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value,
  })
}

afterEach(() => {
  if (origNavigatorDescriptor) {
    Object.defineProperty(globalThis, 'navigator', origNavigatorDescriptor)
  } else {
    delete (globalThis as { navigator?: unknown }).navigator
  }
})

describe('safeVibrate', () => {
  it('navigator 缺失时安全无操作', () => {
    setNavigator(undefined)
    expect(() => safeVibrate()).not.toThrow()
  })

  it('navigator.vibrate 缺失时安全无操作', () => {
    setNavigator({ userActivation: { hasBeenActive: true } })
    expect(() => safeVibrate(8)).not.toThrow()
  })

  it('userActivation 未激活或缺失时不触发震动', () => {
    const vibrate = vi.fn()
    setNavigator({ vibrate, userActivation: { hasBeenActive: false } })
    safeVibrate(8)
    expect(vibrate).not.toHaveBeenCalled()

    setNavigator({ vibrate })
    safeVibrate(8)
    expect(vibrate).not.toHaveBeenCalled()
  })

  it('默认触发 6ms 脉冲并支持显式时长', () => {
    const vibrate = vi.fn()
    setNavigator({ vibrate, userActivation: { hasBeenActive: true } })

    safeVibrate()
    expect(vibrate).toHaveBeenLastCalledWith(6)

    safeVibrate(12)
    expect(vibrate).toHaveBeenLastCalledWith(12)
  })

  it('navigator.vibrate 抛错时静默吞掉异常', () => {
    const vibrate = vi.fn(() => {
      throw new Error('blocked')
    })
    setNavigator({ vibrate, userActivation: { hasBeenActive: true } })
    expect(() => safeVibrate(10)).not.toThrow()
    expect(vibrate).toHaveBeenCalledWith(10)
  })
})
