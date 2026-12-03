import { Activity, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ErrorBoundary } from './components/ErrorBoundary'
import { FocusCapsule } from './components/FocusCapsule'
import { OvertimeDialog } from './components/OvertimeDialog'
import { SkinLoader } from './components/SkinLoader'
import {
  computePageSwipeOffset,
  computeRubberBand,
  computeSwipeVelocity,
  mapPointerToTabSlot,
  PAGE_SWIPE_DISTANCE_PX,
  PAGE_SWIPE_LOCK_DISTANCE_PX,
  PAGE_SWIPE_VELOCITY_WINDOW_MS,
  resolvePageSwipeIntent,
  safeVibrate,
  shouldCommitPageSwipe,
  shouldIgnorePageSwipe,
  shouldIgnoreSwipeSelector,
  TAB_ORDER,
  TabBar,
  TABS,
  type SwipeSample,
  type TabId,
} from './components/TabBar'
import './components/TabSwipe.css'
import { ToastHost } from './components/ui'
import { UpdatePrompt } from './components/UpdatePrompt'
import { getSubject } from './domain/subjects'
import { isRunning } from './domain/timer'
import { HeatmapPage } from './pages/HeatmapPage'
import { SettingsPage } from './pages/SettingsPage'
import { TimerPage } from './pages/TimerPage'
import { useExamAlarm } from './hooks/useExamAlarm'
import { useSkin } from './skin'
import { useApp } from './store'

export {
  computeRubberBand,
  mapPointerToTabSlot,
  shouldCommitPageSwipe,
  shouldIgnorePageSwipe,
  shouldIgnoreSwipeSelector,
}

// 图表库较大，按需加载
const StatsPage = lazy(() => import('./pages/StatsPage').then((m) => ({ default: m.StatsPage })))

const TAB_KEY = 'kaoyan.tab'
function loadTab(): TabId {
  try {
    const t = localStorage.getItem(TAB_KEY)
    if (t === 'timer' || t === 'heat' || t === 'stats' || t === 'settings') return t
  } catch {
    /* 隐私模式等 */
  }
  return 'timer'
}

// 页面元素只创建一次：切换标签时引用不变，React 不会重新渲染页面本身，只切换可见性
const PAGES: Array<{ id: TabId; node: ReactNode }> = [
  { id: 'timer', node: <TimerPage /> },
  { id: 'heat', node: <HeatmapPage /> },
  {
    id: 'stats',
    node: (
      <Suspense fallback={<div className="flex min-h-[45vh] items-center justify-center p-8"><SkinLoader size={52} label="加载统计图表…" /></div>}>
        <StatsPage />
      </Suspense>
    ),
  },
  { id: 'settings', node: <SettingsPage /> },
]

interface SwipePeekState {
  side: 'left' | 'right'
  targetIdx: number
  label: string
  progress: number
  ready: boolean
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function clearMainTransform(el: HTMLElement | null | undefined) {
  if (!el) return
  delete el.dataset.swiping
  delete el.dataset.settling
  el.style.transform = ''
}

function hasVisibleModal(): boolean {
  if (typeof document === 'undefined') return false
  const nodes = document.querySelectorAll('[role="dialog"], .overlay')
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].getClientRects().length > 0) return true
  }
  return false
}

export function App() {
  const loaded = useApp((s) => s.loaded)
  const fatal = useApp((s) => s.fatal)
  const active = useApp((s) => s.active)
  const running = isRunning(active)
  const skin = useSkin()
  const [tab, setTab] = useState<TabId>(loadTab)
  const [tabDir, setTabDir] = useState<-1 | 0 | 1>(0)
  const [swipeOffset, setSwipeOffset] = useState(0)
  const [swipePeek, setSwipePeek] = useState<SwipePeekState | null>(null)
  useExamAlarm()
  // 页面切走后不卸载，各自的纵向滚动位置也要记住（所有页面共用 window 的滚动条）
  const scrollTops = useRef<Partial<Record<TabId, number>>>({})
  const shellRef = useRef<HTMLDivElement>(null)
  const pageMainRefs = useRef<Partial<Record<TabId, HTMLElement | null>>>({})
  const settleCleanupRef = useRef<(() => void) | null>(null)

  const tabRef = useRef(tab)
  tabRef.current = tab

  const clearAllPageTransforms = () => {
    settleCleanupRef.current?.()
    const shell = shellRef.current
    if (shell) {
      delete shell.dataset.pageSwiping
      delete shell.dataset.pageSettling
    }
    for (const id of TAB_ORDER) {
      clearMainTransform(pageMainRefs.current[id])
    }
  }

  const changeTab = (next: TabId) => {
    if (next === tab) {
      // 再点一次当前标签 = 平滑回到顶部
      const reduced = prefersReducedMotion()
      window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
      return
    }
    clearAllPageTransforms()
    setSwipeOffset(0)
    setSwipePeek(null)
    scrollTops.current[tab] = window.scrollY
    setTabDir(TAB_ORDER.indexOf(next) > TAB_ORDER.indexOf(tab) ? 1 : -1)
    setTab(next)
  }

  const changeTabRef = useRef(changeTab)
  changeTabRef.current = changeTab

  useLayoutEffect(() => {
    clearAllPageTransforms()
    window.scrollTo({ top: scrollTops.current[tab] ?? 0 })
  }, [tab])

  useEffect(() => {
    try {
      localStorage.setItem(TAB_KEY, tab)
    } catch {
      /* ignore */
    }
  }, [tab])

  // 移动端页面主体水平滑切（仅响应 Touch Events，绝不抢占桌面鼠标选字/图表交互）
  useEffect(() => {
    if (!loaded || fatal) return
    const shell = shellRef.current
    if (!shell || typeof window === 'undefined') return

    interface ActiveGesture {
      id: number
      startX: number
      startY: number
      lastX: number
      lastT: number
      locked: null | 'x' | 'y'
      startTarget: EventTarget | null
      samples: SwipeSample[]
      crossedReady: boolean
      width: number
    }

    let gesture: ActiveGesture | null = null
    let rafId = 0
    let pendingOffset = 0
    let pendingPeek: SwipePeekState | null = null

    const cancelPendingFrame = () => {
      if (rafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId)
      }
      rafId = 0
    }

    const scheduleVisualSync = (offset: number, peek: SwipePeekState | null) => {
      pendingOffset = offset
      pendingPeek = peek
      if (rafId) return
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(() => {
          rafId = 0
          setSwipeOffset(pendingOffset)
          setSwipePeek(pendingPeek)
        })
      } else {
        setSwipeOffset(pendingOffset)
        setSwipePeek(pendingPeek)
      }
    }

    const settleBack = (mainEl: HTMLElement | null | undefined) => {
      delete shell.dataset.pageSwiping
      if (!mainEl || !mainEl.style.transform || prefersReducedMotion()) {
        clearMainTransform(mainEl)
        delete shell.dataset.pageSettling
        return
      }
      delete mainEl.dataset.swiping
      mainEl.dataset.settling = ''
      shell.dataset.pageSettling = ''
      // 强制同步当前偏移帧，确保从松手坐标平滑回弹到 0
      void mainEl.offsetWidth
      mainEl.style.transform = 'translate3d(0px, 0, 0)'

      const finish = () => {
        mainEl.removeEventListener('transitionend', onEnd)
        window.clearTimeout(timer)
        clearMainTransform(mainEl)
        delete shell.dataset.pageSettling
        if (settleCleanupRef.current === finish) {
          settleCleanupRef.current = null
        }
      }
      const onEnd = (ev: TransitionEvent) => {
        if (ev.target === mainEl && ev.propertyName === 'transform') {
          finish()
        }
      }
      const timer = window.setTimeout(finish, 340)
      mainEl.addEventListener('transitionend', onEnd)
      settleCleanupRef.current = finish
    }

    const endGesture = (endX: number, timeStamp: number, released: boolean) => {
      const g = gesture
      if (!g) return
      gesture = null
      cancelPendingFrame()

      if (g.locked !== 'x') return

      setSwipeOffset(0)
      setSwipePeek(null)

      const curTab = tabRef.current
      const curIdx = TAB_ORDER.indexOf(curTab)
      const mainEl = pageMainRefs.current[curTab]
      const dx = endX - g.startX
      const vx = computeSwipeVelocity(g.samples, timeStamp)
      const decision = released
        ? shouldCommitPageSwipe(dx, vx, curIdx, TAB_ORDER.length)
        : { commit: false, direction: 0 as const, nextIndex: curIdx }

      if (decision.commit) {
        delete shell.dataset.pageSwiping
        delete shell.dataset.pageSettling
        clearMainTransform(mainEl)
        if (!g.crossedReady) safeVibrate(6)
        changeTabRef.current(TAB_ORDER[decision.nextIndex])
      } else {
        settleBack(mainEl)
      }
    }

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        if (gesture) endGesture(gesture.lastX, e.timeStamp, false)
        return
      }
      if (hasVisibleModal()) return
      if (shouldIgnorePageSwipe(e.target)) return

      settleCleanupRef.current?.()
      const touch = e.touches[0]
      gesture = {
        id: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        lastX: touch.clientX,
        lastT: e.timeStamp,
        locked: null,
        startTarget: e.target,
        samples: [{ x: touch.clientX, t: e.timeStamp }],
        crossedReady: false,
        width: shell.clientWidth || window.innerWidth || 390,
      }
    }

    const onTouchMove = (e: TouchEvent) => {
      if (!gesture) return
      if (e.touches.length > 1) {
        endGesture(gesture.lastX, e.timeStamp, false)
        return
      }
      let touch: Touch | null = null
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i].identifier === gesture.id) {
          touch = e.touches[i]
          break
        }
      }
      if (!touch) return

      const dx = touch.clientX - gesture.startX
      const dy = touch.clientY - gesture.startY

      if (gesture.locked === 'y') return
      if (gesture.locked === null) {
        const intent = resolvePageSwipeIntent(dx, dy)
        if (intent === 'pending') return
        if (intent === 'vertical') {
          gesture.locked = 'y'
          return
        }
        if (
          shouldIgnorePageSwipe(gesture.startTarget, dx) ||
          window.getSelection?.()?.type === 'Range'
        ) {
          gesture.locked = 'y'
          return
        }
        gesture.locked = 'x'
        gesture.samples = [
          { x: gesture.startX, t: gesture.lastT },
          { x: touch.clientX, t: e.timeStamp },
        ]
        if (!prefersReducedMotion()) {
          delete shell.dataset.pageSettling
          shell.dataset.pageSwiping = ''
        }
      }

      if (e.cancelable) e.preventDefault()

      gesture.samples.push({ x: touch.clientX, t: e.timeStamp })
      while (
        gesture.samples.length > 2 &&
        e.timeStamp - gesture.samples[1].t > PAGE_SWIPE_VELOCITY_WINDOW_MS
      ) {
        gesture.samples.shift()
      }
      gesture.lastX = touch.clientX
      gesture.lastT = e.timeStamp

      if (prefersReducedMotion()) return

      const curTab = tabRef.current
      const curIdx = TAB_ORDER.indexOf(curTab)
      const { offsetX, swipeOffset: nextSwipeOffset, atBoundary } = computePageSwipeOffset(
        dx,
        curIdx,
        TAB_ORDER.length,
        gesture.width,
      )

      const mainEl = pageMainRefs.current[curTab]
      if (mainEl) {
        mainEl.dataset.swiping = ''
        delete mainEl.dataset.settling
        mainEl.style.transform = `translate3d(${offsetX.toFixed(1)}px, 0, 0)`
      }

      const ready = !atBoundary && Math.abs(dx) >= PAGE_SWIPE_DISTANCE_PX
      if (ready && !gesture.crossedReady) {
        gesture.crossedReady = true
        safeVibrate(6)
      } else if (!ready && gesture.crossedReady) {
        gesture.crossedReady = false
      }

      let nextPeek: SwipePeekState | null = null
      if (!atBoundary && Math.abs(dx) >= PAGE_SWIPE_LOCK_DISTANCE_PX) {
        const targetIdx = dx < 0 ? curIdx + 1 : curIdx - 1
        const targetTab = TABS[targetIdx]
        if (targetTab) {
          const progress = Math.min(1, Math.max(0, (Math.abs(dx) - 10) / (PAGE_SWIPE_DISTANCE_PX - 10)))
          nextPeek = {
            side: dx < 0 ? 'right' : 'left',
            targetIdx,
            label: targetTab.label,
            progress,
            ready,
          }
        }
      }

      scheduleVisualSync(nextSwipeOffset, nextPeek)
    }

    const onTouchEndOrCancel = (e: TouchEvent) => {
      if (!gesture) return
      let matched: Touch | null = null
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === gesture.id) {
          matched = e.changedTouches[i]
          break
        }
      }
      if (!matched && e.touches.length > 0) return
      const endX = matched ? matched.clientX : gesture.lastX
      endGesture(endX, e.timeStamp, e.type === 'touchend')
    }

    shell.addEventListener('touchstart', onTouchStart, { passive: true })
    shell.addEventListener('touchmove', onTouchMove, { passive: false })
    shell.addEventListener('touchend', onTouchEndOrCancel, { passive: true })
    shell.addEventListener('touchcancel', onTouchEndOrCancel, { passive: true })

    return () => {
      cancelPendingFrame()
      settleCleanupRef.current?.()
      shell.removeEventListener('touchstart', onTouchStart)
      shell.removeEventListener('touchmove', onTouchMove)
      shell.removeEventListener('touchend', onTouchEndOrCancel)
      shell.removeEventListener('touchcancel', onTouchEndOrCancel)
      delete shell.dataset.pageSwiping
      delete shell.dataset.pageSettling
      for (const id of TAB_ORDER) {
        clearMainTransform(pageMainRefs.current[id])
      }
    }
  }, [loaded, fatal])

  if (fatal) {
    return (
      <div className="card m-4 mt-16 p-5">
        <div className="text-lg font-semibold">无法打开数据库</div>
        <p className="mt-2 text-sm text-muted">{fatal}</p>
        <p className="mt-2 text-sm text-muted">请确认没有在无痕模式下打开，然后刷新重试。</p>
      </div>
    )
  }

  if (!loaded) {
    return (
      <div className="flex h-full items-center justify-center">
        <SkinLoader size={60} label="载入学习记录…" />
      </div>
    )
  }

  const capsuleVisible = active !== null && tab !== 'timer'
  const activeColor = active ? getSubject(active.subjectId)?.color : undefined

  return (
    <div
      ref={shellRef}
      className="tab-swipe-shell mx-auto min-h-full max-w-lg safe-top"
      style={
        {
          paddingBottom: `calc(env(safe-area-inset-bottom) + ${capsuleVisible ? 148 : 96}px)`,
          '--tab-dir': tabDir,
        } as CSSProperties
      }
    >
      {/*
        四个页面一直挂着，只有当前页可见：切回来不用重建节点，页内状态（范围选择、热度表滚到哪）也都还在。
        隐藏的页面由 React 用空闲时间预渲染，副作用（每秒的计时刷新等）在隐藏期间是停掉的。
        错误边界一页一个，某一页出错不会连带其他页。
      */}
      {PAGES.map(({ id, node }) => (
        <Activity key={id} mode={tab === id ? 'visible' : 'hidden'}>
          <ErrorBoundary resetKey={tab}>
            <main
              ref={(el) => {
                pageMainRefs.current[id] = el
              }}
              className="page-in"
            >
              {node}
            </main>
          </ErrorBoundary>
        </Activity>
      ))}
      {swipePeek && (
        <div
          className="tab-swipe-peek"
          data-side={swipePeek.side}
          data-ready={swipePeek.ready ? '' : undefined}
          aria-hidden="true"
          style={{
            opacity: Number((0.35 + swipePeek.progress * 0.65).toFixed(3)),
            transform: `translate3d(${
              swipePeek.side === 'right'
                ? ((1 - swipePeek.progress) * 18).toFixed(1)
                : (-(1 - swipePeek.progress) * 18).toFixed(1)
            }px, -50%, 0) scale(${(0.92 + swipePeek.progress * 0.08).toFixed(3)})`,
          }}
        >
          {skin === 'terminal' ? (
            <span>
              {swipePeek.side === 'left'
                ? `[← ${swipePeek.targetIdx + 1}:${swipePeek.label}]`
                : `[${swipePeek.targetIdx + 1}:${swipePeek.label} →]`}
            </span>
          ) : (
            <>
              {swipePeek.side === 'left' && <span className="tab-swipe-peek-arrow">‹</span>}
              <span>{swipePeek.label}</span>
              {swipePeek.side === 'right' && <span className="tab-swipe-peek-arrow">›</span>}
            </>
          )}
        </div>
      )}
      <FocusCapsule active={active} tab={tab} onReturnToTimer={() => changeTab('timer')} />
      <TabBar
        tab={tab}
        onChange={changeTab}
        running={running}
        hasActive={active !== null}
        subjectColor={activeColor}
        swipeOffset={swipeOffset}
      />
      <OvertimeDialog />
      <UpdatePrompt />
      <ToastHost />
    </div>
  )
}
