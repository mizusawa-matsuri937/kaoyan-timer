import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  computePageSwipeOffset,
  computeRubberBand,
  computeSwipeVelocity,
  mapPointerToTabSlot,
  PAGE_SWIPE_IGNORE_SELECTORS,
  resolvePageSwipeIntent,
  shouldCommitPageSwipe,
  shouldIgnorePageSwipe,
  shouldIgnoreSwipeSelector,
  TAB_SCRUB_RUBBER_LIMIT,
  TabBar,
  type SwipeTargetLike,
} from './TabBar'

function makeTarget(opts: {
  matchedSelectors?: string[]
  scrollWidth?: number
  clientWidth?: number
  overflowX?: string
  tagName?: string
  nodeType?: number
  parentElement?: SwipeTargetLike | null
} = {}): SwipeTargetLike {
  const matched = new Set(opts.matchedSelectors ?? [])
  return {
    tagName: opts.tagName ?? 'DIV',
    nodeType: opts.nodeType ?? 1,
    scrollWidth: opts.scrollWidth ?? 320,
    clientWidth: opts.clientWidth ?? 320,
    style: opts.overflowX ? { overflowX: opts.overflowX } : {},
    parentElement: opts.parentElement ?? null,
    closest(selector: string) {
      const parts = selector.split(',').map((s) => s.trim())
      for (const part of parts) {
        if (matched.has(part)) return this
      }
      if (this.parentElement && typeof this.parentElement.closest === 'function') {
        return this.parentElement.closest(selector)
      }
      return null
    },
  }
}

describe('computeRubberBand 双曲橡皮筋阻尼', () => {
  it('区间内严格保持线性恒等', () => {
    expect(computeRubberBand(0, 0, 3, 0.22)).toBe(0)
    expect(computeRubberBand(1.4, 0, 3, 0.22)).toBe(1.4)
    expect(computeRubberBand(3, 0, 3, 0.22)).toBe(3)
  })

  it('越界后单调递增且渐近不超过 edge ± limit', () => {
    const overSmall = computeRubberBand(3.3, 0, 3, 0.22)
    const overLarge = computeRubberBand(100, 0, 3, 0.22)
    expect(overSmall).toBeGreaterThan(3)
    expect(overSmall).toBeLessThan(3.22)
    expect(overLarge).toBeGreaterThan(overSmall)
    expect(overLarge).toBeLessThan(3.22)

    const underSmall = computeRubberBand(-0.3, 0, 3, 0.22)
    const underLarge = computeRubberBand(-100, 0, 3, 0.22)
    expect(underSmall).toBeLessThan(0)
    expect(underSmall).toBeGreaterThan(-0.22)
    expect(underLarge).toBeLessThan(underSmall)
    expect(underLarge).toBeGreaterThan(-0.22)
  })

  it('零宽边界与非正 limit 安全处理', () => {
    const rightWall = computeRubberBand(120, 0, 0, 28, 0.28)
    const leftWall = computeRubberBand(-120, 0, 0, 28, 0.28)
    expect(rightWall).toBeGreaterThan(0)
    expect(rightWall).toBeLessThan(28)
    expect(leftWall).toBeCloseTo(-rightWall, 6)
    expect(computeRubberBand(5, 0, 3, 0)).toBe(3)
    expect(computeRubberBand(-2, 0, 3, -1)).toBe(0)
  })
})

describe('mapPointerToTabSlot 底部导航连续槽位映射', () => {
  const rect = { left: 20, width: 400 } // 每格 100px，槽位中心为 70, 170, 270, 370

  it('四槽位中心精确映射到 0, 1, 2, 3 且零越界', () => {
    for (let i = 0; i < 4; i++) {
      const centerX = rect.left + (i + 0.5) * 100
      const mapped = mapPointerToTabSlot(centerX, rect)
      expect(mapped.slot).toBeCloseTo(i, 6)
      expect(mapped.rawSlot).toBeCloseTo(i, 6)
      expect(mapped.index).toBe(i)
      expect(mapped.overscroll).toBe(0)
    }
  })

  it('槽位交界输出连续半槽坐标并正确切换目标索引', () => {
    const leftOfBorder = mapPointerToTabSlot(rect.left + 99, rect)
    expect(leftOfBorder.index).toBe(0)
    expect(leftOfBorder.slot).toBeCloseTo(0.49, 4)

    const rightOfBorder = mapPointerToTabSlot(rect.left + 101, rect)
    expect(rightOfBorder.index).toBe(1)
    expect(rightOfBorder.slot).toBeCloseTo(0.51, 4)
  })

  it('滑出首尾边缘触发 0.22 槽位极限橡皮筋阻尼并锁定有效索引', () => {
    const farLeft = mapPointerToTabSlot(rect.left - 300, rect)
    expect(farLeft.index).toBe(0)
    expect(farLeft.slot).toBeLessThan(0)
    expect(farLeft.slot).toBeGreaterThan(-TAB_SCRUB_RUBBER_LIMIT)
    expect(farLeft.overscroll).toBeLessThan(0)

    const farRight = mapPointerToTabSlot(rect.left + rect.width + 300, rect)
    expect(farRight.index).toBe(3)
    expect(farRight.slot).toBeGreaterThan(3)
    expect(farRight.slot).toBeLessThan(3 + TAB_SCRUB_RUBBER_LIMIT)
    expect(farRight.overscroll).toBeGreaterThan(0)
  })

  it('异常容器尺寸安全回退到槽位 0', () => {
    expect(mapPointerToTabSlot(100, { left: 0, width: 0 })).toEqual({
      slot: 0,
      rawSlot: 0,
      index: 0,
      overscroll: 0,
    })
  })
})

describe('页面主体滑切意图锁、速度采样与提交判定', () => {
  it('resolvePageSwipeIntent 严格保护 < 14px 防误触与 |dx| <= |dy| * 1.4 纵向滚动', () => {
    expect(resolvePageSwipeIntent(13, 0)).toBe('pending')
    expect(resolvePageSwipeIntent(0, 13)).toBe('pending')
    expect(resolvePageSwipeIntent(9, 9)).toBe('pending')

    expect(resolvePageSwipeIntent(14, 0)).toBe('horizontal')
    expect(resolvePageSwipeIntent(-14, 0)).toBe('horizontal')
    expect(resolvePageSwipeIntent(0, 14)).toBe('vertical')

    // 边界斜率 |dx| === |dy| * 1.4 必须让给纵向滚动
    expect(resolvePageSwipeIntent(14, 10)).toBe('vertical')
    expect(resolvePageSwipeIntent(-28, 20)).toBe('vertical')
    expect(resolvePageSwipeIntent(15, 10)).toBe('horizontal')
    expect(resolvePageSwipeIntent(-29, 20)).toBe('horizontal')
  })

  it('computeSwipeVelocity 基于最近 100ms 窗口计算 px/ms 并在停顿后衰减归零', () => {
    const samples = [
      { x: 300, t: 0 },
      { x: 260, t: 50 },
      { x: 220, t: 100 },
      { x: 160, t: 160 },
    ]
    // 窗口覆盖 t=50..160（或 t=100..160），向左侧快速滑动，vx 为负且绝对值 > 0.7
    const vxImmediate = computeSwipeVelocity(samples, 160)
    expect(vxImmediate).toBeLessThan(-0.7)

    // 停顿 50ms 衰减一半，停顿 >= 100ms 彻底归零
    const vxHalf = computeSwipeVelocity(samples, 210)
    expect(vxHalf).toBeCloseTo(vxImmediate * 0.5, 4)
    expect(computeSwipeVelocity(samples, 260)).toBe(0)
    expect(computeSwipeVelocity([{ x: 100, t: 0 }], 10)).toBe(0)
  })

  it('shouldCommitPageSwipe 精确校验 56px 距离阈值、0.35px/ms 快划阈值与首尾越界守卫', () => {
    // 距离提交
    expect(shouldCommitPageSwipe(-56, -0.05, 0, 4)).toEqual({
      commit: true,
      direction: 1,
      nextIndex: 1,
    })
    expect(shouldCommitPageSwipe(56, 0.05, 2, 4)).toEqual({
      commit: true,
      direction: -1,
      nextIndex: 1,
    })

    // 距离不足且无快划
    expect(shouldCommitPageSwipe(-55, -0.2, 1, 4)).toEqual({
      commit: false,
      direction: 0,
      nextIndex: 1,
    })

    // 惯性快划：|vx| >= 0.35 && |dx| >= 24
    expect(shouldCommitPageSwipe(-24, -0.35, 1, 4)).toEqual({
      commit: true,
      direction: 1,
      nextIndex: 2,
    })
    expect(shouldCommitPageSwipe(24, 0.35, 1, 4)).toEqual({
      commit: true,
      direction: -1,
      nextIndex: 0,
    })

    // 位移不足 24px 时即便速度很快也不误触
    expect(shouldCommitPageSwipe(-23, -0.9, 1, 4).commit).toBe(false)

    // 反向甩回（拖左后快速向右甩回取消）不提交
    expect(shouldCommitPageSwipe(-30, 0.6, 1, 4).commit).toBe(false)
    expect(shouldCommitPageSwipe(30, -0.6, 1, 4).commit).toBe(false)

    // 首尾页越界方向绝不提交
    expect(shouldCommitPageSwipe(120, 1.2, 0, 4)).toEqual({
      commit: false,
      direction: 0,
      nextIndex: 0,
    })
    expect(shouldCommitPageSwipe(-120, -1.2, 3, 4)).toEqual({
      commit: false,
      direction: 0,
      nextIndex: 3,
    })
  })

  it('computePageSwipeOffset 产出平滑阻尼位移与 -0.95..0.95 TabBar 联动进度', () => {
    const leftOnTimer = computePageSwipeOffset(-90, 0, 4, 390)
    expect(leftOnTimer.atBoundary).toBe(false)
    expect(leftOnTimer.offsetX).toBeLessThan(0)
    expect(leftOnTimer.swipeOffset).toBeGreaterThan(0)
    expect(leftOnTimer.swipeOffset).toBeLessThanOrEqual(0.95)

    const rightOnStats = computePageSwipeOffset(260, 2, 4, 390)
    expect(rightOnStats.atBoundary).toBe(false)
    expect(rightOnStats.offsetX).toBeGreaterThan(0)
    expect(rightOnStats.swipeOffset).toBe(-0.95)

    // Tab 0 右滑越界与 Tab 3 左滑越界均触发紧凑橡皮筋
    const blockedStart = computePageSwipeOffset(140, 0, 4, 390)
    expect(blockedStart.atBoundary).toBe(true)
    expect(blockedStart.offsetX).toBeGreaterThan(0)
    expect(blockedStart.offsetX).toBeLessThan(28)
    expect(blockedStart.swipeOffset).toBeLessThan(0)
    expect(blockedStart.swipeOffset).toBeGreaterThan(-TAB_SCRUB_RUBBER_LIMIT)

    const blockedEnd = computePageSwipeOffset(-140, 3, 4, 390)
    expect(blockedEnd.atBoundary).toBe(true)
    expect(blockedEnd.offsetX).toBeLessThan(0)
    expect(blockedEnd.offsetX).toBeGreaterThan(-28)
    expect(blockedEnd.swipeOffset).toBeGreaterThan(0)
    expect(blockedEnd.swipeOffset).toBeLessThan(TAB_SCRUB_RUBBER_LIMIT)
  })
})

describe('智能冲突守卫 shouldIgnoreSwipeSelector 与 shouldIgnorePageSwipe', () => {
  it('覆盖全部弹层、滑块、图表、热度表、悬浮胶囊、排序行与表单选择器', () => {
    const required = [
      '[role="dialog"]',
      '.sheet',
      '.overlay',
      '.tc-stage',
      '.tc-plot',
      '.tc-handle',
      '.heat-scroll',
      '.notch-slider',
      '.hue-orbit',
      '.focus-capsule',
      '.swipe-confirm',
      '.subj-sort-row',
      '.tabbar',
      '[data-no-tab-swipe]',
      'input',
      'textarea',
      'select',
      '[role="slider"]',
    ]
    for (const sel of required) {
      expect(PAGE_SWIPE_IGNORE_SELECTORS).toContain(sel)
      const el = makeTarget({ matchedSelectors: [sel] })
      expect(shouldIgnoreSwipeSelector(el)).toBe(true)
      expect(shouldIgnorePageSwipe(el as unknown as EventTarget)).toBe(true)
    }
  })

  it('支持文本节点冒泡到父元素，以及普通正文容器放行', () => {
    const capsule = makeTarget({ matchedSelectors: ['.focus-capsule'] })
    const textInsideCapsule = makeTarget({ nodeType: 3, parentElement: capsule })
    expect(shouldIgnoreSwipeSelector(textInsideCapsule)).toBe(true)
    expect(shouldIgnorePageSwipe(textInsideCapsule as unknown as EventTarget)).toBe(true)

    const plainCard = makeTarget({ tagName: 'DIV', scrollWidth: 360, clientWidth: 360 })
    expect(shouldIgnoreSwipeSelector(plainCard)).toBe(false)
    expect(shouldIgnorePageSwipe(plainCard as unknown as EventTarget, -40)).toBe(false)
    expect(shouldIgnorePageSwipe(null)).toBe(false)
  })

  it('检测到横向可滚动祖先容器（overflowX 为 auto/scroll 且 scrollWidth > clientWidth + 2）自动让出', () => {
    const scrollableAuto = makeTarget({ scrollWidth: 640, clientWidth: 360, overflowX: 'auto' })
    const childInAuto = makeTarget({ parentElement: scrollableAuto })
    expect(shouldIgnorePageSwipe(childInAuto as unknown as EventTarget, -50)).toBe(true)

    const scrollableScroll = makeTarget({ scrollWidth: 400, clientWidth: 360, overflowX: 'scroll' })
    expect(shouldIgnorePageSwipe(scrollableScroll as unknown as EventTarget, 50)).toBe(true)

    // overflowX: hidden 或未超出容差（<= 2px）的容器不误拦截
    const hiddenOverflow = makeTarget({ scrollWidth: 640, clientWidth: 360, overflowX: 'hidden' })
    expect(shouldIgnorePageSwipe(hiddenOverflow as unknown as EventTarget)).toBe(false)

    const tinyDiff = makeTarget({ scrollWidth: 362, clientWidth: 360, overflowX: 'auto' })
    expect(shouldIgnorePageSwipe(tinyDiff as unknown as EventTarget)).toBe(false)

    // BODY/HTML 根节点本身不拦截
    const bodyEl = makeTarget({ tagName: 'BODY', scrollWidth: 500, clientWidth: 360, overflowX: 'auto' })
    const childOfBody = makeTarget({ parentElement: bodyEl })
    expect(shouldIgnorePageSwipe(childOfBody as unknown as EventTarget)).toBe(false)
  })

  it('App.tsx 正确重导出纯辅助函数、向 TabBar 透传 swipeOffset 且静止态彻底清除 transform', () => {
    const appSource = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8')
    expect(appSource).toContain('shouldIgnorePageSwipe')
    expect(appSource).toContain('computeRubberBand')
    expect(appSource).toContain('mapPointerToTabSlot')
    expect(appSource).toContain('shouldCommitPageSwipe')
    expect(appSource).toContain('shouldIgnoreSwipeSelector')
    expect(appSource).toContain('swipeOffset={swipeOffset}')
    expect(appSource).toContain("el.style.transform = ''")
    expect(appSource).toContain('delete el.dataset.swiping')
    expect(appSource).toContain('delete el.dataset.settling')
  })
})

describe('TabBar SSR 与 swipeOffset 联动渲染契约', () => {
  it('静止态输出整数 --i 且不含滑动状态标记，保持 FocusCapsule 锚点完好', () => {
    const html = renderToStaticMarkup(
      createElement(TabBar, {
        tab: 'heat',
        onChange: () => {},
        running: true,
        hasActive: true,
        skinOverride: 'paper',
      }),
    )
    expect(html).toContain('--i:1')
    expect(html).toContain('data-tab-timer=""')
    expect(html).toContain('tab-live')
    expect(html).not.toContain('data-scrubbing')
    expect(html).not.toContain('data-page-swiping')
    expect(html).not.toContain('data-scrub-target')
  })

  it('页面滑切传入 swipeOffset 时实时同步 --i 并在跨越预览阈值后高亮目标槽位', () => {
    const midSwipe = renderToStaticMarkup(
      createElement(TabBar, {
        tab: 'timer',
        onChange: () => {},
        running: false,
        swipeOffset: 0.6,
        skinOverride: 'brutal',
      }),
    )
    expect(midSwipe).toContain('data-page-swiping=""')
    expect(midSwipe).toContain('data-has-preview=""')
    expect(midSwipe).toContain('--i:0.6')
    expect(midSwipe).toContain('data-scrub-target=""')

    const subtleSwipe = renderToStaticMarkup(
      createElement(TabBar, {
        tab: 'timer',
        onChange: () => {},
        running: false,
        swipeOffset: 0.2,
        skinOverride: 'terminal',
      }),
    )
    expect(subtleSwipe).toContain('data-page-swiping=""')
    expect(subtleSwipe).toContain('--i:0.2')
    expect(subtleSwipe).not.toContain('data-has-preview')

    // 超过 ±0.95 的异常偏移安全钳位
    const clampedSwipe = renderToStaticMarkup(
      createElement(TabBar, {
        tab: 'timer',
        onChange: () => {},
        running: false,
        swipeOffset: 2.5,
        skinOverride: 'paper',
      }),
    )
    expect(clampedSwipe).toContain('--i:0.95')
  })

  it('TabSwipe.css 声明了 touch-action: none、无静止态 transform 及 reduced-motion 规则', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/components/TabSwipe.css'), 'utf8')
    expect(css).toContain('touch-action: none')
    expect(css).toContain('[data-scrubbing]')
    expect(css).toContain('[data-swiping]')
    expect(css).toContain('[data-settling]')
    expect(css).toContain('prefers-reduced-motion: reduce')
    // 静止 .page-in 规则绝不常驻 transform 或 will-change
    expect(css).not.toMatch(/^\.page-in\s*\{/m)
  })
})
