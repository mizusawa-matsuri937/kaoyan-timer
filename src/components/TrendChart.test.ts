import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HOUR, type TrendPoint } from '../domain/aggregate'
import { setSkin, type SkinId } from '../skin'
import {
  DAILY_TARGET_STORAGE_KEY,
  DEFAULT_DAILY_TARGET_HOURS,
  MAX_TREND_SLOTS,
  ShareDonut,
  TrendChart,
  buildBarsTargetVector,
  clampBrushRange,
  clampDailyTarget,
  computeChartMetrics,
  formatBucketLabel,
  formatTargetHandleLabel,
  getDailyTargetHours,
  getPeriodTargetHours,
  getUnitTargetScale,
  normalizeTrendRows,
  projectMomentumColumn,
  reloadDailyTargetHours,
  rubberBand,
  setDailyTargetHours,
  summarizeBrushRange,
} from './Charts'

function makePoint(
  key: string,
  label: string,
  hours: { cs408?: number; math?: number; english?: number; politics?: number } = {},
): TrendPoint {
  const cs408 = (hours.cs408 ?? 0) * HOUR
  const math = (hours.math ?? 0) * HOUR
  const english = (hours.english ?? 0) * HOUR
  const politics = (hours.politics ?? 0) * HOUR
  return {
    key,
    label,
    total: cs408 + math + english + politics,
    cs408,
    math,
    english,
    politics,
  }
}

describe('TrendChart #06 目标基准线换算、持久化与阻尼', () => {
  const origStorage = globalThis.localStorage

  beforeEach(() => {
    const store = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, String(v))
        },
        removeItem: (k: string) => {
          store.delete(k)
        },
        clear: () => store.clear(),
      },
    })
    setDailyTargetHours(DEFAULT_DAILY_TARGET_HOURS)
  })

  afterEach(() => {
    setDailyTargetHours(DEFAULT_DAILY_TARGET_HOURS)
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: origStorage,
    })
  })

  it('按 0.5h 步长将每日目标安全钳制在 1.0h–14.0h 区间', () => {
    expect(clampDailyTarget(0.2)).toBe(1.0)
    expect(clampDailyTarget(-5)).toBe(1.0)
    expect(clampDailyTarget(6.24)).toBe(6.0)
    expect(clampDailyTarget(6.26)).toBe(6.5)
    expect(clampDailyTarget(14.8)).toBe(14.0)
    expect(clampDailyTarget(Number.NaN)).toBe(DEFAULT_DAILY_TARGET_HOURS)
    expect(clampDailyTarget(Number.POSITIVE_INFINITY)).toBe(DEFAULT_DAILY_TARGET_HOURS)
  })

  it('按日 / 周 / 月智能缩放周期目标时长与手柄文案', () => {
    expect(getUnitTargetScale('day')).toBe(1)
    expect(getUnitTargetScale('week')).toBe(7)
    expect(getUnitTargetScale('month')).toBe(30)

    expect(getPeriodTargetHours(6.0, 'day')).toBe(6.0)
    expect(getPeriodTargetHours(6.0, 'week')).toBe(42)
    expect(getPeriodTargetHours(6.0, 'month')).toBe(180)
    expect(getPeriodTargetHours(6.5, 'week')).toBe(45.5)

    expect(formatTargetHandleLabel(6.0, 'day')).toBe('目标 6.0h')
    expect(formatTargetHandleLabel(6.0, 'week')).toBe('周目标 42h')
    expect(formatTargetHandleLabel(6.5, 'week')).toBe('周目标 45.5h')
    expect(formatTargetHandleLabel(6.0, 'month')).toBe('月目标 180h')
  })

  it('将每日目标持久化至 localStorage(kaoyan.dailyTargetHours.v1) 并兜底异常值', () => {
    expect(setDailyTargetHours(7.6)).toBe(7.5)
    expect(getDailyTargetHours()).toBe(7.5)
    expect(globalThis.localStorage.getItem(DAILY_TARGET_STORAGE_KEY)).toBe('7.5')

    globalThis.localStorage.setItem(DAILY_TARGET_STORAGE_KEY, '99')
    expect(reloadDailyTargetHours()).toBe(14.0)

    globalThis.localStorage.setItem(DAILY_TARGET_STORAGE_KEY, 'corrupt')
    expect(reloadDailyTargetHours()).toBe(6.0)
  })

  it('rubberBand 在区间内恒等、越界时渐近阻尼且不超过极限余量', () => {
    expect(rubberBand(6.0, 1.0, 14.0, 0.85)).toBe(6.0)
    expect(rubberBand(1.0, 1.0, 14.0, 0.85)).toBe(1.0)
    expect(rubberBand(14.0, 1.0, 14.0, 0.85)).toBe(14.0)

    const overHigh = rubberBand(20.0, 1.0, 14.0, 0.85)
    expect(overHigh).toBeGreaterThan(14.0)
    expect(overHigh).toBeLessThan(14.0 + 0.85)

    const overLow = rubberBand(-4.0, 1.0, 14.0, 0.85)
    expect(overLow).toBeLessThan(1.0)
    expect(overLow).toBeGreaterThan(1.0 - 0.85)
  })
})

describe('TrendChart #06 动量滑擦投射与区间框选数学', () => {
  it('按近 100ms 速度投射目标柱并在两端与取消态下安全钳制', () => {
    // plotWidth=280, count=14 -> 1 列 = 20px; vx=+800px/s -> vxCols=40 -> +40*0.07 = +2.8 列
    expect(projectMomentumColumn(5, 800, 280, 14, true)).toBe(8)
    // 向左快甩钳制到 0
    expect(projectMomentumColumn(2, -2400, 280, 14, true)).toBe(0)
    // 向右快甩在 14 柱与 12 柱下分别钳制到 13 与 11
    expect(projectMomentumColumn(11, 3000, 280, 14, true)).toBe(13)
    expect(projectMomentumColumn(10, 3000, 240, 12, true)).toBe(11)
    // pointercancel (released=false) 不附加惯性位移
    expect(projectMomentumColumn(4.2, 2000, 280, 14, false)).toBe(4)
    // 零宽度或零柱安全兜底
    expect(projectMomentumColumn(3, 900, 0, 14, true)).toBe(3)
    expect(projectMomentumColumn(3, 900, 280, 0, true)).toBe(0)
  })

  it('在反向拖拽与 14 柱切 12 柱时安全规整框选区间索引', () => {
    expect(clampBrushRange([9, 3], 14)).toEqual([3, 9])
    expect(clampBrushRange([10, 13], 12)).toEqual([10, 11])
    expect(clampBrushRange([13, 13], 12)).toEqual([11, 11])
    expect(clampBrushRange(null, 14)).toBeNull()
    expect(clampBrushRange([1, 4], 0)).toBeNull()
  })

  it('精准计算框选区间的累计时长、均值、达标柱数、四科小计与桶标签', () => {
    const pts: TrendPoint[] = [
      makePoint('2026-11-28', '11/28', { cs408: 2.0, math: 1.5, english: 1.0, politics: 0.5 }), // 5.0h (<6h)
      makePoint('2026-11-29', '11/29', { cs408: 3.5, math: 2.5, english: 1.2, politics: 0.8 }), // 8.0h (>=6h)
      makePoint('2026-11-30', '11/30', { cs408: 2.5, math: 2.0, english: 1.0, politics: 0.5 }), // 6.0h (>=6h)
      makePoint('2026-12-01', '12/1', { cs408: 1.0, math: 1.0, english: 0.5, politics: 0.0 }), // 2.5h (<6h)
    ]
    const rows = normalizeTrendRows(pts, 'day')
    expect(rows[3].bucketLabel).toBe('12/01')
    expect(rows[3].topGroup).toBe('english')

    const summary = summarizeBrushRange(rows, [3, 1], 6.0, 'day')
    expect(summary.startIdx).toBe(1)
    expect(summary.endIdx).toBe(3)
    expect(summary.count).toBe(3)
    expect(summary.totalHours).toBeCloseTo(16.5, 5)
    expect(summary.meanHours).toBeCloseTo(5.5, 5)
    expect(summary.metCount).toBe(2)
    expect(summary.byGroup.cs408).toBeCloseTo(7.0, 5)
    expect(summary.byGroup.math).toBeCloseTo(5.5, 5)
    expect(summary.byGroup.english).toBeCloseTo(2.7, 5)
    expect(summary.byGroup.politics).toBeCloseTo(1.3, 5)
    expect(summary.startLabel).toBe('11/29')
    expect(summary.endLabel).toBe('12/01')
    expect(summary.unitLabel).toBe('天')

    expect(formatBucketLabel({ key: '2026-11-30', label: '11/30' }, 'week')).toBe('11/30周')
    expect(formatBucketLabel({ key: '2026-12-01', label: '12月' }, 'month')).toBe('12月')
  })
})

describe('TrendChart #06 零数据安全与常驻 14 柱槽 SSR 契约', () => {
  it('空记录与全 0h 历史下不产生 NaN / Infinity，且隐藏峰值皇冠', () => {
    const zeroPts = Array.from({ length: 14 }, (_, i) =>
      makePoint(`2026-11-${String(i + 10).padStart(2, '0')}`, `11/${i + 10}`),
    )
    const zeroRows = normalizeTrendRows(zeroPts, 'day')
    const zeroMetrics = computeChartMetrics(zeroRows, 6.0, 'day')
    expect(zeroMetrics.peakSum).toBe(0)
    expect(zeroMetrics.peakIdx).toBe(-1)
    expect(zeroMetrics.avgHours).toBe(0)
    expect(zeroMetrics.maxY).toBeGreaterThanOrEqual(12)

    const vec = buildBarsTargetVector(zeroRows, zeroMetrics.maxY, zeroMetrics.avgPct)
    expect(vec).toHaveLength(MAX_TREND_SLOTS * 4 + 1)
    expect(vec.every((n) => Number.isFinite(n))).toBe(true)

    const zeroHtml = renderToStaticMarkup(createElement(TrendChart, { data: zeroPts, unitKey: 'day' }))
    expect(zeroHtml).not.toContain('NaN')
    expect(zeroHtml).not.toContain('Infinity')
    expect(zeroHtml).toContain('暂无学习记录')
    expect(zeroHtml).not.toContain('PEAK')
    expect(zeroHtml).not.toContain('峰值')

    const emptyHtml = renderToStaticMarkup(createElement(TrendChart, { data: [], unitKey: 'day' }))
    expect(emptyHtml).not.toContain('NaN')
    expect(emptyHtml).toContain('暂无学习记录')
  })

  it('在 14 天与 12 周/按月间保持 14 个常驻 DOM 柱槽并正确折叠多余槽位', () => {
    const day14 = Array.from({ length: 14 }, (_, i) =>
      makePoint(`2026-11-${String(i + 15).padStart(2, '0')}`, `11/${i + 15}`, {
        cs408: i === 10 ? 4.2 : 2.0,
        math: 2.0,
        english: 1.2,
        politics: 0.8,
      }),
    )
    const dayHtml = renderToStaticMarkup(createElement(TrendChart, { data: day14, unitKey: 'day' }))
    expect([...dayHtml.matchAll(/class="tc-col"/g)]).toHaveLength(14)
    expect([...dayHtml.matchAll(/class="tc-col"[^>]*data-unused="true"/g)]).toHaveLength(0)
    expect(dayHtml).toContain('滑擦巡检')
    expect(dayHtml).toContain('区间框选')
    expect(dayHtml).toContain('目标 6.0h')
    expect(dayHtml).toContain('日均')
    expect(dayHtml).toContain('color-mix(in srgb,')
    expect(dayHtml).not.toMatch(/[👑🎯📐↕★]/u)

    const week12 = Array.from({ length: 12 }, (_, i) =>
      makePoint(`2026-10-${String(i + 1).padStart(2, '0')}`, `10/${i + 1}`, {
        cs408: 16,
        math: 14,
        english: 8,
        politics: 5,
      }),
    )
    const weekHtml = renderToStaticMarkup(createElement(TrendChart, { data: week12, unitKey: 'week' }))
    expect([...weekHtml.matchAll(/class="tc-col"/g)]).toHaveLength(14)
    expect([...weekHtml.matchAll(/class="tc-col"[^>]*data-unused="true"/g)]).toHaveLength(2)
    expect(weekHtml).toContain('周目标 42h')
    expect(weekHtml).toContain('周均')
    expect(weekHtml).not.toMatch(/[👑🎯📐↕★]/u)

    const monthHtml = renderToStaticMarkup(createElement(TrendChart, { data: week12, unitKey: 'month' }))
    expect(monthHtml).toContain('月目标 180h')
    expect(monthHtml).toContain('月均')
    expect(monthHtml).not.toMatch(/[👑🎯📐↕★]/u)
  })

  it('在 paper / brutal / terminal 三套皮肤下全部采用单色内联 SVG 图标且零彩色 Emoji', () => {
    const origDocument = globalThis.document
    const origWindow = globalThis.window
    const origGetComputedStyle = globalThis.getComputedStyle

    const fakeRoot = {
      dataset: {} as Record<string, string>,
      style: { setProperty: () => {}, removeProperty: () => {} },
    }
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        documentElement: fakeRoot,
        querySelectorAll: () => [],
      },
    })
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        matchMedia: () => ({ matches: false }),
        innerWidth: 1280,
        innerHeight: 800,
      },
    })
    Object.defineProperty(globalThis, 'getComputedStyle', {
      configurable: true,
      value: () => ({ getPropertyValue: () => 'none' }),
    })

    const sample = Array.from({ length: 14 }, (_, i) =>
      makePoint(`2026-11-${String(i + 15).padStart(2, '0')}`, `11/${i + 15}`, {
        cs408: i === 13 ? 4.5 : 2.0,
        math: 2.0,
        english: 1.2,
        politics: 0.8,
      }),
    )

    try {
      for (const skin of ['paper', 'brutal', 'terminal'] as SkinId[]) {
        setSkin(skin)
        const html = renderToStaticMarkup(createElement(TrendChart, { data: sample, unitKey: 'day' }))

        // 严格零彩色 Emoji 及原始符号（👑 🎯 📐 ↕ ★）
        expect(html).not.toContain('👑')
        expect(html).not.toContain('🎯')
        expect(html).not.toContain('📐')
        expect(html).not.toContain('↕')
        expect(html).not.toContain('★')

        // 模式切换胶囊：13×13 单色内联 SVG
        expect(html).toMatch(/class="tc-mode-btn"[^>]*><svg[^>]*width="13"[^>]*height="13"[^>]*stroke="currentColor"[^>]*stroke-width="1\.75"/)
        expect(html).toContain('<span>滑擦巡检</span>')
        expect(html).toContain('<span>区间框选</span>')

        // 目标把手：前置 12×12 目标图标 + 纯净文案 + 后置 11×11 上下拖拽指示
        expect(html).toMatch(
          /class="tc-goal-handle"[^>]*><svg[^>]*width="12"[^>]*height="12"[\s\S]*?<span>目标 6\.0h<\/span><svg[^>]*width="11"[^>]*height="11"[^>]*class="tc-goal-grip"/,
        )

        // 超目标状态（第 14 列 8.5h >= 6.0h）：11×11 星标 SVG + 无 ★ 文案
        expect(html).toMatch(
          /class="tc-ro-delta"[^>]*data-met="true"><svg[^>]*width="11"[^>]*height="11"[\s\S]*?<span>超目标 \+2\.5h<\/span>/,
        )

        // 峰值徽章：terminal 保持 ▲ PEAK，paper / brutal 使用 12×12 线性皇冠 SVG + 峰值
        if (skin === 'terminal') {
          expect(html).toContain('▲ PEAK 8.5h')
          expect(html).not.toContain('峰值 8.5h')
        } else {
          expect(html).toMatch(
            /class="tc-peak-crown"[^>]*><svg[^>]*width="12"[^>]*height="12"[\s\S]*?<span>峰值 8\.5h<\/span>/,
          )
        }
      }
    } finally {
      setSkin('terminal')
      Object.defineProperty(globalThis, 'document', { configurable: true, value: origDocument })
      Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow })
      Object.defineProperty(globalThis, 'getComputedStyle', {
        configurable: true,
        value: origGetComputedStyle,
      })
    }
  })

  it('保留 ShareDonut 正常渲染与里程表联动', () => {
    const donutHtml = renderToStaticMarkup(
      createElement(ShareDonut, {
        data: [
          { name: '408', value: 3 * HOUR, color: '#6366f1' },
          { name: '数学', value: 2 * HOUR, color: '#f59e0b' },
        ],
      }),
    )
    expect(donutHtml).toContain('合计')
    expect(donutHtml).toContain('5h')
  })

  it('ShareDonut 在数据全为 0 时正常渲染空态占位环', () => {
    const emptyHtml = renderToStaticMarkup(
      createElement(ShareDonut, {
        data: [
          { name: '408', value: 0, color: '#6366f1' },
          { name: '数学', value: 0, color: '#f59e0b' },
        ],
      }),
    )
    expect(emptyHtml).toContain('合计')
    expect(emptyHtml).toContain('0m')
  })
})
