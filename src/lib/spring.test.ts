import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSpringValue, sampleDampedSpring } from './spring'

const origRaf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame')
const origCancelRaf = Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame')
const origPerf = Object.getOwnPropertyDescriptor(globalThis, 'performance')

afterEach(() => {
  if (origRaf) Object.defineProperty(globalThis, 'requestAnimationFrame', origRaf)
  else delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame

  if (origCancelRaf) Object.defineProperty(globalThis, 'cancelAnimationFrame', origCancelRaf)
  else delete (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame

  if (origPerf) Object.defineProperty(globalThis, 'performance', origPerf)
  else delete (globalThis as { performance?: unknown }).performance
})

describe('sampleDampedSpring', () => {
  it('满足 t=0 起点、中间态阻尼衰减与 t>=0.48 精确归位', () => {
    expect(sampleDampedSpring(40, 0, 0, 0)).toBeCloseTo(40, 5)
    const mid = sampleDampedSpring(40, 0, -240, 0.16)
    expect(Math.abs(mid)).toBeLessThan(40)
    expect(sampleDampedSpring(40, 0, 0, 0.48)).toBe(0)
    expect(sampleDampedSpring(40, 12, 500, 0.9)).toBe(12)
  })

  it('将初始速度钳制在 [-1100, 1100]', () => {
    expect(sampleDampedSpring(0, 10, 5000, 0.08)).toBeCloseTo(sampleDampedSpring(0, 10, 1100, 0.08), 8)
    expect(sampleDampedSpring(0, 10, -5000, 0.08)).toBeCloseTo(sampleDampedSpring(0, 10, -1100, 0.08), 8)
  })
})

describe('createSpringValue', () => {
  it('motionEnabled=false 时立即落位并触发 onRest', () => {
    const painted: number[][] = []
    const onRest = vi.fn()
    const ctrl = createSpringValue([10, 20], (v) => painted.push(v.slice()), () => false)

    ctrl.to([0, 5], [], { onRest })
    expect(ctrl.value).toEqual([0, 5])
    expect(painted).toEqual([[0, 5]])
    expect(onRest).toHaveBeenCalledTimes(1)
  })

  it('支持 missingFrom 默认 end 与显式 zero 回退策略', () => {
    let nowMs = 1000
    const callbacks = new Map<number, FrameRequestCallback>()
    let nextId = 1

    Object.defineProperty(globalThis, 'performance', {
      configurable: true,
      value: { now: () => nowMs },
    })
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      configurable: true,
      value: (cb: FrameRequestCallback) => {
        const id = nextId++
        callbacks.set(id, cb)
        return id
      },
    })
    Object.defineProperty(globalThis, 'cancelAnimationFrame', {
      configurable: true,
      value: (id: number) => {
        callbacks.delete(id)
      },
    })

    const flushFrame = (ts: number) => {
      nowMs = ts
      const entries = [...callbacks.entries()]
      callbacks.clear()
      for (const [, cb] of entries) cb(ts)
    }

    const endPainted: number[][] = []
    const endRest = vi.fn()
    const endCtrl = createSpringValue([10], (v) => endPainted.push(v.slice()), () => true)
    endCtrl.to([20, 100], [], { onRest: endRest })

    const zeroPainted: number[][] = []
    const zeroRest = vi.fn()
    const zeroCtrl = createSpringValue([10], (v) => zeroPainted.push(v.slice()), () => true, {
      missingFrom: 'zero',
    })
    zeroCtrl.to([20, 100], [], { onRest: zeroRest })

    // 第 1 帧（50ms）：missingFrom='end' 的第 2 项从 100 起步直接保持 100；missingFrom='zero' 从 0 向 100 插值
    flushFrame(1050)
    expect(endPainted[0][1]).toBeCloseTo(100, 6)
    expect(zeroPainted[0][1]).toBeGreaterThan(0)
    expect(zeroPainted[0][1]).toBeLessThan(100)
    expect(endRest).not.toHaveBeenCalled()
    expect(zeroRest).not.toHaveBeenCalled()

    // 480ms 结算：两者均归位并触发 onRest
    flushFrame(1480)
    expect(endCtrl.value).toEqual([20, 100])
    expect(zeroCtrl.value).toEqual([20, 100])
    expect(endRest).toHaveBeenCalledTimes(1)
    expect(zeroRest).toHaveBeenCalledTimes(1)
  })

  it('set 与 stop 取消待执行的动画帧', () => {
    const cancelSpy = vi.fn()
    Object.defineProperty(globalThis, 'performance', {
      configurable: true,
      value: { now: () => 0 },
    })
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      configurable: true,
      value: () => 42,
    })
    Object.defineProperty(globalThis, 'cancelAnimationFrame', {
      configurable: true,
      value: cancelSpy,
    })

    const painted: number[][] = []
    const ctrl = createSpringValue([0], (v) => painted.push(v.slice()), () => true)
    ctrl.to([10])
    ctrl.set([5])
    expect(cancelSpy).toHaveBeenCalledWith(42)
    expect(ctrl.value).toEqual([5])
    expect(painted).toEqual([[5]])

    ctrl.to([20])
    ctrl.stop()
    expect(cancelSpy).toHaveBeenCalledTimes(2)
  })
})
