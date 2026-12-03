import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useSkin, type SkinId } from '../skin'
import { IconChart, IconGrid, IconSettings, IconTimer } from './icons'
import './TabSwipe.css'

export type TabId = 'timer' | 'heat' | 'stats' | 'settings'

export const TABS: ReadonlyArray<{ id: TabId; label: string; Icon: typeof IconTimer }> = [
  { id: 'timer', label: '计时', Icon: IconTimer },
  { id: 'heat', label: '热度', Icon: IconGrid },
  { id: 'stats', label: '统计', Icon: IconChart },
  { id: 'settings', label: '设置', Icon: IconSettings },
]

export const TAB_ORDER: readonly TabId[] = ['timer', 'heat', 'stats', 'settings']

export const TAB_SCRUB_THRESHOLD_PX = 8
export const TAB_SCRUB_RUBBER_LIMIT = 0.22
export const PAGE_SWIPE_LOCK_DISTANCE_PX = 14
export const PAGE_SWIPE_LOCK_RATIO = 1.4
export const PAGE_SWIPE_DISTANCE_PX = 56
export const PAGE_SWIPE_FLICK_MIN_DX_PX = 24
export const PAGE_SWIPE_FLICK_VX_PX_MS = 0.35
export const PAGE_SWIPE_VELOCITY_WINDOW_MS = 100

export const PAGE_SWIPE_IGNORE_SELECTORS = [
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
] as const

export const PAGE_SWIPE_IGNORE_SELECTOR = PAGE_SWIPE_IGNORE_SELECTORS.join(', ')

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/**
 * 双曲橡皮筋阻尼越界公式：
 * - [min, max] 区间内保持线性恒等
 * - 越界后沿双曲线平滑收敛，渐近上限为 edge ± limit，绝不突破硬边界
 */
export function computeRubberBand(
  value: number,
  min: number,
  max: number,
  limit = TAB_SCRUB_RUBBER_LIMIT,
  resistance = 0.45,
): number {
  const edge = clamp(value, min, max)
  const delta = value - edge
  if (delta === 0 || limit <= 0) return edge
  const excess = delta * resistance
  return edge + excess / (1 + Math.abs(excess) / limit)
}

export interface TabSlotMapping {
  /** 连续槽位坐标（经橡皮筋阻尼限制在 [-rubberLimit, count - 1 + rubberLimit]） */
  slot: number
  /** 未裁剪的原始槽位坐标（第 k 槽位中心对应 k） */
  rawSlot: number
  /** 当前指向的有效整数标签索引 [0, count - 1] */
  index: number
  /** 越界槽位偏移（< 0 表示超出左侧，> 0 表示超出右侧，0 表示在正常范围内） */
  overscroll: number
}

/**
 * 将指针在 `.tabbar-inner` 上的 clientX 映射为连续槽位 0..(count-1) 及高亮目标索引。
 */
export function mapPointerToTabSlot(
  clientX: number,
  rect: { left: number; width: number },
  count = TABS.length,
  rubberLimit = TAB_SCRUB_RUBBER_LIMIT,
): TabSlotMapping {
  if (count <= 1 || rect.width <= 0) {
    return { slot: 0, rawSlot: 0, index: 0, overscroll: 0 }
  }
  const maxIdx = count - 1
  const slotWidth = rect.width / count
  const rel = (clientX - rect.left) / slotWidth
  const rawSlot = rel - 0.5
  const slot = computeRubberBand(rawSlot, 0, maxIdx, rubberLimit)
  const index = clamp(Math.floor(rel), 0, maxIdx)
  const overscroll = rawSlot < 0 ? slot : rawSlot > maxIdx ? slot - maxIdx : 0
  return { slot, rawSlot, index, overscroll }
}

export type PageSwipeIntent = 'pending' | 'horizontal' | 'vertical'

/**
 * 严格方向意图锁：
 * - 位移不足 14px 时保持 pending，避免误触
 * - |dx| <= |dy| * 1.4 判定为纵向滚动并锁定忽略，保护日常上下滑动
 */
export function resolvePageSwipeIntent(dx: number, dy: number): PageSwipeIntent {
  if (Math.hypot(dx, dy) < PAGE_SWIPE_LOCK_DISTANCE_PX) return 'pending'
  if (Math.abs(dx) <= Math.abs(dy) * PAGE_SWIPE_LOCK_RATIO) return 'vertical'
  return 'horizontal'
}

export interface SwipeSample {
  x: number
  t: number
}

/**
 * 基于最近 100ms 滚动采样窗口计算水平瞬时速度（单位 px/ms）。
 */
export function computeSwipeVelocity(samples: readonly SwipeSample[], now: number): number {
  if (samples.length < 2) return 0
  const last = samples[samples.length - 1]
  const age = Math.max(0, now - last.t)
  if (age >= PAGE_SWIPE_VELOCITY_WINDOW_MS) return 0

  let first = samples[0]
  for (let i = samples.length - 2; i >= 0; i--) {
    first = samples[i]
    if (last.t - first.t >= PAGE_SWIPE_VELOCITY_WINDOW_MS) break
  }
  const dt = last.t - first.t
  if (dt <= 0) return 0
  const freshness = clamp(1 - age / PAGE_SWIPE_VELOCITY_WINDOW_MS, 0, 1)
  return ((last.x - first.x) / dt) * freshness
}

export interface PageSwipeCommitResult {
  commit: boolean
  /** -1 = 切向上一页（向右滑），1 = 切向下一页（向左滑），0 = 取消回弹 */
  direction: -1 | 0 | 1
  nextIndex: number
}

/**
 * 判定页面主体水平滑动是否达到切页阈值：
 * - 距离阈值：|dx| >= 56px
 * - 惯性快划：|vx| >= 0.35 px/ms 且 |dx| >= 24px（方向一致）
 * - 首尾页越界方向自动阻止提交
 */
export function shouldCommitPageSwipe(
  dx: number,
  vx: number,
  currentIndex: number,
  count = TABS.length,
): PageSwipeCommitResult {
  const canPrev = currentIndex > 0
  const canNext = currentIndex < count - 1

  const wantNext =
    dx <= -PAGE_SWIPE_DISTANCE_PX ||
    (dx <= -PAGE_SWIPE_FLICK_MIN_DX_PX && vx <= -PAGE_SWIPE_FLICK_VX_PX_MS)
  const wantPrev =
    dx >= PAGE_SWIPE_DISTANCE_PX ||
    (dx >= PAGE_SWIPE_FLICK_MIN_DX_PX && vx >= PAGE_SWIPE_FLICK_VX_PX_MS)

  if (wantNext && canNext) {
    return { commit: true, direction: 1, nextIndex: currentIndex + 1 }
  }
  if (wantPrev && canPrev) {
    return { commit: true, direction: -1, nextIndex: currentIndex - 1 }
  }
  return { commit: false, direction: 0, nextIndex: currentIndex }
}

/**
 * 将页面拖拽位移转换为视觉跟手偏移 offsetX（px）和底部 TabBar 联动进度 swipeOffset（-0.95..0.95）。
 */
export function computePageSwipeOffset(
  rawDx: number,
  currentIndex: number,
  count = TABS.length,
  containerWidth = 390,
): { offsetX: number; swipeOffset: number; atBoundary: boolean } {
  const deadzone = 10
  const effectiveDx =
    rawDx > 0 ? Math.max(0, rawDx - deadzone) : rawDx < 0 ? Math.min(0, rawDx + deadzone) : 0
  const atStart = currentIndex <= 0 && effectiveDx > 0
  const atEnd = currentIndex >= count - 1 && effectiveDx < 0
  const atBoundary = atStart || atEnd

  if (effectiveDx === 0) {
    return { offsetX: 0, swipeOffset: 0, atBoundary }
  }

  const width = Math.max(240, containerWidth)
  if (atBoundary) {
    const offsetX = computeRubberBand(effectiveDx, 0, 0, 28, 0.28)
    const rawProgress = -effectiveDx / Math.max(140, width * 0.45)
    const swipeOffset = computeRubberBand(rawProgress, 0, 0, TAB_SCRUB_RUBBER_LIMIT, 0.45)
    return { offsetX, swipeOffset, atBoundary: true }
  }

  const dragLimit = Math.min(108, width * 0.28)
  const offsetX = computeRubberBand(effectiveDx, 0, 0, dragLimit, 0.56)
  const rawProgress = -effectiveDx / Math.max(132, width * 0.42)
  const swipeOffset = clamp(rawProgress, -0.95, 0.95)
  return { offsetX, swipeOffset, atBoundary: false }
}

export interface SwipeTargetLike {
  closest?: (selector: string) => unknown
  parentElement?: SwipeTargetLike | null
  scrollWidth?: number
  clientWidth?: number
  tagName?: string
  nodeType?: number
  style?: { overflowX?: string }
}

/**
 * 纯函数检查触发元素或其祖先是否命中需要让出页面水平滑动的交互控件 / 弹层选择器。
 */
export function shouldIgnoreSwipeSelector(target: EventTarget | SwipeTargetLike | null): boolean {
  if (!target || typeof target !== 'object') return false
  let node = target as SwipeTargetLike
  if (node.nodeType === 3 && node.parentElement) {
    node = node.parentElement
  }
  if (typeof node.closest === 'function') {
    try {
      if (node.closest(PAGE_SWIPE_IGNORE_SELECTOR)) return true
    } catch {
      for (const sel of PAGE_SWIPE_IGNORE_SELECTORS) {
        if (node.closest(sel)) return true
      }
    }
  }
  return false
}

function readOverflowX(el: SwipeTargetLike): string {
  if (
    typeof window !== 'undefined' &&
    typeof window.getComputedStyle === 'function' &&
    typeof Element !== 'undefined' &&
    el instanceof Element
  ) {
    return window.getComputedStyle(el).overflowX
  }
  return el.style?.overflowX ?? ''
}

/**
 * 智能冲突守卫：
 * 1. 任何打开中的弹层 / 抽屉 / 交互滑块 / 图表 / 热度表 / 悬浮胶囊 / 表单控件 / 底部导航栏直接让出；
 * 2. 任何实际存在横向滚动空间的祖先容器（scrollWidth > clientWidth + 2 且 overflowX 为 auto|scroll）直接让出。
 */
export function shouldIgnorePageSwipe(target: EventTarget | null, _dx?: number): boolean {
  if (!target || typeof target !== 'object') return false
  if (shouldIgnoreSwipeSelector(target)) return true

  let cur: SwipeTargetLike | null | undefined = target as SwipeTargetLike
  if (cur.nodeType === 3) cur = cur.parentElement

  let depth = 0
  while (cur && depth < 32) {
    depth += 1
    const tag = typeof cur.tagName === 'string' ? cur.tagName.toUpperCase() : ''
    if (tag === 'BODY' || tag === 'HTML') break
    if (
      typeof cur.scrollWidth === 'number' &&
      typeof cur.clientWidth === 'number' &&
      cur.scrollWidth > cur.clientWidth + 2
    ) {
      const ovx = readOverflowX(cur)
      if (ovx === 'auto' || ovx === 'scroll' || ovx === 'overlay') {
        return true
      }
    }
    cur = cur.parentElement
  }
  return false
}

export function safeVibrate(ms = 6): void {
  if (typeof navigator === 'undefined') return
  if (!navigator.userActivation?.hasBeenActive) return
  try {
    navigator.vibrate?.(ms)
  } catch {
    /* ignore */
  }
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** 底部导航。图标和编号都输出，显示哪个由皮肤决定（终端皮肤是「1:计时」这种状态栏写法） */
export function TabBar({
  tab,
  onChange,
  running,
  hasActive = running,
  subjectColor,
  swipeOffset = 0,
  skinOverride,
}: {
  tab: TabId
  onChange: (t: TabId) => void
  running: boolean
  hasActive?: boolean
  subjectColor?: string
  swipeOffset?: number
  skinOverride?: SkinId
}) {
  const hookSkin = useSkin()
  const skin = skinOverride ?? hookSkin
  const curIdx = Math.max(
    0,
    TABS.findIndex((t) => t.id === tab),
  )

  const innerRef = useRef<HTMLDivElement>(null)
  const indRef = useRef<HTMLSpanElement>(null)
  const pillRef = useRef<HTMLSpanElement>(null)
  const prevIdxRef = useRef(curIdx)
  const pillAnimRef = useRef<Animation | undefined>(undefined)
  const skipNextPillAnimRef = useRef(false)

  const [scrubTarget, setScrubTarget] = useState<number | null>(null)
  const scrubSlotRef = useRef(curIdx)
  const suppressClickRef = useRef(false)
  const suppressTimerRef = useRef<number | null>(null)
  const dragCleanupRef = useRef<(() => void) | null>(null)

  const tabRef = useRef(tab)
  tabRef.current = tab
  const curIdxRef = useRef(curIdx)
  curIdxRef.current = curIdx
  const skinRef = useRef(skin)
  skinRef.current = skin
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.()
      if (suppressTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(suppressTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    const prev = prevIdxRef.current
    prevIdxRef.current = curIdx
    if (skipNextPillAnimRef.current) {
      skipNextPillAnimRef.current = false
      return
    }
    const dist = Math.abs(curIdx - prev)
    const el = pillRef.current
    if (
      dist === 0 ||
      !el ||
      typeof el.animate !== 'function' ||
      prefersReducedMotion()
    ) {
      return
    }
    let anim: Animation | undefined
    if (skin === 'paper') {
      const sx = Math.min(1.52, 1 + dist * 0.2)
      anim = el.animate(
        [
          { transform: 'scale(1, 1)' },
          { transform: `scale(${sx.toFixed(2)}, 0.86)`, offset: 0.38 },
          { transform: 'scale(0.95, 1.04)', offset: 0.78 },
          { transform: 'scale(1, 1)' },
        ],
        { duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      )
    } else if (skin === 'brutal') {
      const sx = Math.min(1.42, 1 + dist * 0.15)
      anim = el.animate(
        [
          { transform: 'scaleX(1)' },
          { transform: `scaleX(${sx.toFixed(2)})`, offset: 0.36 },
          { transform: 'scaleX(0.96)', offset: 0.76 },
          { transform: 'scaleX(1)' },
        ],
        { duration: 300, easing: 'cubic-bezier(0.28, 1.42, 0.48, 1)' },
      )
    }
    pillAnimRef.current = anim
    return () => {
      try {
        anim?.cancel()
      } catch {
        /* ignore */
      }
      if (pillAnimRef.current === anim) pillAnimRef.current = undefined
    }
  }, [curIdx, skin])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return
    const inner = innerRef.current
    const ind = indRef.current
    if (!inner || !ind || typeof window === 'undefined') return

    dragCleanupRef.current?.()

    const pointerId = e.pointerId
    const startX = e.clientX
    let rect = inner.getBoundingClientRect()
    let started = false
    let hoveredIdx = curIdxRef.current
    let lastX = e.clientX
    let lastT = e.timeStamp
    let smoothVx = 0

    const applyPillStretch = (vx: number, overscroll: number) => {
      const pill = pillRef.current
      if (!pill) return
      if (skinRef.current === 'terminal' || prefersReducedMotion()) {
        pill.style.removeProperty('--scrub-sx')
        pill.style.removeProperty('--scrub-sy')
        return
      }
      const speed = Math.min(1.2, Math.abs(vx))
      if (overscroll !== 0) {
        const compress = Math.max(0.9, 1 - Math.abs(overscroll) * 0.36)
        pill.style.setProperty('--scrub-sx', compress.toFixed(3))
        pill.style.setProperty('--scrub-sy', skinRef.current === 'paper' ? '1.03' : '1')
      } else if (skinRef.current === 'paper') {
        const sx = 1.04 + Math.min(0.14, speed * 0.12)
        const sy = 0.94 - Math.min(0.06, speed * 0.05)
        pill.style.setProperty('--scrub-sx', sx.toFixed(3))
        pill.style.setProperty('--scrub-sy', sy.toFixed(3))
      } else {
        const sx = 1.03 + Math.min(0.12, speed * 0.1)
        pill.style.setProperty('--scrub-sx', sx.toFixed(3))
        pill.style.removeProperty('--scrub-sy')
      }
    }

    const updateScrubPosition = (clientX: number, timeStamp: number, initial: boolean) => {
      if (rect.width <= 0) rect = inner.getBoundingClientRect()
      const mapping = mapPointerToTabSlot(clientX, rect, TABS.length, TAB_SCRUB_RUBBER_LIMIT)
      const dt = Math.max(1, timeStamp - lastT)
      const instVx = (clientX - lastX) / dt
      smoothVx = initial ? instVx : smoothVx * 0.45 + instVx * 0.55
      lastX = clientX
      lastT = timeStamp

      const discrete = skinRef.current === 'terminal' || prefersReducedMotion()
      const nextSlot = discrete ? mapping.index : mapping.slot
      scrubSlotRef.current = nextSlot
      ind.style.setProperty('--i', discrete ? String(nextSlot) : nextSlot.toFixed(4))
      applyPillStretch(smoothVx, mapping.overscroll)

      if (initial) {
        if (mapping.index !== hoveredIdx) {
          safeVibrate(6)
        }
        hoveredIdx = mapping.index
        setScrubTarget(mapping.index)
      } else if (mapping.index !== hoveredIdx) {
        hoveredIdx = mapping.index
        setScrubTarget(mapping.index)
        safeVibrate(6)
      }
    }

    const finish = (released: boolean) => {
      cleanup()
      if (!started) return

      delete inner.dataset.scrubbing
      pillRef.current?.style.removeProperty('--scrub-sx')
      pillRef.current?.style.removeProperty('--scrub-sy')
      try {
        if (inner.hasPointerCapture?.(pointerId)) {
          inner.releasePointerCapture(pointerId)
        }
      } catch {
        /* ignore */
      }

      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current)
      }
      suppressTimerRef.current = window.setTimeout(() => {
        suppressClickRef.current = false
        suppressTimerRef.current = null
      }, 60)

      setScrubTarget(null)

      if (released) {
        const targetTab = TABS[hoveredIdx]?.id
        if (targetTab && targetTab !== tabRef.current) {
          skipNextPillAnimRef.current = true
          scrubSlotRef.current = hoveredIdx
          ind.style.setProperty('--i', String(hoveredIdx))
          onChangeRef.current(targetTab)
          return
        }
      }
      scrubSlotRef.current = curIdxRef.current
      ind.style.setProperty('--i', String(curIdxRef.current))
    }

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      if (ev.pointerType === 'mouse' && !(ev.buttons & 1)) {
        finish(false)
        return
      }
      const dx = ev.clientX - startX
      if (!started) {
        if (Math.abs(dx) < TAB_SCRUB_THRESHOLD_PX) return
        started = true
        suppressClickRef.current = true
        rect = inner.getBoundingClientRect()
        inner.dataset.scrubbing = ''
        try {
          pillAnimRef.current?.cancel()
        } catch {
          /* ignore */
        }
        try {
          inner.setPointerCapture?.(pointerId)
        } catch {
          /* ignore */
        }
        updateScrubPosition(ev.clientX, ev.timeStamp, true)
        return
      }
      updateScrubPosition(ev.clientX, ev.timeStamp, false)
    }

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) finish(true)
    }
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) finish(false)
    }
    const onWindowBlur = () => {
      finish(false)
    }

    function cleanup() {
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onCancel, true)
      window.removeEventListener('blur', onWindowBlur)
      dragCleanupRef.current = null
    }

    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onCancel, true)
    window.addEventListener('blur', onWindowBlur)
    dragCleanupRef.current = cleanup
  }

  const onClickCapture = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return
    e.preventDefault()
    e.stopPropagation()
    suppressClickRef.current = false
    if (suppressTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(suppressTimerRef.current)
      suppressTimerRef.current = null
    }
  }

  const isScrubbing = scrubTarget !== null
  const clampedSwipe = clamp(swipeOffset, -0.95, 0.95)
  const isPageSwiping = !isScrubbing && Math.abs(clampedSwipe) > 0.0005
  const pagePreviewIdx =
    isPageSwiping && Math.abs(clampedSwipe) >= 0.45
      ? clamp(Math.round(curIdx + clampedSwipe), 0, TABS.length - 1)
      : null
  const activeTargetIdx = isScrubbing ? scrubTarget : pagePreviewIdx
  const hasPagePreview = pagePreviewIdx !== null && pagePreviewIdx !== curIdx

  const indicatorSlot = isScrubbing
    ? scrubSlotRef.current
    : isPageSwiping
      ? Number((curIdx + clampedSwipe).toFixed(4))
      : curIdx

  return (
    <nav className="tabbar">
      <div
        ref={innerRef}
        className="tabbar-inner"
        data-scrubbing={isScrubbing ? '' : undefined}
        data-page-swiping={isPageSwiping ? '' : undefined}
        data-has-preview={hasPagePreview ? '' : undefined}
        onPointerDown={onPointerDown}
        onClickCapture={onClickCapture}
      >
        {/* 当前页的底色块，切换时滑过去；支持直接按住滑动跟手或页面水平滑切联动 */}
        <span ref={indRef} className="tab-ind" aria-hidden style={{ '--i': indicatorSlot } as CSSProperties}>
          <span ref={pillRef} className="tab-ind-pill" />
        </span>
        {TABS.map(({ id, label, Icon }, i) => (
          <button
            key={id}
            onClick={() => onChange(id)}
            aria-current={tab === id ? 'page' : undefined}
            data-tab-timer={id === 'timer' ? '' : undefined}
            data-scrub-target={activeTargetIdx === i ? '' : undefined}
            className="tab"
          >
            <span className="tab-icon">
              <Icon size={20} />
            </span>
            <span className="tab-idx" aria-hidden>
              {i + 1}
            </span>
            <span>{label}</span>
            {id === 'timer' && (running || hasActive) && tab !== id && (
              <span
                className={`tab-live${subjectColor ? ' c' : ''}`}
                style={subjectColor ? ({ '--c': subjectColor } as CSSProperties) : undefined}
                data-paused={!running ? '' : undefined}
              />
            )}
          </button>
        ))}
      </div>
    </nav>
  )
}
