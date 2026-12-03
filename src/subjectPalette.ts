import { useSyncExternalStore } from 'react'
import type { GroupId } from './domain/subjects'

export const PALETTE_STORAGE_KEY = 'kaoyan.subjectPalette.v1'

/** 12 档等感知明度色相步进（0°..330°，每 30° 一档） */
export const HUE_STEPS = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330] as const
export type HueStep = (typeof HUE_STEPS)[number]

/** 各科目大类在色相环上的默认锚点角度（与原始代表色色相一致） */
export const DEFAULT_GROUP_HUES: Record<GroupId, HueStep> = {
  cs408: 270,
  math: 60,
  english: 210,
  politics: 30,
}

/** 未定制时 100% 保持应用出厂 HEX 代表色 */
export const DEFAULT_GROUP_HEX: Record<GroupId, string> = {
  cs408: '#6366f1',
  math: '#f59e0b',
  english: '#0ea5e9',
  politics: '#ef4444',
}

export const DEFAULT_SUBJECT_HEX: Record<string, string> = {
  ds: '#6366f1',
  co: '#8b5cf6',
  os: '#a855f7',
  cn: '#3b82f6',
  'mock-408': '#d946ef',
  calc: '#f59e0b',
  la: '#f97316',
  prob: '#eab308',
  'mock-math': '#84cc16',
  english: '#0ea5e9',
  'mock-english': '#14b8a6',
  politics: '#ef4444',
  'mock-politics': '#ec4899',
}

/**
 * 同一科目大类下各子科目的和谐色相/明度/色度微偏置，
 * 定制大类主色后自动保持组内子科目层次分明且色系协调。
 */
const SUBJECT_HARMONY: Record<
  GroupId,
  Array<{ id: string; dH: number; L?: number; C?: number }>
> = {
  cs408: [
    { id: 'ds', dH: 0, L: 0.68, C: 0.16 },
    { id: 'co', dH: 16, L: 0.66, C: 0.16 },
    { id: 'os', dH: 30, L: 0.7, C: 0.15 },
    { id: 'cn', dH: -18, L: 0.67, C: 0.15 },
    { id: 'mock-408', dH: 44, L: 0.69, C: 0.17 },
  ],
  math: [
    { id: 'calc', dH: 0, L: 0.68, C: 0.16 },
    { id: 'la', dH: -16, L: 0.66, C: 0.17 },
    { id: 'prob', dH: 16, L: 0.72, C: 0.15 },
    { id: 'mock-math', dH: 34, L: 0.7, C: 0.16 },
  ],
  english: [
    { id: 'english', dH: 0, L: 0.68, C: 0.16 },
    { id: 'mock-english', dH: -22, L: 0.7, C: 0.15 },
  ],
  politics: [
    { id: 'politics', dH: 0, L: 0.68, C: 0.16 },
    { id: 'mock-politics', dH: -24, L: 0.69, C: 0.16 },
  ],
}

export interface SubjectPaletteState {
  hues: Record<GroupId, HueStep | null>
}

const GROUP_IDS: readonly GroupId[] = ['cs408', 'math', 'english', 'politics']

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function oklabToLinearSrgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.291485548 * b

  const l = l_ * l_ * l_
  const m = m_ * m_ * m_
  const s = s_ * s_ * s_

  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

function inGamut(rgb: [number, number, number]): boolean {
  const eps = 0.0001
  return (
    rgb[0] >= -eps &&
    rgb[0] <= 1 + eps &&
    rgb[1] >= -eps &&
    rgb[1] <= 1 + eps &&
    rgb[2] >= -eps &&
    rgb[2] <= 1 + eps
  )
}

function linearToGammaByte(u: number): number {
  const c = clamp01(u)
  const srgb = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
  return Math.round(clamp01(srgb) * 255)
}

/**
 * 将 OKLCH (L, C, H°) 精确转换为标准 sRGB `#rrggbb` 十六进制字符串（含等色相色域收敛），
 * 确保所有 CSS `color-mix`、SVG 属性与 Canvas 消费者 100% 兼容。
 */
export function oklchToHex(L: number, C: number, hueDeg: number): string {
  const normHue = ((hueDeg % 360) + 360) % 360
  const rad = (normHue * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)

  let rgb = oklabToLinearSrgb(L, C * cos, C * sin)
  if (!inGamut(rgb)) {
    let lo = 0
    let hi = C
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) * 0.5
      const candidate = oklabToLinearSrgb(L, mid * cos, mid * sin)
      if (inGamut(candidate)) {
        lo = mid
        rgb = candidate
      } else {
        hi = mid
      }
    }
  }

  const r = linearToGammaByte(rgb[0]).toString(16).padStart(2, '0')
  const g = linearToGammaByte(rgb[1]).toString(16).padStart(2, '0')
  const b = linearToGammaByte(rgb[2]).toString(16).padStart(2, '0')
  return `#${r}${g}${b}`
}

/** 将任意角度吸附到 12 档色轮（0°, 30°, ..., 330°） */
export function snapHueStep(deg: number): HueStep {
  const snapped = (((Math.round(deg / 30) * 30) % 360) + 360) % 360
  return snapped as HueStep
}

/** 预计算的 12 档色轮代表 HEX（`oklch(0.68 0.16 hue)`） */
export const HUE_STEP_HEX: Record<HueStep, string> = Object.fromEntries(
  HUE_STEPS.map((h) => [h, oklchToHex(0.68, 0.16, h)]),
) as Record<HueStep, string>

function emptyHues(): Record<GroupId, HueStep | null> {
  return { cs408: null, math: null, english: null, politics: null }
}

function parsePalette(raw: string | null): SubjectPaletteState {
  const hues = emptyHues()
  if (!raw) return { hues }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const src = (parsed && typeof parsed.hues === 'object' && parsed.hues !== null ? parsed.hues : parsed) as Record<
      string,
      unknown
    >
    for (const gid of GROUP_IDS) {
      const v = src?.[gid]
      if (typeof v === 'number' && Number.isFinite(v)) {
        hues[gid] = snapHueStep(v)
      }
    }
  } catch {
    /* ignore malformed storage */
  }
  return { hues }
}

function readRaw(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(PALETTE_STORAGE_KEY) : null
  } catch {
    return null
  }
}

function writeState(next: SubjectPaletteState) {
  try {
    if (typeof localStorage === 'undefined') return
    if (isDefaultSubjectPalette(next)) {
      localStorage.removeItem(PALETTE_STORAGE_KEY)
    } else {
      localStorage.setItem(PALETTE_STORAGE_KEY, JSON.stringify(next.hues))
    }
  } catch {
    /* ignore quota / privacy errors */
  }
}

export function resolvePaletteColors(cur: SubjectPaletteState = state): {
  groups: Record<GroupId, string>
  subjects: Record<string, string>
} {
  const groups = { ...DEFAULT_GROUP_HEX }
  const subjects = { ...DEFAULT_SUBJECT_HEX }

  for (const gid of GROUP_IDS) {
    const customHue = cur.hues[gid]
    if (customHue === null) continue
    groups[gid] = oklchToHex(0.68, 0.16, customHue)
    for (const item of SUBJECT_HARMONY[gid]) {
      subjects[item.id] = oklchToHex(item.L ?? 0.68, item.C ?? 0.16, customHue + item.dH)
    }
  }
  return { groups, subjects }
}

function applyCssVariables(cur: SubjectPaletteState = state) {
  if (typeof document === 'undefined' || !document.documentElement?.style) return
  const root = document.documentElement
  const { groups, subjects } = resolvePaletteColors(cur)
  for (const gid of GROUP_IDS) {
    root.style.setProperty(`--grp-${gid}`, groups[gid])
  }
  for (const [sid, hex] of Object.entries(subjects)) {
    root.style.setProperty(`--sub-${sid}`, hex)
  }
}

let state: SubjectPaletteState = parsePalette(readRaw())
let initialized = false
const listeners = new Set<() => void>()

function commit(next: SubjectPaletteState, persist = true) {
  state = next
  if (persist) writeState(next)
  applyCssVariables(next)
  for (const l of listeners) l()
}

/** 启动时调用一次：挂载根元素 `--grp-*` / `--sub-*` 令牌并监听跨标签页变更 */
export function initSubjectPalette() {
  state = parsePalette(readRaw())
  applyCssVariables(state)
  if (initialized) return
  initialized = true
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (e) => {
      if (e.key !== PALETTE_STORAGE_KEY) return
      commit(parsePalette(e.newValue), false)
    })
  }
}

export function setGroupHue(groupId: GroupId, hueDeg: number | null) {
  const nextHue = hueDeg === null ? null : snapHueStep(hueDeg)
  if (state.hues[groupId] === nextHue) return
  commit({
    hues: {
      ...state.hues,
      [groupId]: nextHue,
    },
  })
}

export function resetSubjectPalette() {
  commit({ hues: emptyHues() })
}

export function isDefaultSubjectPalette(cur: SubjectPaletteState = state): boolean {
  return GROUP_IDS.every((gid) => cur.hues[gid] === null)
}

export function effectiveGroupHue(groupId: GroupId, cur: SubjectPaletteState = state): HueStep {
  return cur.hues[groupId] ?? DEFAULT_GROUP_HUES[groupId]
}

export function getSubjectPalette(): SubjectPaletteState {
  return state
}

const subscribe = (cb: () => void) => {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export function useSubjectPalette(): SubjectPaletteState {
  return useSyncExternalStore(subscribe, getSubjectPalette, getSubjectPalette)
}
