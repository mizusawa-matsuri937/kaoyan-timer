import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildDaily, HOUR } from '../domain/aggregate'
import {
  DEFAULT_GROUP_HEX as DOMAIN_DEFAULT_GROUP_HEX,
  DEFAULT_SUBJECT_HEX as DOMAIN_DEFAULT_SUBJECT_HEX,
  GROUPS,
  SUBJECTS,
} from '../domain/subjects'
import type { Session } from '../domain/types'
import { formatKaoyanStudySummary } from '../pages/SettingsPage'
import {
  DEFAULT_GROUP_HEX,
  DEFAULT_SUBJECT_HEX,
  effectiveGroupHue,
  HUE_STEP_HEX,
  HUE_STEPS,
  initSubjectPalette,
  isDefaultSubjectPalette,
  oklchToHex,
  PALETTE_STORAGE_KEY,
  resetSubjectPalette,
  resolvePaletteColors,
  setGroupHue,
  snapHueStep,
} from '../subjectPalette'
import {
  CopySummaryButton,
  ImportTrayButton,
  SaveSyncButton,
  SignalReturnCloud,
} from './ActionFeedback'
import {
  COIN_TOSS_DURATION_MS,
  coinRestAngle,
  FlipCoinButton,
  HueOrbitCard,
  sampleCoinToss,
  SkinPicker,
} from './SkinPicker'
import { Toggle } from './ui'

describe('OKLCH 12色均匀科目调色盘 (subjectPalette)', () => {
  const store = new Map<string, string>()
  const cssVars = new Map<string, string>()
  const origLocalStorage = (globalThis as Record<string, unknown>).localStorage
  const origDocument = (globalThis as Record<string, unknown>).document

  beforeEach(() => {
    store.clear()
    cssVars.clear()
    ;(globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v)
      },
      removeItem: (k: string) => {
        store.delete(k)
      },
    }
    ;(globalThis as Record<string, unknown>).document = {
      documentElement: {
        style: {
          setProperty: (k: string, v: string) => {
            cssVars.set(k, v)
          },
          getPropertyValue: (k: string) => cssVars.get(k) ?? '',
        },
      },
    }
    resetSubjectPalette()
  })

  afterEach(() => {
    resetSubjectPalette()
    if (origLocalStorage === undefined) delete (globalThis as Record<string, unknown>).localStorage
    else (globalThis as Record<string, unknown>).localStorage = origLocalStorage
    if (origDocument === undefined) delete (globalThis as Record<string, unknown>).document
    else (globalThis as Record<string, unknown>).document = origDocument
  })

  it('oklchToHex 输出全 12 档合法互异的 #rrggbb 十六进制字符串，snapHueStep 正确环绕吸附', () => {
    const seen = new Set<string>()
    for (const step of HUE_STEPS) {
      const hex = oklchToHex(0.68, 0.16, step)
      expect(hex).toMatch(/^#[0-9a-f]{6}$/)
      expect(HUE_STEP_HEX[step]).toBe(hex)
      seen.add(hex)
    }
    expect(seen.size).toBe(12)

    expect(snapHueStep(-30)).toBe(330)
    expect(snapHueStep(360)).toBe(0)
    expect(snapHueStep(284)).toBe(270)
    expect(snapHueStep(286)).toBe(300)
  })

  it('GROUPS 与 SUBJECTS 全部绑定 --grp-* / --sub-* CSS 变量并携带出厂 HEX 兜底', () => {
    expect(DEFAULT_GROUP_HEX).toBe(DOMAIN_DEFAULT_GROUP_HEX)
    expect(DEFAULT_SUBJECT_HEX).toBe(DOMAIN_DEFAULT_SUBJECT_HEX)
    for (const g of GROUPS) {
      expect(DEFAULT_GROUP_HEX[g.id]).toMatch(/^#[0-9a-f]{6}$/)
      expect(g.color).toBe(`var(--grp-${g.id}, ${DEFAULT_GROUP_HEX[g.id]})`)
    }
    for (const s of SUBJECTS) {
      expect(DEFAULT_SUBJECT_HEX[s.id]).toMatch(/^#[0-9a-f]{6}$/)
      expect(s.color).toBe(`var(--sub-${s.id}, ${DEFAULT_SUBJECT_HEX[s.id]})`)
    }
  })

  it('支持持久化定制大类色相、自动派生子科目和谐色，并可一键恢复出厂默认色', () => {
    initSubjectPalette()
    expect(isDefaultSubjectPalette()).toBe(true)
    expect(cssVars.get('--grp-cs408')).toBe('#6366f1')
    expect(cssVars.get('--sub-ds')).toBe('#6366f1')

    setGroupHue('cs408', 150)
    expect(isDefaultSubjectPalette()).toBe(false)
    expect(effectiveGroupHue('cs408')).toBe(150)
    expect(store.get(PALETTE_STORAGE_KEY)).toContain('"cs408":150')

    const resolved = resolvePaletteColors()
    expect(resolved.groups.cs408).toBe(HUE_STEP_HEX[150])
    expect(resolved.groups.math).toBe(DEFAULT_GROUP_HEX.math) // 未改动的组保持原样

    // cs408 下 5 个子科目（含模考）均生成合法且互不撞色的和谐 HEX，并同步写入根元素 CSS 变量
    const cs408SubHexes = ['ds', 'co', 'os', 'cn', 'mock-408'].map((id) => resolved.subjects[id])
    for (const h of cs408SubHexes) {
      expect(h).toMatch(/^#[0-9a-f]{6}$/)
    }
    expect(new Set(cs408SubHexes).size).toBe(5)
    expect(cssVars.get('--grp-cs408')).toBe(resolved.groups.cs408)
    expect(cssVars.get('--sub-co')).toBe(resolved.subjects.co)

    // 模拟刷新后从 localStorage 恢复
    initSubjectPalette()
    expect(effectiveGroupHue('cs408')).toBe(150)

    resetSubjectPalette()
    expect(isDefaultSubjectPalette()).toBe(true)
    expect(store.has(PALETTE_STORAGE_KEY)).toBe(false)
    expect(cssVars.get('--grp-cs408')).toBe('#6366f1')
    expect(cssVars.get('--sub-co')).toBe('#8b5cf6')
  })
})

describe('#10 设置页 UI Moments 组件契约（无拉绳灯）', () => {
  it('SkinPicker 渲染弹性飞框 .plan-ring、三皮肤动态预览与日月抛币，且绝不包含拉绳灯', () => {
    const htmlPaper = renderToStaticMarkup(createElement(SkinPicker, { skin: 'paper' }))
    expect(htmlPaper).toContain('plan-ring')
    expect(htmlPaper).toContain('--plan-index:2')
    expect(htmlPaper).toContain('skin-preview-cursor')
    expect(htmlPaper).toContain('flip-coin')
    expect(htmlPaper).not.toContain('pull-cord')
    expect(htmlPaper).not.toContain('lamp')

    const htmlTerm = renderToStaticMarkup(createElement(SkinPicker, { skin: 'terminal' }))
    expect(htmlTerm).toContain('--plan-index:0')
    expect(htmlTerm).toContain('flip-coin-tui')
    expect(htmlTerm).not.toContain('pull-cord')
    expect(htmlTerm).not.toContain('lamp')
  })

  it('FlipCoinButton 在纸感/新粗野下渲染双面 3D 硬币与阴影，终端皮肤渲染 0px 字符块', () => {
    const sunHtml = renderToStaticMarkup(createElement(FlipCoinButton, { mode: 'light', skin: 'brutal' }))
    expect(sunHtml).toContain('data-side="sun"')
    expect(sunHtml).toContain('rotateY(0deg)')
    expect(sunHtml).toContain('flip-coin-sun')
    expect(sunHtml).toContain('flip-coin-moon')
    expect(sunHtml).toContain('flip-coin-shadow')

    const moonHtml = renderToStaticMarkup(createElement(FlipCoinButton, { mode: 'dark', skin: 'paper' }))
    expect(moonHtml).toContain('data-side="moon"')
    expect(moonHtml).toContain('rotateY(180deg)')

    const tuiSun = renderToStaticMarkup(createElement(FlipCoinButton, { mode: 'light', skin: 'terminal' }))
    expect(tuiSun).toContain('[ ☀ ]')
    expect(tuiSun).not.toContain('flip-coin-face')

    const tuiMoon = renderToStaticMarkup(createElement(FlipCoinButton, { mode: 'dark', skin: 'terminal' }))
    expect(tuiMoon).toContain('[ ☾ ]')
  })

  it('sampleCoinToss 满足真实重力抛物线、单调 540° 旋转、落地阻尼微弹、高度锁定投影与模 360° 零跳变归位', () => {
    expect(COIN_TOSS_DURATION_MS).toBe(540)

    // 起点 (t=0) 与最高点 (t=0.42 => u=0.5) 与一触地 (t=0.84 => u=1)
    const s0 = sampleCoinToss(0, 0)
    expect(s0.y).toBe(0)
    expect(s0.deg).toBe(0)
    expect(s0.tiltX).toBe(0)
    expect(s0.scale).toBe(1)
    expect(s0.shadowScale).toBe(1)
    expect(s0.shadowOpacity).toBeCloseTo(0.88, 6)

    const apex = sampleCoinToss(0.42, 0)
    expect(apex.y).toBeCloseTo(-42, 6)
    expect(apex.tiltX).toBeCloseTo(10, 6)
    expect(apex.scale).toBeCloseTo(1.08, 6)
    expect(apex.shadowScale).toBeCloseTo(0.48, 6)
    expect(apex.shadowOpacity).toBeCloseTo(0.32, 6)

    // 抛物线对称性：u=0.25 与 u=0.75 同高且向下恒定重力加速 (d²y/dt² > 0)
    const rise = sampleCoinToss(0.21, 0)
    const fall = sampleCoinToss(0.63, 0)
    expect(rise.y).toBeCloseTo(-31.5, 6)
    expect(fall.y).toBeCloseTo(rise.y, 6)
    expect(rise.y + fall.y - 2 * apex.y).toBeGreaterThan(0)

    const land = sampleCoinToss(0.84, 0)
    expect(land.y).toBe(0)
    expect(land.tiltX).toBe(0)
    expect(land.scale).toBe(1)
    expect(land.shadowScale).toBe(1)
    expect(land.shadowOpacity).toBeCloseTo(0.88, 6)

    // 落地阻尼微弹峰值 (t=0.92 => b=0.5) 且投影实时联动
    const bounce = sampleCoinToss(0.92, 0)
    expect(bounce.y).toBeCloseTo(-4.5, 6)
    expect(bounce.deg).toBe(540)
    expect(bounce.shadowScale).toBeLessThan(1)
    expect(bounce.shadowOpacity).toBeLessThan(0.88)

    // 终点 (t=1) 归零并精准完成 540° 翻转（白天→夜晚 0°→540°≡180°，夜晚→白天 180°→720°≡0°）
    expect(coinRestAngle(false)).toBe(0)
    expect(coinRestAngle(true)).toBe(180)

    const endSunToMoon = sampleCoinToss(1, coinRestAngle(false))
    expect(endSunToMoon.y).toBe(0)
    expect(endSunToMoon.deg).toBe(540)
    expect(endSunToMoon.deg % 360).toBe(coinRestAngle(true))

    const startMoonToSun = sampleCoinToss(0, 180)
    expect(startMoonToSun.y).toBe(0)
    expect(startMoonToSun.deg).toBe(180)

    const endMoonToSun = sampleCoinToss(1, 180)
    expect(endMoonToSun.y).toBe(0)
    expect(endMoonToSun.deg).toBe(720)
    expect(endMoonToSun.deg % 360).toBe(0)
    expect(endMoonToSun.deg % 360).toBe(coinRestAngle(false))

    // 100 帧采样校验：白天→夜晚与夜晚→白天旋转角均严格单调不回退、投影始终与高度 y 精确对应
    for (const startDeg of [0, 180]) {
      let prevDeg = -Infinity
      for (let i = 0; i <= 100; i++) {
        const s = sampleCoinToss(i / 100, startDeg)
        expect(s.deg).toBeGreaterThanOrEqual(prevDeg)
        prevDeg = s.deg
        const expectedLift = Math.min(1, -s.y / 42)
        expect(s.shadowScale).toBeCloseTo(1 - expectedLift * 0.52, 6)
        expect(s.shadowOpacity).toBeCloseTo(0.88 - expectedLift * 0.56, 6)
      }
    }
  })

  it('3D 日月硬币 CSS 与同步归位回归契约：禁止 .flip-coin 声明 transform 过渡且双面子层严格隐藏背面', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/components/SettingsMoments.css'), 'utf8')
    const coinRuleMatch = css.match(/^\.flip-coin\s*\{([^}]*)\}/m)
    expect(coinRuleMatch).not.toBeNull()
    const coinRuleBody = coinRuleMatch![1]
    // 禁止对 transform 声明 CSS transition，防止 View Transition 新快照停在旧暗面
    expect(coinRuleBody).not.toMatch(/transition[^;]*transform/i)
    expect(coinRuleBody).not.toMatch(/\btransition\s*:/i)

    const faceAfterMatch = css.match(/^\.flip-coin-face::after\s*\{([^}]*)\}/m)
    expect(faceAfterMatch).not.toBeNull()
    expect(faceAfterMatch![1]).toContain('backface-visibility: hidden')
    expect(faceAfterMatch![1]).toContain('-webkit-backface-visibility: hidden')

    const faceSvgMatch = css.match(/^\.flip-coin-face\s+svg\s*\{([^}]*)\}/m)
    expect(faceSvgMatch).not.toBeNull()
    expect(faceSvgMatch![1]).toContain('backface-visibility: hidden')
    expect(faceSvgMatch![1]).toContain('-webkit-backface-visibility: hidden')

    const skinPickerSrc = readFileSync(resolve(process.cwd(), 'src/components/SkinPicker.tsx'), 'utf8')
    expect(skinPickerSrc).not.toContain('cleanupRafRef')
    expect(skinPickerSrc).toContain('void coin.offsetWidth')
  })

  it('Toggle 升级为 Ink Switch（墨滴填充 + 3 滴飞溅 + 拇指），终端皮肤保留 [ ON* ] / [ OFF ]', () => {
    const inkOn = renderToStaticMarkup(
      createElement(Toggle, { on: true, onChange: () => {}, label: '计时时屏幕常亮', skin: 'paper' }),
    )
    expect(inkOn).toContain('ink-switch')
    expect(inkOn).toContain('ink-fill')
    expect(inkOn).toContain('ink-splash')
    expect(inkOn).toContain('ink-knob')
    expect(inkOn).toContain('aria-checked="true"')

    const tuiOff = renderToStaticMarkup(
      createElement(Toggle, { on: false, onChange: () => {}, label: '计时时屏幕常亮', skin: 'terminal' }),
    )
    expect(tuiOff).toContain('toggle-tui')
    expect(tuiOff).toContain('[ OFF ]')
    expect(tuiOff).not.toContain('ink-switch')
  })

  it('HueOrbitCard 在纸感/新粗野下渲染 12 点色相环 slider，在终端下渲染离散 TUI 步进矩阵', () => {
    const paperWheel = renderToStaticMarkup(createElement(HueOrbitCard, { skin: 'paper' }))
    expect(paperWheel).toContain('hue-orbit')
    expect(paperWheel).toContain('role="slider"')
    expect(paperWheel).toContain('恢复默认色')
    expect(paperWheel).toContain('数据结构')

    const tuiWheel = renderToStaticMarkup(createElement(HueOrbitCard, { skin: 'terminal' }))
    expect(tuiWheel).toContain('hue-tui-panel')
    expect(tuiWheel).toContain('[-30°]')
    expect(tuiWheel).toContain('[+30°]')
    expect(tuiWheel).not.toContain('hue-orbit-core')
  })

  it('SignalReturnCloud、SaveSyncButton、ImportTrayButton、CopySummaryButton 完整渲染', () => {
    const syncingCloud = renderToStaticMarkup(
      createElement(SignalReturnCloud, { status: 'syncing', statusText: '同步中…' }),
    )
    expect(syncingCloud).toContain('signal-return')
    expect(syncingCloud).toContain('sr-dot')
    expect(syncingCloud).toContain('同步中…')

    const okCloud = renderToStaticMarkup(createElement(SignalReturnCloud, { status: 'ok', statusText: '已备份' }))
    expect(okCloud).toContain('已备份')
    expect(okCloud).not.toContain('signal-return')

    const saveBtn = renderToStaticMarkup(
      createElement(SaveSyncButton, { label: '保存并同步', syncStatus: 'idle', onClick: () => {} }),
    )
    expect(saveBtn).toContain('保存并同步')
    expect(saveBtn).toContain('已保存同步')

    const importBtn = renderToStaticMarkup(
      createElement(ImportTrayButton, { onImportFile: async () => 18 }),
    )
    expect(importBtn).toContain('导入备份')
    expect(importBtn).toContain('import-tray-badge')

    const copyBtn = renderToStaticMarkup(
      createElement(CopySummaryButton, { getSummaryText: () => '战报' }),
    )
    expect(copyBtn).toContain('复制今日学习战报')
    expect(copyBtn).toContain('copy-morph-clip')
    expect(copyBtn).toContain('copy-morph-check')
  })

  it('formatKaoyanStudySummary 准确汇总累计学时、连续打卡、今日科目与初试倒计时', () => {
    const mkSession = (id: string, subjectId: string, startIso: string, durMs: number): Session => {
      const start = new Date(startIso).getTime()
      return {
        id,
        subjectId,
        segments: [{ start, end: start + durMs }],
        startAt: start,
        source: 'timer',
        createdAt: start,
        updatedAt: start,
        deleted: false,
      }
    }
    const daily = buildDaily([
      mkSession('s1', 'ds', '2026-12-01T09:00:00', 3 * HOUR),
      mkSession('s2', 'ds', '2026-12-02T09:00:00', 2 * HOUR),
      mkSession('s3', 'calc', '2026-12-02T14:00:00', 1.5 * HOUR),
    ])
    const summary = formatKaoyanStudySummary(daily, '2026-12-02', '2026-12-20')
    expect(summary).toContain('累计学习 6.5h')
    expect(summary).toContain('连续打卡 2 天')
    expect(summary).toContain('今日已学 3h 30m')
    expect(summary).toContain('数据结构 2h')
    expect(summary).toContain('距初试 18 天')
  })
})
