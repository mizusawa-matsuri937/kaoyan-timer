import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { formatHMS } from '../domain/format'
import { getSubject, isMockSubject, type Subject } from '../domain/subjects'
import { elapsed, examTimeLeft, isRunning } from '../domain/timer'
import type { ActiveTimer } from '../domain/types'
import { useNow } from '../hooks/useNow'
import { useSkin, type SkinId } from '../skin'
import { pause, resume } from '../store'
import './FocusCapsule.css'
import { IconPlayPause } from './icons'
import type { TabId } from './TabBar'
import { tint } from './ui'

const pad2 = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0')
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

const SVG_H = 112
const PERCH_Y = 48
const ANCHOR_Y = 90
const DRAG_SNAP_DY = 26

/** UI Moments `interaction.mjs` 橡皮筋阻尼越界公式 */
export function rubberBand(value: number, min: number, max: number, limit = 28): number {
  const edge = clamp(value, min, max)
  const excess = (value - edge) * 0.35
  return edge + excess / (1 + Math.abs(excess) / limit)
}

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
): ArraySpringController {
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
      value = target.map((end, i) => sampleDampedSpring(from[i] ?? end, end, velocity[i] ?? 0, timeSec, decayRate, omega))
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

export interface CapsuleReadout {
  subjectLabel: string
  fullSubjectName: string
  color: string
  timeText: string
  running: boolean
  isMock: boolean
  isOvertime: boolean
}

/**
 * 计算悬浮胶囊的科目与实时读数：
 * - 日常科目：正计时 HH:MM:SS（elapsed）
 * - 模拟考试科目（examMinutes > 0）：倒计时 HH:MM:SS（遵循 TimerDisplay 向上取整到秒，运行态经由 examTimeLeft），超时（< 0）显示 +MM:SS（满 1 小时为 +HH:MM:SS）并标 --danger
 */
export function formatCapsuleReadout(active: ActiveTimer, now: number, subjectOverride?: Subject): CapsuleReadout {
  const sub = subjectOverride ?? getSubject(active.subjectId)
  const subjectLabel = sub?.short ?? active.subjectId
  const fullSubjectName = sub?.name ?? active.subjectId
  const color = sub?.color ?? '#6366f1'
  const running = isRunning(active)
  const ms = elapsed(active, now)
  const mock = isMockSubject(sub)

  if (mock && sub?.examMinutes) {
    const examMs = sub.examMinutes * 60_000
    const leftFromHelper = examTimeLeft(active, examMs, now)
    const rawLeft = leftFromHelper !== null ? leftFromHelper : examMs - ms
    if (rawLeft < 0) {
      const overMs = -rawLeft
      const overSec = Math.max(1, Math.floor(overMs / 1000))
      const timeText =
        overSec < 3600
          ? `+${pad2(Math.floor(overSec / 60))}:${pad2(overSec % 60)}`
          : `+${formatHMS(overMs)}`
      return { subjectLabel, fullSubjectName, color, timeText, running, isMock: true, isOvertime: true }
    }
    const remainMs = Math.ceil(rawLeft / 1000) * 1000
    return {
      subjectLabel,
      fullSubjectName,
      color,
      timeText: formatHMS(remainMs),
      running,
      isMock: true,
      isOvertime: false,
    }
  }

  return {
    subjectLabel,
    fullSubjectName,
    color,
    timeText: formatHMS(ms),
    running,
    isMock: false,
    isOvertime: false,
  }
}

export interface DropBridgeGeometry {
  tx: number
  ty: number
  scale: number
  opacity: number
  filterActive: boolean
  anchor: { cx: number; cy: number; r: number }
  neck: { cx: number; cy: number; r: number }
  mover: { cx: number; cy: number; rx: number; ry: number }
}

/**
 * 计算胶囊合成层位移与 SVG 水滴桥三节点几何坐标。
 * 静止停泊态（dx≈0, dy≈0, merge≈0）严格返回 filterActive=false，避免静止态残留任何 SVG 滤镜开销。
 */
export function computeDropBridgeGeometry(
  vec: [number, number, number],
  opts: { dockWidth: number; anchorX: number; anchorY?: number; perchY?: number; isDragging?: boolean },
): DropBridgeGeometry {
  const [dx, dy, rawMerge] = vec
  const m = clamp(rawMerge, 0, 1)
  const perchX = opts.dockWidth / 2
  const perchY = opts.perchY ?? PERCH_Y
  const anchorX = opts.anchorX
  const anchorY = opts.anchorY ?? ANCHOR_Y

  if (!opts.isDragging && m < 0.004 && Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1) {
    return {
      tx: 0,
      ty: 0,
      scale: 1,
      opacity: 1,
      filterActive: false,
      anchor: { cx: anchorX, cy: anchorY, r: 0 },
      neck: { cx: anchorX, cy: anchorY, r: 0 },
      mover: { cx: perchX, cy: perchY, rx: 0, ry: 0 },
    }
  }

  if (opts.isDragging) {
    const pull = clamp((dy - 10) / 30, 0, 1)
    const tx = dx
    const ty = dy
    const scale = 1 - 0.06 * pull
    const capCx = perchX + tx
    const capCy = perchY + ty
    const bridgeStartX = anchorX + (capCx - anchorX) * 0.74
    const bridgeStartY = anchorY - 6
    const filterActive = pull > 0.04
    const rAnchor = filterActive ? 10 + pull * 5.5 : 0
    const rNeck = pull > 0.22 ? 6.5 + pull * 4.5 : 0
    const rxMover = filterActive ? 18 + pull * 4 : 0
    const ryMover = filterActive ? 11 + pull * 2 : 0
    return {
      tx,
      ty,
      scale,
      opacity: 1,
      filterActive,
      anchor: { cx: bridgeStartX, cy: bridgeStartY, r: rAnchor },
      neck: {
        cx: bridgeStartX + (capCx - bridgeStartX) * 0.5,
        cy: bridgeStartY + (capCy + 10 - bridgeStartY) * 0.5,
        r: rNeck,
      },
      mover: { cx: capCx, cy: capCy + 8, rx: rxMover, ry: ryMover },
    }
  }

  // 二次贝塞尔弧线：从第 1 槽位（计时）先近垂直拉丝分离，再优雅弧形落入中轴停泊位
  const p0x = perchX + dx * (1 - m)
  const p0y = perchY + dy * (1 - m)
  const ctrlX = anchorX + (p0x - anchorX) * 0.16
  const ctrlY = p0y - 4
  const inv = 1 - m
  const curX = inv * inv * p0x + 2 * inv * m * ctrlX + m * m * anchorX
  const curY = inv * inv * p0y + 2 * inv * m * ctrlY + m * m * anchorY

  const tx = curX - perchX
  const ty = curY - perchY
  const scale = 1 - 0.54 * m
  const opacity = m > 0.74 ? clamp(1 - (m - 0.74) / 0.26, 0, 1) : 1

  const dist = Math.hypot(curX - anchorX, curY - anchorY)
  const nearTab = clamp(1 - dist / 68, 0, 1)
  const filterActive = m > 0.015 && (nearTab > 0.04 || m > 0.35)

  const pinch = Math.sin(clamp((m - 0.28) / 0.72, 0, 1) * Math.PI)
  const rAnchor = filterActive ? 11.5 * Math.max(nearTab, m * 0.85) + 3.5 * pinch : 0
  const rNeck = filterActive && dist < 56 ? 9.5 * clamp(1 - dist / 56, 0, 1) : 0
  const rxMover = filterActive ? 20 * (1 - 0.32 * m) : 0
  const ryMover = filterActive ? 12.5 * (1 - 0.2 * m) : 0

  return {
    tx,
    ty,
    scale,
    opacity,
    filterActive,
    anchor: { cx: anchorX, cy: anchorY, r: rAnchor },
    neck: {
      cx: anchorX + (curX - anchorX) * 0.48,
      cy: anchorY + (curY - anchorY) * 0.48,
      r: rNeck,
    },
    mover: { cx: curX, cy: curY + 5 * (1 - m), rx: rxMover, ry: ryMover },
  }
}

function safeVibrate(ms = 8) {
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

export interface FocusCapsuleProps {
  active: ActiveTimer | null
  tab: TabId
  onReturnToTimer: () => void
  /** 可选注入，便于 SSR / 单元测试确定性断言 */
  nowOverride?: number
  skinOverride?: SkinId
  onPauseOverride?: () => void
  onResumeOverride?: () => void
}

function LiveCapsuleClock({
  active,
  tab,
  onReturnToTimer,
  nowOverride,
  skin,
  phase,
  merging,
  onMergeComplete,
  onPauseOverride,
  onResumeOverride,
}: {
  active: ActiveTimer
  tab: TabId
  onReturnToTimer: () => void
  nowOverride?: number
  skin: SkinId
  phase: 'idle' | 'detaching' | 'merging'
  merging: boolean
  onMergeComplete: () => void
  onPauseOverride?: () => void
  onResumeOverride?: () => void
}) {
  const liveNow = useNow('second')
  const now = nowOverride ?? liveNow
  const rawGooId = useId()
  const gooId = `fc-goo-${rawGooId.replace(/[^a-zA-Z0-9_-]/g, '')}`

  const dockInnerRef = useRef<HTMLDivElement>(null)
  const capsuleRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const anchorCircleRef = useRef<SVGCircleElement>(null)
  const neckCircleRef = useRef<SVGCircleElement>(null)
  const moverEllipseRef = useRef<SVGEllipseElement>(null)
  const gooGroupRef = useRef<SVGGElement>(null)

  const metricsRef = useRef({ dockWidth: 384, anchorX: 48, anchorY: ANCHOR_Y })
  const isDraggingRef = useRef(false)
  const suppressClickRef = useRef(false)
  const springRef = useRef<ArraySpringController | null>(null)
  const skinRef = useRef(skin)
  skinRef.current = skin

  const measureGeometry = () => {
    const inner = dockInnerRef.current
    if (!inner || typeof document === 'undefined') return
    const innerRect = inner.getBoundingClientRect()
    if (innerRect.width <= 0) return
    let anchorX = innerRect.width * 0.125
    let anchorY = ANCHOR_Y
    const tab1 = document.querySelector<HTMLElement>('.tabbar [data-tab-timer]')
    if (tab1) {
      const tabRect = tab1.getBoundingClientRect()
      if (tabRect.width > 0) {
        anchorX = clamp(tabRect.left + tabRect.width / 2 - innerRect.left, 20, innerRect.width - 20)
        // SVG 底部位于 dockInner 底部往下 36px，故 dockInner.bottom 对应 SVG y = 76
        const svgBottomY = innerRect.bottom + 36
        const tabCenterY = tabRect.top + Math.min(20, tabRect.height * 0.38)
        anchorY = clamp(SVG_H - (svgBottomY - tabCenterY), 74, 104)
      }
    }
    metricsRef.current = { dockWidth: innerRect.width, anchorX, anchorY }
    if (svgRef.current) {
      svgRef.current.setAttribute('viewBox', `0 0 ${innerRect.width.toFixed(1)} ${SVG_H}`)
    }
  }

  const paintSpring = (arr: number[]) => {
    const cap = capsuleRef.current
    if (!cap) return
    if (skinRef.current === 'terminal') {
      const dx = arr[0] ?? 0
      const dy = arr[1] ?? 0
      if (Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1) {
        cap.style.transform = ''
      } else {
        cap.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`
      }
      return
    }

    const { dockWidth, anchorX, anchorY } = metricsRef.current
    const geom = computeDropBridgeGeometry(
      [arr[0] ?? 0, arr[1] ?? 0, arr[2] ?? 0],
      { dockWidth, anchorX, anchorY, isDragging: isDraggingRef.current },
    )

    if (!geom.filterActive && Math.abs(geom.tx) < 0.1 && Math.abs(geom.ty) < 0.1 && Math.abs(geom.scale - 1) < 0.002) {
      cap.style.transform = ''
      cap.style.opacity = ''
    } else {
      cap.style.transform = `translate3d(${geom.tx.toFixed(1)}px, ${geom.ty.toFixed(1)}px, 0) scale(${geom.scale.toFixed(3)})`
      cap.style.opacity = geom.opacity < 0.999 ? geom.opacity.toFixed(3) : ''
    }

    const svg = svgRef.current
    const grp = gooGroupRef.current
    if (!svg || !grp) return
    if (!geom.filterActive) {
      svg.style.display = 'none'
      grp.removeAttribute('filter')
      return
    }
    svg.style.display = 'block'
    grp.setAttribute('filter', `url(#${gooId})`)

    if (anchorCircleRef.current) {
      anchorCircleRef.current.setAttribute('cx', geom.anchor.cx.toFixed(1))
      anchorCircleRef.current.setAttribute('cy', geom.anchor.cy.toFixed(1))
      anchorCircleRef.current.setAttribute('r', geom.anchor.r.toFixed(1))
    }
    if (neckCircleRef.current) {
      neckCircleRef.current.setAttribute('cx', geom.neck.cx.toFixed(1))
      neckCircleRef.current.setAttribute('cy', geom.neck.cy.toFixed(1))
      neckCircleRef.current.setAttribute('r', geom.neck.r.toFixed(1))
    }
    if (moverEllipseRef.current) {
      moverEllipseRef.current.setAttribute('cx', geom.mover.cx.toFixed(1))
      moverEllipseRef.current.setAttribute('cy', geom.mover.cy.toFixed(1))
      moverEllipseRef.current.setAttribute('rx', geom.mover.rx.toFixed(1))
      moverEllipseRef.current.setAttribute('ry', geom.mover.ry.toFixed(1))
    }
  }

  if (!springRef.current) {
    springRef.current = createSpringValue(
      [0, 0, 0],
      (v) => paintSpring(v),
      () => skinRef.current !== 'terminal' && !prefersReducedMotion(),
    )
  }

  useEffect(() => {
    return () => {
      springRef.current?.stop()
    }
  }, [])

  const onMergeCompleteRef = useRef(onMergeComplete)
  onMergeCompleteRef.current = onMergeComplete

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return
    measureGeometry()
    const spring = springRef.current
    if (!spring) return

    if (merging) {
      if (skin === 'terminal' || prefersReducedMotion()) {
        const timer = window.setTimeout(
          () => onMergeCompleteRef.current(),
          prefersReducedMotion() ? 0 : 140,
        )
        return () => window.clearTimeout(timer)
      }
      isDraggingRef.current = false
      spring.to([0, 0, 1], [0, 180, 3.4], {
        decayRate: skin === 'brutal' ? 14 : 15,
        omega: skin === 'brutal' ? 15 : 13,
        onRest: () => onMergeCompleteRef.current(),
      })
      return
    }

    if (phase === 'detaching' && tab !== 'timer') {
      if (skin === 'terminal' || prefersReducedMotion()) {
        spring.set([0, 0, 0])
        return
      }
      isDraggingRef.current = false
      spring.set([0, 0, 1])
      spring.to([0, 0, 0], [0, -210, -3.6], {
        decayRate: skin === 'brutal' ? 12.5 : 15,
        omega: skin === 'brutal' ? 16 : 13,
      })
    } else if (tab !== 'timer') {
      // 从吸回中途重新切回其他标签，平滑弹回停泊位
      if (spring.value[2] > 0.01) {
        spring.to([0, 0, 0], [0, -160, -2.8])
      }
    }
  }, [phase, merging, tab, skin])

  const dragCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.()
    }
  }, [])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (merging || e.button !== 0 || !e.isPrimary) return
    const target = e.target as HTMLElement | null
    if (target?.closest('[data-no-drag]')) return
    const cap = capsuleRef.current
    const spring = springRef.current
    if (!cap || !spring || typeof window === 'undefined') return

    dragCleanupRef.current?.()
    measureGeometry()

    const pointerId = e.pointerId
    const startX = e.clientX
    const startY = e.clientY
    const baseDx = spring.value[0] ?? 0
    const baseDy = spring.value[1] ?? 0
    let started = false
    let crossedThreshold = false
    const samples: Array<{ x: number; y: number; t: number }> = [{ x: startX, y: startY, t: e.timeStamp }]

    const finish = (ev: PointerEvent, released: boolean) => {
      cleanup()
      if (!started) return
      isDraggingRef.current = false
      delete cap.dataset.dragging
      delete cap.dataset.snapReady
      try {
        if (cap.hasPointerCapture?.(pointerId)) cap.releasePointerCapture(pointerId)
      } catch {
        /* ignore */
      }

      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 0)

      const curDx = spring.value[0] ?? 0
      const curDy = spring.value[1] ?? 0
      if (released && curDy > DRAG_SNAP_DY) {
        safeVibrate(10)
        if (skinRef.current !== 'terminal') {
          spring.set([curDx, curDy, 0.16])
        }
        onReturnToTimer()
        return
      }

      const last = samples[samples.length - 1] ?? samples[0]
      const first = samples[0]
      const age = released ? Math.max(0, ev.timeStamp - last.t) : Infinity
      const weight = Math.max(0, 1 - age / 100)
      const dt = Math.max(0.008, (last.t - first.t) / 1000)
      const vx = ((last.x - first.x) * weight) / dt
      const vy = ((last.y - first.y) * weight) / dt

      // 松手回到停泊位：严格使用 UI Moments springValue (exp(-15t), ω=13)
      spring.to([0, 0, 0], [vx * 0.25, vy * 0.25, 0], { decayRate: 15, omega: 13 })
    }

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      if (ev.pointerType === 'mouse' && !(ev.buttons & 1)) {
        finish(ev, false)
        return
      }
      const rawDx = ev.clientX - startX
      const rawDy = ev.clientY - startY
      if (!started) {
        if (Math.hypot(rawDx, rawDy) < 6) return
        started = true
        isDraggingRef.current = true
        suppressClickRef.current = true
        spring.stop()
        cap.dataset.dragging = ''
        try {
          cap.setPointerCapture?.(pointerId)
        } catch {
          /* ignore */
        }
      }

      const pt = { x: ev.clientX, y: ev.clientY, t: ev.timeStamp }
      samples.push(pt)
      while (samples.length > 2 && pt.t - samples[1].t >= 100) samples.shift()

      const nx = rubberBand(baseDx + rawDx, -64, 64, 22)
      const ny = rubberBand(baseDy + rawDy, -20, 44, 18)
      const snapNow = ny > DRAG_SNAP_DY
      if (snapNow && !crossedThreshold) {
        crossedThreshold = true
        cap.dataset.snapReady = ''
        safeVibrate(8)
      } else if (!snapNow && crossedThreshold) {
        crossedThreshold = false
        delete cap.dataset.snapReady
      }
      const pull = clamp((ny - 10) / 34, 0, 0.72)
      spring.set([nx, ny, pull])
    }

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) finish(ev, true)
    }
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) finish(ev, false)
    }
    const onWindowBlur = () => {
      finish(new PointerEvent('pointercancel'), false)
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
    if (suppressClickRef.current) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  const readout = formatCapsuleReadout(active, now)
  const { running } = readout

  const handleTogglePause = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    safeVibrate(8)
    if (running) {
      if (onPauseOverride) onPauseOverride()
      else void pause()
    } else {
      if (onResumeOverride) onResumeOverride()
      else void resume()
    }
  }

  const handleReturnClick = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    if (merging) return
    safeVibrate(8)
    onReturnToTimer()
  }

  return (
    <div className="fc-dock">
      <div ref={dockInnerRef} className="fc-dock-inner c" style={tint(readout.color)}>
        {skin !== 'terminal' && (
          <svg
            ref={svgRef}
            className="fc-goo-svg"
            viewBox={`0 0 384 ${SVG_H}`}
            preserveAspectRatio="none"
            style={{ display: 'none' }}
            aria-hidden="true"
          >
            <defs>
              <filter id={gooId}>
                <feGaussianBlur in="SourceGraphic" stdDeviation="6.5" result="blur" />
                <feColorMatrix
                  in="blur"
                  mode="matrix"
                  values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9"
                />
              </filter>
            </defs>
            <g ref={gooGroupRef}>
              <circle ref={anchorCircleRef} className="fc-goo-drop" cx="48" cy={ANCHOR_Y} r="0" />
              <circle ref={neckCircleRef} className="fc-goo-drop" cx="48" cy={ANCHOR_Y} r="0" />
              <ellipse ref={moverEllipseRef} className="fc-goo-drop" cx="192" cy={PERCH_Y} rx="0" ry="0" />
            </g>
          </svg>
        )}

        {skin === 'terminal' ? (
          <div
            ref={capsuleRef}
            className="focus-capsule focus-capsule-tui c num"
            style={tint(readout.color)}
            data-state={running ? 'running' : 'paused'}
            data-over={readout.isOvertime ? '' : undefined}
            data-merging={merging ? '' : undefined}
            data-phase={phase}
            role="region"
            aria-label={`专注计时：${readout.fullSubjectName} ${readout.timeText}`}
            onPointerDown={onPointerDown}
            onClickCapture={onClickCapture}
          >
            <span className="fc-tui-br" aria-hidden="true">
              [
            </span>
            <button
              type="button"
              className="fc-body"
              onClick={handleReturnClick}
              title={`点击返回 ${readout.fullSubjectName} 计时页`}
            >
              <span className="fc-tui-dot" aria-hidden="true">
                {running ? '●' : '◌'}
              </span>{' '}
              <span className="fc-subj">{readout.subjectLabel}</span>{' '}
              <span className="fc-time num">{readout.timeText}</span>
              {!running && (
                <>
                  {' '}
                  <span className="fc-tui-paused">PAUSED</span>
                </>
              )}
            </button>
            <span className="fc-sep" aria-hidden="true">
              {' | '}
            </span>
            <button
              type="button"
              className="fc-ctl"
              data-no-drag=""
              onClick={handleTogglePause}
              aria-label={running ? '暂停计时' : '继续计时'}
              title={running ? '暂停计时' : '继续计时'}
            >
              {running ? '⏸' : '▶'}
            </button>
            <span className="fc-sep" aria-hidden="true">
              {' | '}
            </span>
            <button
              type="button"
              className="fc-jump"
              onClick={handleReturnClick}
              aria-label="返回计时页"
              title="返回计时页"
            >
              ↗计时
            </button>
            <span className="fc-tui-br" aria-hidden="true">
              ]
            </span>
          </div>
        ) : (
          <div
            ref={capsuleRef}
            className="focus-capsule c"
            style={tint(readout.color)}
            data-state={running ? 'running' : 'paused'}
            data-over={readout.isOvertime ? '' : undefined}
            data-merging={merging ? '' : undefined}
            data-phase={phase}
            role="region"
            aria-label={`专注计时：${readout.fullSubjectName} ${readout.timeText}`}
            onPointerDown={onPointerDown}
            onClickCapture={onClickCapture}
          >
            <button
              type="button"
              className="fc-body"
              onClick={handleReturnClick}
              title={`点击或下拉返回 ${readout.fullSubjectName} 计时页`}
            >
              <span className="fc-dot" aria-hidden="true" />
              <span className="fc-subj">{readout.subjectLabel}</span>
              <span className="fc-time num">{readout.timeText}</span>
              {!running && <span className="fc-paused-tag">已暂停</span>}
            </button>
            <span className="fc-divider" aria-hidden="true" />
            <button
              type="button"
              className="fc-ctl"
              data-no-drag=""
              onClick={handleTogglePause}
              aria-label={running ? '暂停计时' : '继续计时'}
              title={running ? '暂停计时' : '继续计时'}
            >
              <IconPlayPause paused={!running} skin={skin} size={13} />
              <span>{running ? '暂停' : '继续'}</span>
            </button>
            <button
              type="button"
              className="fc-jump"
              onClick={handleReturnClick}
              aria-label="返回计时页"
              title="返回计时页"
            >
              <span aria-hidden="true">↗</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * 跨页水滴分离悬浮专注胶囊（Merge Drops Floating Focus Capsule）。
 * 当存在进行中或已暂停的专注/模考（active !== null）且切离「计时」页时悬浮于底栏上方；
 * 支持 SVG 水滴分离/吸回过渡、橡皮筋微拖拽与下拉吸回、行内暂停/继续、一键回计时页。
 */
export function FocusCapsule({
  active,
  tab,
  onReturnToTimer,
  nowOverride,
  skinOverride,
  onPauseOverride,
  onResumeOverride,
}: FocusCapsuleProps) {
  const currentSkin = useSkin()
  const skin = skinOverride ?? currentSkin

  const [prevTab, setPrevTab] = useState<TabId>(tab)
  const [phase, setPhase] = useState<'idle' | 'detaching' | 'merging'>('idle')
  const [merging, setMerging] = useState(false)

  if (prevTab !== tab) {
    const fromTab = prevTab
    setPrevTab(tab)
    if (active !== null) {
      if (fromTab === 'timer' && tab !== 'timer') {
        setMerging(false)
        setPhase('detaching')
      } else if (fromTab !== 'timer' && tab === 'timer') {
        if (typeof window !== 'undefined' && !prefersReducedMotion()) {
          setMerging(true)
          setPhase('merging')
        } else {
          setMerging(false)
          setPhase('idle')
        }
      } else if (tab !== 'timer') {
        setMerging(false)
      }
    } else {
      setMerging(false)
      setPhase('idle')
    }
  }

  useEffect(() => {
    if (phase !== 'detaching') return
    const timer = setTimeout(() => {
      setPhase((cur) => (cur === 'detaching' ? 'idle' : cur))
    }, 500)
    return () => clearTimeout(timer)
  }, [phase])

  if (!active) return null
  const detached = tab !== 'timer'
  if (!detached && !merging) return null

  return (
    <LiveCapsuleClock
      active={active}
      tab={tab}
      onReturnToTimer={onReturnToTimer}
      nowOverride={nowOverride}
      skin={skin}
      phase={phase}
      merging={merging}
      onMergeComplete={() => {
        setMerging(false)
        setPhase('idle')
      }}
      onPauseOverride={onPauseOverride}
      onResumeOverride={onResumeOverride}
    />
  )
}
