import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts'
import { HOUR, type TrendPoint } from '../domain/aggregate'
import { formatDuration } from '../domain/format'
import { GROUPS, type GroupId } from '../domain/subjects'
import { useSkin, type SkinId } from '../skin'
import { OdometerText } from './Odometer'
import './TrendChart.css'

export const skinColor = (hex: string) => `color-mix(in srgb, ${hex} var(--c-mark-pct), var(--c-ink-to))`

/**
 * 所在页面每次被切回来时 +1。
 * 页面切走后并不卸载（见 App.tsx），只是隐藏；切回来时 React 会把副作用重新挂上，借此得知「又显示了」。
 * 用 layout effect：在浏览器画出这一帧之前就更新，不会先闪一下旧画面。
 */
function useShowCount() {
  const [count, setCount] = useState(0)
  const mounted = useRef(false)
  useLayoutEffect(() => {
    if (mounted.current) setCount((c) => c + 1)
    mounted.current = true
  }, [])
  return count
}

export function ShareDonut({ data }: { data: Array<{ name: string; value: number; color: string }> }) {
  // 图表库的入场动画只在挂载时播一次；页面里其他区块每次切回来都会重播入场，
  // 所以这里也让扇区跟着重新挂载；而在本页切换「今日/本周/本月/全部」时零延迟立即响应
  const skin = useSkin()
  const replay = useShowCount()
  const prevReplay = useRef(replay)
  const isReplay = prevReplay.current !== replay
  prevReplay.current = replay

  const total = data.reduce((a, d) => a + d.value, 0)
  const shown = data.filter((d) => d.value > 0)
  const hasData = shown.length > 0
  const dur = skin === 'terminal' ? 220 : skin === 'brutal' ? 320 : 420
  return (
    <div className="relative h-40 w-40 shrink-0">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            key={replay}
            data={hasData ? shown : [{ name: '无', value: 1, color: 'var(--surface-3)' }]}
            dataKey="value"
            innerRadius="72%"
            outerRadius="100%"
            paddingAngle={shown.length > 1 ? 2 : 0}
            cornerRadius={skin === 'terminal' ? 0 : 2}
            stroke="none"
            isAnimationActive
            animationBegin={isReplay ? 100 : 0}
            animationDuration={dur}
            animationEasing="ease-out"
          >
            {(hasData ? shown : [{ color: 'var(--surface-3)', raw: true }]).map((d, i) => (
              <Cell key={i} fill={'raw' in d ? d.color : skinColor(d.color)} />
            ))}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <div className="text-[11px] text-muted">合计</div>
        <div className="num text-lg font-semibold">
          <OdometerText text={formatDuration(total)} value={total} skin={skin} />
        </div>
      </div>
    </div>
  )
}

/* ============================================================================
   #06 · 每日目标时长持久化（localStorage: 'kaoyan.dailyTargetHours.v1'）
   ============================================================================ */

export const DAILY_TARGET_STORAGE_KEY = 'kaoyan.dailyTargetHours.v1'
export const DEFAULT_DAILY_TARGET_HOURS = 6.0
export const MIN_DAILY_TARGET_HOURS = 1.0
export const MAX_DAILY_TARGET_HOURS = 14.0
export const DAILY_TARGET_STEP = 0.5
export const MAX_TREND_SLOTS = 14

export type TrendUnitKey = 'day' | 'week' | 'month'
export type TrendGestureMode = 'scrub' | 'brush'

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function clampDailyTarget(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_DAILY_TARGET_HOURS
  const bounded = clamp(raw, MIN_DAILY_TARGET_HOURS, MAX_DAILY_TARGET_HOURS)
  return Math.round(bounded / DAILY_TARGET_STEP) * DAILY_TARGET_STEP
}

function readDailyTargetFromStorage(): number {
  if (typeof localStorage === 'undefined') return DEFAULT_DAILY_TARGET_HOURS
  try {
    const raw = localStorage.getItem(DAILY_TARGET_STORAGE_KEY)
    if (raw === null || raw.trim() === '') return DEFAULT_DAILY_TARGET_HOURS
    return clampDailyTarget(Number(raw))
  } catch {
    return DEFAULT_DAILY_TARGET_HOURS
  }
}

let dailyTargetCache: number = readDailyTargetFromStorage()
const dailyTargetListeners = new Set<() => void>()

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (ev) => {
    if (ev.key === DAILY_TARGET_STORAGE_KEY) {
      const next = readDailyTargetFromStorage()
      if (next !== dailyTargetCache) {
        dailyTargetCache = next
        for (const cb of dailyTargetListeners) cb()
      }
    }
  })
}

export function getDailyTargetHours(): number {
  return dailyTargetCache
}

export function reloadDailyTargetHours(): number {
  const next = readDailyTargetFromStorage()
  if (next !== dailyTargetCache) {
    dailyTargetCache = next
    for (const cb of dailyTargetListeners) cb()
  }
  return dailyTargetCache
}

export function setDailyTargetHours(nextRaw: number): number {
  const next = clampDailyTarget(nextRaw)
  const changed = next !== dailyTargetCache
  dailyTargetCache = next
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DAILY_TARGET_STORAGE_KEY, next.toFixed(1))
    }
  } catch {
    /* 隐私模式写不下仍保持内存态可用 */
  }
  if (changed) {
    for (const cb of dailyTargetListeners) cb()
  }
  return next
}

const subscribeDailyTarget = (cb: () => void) => {
  dailyTargetListeners.add(cb)
  return () => {
    dailyTargetListeners.delete(cb)
  }
}

export function useDailyTargetHours(): number {
  return useSyncExternalStore(subscribeDailyTarget, getDailyTargetHours, getDailyTargetHours)
}

/* ============================================================================
   #06 · 纯函数计算：单位换算、弹性阻尼、动量投射、区间框选汇总与零数据兜底
   ============================================================================ */

export function normalizeTrendUnit(unitKey?: string): TrendUnitKey {
  if (unitKey === 'week') return 'week'
  if (unitKey === 'month') return 'month'
  return 'day'
}

export function getUnitTargetScale(unit: TrendUnitKey): number {
  return unit === 'week' ? 7 : unit === 'month' ? 30 : 1
}

export function getUnitLabel(unit: TrendUnitKey): string {
  return unit === 'week' ? '周' : unit === 'month' ? '月' : '天'
}

export function getUnitMeanLabel(unit: TrendUnitKey): string {
  return unit === 'week' ? '周均' : unit === 'month' ? '月均' : '日均'
}

export function getPeriodTargetHours(dailyTarget: number, unit: TrendUnitKey): number {
  return clampDailyTarget(dailyTarget) * getUnitTargetScale(unit)
}

export function formatTrendHours(hours: number): string {
  const safe = Number.isFinite(hours) ? Math.max(0, hours) : 0
  return safe >= 100 ? `${Math.round(safe)}h` : `${safe.toFixed(1)}h`
}

export function formatTargetHandleLabel(dailyTarget: number, unit: TrendUnitKey): string {
  const d = clampDailyTarget(dailyTarget)
  if (unit === 'day') return `目标 ${d.toFixed(1)}h`
  const scaled = d * getUnitTargetScale(unit)
  const text = Number.isInteger(scaled) ? `${scaled}h` : `${scaled.toFixed(1)}h`
  return `${getUnitLabel(unit)}目标 ${text}`
}

export function formatBucketLabel(point: Pick<TrendPoint, 'key' | 'label'>, unit: TrendUnitKey): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(point.key)
  if (unit === 'month') {
    if (m) return `${Number(m[2])}月`
    return point.label.endsWith('月') ? point.label : `${point.label}月`
  }
  const mmdd = m ? `${m[2]}/${m[3]}` : point.label
  return unit === 'week' ? `${mmdd}周` : mmdd
}

/** 越界弹性阻尼（移植自 ui-moments interaction.mjs） */
export function rubberBand(value: number, min: number, max: number, limit = 28): number {
  const edge = clamp(value, min, max)
  if (limit <= 0) return edge
  const excess = (value - edge) * 0.35
  return edge + excess / (1 + Math.abs(excess) / limit)
}

/** 松手后按近 100ms 滑动速度投射目标柱（col + vxCols * 0.07）并安全钳制到 [0, count - 1] */
export function projectMomentumColumn(
  currentCol: number,
  vxPxPerSec: number,
  plotWidth: number,
  count: number,
  released = true,
): number {
  if (count <= 0) return 0
  const safeCol = Number.isFinite(currentCol) ? currentCol : 0
  const vxCols =
    released && plotWidth > 0 && Number.isFinite(vxPxPerSec) ? (vxPxPerSec / plotWidth) * count : 0
  return clamp(Math.round(safeCol + vxCols * 0.07), 0, count - 1)
}

export interface NormalizedTrendRow {
  key: string
  label: string
  bucketLabel: string
  cs408: number
  math: number
  english: number
  politics: number
  sum: number
  topGroup: GroupId | null
}

const GROUP_IDS: readonly GroupId[] = ['cs408', 'math', 'english', 'politics']

export function normalizeTrendRows(data: TrendPoint[], unit: TrendUnitKey): NormalizedTrendRow[] {
  if (!Array.isArray(data)) return []
  return data.slice(0, MAX_TREND_SLOTS).map((p) => {
    const toH = (ms: number) => (Number.isFinite(ms) && ms > 0 ? ms / HOUR : 0)
    const cs408 = toH(p.cs408)
    const math = toH(p.math)
    const english = toH(p.english)
    const politics = toH(p.politics)
    const sum = cs408 + math + english + politics
    const values: Record<GroupId, number> = { cs408, math, english, politics }
    let topGroup: GroupId | null = null
    for (let i = GROUP_IDS.length - 1; i >= 0; i--) {
      const gid = GROUP_IDS[i]
      if (values[gid] > 0.0005) {
        topGroup = gid
        break
      }
    }
    return {
      key: p.key,
      label: p.label,
      bucketLabel: formatBucketLabel(p, unit),
      cs408,
      math,
      english,
      politics,
      sum,
      topGroup,
    }
  })
}

export interface ChartMetrics {
  maxY: number
  periodTarget: number
  avgHours: number
  avgPct: number
  goalPct: number
  peakIdx: number
  peakSum: number
  ticks: [number, number, number, number, number]
}

export function computeChartMetrics(
  rows: NormalizedTrendRow[],
  dailyTarget: number,
  unit: TrendUnitKey,
): ChartMetrics {
  const periodTarget = getPeriodTargetHours(dailyTarget, unit)
  let peakSum = 0
  let peakIdx = -1
  let totalSum = 0
  for (let i = 0; i < rows.length; i++) {
    const s = rows[i].sum
    totalSum += s
    if (s > peakSum) {
      peakSum = s
      peakIdx = i
    }
  }

  const step = unit === 'day' ? 4 : unit === 'week' ? 20 : 80
  const floorMax = unit === 'day' ? 12 : unit === 'week' ? 60 : 240
  const rawNeed = Math.max(peakSum * 1.18, periodTarget * 1.14, floorMax)
  const maxY = Math.ceil(rawNeed / step) * step

  const avgHours = rows.length > 0 ? totalSum / rows.length : 0
  const avgPct = maxY > 0 ? clamp((avgHours / maxY) * 100, 0, 96) : 0
  const goalPct = maxY > 0 ? clamp((periodTarget / maxY) * 100, 4, 95) : 50

  return {
    maxY,
    periodTarget,
    avgHours,
    avgPct,
    goalPct,
    peakIdx: peakSum > 0 ? peakIdx : -1,
    peakSum,
    ticks: [maxY, Math.round(maxY * 0.75), Math.round(maxY * 0.5), Math.round(maxY * 0.25), 0],
  }
}

export function clampBrushRange(range: [number, number] | null, count: number): [number, number] | null {
  if (!range || count <= 0) return null
  const lo = clamp(Math.round(Math.min(range[0], range[1])), 0, count - 1)
  const hi = clamp(Math.round(Math.max(range[0], range[1])), 0, count - 1)
  return [lo, hi]
}

export interface BrushSummary {
  startIdx: number
  endIdx: number
  count: number
  totalHours: number
  meanHours: number
  metCount: number
  byGroup: Record<GroupId, number>
  startLabel: string
  endLabel: string
  unitLabel: string
}

export function summarizeBrushRange(
  rows: NormalizedTrendRow[],
  range: [number, number],
  periodTarget: number,
  unit: TrendUnitKey,
): BrushSummary {
  const unitLabel = getUnitLabel(unit)
  const clamped = clampBrushRange(range, rows.length)
  if (!clamped || rows.length === 0) {
    return {
      startIdx: 0,
      endIdx: 0,
      count: 0,
      totalHours: 0,
      meanHours: 0,
      metCount: 0,
      byGroup: { cs408: 0, math: 0, english: 0, politics: 0 },
      startLabel: '',
      endLabel: '',
      unitLabel,
    }
  }
  const [startIdx, endIdx] = clamped
  const count = endIdx - startIdx + 1
  const byGroup: Record<GroupId, number> = { cs408: 0, math: 0, english: 0, politics: 0 }
  let metCount = 0
  for (let i = startIdx; i <= endIdx; i++) {
    const r = rows[i]
    byGroup.cs408 += r.cs408
    byGroup.math += r.math
    byGroup.english += r.english
    byGroup.politics += r.politics
    if (r.sum > 0 && r.sum >= periodTarget - 1e-6) metCount += 1
  }
  const totalHours = byGroup.cs408 + byGroup.math + byGroup.english + byGroup.politics
  return {
    startIdx,
    endIdx,
    count,
    totalHours,
    meanHours: count > 0 ? totalHours / count : 0,
    metCount,
    byGroup,
    startLabel: rows[startIdx].bucketLabel,
    endLabel: rows[endIdx].bucketLabel,
    unitLabel,
  }
}

export function buildBarsTargetVector(rows: NormalizedTrendRow[], maxY: number, avgPct: number): number[] {
  const vec: number[] = []
  for (let i = 0; i < MAX_TREND_SLOTS; i++) {
    const r = rows[i]
    if (r && maxY > 0) {
      vec.push(
        (r.cs408 / maxY) * 100,
        (r.math / maxY) * 100,
        (r.english / maxY) * 100,
        (r.politics / maxY) * 100,
      )
    } else {
      vec.push(0, 0, 0, 0)
    }
  }
  vec.push(avgPct)
  return vec
}

/* ============================================================================
   物理弹簧与指针速度追踪（移植并增强自 ui-moments interaction.mjs）
   ============================================================================ */

function isMotionEnabled(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function hapticTick(ms = 8) {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return
  if (!navigator.userActivation?.hasBeenActive) return
  try {
    navigator.vibrate(ms)
  } catch {
    /* ignore */
  }
}

interface VectorSpringController {
  readonly value: number[]
  set: (next: number[]) => void
  to: (target: number[], velocity?: number[]) => void
  stop: () => void
}

function createSkinVectorSpring(
  initial: number[],
  paint: (val: number[]) => void,
  getSkin: () => SkinId,
  physics: { alpha: number; omega: number } = { alpha: 15, omega: 13 },
): VectorSpringController {
  let value = initial.slice()
  let frame = 0
  let stepTimer: ReturnType<typeof setInterval> | null = null

  function stop() {
    if (frame) {
      cancelAnimationFrame(frame)
      frame = 0
    }
    if (stepTimer !== null) {
      clearInterval(stepTimer)
      stepTimer = null
    }
  }

  function set(next: number[]) {
    stop()
    value = next.slice()
    paint(value)
  }

  function to(target: number[], velocity: number[] = []) {
    stop()
    if (!isMotionEnabled()) {
      set(target)
      return
    }
    const skin = getSkin()
    if (skin === 'terminal') {
      const from = value.slice()
      let step = 0
      const totalSteps = 4
      stepTimer = setInterval(() => {
        step += 1
        if (step >= totalSteps) {
          set(target)
          return
        }
        const ratio = step / totalSteps
        value = target.map((end, idx) => (from[idx] ?? 0) + (end - (from[idx] ?? 0)) * ratio)
        paint(value)
      }, 38)
      return
    }

    const alpha = skin === 'brutal' && physics.alpha === 15 && velocity.length === 0 ? 12.5 : physics.alpha
    const omega = skin === 'brutal' && physics.omega === 13 && velocity.length === 0 ? 15 : physics.omega
    const from = value.slice()
    const start = performance.now()
    const tick = (now: number) => {
      const time = Math.max(0, now - start) / 1000
      if (!isMotionEnabled() || time >= 0.48) {
        set(target)
        return
      }
      const decay = Math.exp(-alpha * time)
      const cos = Math.cos(omega * time)
      const sin = Math.sin(omega * time)
      value = target.map((end, idx) => {
        const distance = (from[idx] ?? 0) - end
        const speed = clamp(velocity[idx] ?? 0, -1100, 1100)
        return end + decay * (distance * cos + ((speed + alpha * distance) / omega) * sin)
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

interface DragEndMeta {
  released: boolean
  vx: number
  vy: number
}

function bindPointerGesture(
  handle: HTMLElement,
  handlers: {
    horizontal?: boolean
    start?: (ev: PointerEvent) => boolean | void
    move?: (ev: PointerEvent) => void
    end?: (ev: PointerEvent, meta: DragEndMeta) => void
    tap?: (ev: PointerEvent) => void
  },
): () => void {
  const view = handle.ownerDocument.defaultView
  const doc = handle.ownerDocument
  if (!view) return () => {}

  let active: AbortController | null = null
  const outer = new AbortController()

  handle.addEventListener(
    'pointerdown',
    (origin) => {
      if (active || origin.button !== 0 || !origin.isPrimary || origin.ctrlKey) return
      const listeners = new AbortController()
      const opts = { signal: listeners.signal, capture: true }
      const pendingTouch = Boolean(handlers.horizontal) && origin.pointerType === 'touch'
      let started = false
      let movedBeyondTap = false
      const samples = [{ x: origin.clientX, y: origin.clientY, time: origin.timeStamp }]
      active = listeners

      const begin = () => {
        if (handlers.start?.(origin) === false) return false
        started = true
        handle.dataset.pointerActive = ''
        handle.focus({ preventScroll: true })
        try {
          handle.setPointerCapture(origin.pointerId)
        } catch {
          /* ignore */
        }
        return true
      }

      const finish = (ev: Event, released = false) => {
        if (active !== listeners) return
        active = null
        listeners.abort()
        if (!started) {
          if (released && !movedBeyondTap && ev instanceof PointerEvent) {
            handlers.tap?.(ev)
          }
          return
        }
        delete handle.dataset.pointerActive
        try {
          if (handle.hasPointerCapture(origin.pointerId)) {
            handle.releasePointerCapture(origin.pointerId)
          }
        } catch {
          /* ignore */
        }
        const last = samples[samples.length - 1]
        const first = samples[0]
        const pointerEv = ev instanceof PointerEvent ? ev : origin
        const age = released ? Math.max(0, pointerEv.timeStamp - last.time) : Infinity
        const seconds = Math.max(0.008, (last.time - first.time) / 1000)
        const weight = Math.max(0, 1 - age / 100)
        handlers.end?.(pointerEv, {
          released,
          vx: ((last.x - first.x) * weight) / seconds,
          vy: ((last.y - first.y) * weight) / seconds,
        })
      }

      if (!pendingTouch && !begin()) {
        finish(origin, false)
        return
      }
      if (origin.pointerType === 'mouse') origin.preventDefault()

      view.addEventListener(
        'pointermove',
        (ev) => {
          if (ev.pointerId !== origin.pointerId) return
          if (ev.pointerType === 'mouse' && !(ev.buttons & 1)) {
            finish(ev, false)
            return
          }
          const dx = Math.abs(ev.clientX - origin.clientX)
          const dy = Math.abs(ev.clientY - origin.clientY)
          if (dx >= 7 || dy >= 7) movedBeyondTap = true
          if (!started) {
            if (dy >= 7 && dy >= dx) {
              finish(ev, false)
              return
            }
            if (dx < 7 || dx <= dy) return
            if (!begin()) {
              finish(ev, false)
              return
            }
          }
          const pt = { x: ev.clientX, y: ev.clientY, time: ev.timeStamp }
          samples.push(pt)
          while (samples.length > 2 && pt.time - samples[1].time >= 100) samples.shift()
          handlers.move?.(ev)
        },
        opts,
      )

      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        view.addEventListener(
          type,
          (ev) => {
            if (!(ev instanceof PointerEvent) || ev.pointerId !== origin.pointerId) return
            if (type === 'lostpointercapture' && ev.composedPath()[0] !== handle) return
            finish(ev, type === 'pointerup')
          },
          opts,
        )
      }
      for (const type of ['contextmenu', 'blur', 'pagehide'] as const) {
        view.addEventListener(type, (ev) => finish(ev, false), {
          signal: listeners.signal,
          capture: type === 'contextmenu',
        })
      }
      doc.addEventListener('visibilitychange', (ev) => finish(ev, false), opts)
    },
    { signal: outer.signal },
  )

  return () => {
    active?.abort()
    outer.abort()
  }
}

/* ============================================================================
   #06 · TrendChart 专属单色线性图标（匹配 icons.tsx 线条语言）
   ============================================================================ */

const tcIconProps = (size: number, viewBox = '0 0 16 16', strokeWidth = 1.75) => ({
  width: size,
  height: size,
  viewBox,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true as const,
  focusable: false as const,
})

/** 滑擦巡检：精准十字准星（13×13） */
function IconScrubReticle() {
  return (
    <svg {...tcIconProps(13, '0 0 18 18', 1.75)}>
      <circle cx="9" cy="9" r="5" />
      <path d="M9 1.5V4M9 14v2.5M1.5 9H4M14 9h2.5" />
      <circle cx="9" cy="9" r="1.25" fill="currentColor" stroke="none" />
    </svg>
  )
}

/** 区间框选：左右选区括号 + 水平跨度（13×13） */
function IconBrushSpan() {
  return (
    <svg {...tcIconProps(13, '0 0 18 18', 1.75)}>
      <rect x="3.75" y="4" width="10.5" height="10" rx="1" fill="currentColor" fillOpacity="0.14" stroke="none" />
      <path d="M4.5 2.5H2.25v13H4.5M13.5 2.5h2.25v13H13.5" />
      <path d="M5.75 9h6.5M7.5 7 5.5 9l2 2M10.5 7l2 2-2 2" />
    </svg>
  )
}

/** 峰值徽章：极简几何线描皇冠（12×12） */
function IconPeakCrown() {
  return (
    <svg {...tcIconProps(12, '0 0 16 16', 1.75)}>
      <path d="M2.5 12.25H13.5L14.25 5.5L11 8.25L8 3.25L5 8.25L1.75 5.5Z" />
    </svg>
  )
}

/** 目标基准线：极简目标旗帜（12×12） */
function IconGoalFlag() {
  return (
    <svg {...tcIconProps(12, '0 0 16 16', 1.75)}>
      <path d="M3.5 13.75V2.25" />
      <path d="M3.5 2.75h9.25l-2 3 2 3H3.5" />
    </svg>
  )
}

/** 目标线拖拽把手：上下双折线拖拽指示（11×11） */
function IconDragVertical() {
  return (
    <svg {...tcIconProps(11, '0 0 16 16', 1.75)} className="tc-goal-grip">
      <path d="M4.5 6.25 8 2.75l3.5 3.5" />
      <path d="M4.5 9.75 8 13.25l3.5-3.5" />
    </svg>
  )
}

/** 超目标状态：精致四芒星标（11×11） */
function IconGoalSpark() {
  return (
    <svg {...tcIconProps(11, '0 0 16 16', 1.75)}>
      <path d="M8 1.75 10 6l4.25 2L10 10l-2 4.25L6 10 1.75 8 6 6z" />
    </svg>
  )
}

/** 清除框选按钮关闭叉号（10×10） */
function IconClearX() {
  return (
    <svg {...tcIconProps(10, '0 0 16 16', 1.8)}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  )
}

/* ============================================================================
   #06 · TrendChart 组件（06-morph + 06-scrub-brush + 06-refline）
   ============================================================================ */

const SLOT_INDICES = Array.from({ length: MAX_TREND_SLOTS }, (_, i) => i)

export function TrendChart({ data, unitKey = 'day' }: { data: TrendPoint[]; unitKey?: TrendUnitKey | string }) {
  const skin = useSkin()
  const replay = useShowCount()
  const dailyTarget = useDailyTargetHours()
  const unit = normalizeTrendUnit(unitKey)
  const unitLabel = getUnitLabel(unit)

  const rows = useMemo(() => normalizeTrendRows(data, unit), [data, unit])
  const count = rows.length
  const metrics = useMemo(() => computeChartMetrics(rows, dailyTarget, unit), [rows, dailyTarget, unit])
  const targetVector = useMemo(
    () => buildBarsTargetVector(rows, metrics.maxY, metrics.avgPct),
    [rows, metrics.maxY, metrics.avgPct],
  )

  const [gestureMode, setGestureMode] = useState<TrendGestureMode>('scrub')
  const [rawActiveIdx, setRawActiveIdx] = useState<number>(() => Math.max(0, count - 1))
  const [rawBrushRange, setRawBrushRange] = useState<[number, number] | null>(null)
  const [isDraggingGoal, setIsDraggingGoal] = useState(false)
  const [goalRubberPct, setGoalRubberPct] = useState<number | null>(null)

  // 切换周期（14 天 ↔ 12 周 ↔ 按月）时同步复位框选并顺滑对齐当前最新柱，零闪烁
  const prevUnitRef = useRef<TrendUnitKey>(unit)
  let activeIdx = count > 0 ? clamp(rawActiveIdx, 0, count - 1) : 0
  let brushRange = clampBrushRange(rawBrushRange, count)
  if (prevUnitRef.current !== unit) {
    prevUnitRef.current = unit
    const nextDefaultIdx = Math.max(0, count - 1)
    activeIdx = nextDefaultIdx
    brushRange = null
    if (rawBrushRange !== null) setRawBrushRange(null)
    if (rawActiveIdx !== nextDefaultIdx) setRawActiveIdx(nextDefaultIdx)
  }

  // DOM 引用（14 个常驻柱槽永不卸载）
  const plotRef = useRef<HTMLDivElement | null>(null)
  const goalHandleRef = useRef<HTMLButtonElement | null>(null)
  const refAvgRef = useRef<HTMLDivElement | null>(null)
  const crossVRef = useRef<HTMLDivElement | null>(null)
  const crossHRef = useRef<HTMLDivElement | null>(null)
  const crossDotRef = useRef<HTMLDivElement | null>(null)
  const colElsRef = useRef<Array<HTMLDivElement | null>>([])
  const stackElsRef = useRef<Array<HTMLDivElement | null>>([])
  const segElsRef = useRef<Array<Record<GroupId, HTMLDivElement | null>>>(
    SLOT_INDICES.map(() => ({ cs408: null, math: null, english: null, politics: null })),
  )

  // 供手势与弹簧回调读取的最新状态快照
  const latestRef = useRef({
    skin,
    unit,
    rows,
    count,
    metrics,
    gestureMode,
    activeIdx,
    brushRange,
  })
  latestRef.current = { skin, unit, rows, count, metrics, gestureMode, activeIdx, brushRange }

  const paintBarsDom = (vec: number[]) => {
    for (let i = 0; i < MAX_TREND_SLOTS; i++) {
      const base = i * 4
      const p408 = Math.max(0, vec[base] ?? 0)
      const pMath = Math.max(0, vec[base + 1] ?? 0)
      const pEng = Math.max(0, vec[base + 2] ?? 0)
      const pPol = Math.max(0, vec[base + 3] ?? 0)
      const sumPct = clamp(p408 + pMath + pEng + pPol, 0, 100)

      const colEl = colElsRef.current[i]
      const stackEl = stackElsRef.current[i]
      const segs = segElsRef.current[i]
      if (colEl) colEl.style.setProperty('--sum-pct', `${sumPct.toFixed(2)}%`)
      if (stackEl) stackEl.style.height = `${sumPct.toFixed(2)}%`
      if (segs) {
        if (sumPct > 0.04) {
          if (segs.cs408) segs.cs408.style.height = `${((p408 / sumPct) * 100).toFixed(2)}%`
          if (segs.math) segs.math.style.height = `${((pMath / sumPct) * 100).toFixed(2)}%`
          if (segs.english) segs.english.style.height = `${((pEng / sumPct) * 100).toFixed(2)}%`
          if (segs.politics) segs.politics.style.height = `${((pPol / sumPct) * 100).toFixed(2)}%`
        } else {
          if (segs.cs408) segs.cs408.style.height = '0%'
          if (segs.math) segs.math.style.height = '0%'
          if (segs.english) segs.english.style.height = '0%'
          if (segs.politics) segs.politics.style.height = '0%'
        }
      }
    }
    const avgPct = clamp(vec[MAX_TREND_SLOTS * 4] ?? 0, 0, 96)
    if (refAvgRef.current) {
      refAvgRef.current.style.setProperty('--avg-pct', `${avgPct.toFixed(2)}%`)
    }
  }

  const paintCrosshairDom = (pos: number) => {
    const { count: n, rows: curRows, metrics: curMetrics, activeIdx: curActive } = latestRef.current
    if (n <= 0) return
    const clampedPos = clamp(pos, 0, n - 1)
    const nearest = Math.round(clampedPos)
    if (nearest !== curActive) {
      latestRef.current.activeIdx = nearest
      setRawActiveIdx(nearest)
      hapticTick(6)
    }
    const cxPct = ((clampedPos + 0.5) / n) * 100
    const row = curRows[nearest]
    const cyPct =
      row && curMetrics.maxY > 0 && row.sum > 0 ? clamp((row.sum / curMetrics.maxY) * 100, 1.5, 98) : 0
    const cxStr = `${cxPct.toFixed(2)}%`
    const cyStr = `${cyPct.toFixed(2)}%`
    if (crossVRef.current) crossVRef.current.style.setProperty('--cx', cxStr)
    if (crossDotRef.current) {
      crossDotRef.current.style.setProperty('--cx', cxStr)
      crossDotRef.current.style.setProperty('--cy', cyStr)
    }
    if (crossHRef.current) crossHRef.current.style.setProperty('--cy', cyStr)
  }

  const barsSpringRef = useRef<VectorSpringController | null>(null)
  const scrubSpringRef = useRef<VectorSpringController | null>(null)

  if (!barsSpringRef.current) {
    barsSpringRef.current = createSkinVectorSpring(targetVector, paintBarsDom, () => latestRef.current.skin, {
      alpha: 15,
      omega: 13,
    })
  }
  if (!scrubSpringRef.current) {
    scrubSpringRef.current = createSkinVectorSpring([activeIdx], (arr) => paintCrosshairDom(arr[0] ?? 0), () =>
      latestRef.current.skin,
    )
  }

  // 每次 React 重渲染后保持弹簧当前帧样式不被静态内联值打断
  useLayoutEffect(() => {
    if (barsSpringRef.current) paintBarsDom(barsSpringRef.current.value)
    if (scrubSpringRef.current) paintCrosshairDom(scrubSpringRef.current.value[0] ?? activeIdx)
  })

  // 数据 / 周期 / 目标上限变化时驱动零重挂载弹簧形变
  const firstMountRef = useRef(true)
  useEffect(() => {
    const spring = barsSpringRef.current
    if (!spring) return
    if (firstMountRef.current) {
      firstMountRef.current = false
      const zeroVec = targetVector.map((_, idx) => (idx === MAX_TREND_SLOTS * 4 ? metrics.avgPct : 0))
      spring.set(zeroVec)
      spring.to(targetVector)
      return
    }
    spring.to(targetVector)
  }, [targetVector, metrics.avgPct])

  // 从其他 Tab 切回统计页时，不销毁 DOM，仅用弹簧轻柔重播柱体生长
  const prevReplayRef = useRef(replay)
  useEffect(() => {
    if (prevReplayRef.current === replay) return
    prevReplayRef.current = replay
    const spring = barsSpringRef.current
    if (!spring) return
    const zeroVec = targetVector.map((_, idx) => (idx === MAX_TREND_SLOTS * 4 ? metrics.avgPct : 0))
    spring.set(zeroVec)
    spring.to(targetVector)
  }, [replay, targetVector, metrics.avgPct])

  // 切周期时同步准星位置
  useEffect(() => {
    scrubSpringRef.current?.set([latestRef.current.activeIdx])
  }, [unit])

  // 组件卸载清理 rAF / 定时器
  useEffect(() => {
    return () => {
      barsSpringRef.current?.stop()
      scrubSpringRef.current?.stop()
    }
  }, [])

  // 绑定主画布水平动量滑擦 & 区间框选手势
  useEffect(() => {
    const plotEl = plotRef.current
    if (!plotEl) return

    let rect: DOMRect | null = null
    let anchorIdx = 0
    let startX = 0
    let moved = false
    let useBrush = false

    const clientXToFloatCol = (clientX: number) => {
      const n = latestRef.current.count
      if (!rect || rect.width <= 0 || n <= 0) return 0
      const rel = (clientX - rect.left) / rect.width
      return clamp(rel * n - 0.5, 0, n - 1)
    }

    return bindPointerGesture(plotEl, {
      horizontal: true,
      start: (ev) => {
        const target = ev.target as HTMLElement | null
        if (target?.closest('[data-goal-handle]')) return false
        if (latestRef.current.count <= 0) return false
        scrubSpringRef.current?.stop()
        rect = plotEl.getBoundingClientRect()
        startX = ev.clientX
        moved = false
        useBrush = latestRef.current.gestureMode === 'brush' || ev.shiftKey
        const fCol = clientXToFloatCol(ev.clientX)
        anchorIdx = Math.round(fCol)
        if (!useBrush) {
          if (latestRef.current.brushRange !== null) setRawBrushRange(null)
          scrubSpringRef.current?.set([fCol])
        }
        return true
      },
      move: (ev) => {
        const fCol = clientXToFloatCol(ev.clientX)
        if (Math.abs(ev.clientX - startX) > 5) moved = true
        if (useBrush) {
          const curIdx = Math.round(fCol)
          const nextRange: [number, number] = [Math.min(anchorIdx, curIdx), Math.max(anchorIdx, curIdx)]
          const prev = latestRef.current.brushRange
          if (!prev || prev[0] !== nextRange[0] || prev[1] !== nextRange[1]) {
            setRawBrushRange(nextRange)
            hapticTick(5)
          }
        } else {
          scrubSpringRef.current?.set([fCol])
        }
      },
      end: (_ev, meta) => {
        const { count: n } = latestRef.current
        if (n <= 0) return
        if (useBrush) {
          if (!moved) {
            // 单击柱体清除框选并落位准星
            setRawBrushRange(null)
            scrubSpringRef.current?.to([anchorIdx])
          } else {
            hapticTick(10)
          }
          return
        }
        const curPos = scrubSpringRef.current?.value[0] ?? latestRef.current.activeIdx
        const width = rect?.width ?? 0
        const vxCols = meta.released && width > 0 ? (meta.vx / width) * n : 0
        const projected = projectMomentumColumn(curPos, meta.vx, width, n, meta.released)
        scrubSpringRef.current?.to([projected], [vxCols * 0.3])
      },
      tap: (ev) => {
        const target = ev.target as HTMLElement | null
        if (target?.closest('[data-goal-handle]')) return
        if (latestRef.current.count <= 0) return
        rect = plotEl.getBoundingClientRect()
        const idx = Math.round(clientXToFloatCol(ev.clientX))
        if (latestRef.current.brushRange !== null) {
          setRawBrushRange(null)
        }
        scrubSpringRef.current?.to([idx])
      },
    })
  }, [])

  // 绑定目标基准线手柄上下拖拽（含越界 rubberBand 阻尼与比例回写每日目标）
  useEffect(() => {
    const handleEl = goalHandleRef.current
    const plotEl = plotRef.current
    if (!handleEl || !plotEl) return

    let plotRect: DOMRect | null = null
    let startY = 0
    let startDaily = DEFAULT_DAILY_TARGET_HOURS
    let startMaxY = 12
    let scale = 1

    return bindPointerGesture(handleEl, {
      horizontal: false,
      start: (ev) => {
        ev.stopPropagation()
        plotRect = plotEl.getBoundingClientRect()
        startY = ev.clientY
        startDaily = getDailyTargetHours()
        startMaxY = latestRef.current.metrics.maxY
        scale = getUnitTargetScale(latestRef.current.unit)
        setIsDraggingGoal(true)
        return true
      },
      move: (ev) => {
        if (!plotRect || plotRect.height <= 0) return
        const dy = startY - ev.clientY
        const dailySpan = Math.max(startMaxY / scale, MAX_DAILY_TARGET_HOURS + 1)
        const rawDaily = startDaily + (dy / plotRect.height) * dailySpan
        const bandedDaily = rubberBand(rawDaily, MIN_DAILY_TARGET_HOURS, MAX_DAILY_TARGET_HOURS, 0.85)
        const stepped = clampDailyTarget(bandedDaily)
        if (stepped !== getDailyTargetHours()) {
          setDailyTargetHours(stepped)
          hapticTick(6)
        }
        if (rawDaily < MIN_DAILY_TARGET_HOURS || rawDaily > MAX_DAILY_TARGET_HOURS) {
          const curMaxY = latestRef.current.metrics.maxY
          const rubberPeriod = bandedDaily * scale
          setGoalRubberPct(clamp((rubberPeriod / curMaxY) * 100, 2, 97))
        } else {
          setGoalRubberPct(null)
        }
      },
      end: () => {
        setIsDraggingGoal(false)
        setGoalRubberPct(null)
      },
    })
  }, [])

  const onPlotKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>) => {
    if (count <= 0) return
    if (ev.key === 'Escape' && brushRange !== null) {
      ev.preventDefault()
      setRawBrushRange(null)
      return
    }
    let next: number | null = null
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') next = activeIdx + 1
    else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') next = activeIdx - 1
    else if (ev.key === 'Home') next = 0
    else if (ev.key === 'End') next = count - 1
    if (next === null) return

    ev.preventDefault()
    const clampedNext = clamp(next, 0, count - 1)
    if (ev.shiftKey) {
      const anchor = brushRange ? brushRange[0] : activeIdx
      setRawBrushRange([Math.min(anchor, clampedNext), Math.max(anchor, clampedNext)])
      setRawActiveIdx(clampedNext)
      return
    }
    if (brushRange !== null) setRawBrushRange(null)
    setRawActiveIdx(clampedNext)
    scrubSpringRef.current?.to([clampedNext])
  }

  const onGoalKeyDown = (ev: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (ev.key === 'ArrowUp' || ev.key === 'ArrowRight') {
      ev.preventDefault()
      ev.stopPropagation()
      setDailyTargetHours(dailyTarget + DAILY_TARGET_STEP)
    } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowLeft') {
      ev.preventDefault()
      ev.stopPropagation()
      setDailyTargetHours(dailyTarget - DAILY_TARGET_STEP)
    }
  }

  const brushSummary = brushRange ? summarizeBrushRange(rows, brushRange, metrics.periodTarget, unit) : null
  const activeRow = rows[activeIdx] ?? null
  const isEmptyHistory = metrics.peakSum <= 0

  // 初始与静态渲染位置计算（SSR / 首帧零跳变）
  const initCxPct = count > 0 ? ((activeIdx + 0.5) / count) * 100 : 50
  const initCyPct =
    activeRow && metrics.maxY > 0 && activeRow.sum > 0
      ? clamp((activeRow.sum / metrics.maxY) * 100, 1.5, 98)
      : 0
  const effectiveGoalPct = goalRubberPct ?? metrics.goalPct
  const brushLeftPct = brushSummary && count > 0 ? (brushSummary.startIdx / count) * 100 : 0
  const brushWidthPct = brushSummary && count > 0 ? (brushSummary.count / count) * 100 : 0

  const activeDiff = activeRow ? activeRow.sum - metrics.periodTarget : -metrics.periodTarget
  const activeMet = activeRow !== null && activeRow.sum > 0 && activeDiff >= -1e-6
  const activeDeltaText = activeMet
    ? `超目标 +${Math.max(0, activeDiff).toFixed(1)}h`
    : `距目标 -${Math.abs(activeDiff).toFixed(1)}h`

  const ariaValueText = brushSummary
    ? `选定 ${brushSummary.count} ${unitLabel}，累计 ${formatTrendHours(brushSummary.totalHours)}`
    : activeRow
      ? `${activeRow.bucketLabel} 合计 ${formatTrendHours(activeRow.sum)}`
      : '暂无学习记录'

  return (
    <div className="tc-root">
      {/* 手势模式切换胶囊栏 */}
      <div className="tc-toolbar">
        <div className="tc-mode-switch" role="group" aria-label="趋势图手势模式">
          <button
            type="button"
            className="tc-mode-btn"
            aria-pressed={gestureMode === 'scrub'}
            onClick={() => setGestureMode('scrub')}
          >
            <IconScrubReticle />
            <span>滑擦巡检</span>
          </button>
          <button
            type="button"
            className="tc-mode-btn"
            aria-pressed={gestureMode === 'brush'}
            onClick={() => setGestureMode('brush')}
          >
            <IconBrushSpan />
            <span>区间框选</span>
          </button>
        </div>

        <div className="tc-toolbar-right">
          {brushSummary ? (
            <button type="button" className="tc-clear-btn" onClick={() => setRawBrushRange(null)}>
              <IconClearX />
              <span>清除框选</span>
            </button>
          ) : (
            <span className="tc-hint">Shift+拖拽框选 · ←/→巡检</span>
          )}
        </div>
      </div>

      {/* 顶部实时读数条 */}
      <div className="tc-readout" data-brush={Boolean(brushSummary)}>
        {brushSummary ? (
          <>
            <div className="tc-readout-main">
              <div className="tc-ro-primary">
                <span className="tc-ro-bucket">
                  选定 {brushSummary.count} {brushSummary.unitLabel} ({brushSummary.startLabel}–
                  {brushSummary.endLabel})
                </span>
              </div>
              <span className="tc-ro-kpi">
                累计 {formatTrendHours(brushSummary.totalHours)} · 均 {formatTrendHours(brushSummary.meanHours)} · 达标{' '}
                {brushSummary.metCount}/{brushSummary.count}
              </span>
            </div>
            <div className="tc-readout-groups">
              <div className="tc-group-list">
                {GROUPS.map((g) => (
                  <span key={g.id} className="tc-group-pill">
                    <i className="tc-group-dot" style={{ background: skinColor(g.color) }} />
                    {g.name} {formatTrendHours(brushSummary.byGroup[g.id])}
                  </span>
                ))}
              </div>
              <button type="button" className="tc-clear-btn" onClick={() => setRawBrushRange(null)}>
                清除框选
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="tc-readout-main">
              <div className="tc-ro-primary">
                <span className="tc-ro-bucket">{activeRow ? activeRow.bucketLabel : `--`}</span>
                <span className="tc-ro-kpi">
                  合计 {formatTrendHours(activeRow ? activeRow.sum : 0)}
                </span>
              </div>
              <span className="tc-ro-delta" data-met={activeMet}>
                {activeMet && <IconGoalSpark />}
                <span>{activeDeltaText}</span>
              </span>
            </div>
            <div className="tc-readout-groups">
              <div className="tc-group-list">
                {GROUPS.map((g) => (
                  <span key={g.id} className="tc-group-pill">
                    <i className="tc-group-dot" style={{ background: skinColor(g.color) }} />
                    {g.name} {formatTrendHours(activeRow ? activeRow[g.id] : 0)}
                  </span>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      {/* 主绘图舞台 */}
      <div className="tc-plot-wrap">
        <div className="tc-yaxis" aria-hidden="true">
          {metrics.ticks.map((t, idx) => (
            <span key={idx}>{t}h</span>
          ))}
        </div>

        <div
          ref={plotRef}
          className="tc-plot"
          data-mode={gestureMode}
          data-hide-cross={Boolean(brushSummary) || count === 0}
          tabIndex={0}
          role="slider"
          aria-label="学习趋势柱状图巡检（支持左右方向键移动与Shift框选）"
          aria-valuemin={0}
          aria-valuemax={Math.max(0, count - 1)}
          aria-valuenow={activeIdx}
          aria-valuetext={ariaValueText}
          onKeyDown={onPlotKeyDown}
        >
          <div className="tc-gridline" style={{ bottom: '100%' }} />
          <div className="tc-gridline" style={{ bottom: '75%' }} />
          <div className="tc-gridline" style={{ bottom: '50%' }} />
          <div className="tc-gridline" style={{ bottom: '25%' }} />

          {/* 区间框选高亮遮罩 */}
          <div
            className="tc-brush-box"
            data-active={Boolean(brushSummary)}
            style={
              {
                '--b-left': `${brushLeftPct.toFixed(2)}%`,
                '--b-width': `${brushWidthPct.toFixed(2)}%`,
              } as React.CSSProperties
            }
          />

          {/* 动量滑擦十字准星 */}
          <div
            ref={crossVRef}
            className="tc-cross-v"
            style={{ '--cx': `${initCxPct.toFixed(2)}%` } as React.CSSProperties}
          />
          <div
            ref={crossHRef}
            className="tc-cross-h"
            style={{ '--cy': `${initCyPct.toFixed(2)}%` } as React.CSSProperties}
          />
          <div
            ref={crossDotRef}
            className="tc-cross-dot"
            style={
              {
                '--cx': `${initCxPct.toFixed(2)}%`,
                '--cy': `${initCyPct.toFixed(2)}%`,
              } as React.CSSProperties
            }
          />

          {/* 周期均值虚线 */}
          <div
            ref={refAvgRef}
            className="tc-ref-avg"
            data-hidden={isEmptyHistory}
            style={{ '--avg-pct': `${metrics.avgPct.toFixed(2)}%` } as React.CSSProperties}
          >
            <span className="tc-ref-avg-tag">
              {getUnitMeanLabel(unit)} {formatTrendHours(metrics.avgHours)}
            </span>
          </div>

          {/* 可上下拖动的目标基准线 */}
          <div
            className="tc-ref-goal"
            data-dragging={isDraggingGoal}
            style={{ '--goal-pct': `${effectiveGoalPct.toFixed(2)}%` } as React.CSSProperties}
          >
            <button
              ref={goalHandleRef}
              type="button"
              className="tc-goal-handle"
              data-goal-handle=""
              data-dragging={isDraggingGoal}
              title="上下拖动或按上下方向键调节每日目标基准线"
              aria-label={`调节每日学习目标，当前每日 ${dailyTarget.toFixed(1)} 小时`}
              onKeyDown={onGoalKeyDown}
            >
              <IconGoalFlag />
              <span>{formatTargetHandleLabel(dailyTarget, unit)}</span>
              <IconDragVertical />
            </button>
          </div>

          {/* 空历史鼓励态 */}
          {isEmptyHistory && <div className="tc-empty-hint">暂无学习记录 · 开启首段专注点亮趋势柱</div>}

          {/* 14 个常驻柱槽（切周期零重挂载） */}
          <div className="tc-cols" data-has-brush={Boolean(brushSummary)}>
            {SLOT_INDICES.map((slotIdx) => {
              const row = rows[slotIdx]
              const unused = !row
              const sumPct = row && metrics.maxY > 0 ? clamp((row.sum / metrics.maxY) * 100, 0, 100) : 0
              const isPeak = !unused && slotIdx === metrics.peakIdx
              const overGoal = !unused && row.sum > 0 && row.sum >= metrics.periodTarget - 1e-6
              const inBrush = Boolean(
                brushSummary && !unused && slotIdx >= brushSummary.startIdx && slotIdx <= brushSummary.endIdx,
              )
              const isActive = !unused && !brushSummary && slotIdx === activeIdx
              const edge =
                slotIdx <= 1 ? 'start' : count > 3 && slotIdx >= count - 2 ? 'end' : 'mid'
              const peakHoursText = row ? formatTrendHours(row.sum) : ''

              return (
                <div
                  key={slotIdx}
                  ref={(el) => {
                    colElsRef.current[slotIdx] = el
                  }}
                  className="tc-col"
                  data-unused={unused}
                  data-peak={isPeak}
                  data-over-goal={overGoal}
                  data-in-brush={inBrush}
                  data-active={isActive}
                  data-edge={edge}
                  style={{ '--sum-pct': `${sumPct.toFixed(2)}%` } as React.CSSProperties}
                >
                  <span className="tc-peak-crown" aria-hidden={!isPeak}>
                    {isPeak &&
                      (skin === 'terminal' ? (
                        <>▲ PEAK {peakHoursText}</>
                      ) : (
                        <>
                          <IconPeakCrown />
                          <span>峰值 {peakHoursText}</span>
                        </>
                      ))}
                  </span>
                  <div
                    ref={(el) => {
                      stackElsRef.current[slotIdx] = el
                    }}
                    className="tc-stack"
                    data-empty={!row || row.sum <= 0.0005}
                    style={{ height: `${sumPct.toFixed(2)}%` }}
                  >
                    {GROUPS.map((g) => {
                      const val = row ? row[g.id] : 0
                      const segPct = row && row.sum > 0.0005 ? (val / row.sum) * 100 : 0
                      return (
                        <div
                          key={g.id}
                          ref={(el) => {
                            segElsRef.current[slotIdx][g.id] = el
                          }}
                          className="tc-seg"
                          data-g={g.id}
                          data-nonzero={val > 0.0005}
                          data-top={row?.topGroup === g.id}
                          style={{
                            height: `${segPct.toFixed(2)}%`,
                            background: skinColor(g.color),
                          }}
                        />
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* X 轴常驻 14 刻度槽（智能疏密防重叠 + 激活柱高亮） */}
      <div className="tc-xaxis" aria-hidden="true">
        <span />
        <div className="tc-xlabels">
          {SLOT_INDICES.map((slotIdx) => {
            const row = rows[slotIdx]
            const unused = !row
            const isLabelActive = !unused && (brushSummary
              ? slotIdx === brushSummary.startIdx || slotIdx === brushSummary.endIdx
              : slotIdx === activeIdx)
            const sparseAnchor =
              unit === 'month'
                ? slotIdx % 2 === 0 || slotIdx === count - 1
                : slotIdx % 3 === 0 || slotIdx === count - 1
            const neighborOfActive =
              !brushSummary && Math.abs(slotIdx - activeIdx) === 1 && unit !== 'month'
            const hidden = !unused && !isLabelActive && (!sparseAnchor || neighborOfActive)

            return (
              <span
                key={slotIdx}
                className="tc-xlabel"
                data-unused={unused}
                data-active={isLabelActive}
                data-hidden={hidden}
              >
                {row ? row.label : ''}
              </span>
            )
          })}
        </div>
      </div>
    </div>
  )
}
