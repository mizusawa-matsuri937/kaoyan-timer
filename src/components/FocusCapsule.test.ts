import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { getSubject } from '../domain/subjects'
import { pauseTimer, startTimer } from '../domain/timer'
import {
  computeDropBridgeGeometry,
  createSpringValue,
  FocusCapsule,
  formatCapsuleReadout,
  rubberBand,
  sampleDampedSpring,
} from './FocusCapsule'
import { TabBar } from './TabBar'

const SEC = 1000
const MIN = 60 * SEC
const HOUR = 60 * MIN

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, '')
}

describe('FocusCapsule 计时与模考读数契约', () => {
  it('日常科目正计时与暂停态精确对齐 elapsed HH:MM:SS', () => {
    const t0 = 1_700_000_000_000
    const running = startTimer('os', t0)
    const now = t0 + HOUR + 24 * MIN + 18 * SEC

    const r1 = formatCapsuleReadout(running, now)
    expect(r1.subjectLabel).toBe('操作系统')
    expect(r1.timeText).toBe('01:24:18')
    expect(r1.running).toBe(true)
    expect(r1.isMock).toBe(false)
    expect(r1.isOvertime).toBe(false)

    const paused = pauseTimer(running, now)
    const r2 = formatCapsuleReadout(paused, now + 15 * MIN)
    expect(r2.timeText).toBe('01:24:18')
    expect(r2.running).toBe(false)
  })

  it('模拟考试倒计时遵循向上取整到秒，超时切换为 +MM:SS 危险态', () => {
    const t0 = 1_700_000_000_000
    const exam = startTimer('mock-408', t0)
    const examMs = 180 * MIN

    expect(formatCapsuleReadout(exam, t0).timeText).toBe('03:00:00')
    expect(formatCapsuleReadout(exam, t0 + 400).timeText).toBe('03:00:00')
    expect(formatCapsuleReadout(exam, t0 + 1000).timeText).toBe('02:59:59')
    expect(formatCapsuleReadout(exam, t0 + 45 * MIN).timeText).toBe('02:15:00')

    // 暂停中的模拟卷依然保留剩余倒计时显示
    const pausedExam = pauseTimer(exam, t0 + 45 * MIN)
    const pausedReadout = formatCapsuleReadout(pausedExam, t0 + 90 * MIN)
    expect(pausedReadout.running).toBe(false)
    expect(pausedReadout.timeText).toBe('02:15:00')
    expect(pausedReadout.isOvertime).toBe(false)

    // 超时 (< 0) 显示 +MM:SS 并置 isOvertime=true
    const overReadout = formatCapsuleReadout(exam, t0 + examMs + 5 * MIN + 7 * SEC)
    expect(overReadout.isOvertime).toBe(true)
    expect(overReadout.timeText).toBe('+05:07')

    const longOver = formatCapsuleReadout(exam, t0 + examMs + HOUR + 5 * MIN + 9 * SEC)
    expect(longOver.isOvertime).toBe(true)
    expect(longOver.timeText).toBe('+01:05:09')
  })
})

describe('FocusCapsule 物理阻尼与水滴融合几何', () => {
  it('rubberBand 区间内线性恒等，越界平滑收敛且不超过硬极限', () => {
    expect(rubberBand(12, -56, 56, 20)).toBe(12)
    expect(rubberBand(0, -56, 56, 20)).toBe(0)
    const over = rubberBand(120, -56, 56, 20)
    expect(over).toBeGreaterThan(56)
    expect(over).toBeLessThan(56 + 20)
    const under = rubberBand(-120, -56, 56, 20)
    expect(under).toBeLessThan(-56)
    expect(under).toBeGreaterThan(-56 - 20)
  })

  it('sampleDampedSpring 与 createSpringValue 满足 exp(-15t), ω=13 阻尼收敛', () => {
    expect(sampleDampedSpring(40, 0, 0, 0)).toBeCloseTo(40, 5)
    const mid = sampleDampedSpring(40, 0, -240, 0.16)
    expect(Math.abs(mid)).toBeLessThan(40)
    expect(sampleDampedSpring(40, 0, 0, 0.48)).toBe(0)

    const painted: number[][] = []
    const ctrl = createSpringValue([10, 20, 1], (v) => painted.push(v.slice()), () => false)
    ctrl.to([0, 0, 0])
    expect(ctrl.value).toEqual([0, 0, 0])
    expect(painted.at(-1)).toEqual([0, 0, 0])
  })

  it('静止态严格关闭 SVG 模糊滤镜，分离态与下拉态激活水滴拉丝桥', () => {
    const rest = computeDropBridgeGeometry([0, 0, 0], { dockWidth: 384, anchorX: 48 })
    expect(rest.filterActive).toBe(false)
    expect(rest.tx).toBe(0)
    expect(rest.ty).toBe(0)
    expect(rest.scale).toBe(1)
    expect(rest.anchor.r).toBe(0)

    const detaching = computeDropBridgeGeometry([0, 0, 0.78], { dockWidth: 384, anchorX: 48 })
    expect(detaching.filterActive).toBe(true)
    expect(detaching.anchor.r).toBeGreaterThan(0)
    expect(detaching.neck.r).toBeGreaterThan(0)
    expect(detaching.mover.rx).toBeGreaterThan(0)

    const draggingDown = computeDropBridgeGeometry([4, 30, 0.55], {
      dockWidth: 384,
      anchorX: 48,
      isDragging: true,
    })
    expect(draggingDown.filterActive).toBe(true)
    expect(draggingDown.ty).toBe(30)
    expect(draggingDown.anchor.r).toBeGreaterThan(0)
  })
})

describe('FocusCapsule 三套皮肤 SSR 渲染契约', () => {
  const t0 = 1_700_000_000_000
  const now = t0 + HOUR + 24 * MIN + 18 * SEC
  const activeRun = startTimer('os', t0)
  const activePaused = pauseTimer(activeRun, now)

  it('无活动计时或在计时主页时静默隐藏', () => {
    expect(
      renderToStaticMarkup(
        createElement(FocusCapsule, { active: null, tab: 'heat', onReturnToTimer: () => {}, nowOverride: now }),
      ),
    ).toBe('')

    expect(
      renderToStaticMarkup(
        createElement(FocusCapsule, {
          active: activeRun,
          tab: 'timer',
          onReturnToTimer: () => {},
          nowOverride: now,
          skinOverride: 'paper',
        }),
      ),
    ).toBe('')
  })

  it('terminal 皮肤：严格零 SVG / 零模糊滤镜，输出地道 TUI 状态栏文本', () => {
    const runHtml = renderToStaticMarkup(
      createElement(FocusCapsule, {
        active: activeRun,
        tab: 'heat',
        onReturnToTimer: () => {},
        nowOverride: now,
        skinOverride: 'terminal',
      }),
    )
    expect(runHtml).not.toContain('<svg')
    expect(runHtml).not.toContain('feGaussianBlur')
    expect(runHtml).not.toContain('feColorMatrix')
    expect(stripTags(runHtml)).toBe('[● 操作系统 01:24:18 | ⏸ | ↗计时]')

    const pausedHtml = renderToStaticMarkup(
      createElement(FocusCapsule, {
        active: activePaused,
        tab: 'stats',
        onReturnToTimer: () => {},
        nowOverride: now + 30 * SEC,
        skinOverride: 'terminal',
      }),
    )
    expect(pausedHtml).not.toContain('<svg')
    expect(stripTags(pausedHtml)).toBe('[◌ 操作系统 01:24:18 PAUSED | ▶ | ↗计时]')
  })

  it('paper 与 brutal 皮肤：注入科目色 .c、挂载独立水滴桥层且静止态不向胶囊文字施加模糊滤镜', () => {
    const osColor = getSubject('os')!.color
    for (const skin of ['paper', 'brutal'] as const) {
      const html = renderToStaticMarkup(
        createElement(FocusCapsule, {
          active: activeRun,
          tab: 'settings',
          onReturnToTimer: () => {},
          nowOverride: now,
          skinOverride: skin,
        }),
      )
      expect(html).toContain('focus-capsule c')
      expect(html).toContain(`--c:${osColor}`)
      expect(html).toContain('操作系统')
      expect(html).toContain('01:24:18')
      expect(html).toContain('stdDeviation="6.5"')
      expect(html).toContain('1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9')
      // 静止首帧 SVG 滤镜层默认隐藏且 <g> 不挂 filter，保证胶囊文字清晰无滤镜
      expect(html).not.toContain('filter="url(#')
    }

    // 模拟考超时标红 data-over
    const overExam = startTimer('mock-408', t0)
    const overHtml = renderToStaticMarkup(
      createElement(FocusCapsule, {
        active: overExam,
        tab: 'heat',
        onReturnToTimer: () => {},
        nowOverride: t0 + 185 * MIN + 7 * SEC,
        skinOverride: 'brutal',
      }),
    )
    expect(overHtml).toContain('+05:07')
    expect(overHtml).toContain('data-over=""')
  })

  it('TabBar 第 1 槽位输出 data-tab-timer 锚点并协调运行/暂停态 .tab-live', () => {
    const detachedPaused = renderToStaticMarkup(
      createElement(TabBar, {
        tab: 'heat',
        onChange: () => {},
        running: false,
        hasActive: true,
        subjectColor: 'var(--sub-os, #a855f7)',
      }),
    )
    expect(detachedPaused).toContain('data-tab-timer=""')
    expect(detachedPaused).toContain('tab-live c')
    expect(detachedPaused).toContain('data-paused=""')

    const onTimer = renderToStaticMarkup(
      createElement(TabBar, {
        tab: 'timer',
        onChange: () => {},
        running: true,
        hasActive: true,
      }),
    )
    expect(onTimer).toContain('data-tab-timer=""')
    expect(onTimer).not.toContain('tab-live')
  })
})
