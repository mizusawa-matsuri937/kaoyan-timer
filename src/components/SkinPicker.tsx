import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react'
import { GROUPS, subjectsOf, type GroupId } from '../domain/subjects'
import { MODES, setMode, setSkin, SKINS, useMode, useSkin, type ModeId, type SkinId } from '../skin'
import {
  effectiveGroupHue,
  HUE_STEP_HEX,
  HUE_STEPS,
  isDefaultSubjectPalette,
  resetSubjectPalette,
  resolvePaletteColors,
  setGroupHue,
  snapHueStep,
  useSubjectPalette,
} from '../subjectPalette'
import './SettingsMoments.css'
import { Bar, clickOrigin, Segmented, tint } from './ui'

function safeVibrate(ms = 8) {
  if (typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive) {
    navigator.vibrate?.(ms)
  }
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/** 实时解析当前实际生效的是否为深色（兼容 system 跟随系统深浅色动态切换与 SSR） */
function useEffectiveDark(mode: ModeId): boolean {
  const [sysDark, setSysDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    if (typeof document !== 'undefined' && document.documentElement?.dataset.mode) {
      return document.documentElement.dataset.mode === 'dark'
    }
    return !!window.matchMedia?.('(prefers-color-scheme: dark)').matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const sync = () => setSysDark(mq.matches)
    sync()
    mq.addEventListener?.('change', sync)
    const onVis = () => {
      if (document.visibilityState === 'visible') sync()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      mq.removeEventListener?.('change', sync)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [])

  if (mode === 'dark') return true
  if (mode === 'light') return false
  return sysDark
}

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

export const COIN_TOSS_DURATION_MS = 540
const COIN_FLIGHT_FRAC = 0.84
const COIN_SPIN_FRAC = 0.86
const COIN_PEAK_LIFT_PX = 42
const COIN_BOUNCE_PX = 4.5

export interface CoinTossSample {
  /** 竖直位移（px，负值表示向上抛起） */
  y: number
  /** 连续 3D 翻转角（deg，从 startDeg 匀速缓出至 startDeg + 540） */
  deg: number
  /** 飞行弧线中的轻微前后俯仰角（deg） */
  tiltX: number
  /** 飞行弧线中的景深缩放倍率 */
  scale: number
  /** 严格锁定高度 y 的地面投影缩放 */
  shadowScale: number
  /** 严格锁定高度 y 的地面投影透明度 */
  shadowOpacity: number
}

/** 规范化静止面朝向：太阳（浅色）= 0°，月亮（深色）= 180° */
export function coinRestAngle(dark: boolean): number {
  return dark ? 180 : 0
}

/**
 * 60fps 物理抛币帧采样（归一化时间 t ∈ [0, 1]）：
 * - [0, 0.84]：真实重力抛物线 y = -42 * 4 * u * (1 - u)（快起、顶点零速滞空、加速下落）
 * - (0.84, 1]：触地阻尼微弹 y = -4.5 * sin(π * b)
 * - 连续单调 540° 缓出旋转 + 轻微俯仰/景深缩放 + 高度锁定的地面投影
 */
export function sampleCoinToss(rawT: number, startDeg: number): CoinTossSample {
  const t = Math.max(0, Math.min(1, rawT))
  const u = Math.min(1, t / COIN_FLIGHT_FRAC)

  let y: number
  if (t <= COIN_FLIGHT_FRAC) {
    y = -COIN_PEAK_LIFT_PX * 4 * u * (1 - u)
  } else if (t < 1) {
    const b = (t - COIN_FLIGHT_FRAC) / (1 - COIN_FLIGHT_FRAC)
    y = -COIN_BOUNCE_PX * Math.sin(Math.PI * b)
  } else {
    y = 0
  }
  if (Math.abs(y) < 1e-6) y = 0

  const spinT = Math.min(1, t / COIN_SPIN_FRAC)
  const spinEase = spinT >= 1 ? 1 : 1 - Math.pow(1 - spinT, 2.15)
  const deg = startDeg + 540 * spinEase

  const arc = u < 1 ? Math.sin(Math.PI * u) : 0
  const tiltX = 10 * arc
  const scale = 1 + 0.08 * arc

  const liftFrac = Math.min(1, Math.max(0, -y / COIN_PEAK_LIFT_PX))
  const shadowScale = 1 - liftFrac * 0.52
  const shadowOpacity = 0.88 - liftFrac * 0.56

  return { y, deg, tiltX, scale, shadowScale, shadowOpacity }
}

/**
 * #10 · 3D 日月抛币明暗控制（参考 UI Moments Flip Coin）：
 * 点击通过 60fps requestAnimationFrame 驱动双面日月硬币按真实重力抛物线抛起 42px、连续旋转 540° 并阻尼微弹落稳，
 * 地面投影逐帧严格锁定高度；落地归位瞬间无跳变触发整屏深浅色 View Transition（避免空中截屏冻结）；
 * 终端极客保持 0px 平直 `[ ☀ ]` ↔ `[ ☾ ]` 分步字符翻转，零 3D 透视。
 */
export function FlipCoinButton({
  mode: modeProp,
  skin: skinProp,
}: {
  mode?: ModeId
  skin?: SkinId
}) {
  const hookMode = useMode()
  const hookSkin = useSkin()
  const mode = modeProp ?? hookMode
  const skin = skinProp ?? hookSkin
  const currentlyDark = useEffectiveDark(mode)

  const coinRef = useRef<HTMLButtonElement>(null)
  const shadowRef = useRef<HTMLSpanElement>(null)
  const tuiRef = useRef<HTMLButtonElement>(null)
  const animatingRef = useRef(false)
  const restAngleRef = useRef<number>(coinRestAngle(currentlyDark))
  const rafIdRef = useRef<number | null>(null)

  // 仅用于 SSR 与首次挂载的静态内联 transform，避免 React 重渲染在抛币中途覆盖 DOM transform
  const [initialCoinStyle] = useState<CSSProperties>(() => ({
    transform: `rotateY(${coinRestAngle(currentlyDark)}deg)`,
  }))

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = null
      animatingRef.current = false
    }
  }, [])

  // 外部通过分段栏、切皮或系统明暗变化切换时同步静止角度；无 CSS transform 过渡，确保 View Transition 新快照瞬间锁住目标正反面
  useIsoLayoutEffect(() => {
    if (skin === 'terminal') {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = null
      }
      animatingRef.current = false
      restAngleRef.current = coinRestAngle(currentlyDark)
      return
    }

    if (animatingRef.current) return
    const coin = coinRef.current
    if (!coin) return
    const targetDeg = coinRestAngle(currentlyDark)
    restAngleRef.current = targetDeg
    coin.style.transform = `rotateY(${targetDeg}deg)`
  }, [currentlyDark, skin])

  const handleToss = (e: MouseEvent<HTMLButtonElement>) => {
    if (animatingRef.current) return
    const fallbackOrigin = clickOrigin(e)
    const nextDark = !currentlyDark
    const nextMode: ModeId = nextDark ? 'dark' : 'light'
    safeVibrate(10)

    if (skin === 'terminal') {
      const btn = tuiRef.current
      if (btn && !prefersReducedMotion()) {
        btn.removeAttribute('data-tossing')
        void btn.offsetWidth
        btn.setAttribute('data-tossing', '')
      }
      setMode(nextMode, fallbackOrigin)
      return
    }

    const coin = coinRef.current
    const shadow = shadowRef.current
    const endRestDeg = coinRestAngle(nextDark)

    if (!coin || typeof requestAnimationFrame !== 'function' || prefersReducedMotion()) {
      restAngleRef.current = endRestDeg
      if (coin) {
        coin.style.transform = `rotateY(${endRestDeg}deg)`
        void coin.offsetWidth
      }
      setMode(nextMode, fallbackOrigin)
      return
    }

    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = null
    }

    animatingRef.current = true
    const startDeg = coinRestAngle(currentlyDark)
    coin.setAttribute('data-tossing', '')

    const clickTime = typeof performance !== 'undefined' ? performance.now() : Date.now()
    let startTime: number | null = null

    const tick = (now: number) => {
      if (startTime === null) {
        // 贴合点击瞬间起抛（零首帧延迟），同时防止主线程抖动或时间戳回退
        const lead = Math.min(16, Math.max(0, now - clickTime))
        startTime = now - lead
      }

      const elapsed = Math.max(0, now - startTime)
      const t = Math.min(1, elapsed / COIN_TOSS_DURATION_MS)

      if (t < 1) {
        const s = sampleCoinToss(t, startDeg)
        coin.style.transform =
          `translateY(${s.y.toFixed(2)}px) ` +
          `scale(${s.scale.toFixed(4)}) ` +
          `rotateX(${s.tiltX.toFixed(2)}deg) ` +
          `rotateY(${s.deg.toFixed(2)}deg)`
        if (shadow) {
          shadow.style.transform = `scale(${s.shadowScale.toFixed(4)})`
          shadow.style.opacity = s.shadowOpacity.toFixed(3)
        }
        rafIdRef.current = requestAnimationFrame(tick)
        return
      }

      // 落地归位：startDeg + 540° 与 endRestDeg 在模 360° 下视觉完全一致，零跳变切换整屏主题
      rafIdRef.current = null
      restAngleRef.current = endRestDeg
      coin.style.transform = `rotateY(${endRestDeg}deg)`
      if (shadow) {
        shadow.style.transform = 'scale(1)'
        shadow.style.opacity = '0.88'
      }
      animatingRef.current = false
      coin.removeAttribute('data-tossing')

      // 强制同步提交归位角度后再读取落地中心并触发 View Transition，确保 OLD 快照 100% 锁定在目标静止面
      void coin.offsetWidth
      const rect = coin.getBoundingClientRect()
      const coinOrigin =
        rect.width > 0 || rect.height > 0
          ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
          : fallbackOrigin

      setMode(nextMode, coinOrigin)
    }

    rafIdRef.current = requestAnimationFrame(tick)
  }

  const label = currentlyDark ? '抛硬币切换为浅色模式（当前月亮面）' : '抛硬币切换为深色模式（当前太阳面）'

  if (skin === 'terminal') {
    return (
      <button
        ref={tuiRef}
        type="button"
        className="flip-coin-tui num"
        data-side={currentlyDark ? 'moon' : 'sun'}
        aria-label={label}
        title="切换深浅色"
        onAnimationEnd={(e) => e.currentTarget.removeAttribute('data-tossing')}
        onClick={handleToss}
      >
        {currentlyDark ? '[ ☾ ]' : '[ ☀ ]'}
      </button>
    )
  }

  return (
    <div className="flip-coin-dock">
      <span ref={shadowRef} className="flip-coin-shadow" aria-hidden />
      <button
        ref={coinRef}
        type="button"
        className="flip-coin"
        data-side={currentlyDark ? 'moon' : 'sun'}
        style={initialCoinStyle}
        aria-label={label}
        title="点击抛硬币切换深浅色"
        onClick={handleToss}
      >
        <span className="flip-coin-face flip-coin-sun" aria-hidden>
          <svg viewBox="0 0 20 20">
            <circle cx="10" cy="10" r="3.6" fill="currentColor" stroke="none" />
            <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4" />
          </svg>
        </span>
        <span className="flip-coin-face flip-coin-moon" aria-hidden>
          <svg viewBox="0 0 20 20">
            <path
              d="M14.8 12.6A5.8 5.8 0 0 1 7.4 5.2a5.8 5.8 0 1 0 7.4 7.4Z"
              fill="currentColor"
              stroke="currentColor"
              strokeWidth="1.2"
            />
          </svg>
        </span>
      </button>
    </div>
  )
}

/**
 * 外观设置：弹性飞框皮肤选择卡（Plan Picker） + 3D 翻叶明暗分段 + 3D 日月抛币。
 */
export function SkinPicker({ skin: skinProp }: { skin?: SkinId }) {
  const hookSkin = useSkin()
  const skin = skinProp ?? hookSkin
  const mode = useMode()
  const planIndex = Math.max(0, SKINS.findIndex((s) => s.id === skin))

  const ringRef = useRef<HTMLSpanElement>(null)
  const prevIdxRef = useRef(planIndex)

  useEffect(() => {
    if (prevIdxRef.current === planIndex) return
    prevIdxRef.current = planIndex
    const ring = ringRef.current
    if (!ring || prefersReducedMotion()) return
    ring.removeAttribute('data-move')
    void ring.offsetWidth
    ring.setAttribute('data-move', '')
  }, [planIndex])

  return (
    <>
      <div className="skin-plans" role="group" aria-label="选择外观皮肤">
        <span
          ref={ringRef}
          className="plan-ring"
          style={{ '--plan-index': planIndex } as CSSProperties}
          onAnimationEnd={(e) => e.currentTarget.removeAttribute('data-move')}
          aria-hidden
        />
        {SKINS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={(e) => {
              safeVibrate(8)
              setSkin(s.id, clickOrigin(e))
            }}
            aria-pressed={skin === s.id}
            className="skin-tile"
          >
            <span data-skin={s.id} className="skin-preview skin-preview-live" aria-hidden>
              <span className="skin-preview-clock">
                {s.id === 'terminal' && <span className="skin-preview-prompt">$</span>}
                <span>25:00</span>
                {s.id === 'terminal' && <i className="skin-preview-cursor" />}
              </span>
              <span className="skin-preview-bar">
                <b />
              </span>
            </span>
            <span className="px-0.5">
              <span className="block text-[13px] font-semibold">{s.name}</span>
              <span className="skin-tile-hint block text-[11px] text-muted">{s.hint}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="mode-control-row mt-2.5">
        <div className="min-w-0 flex-1">
          <Segmented value={mode} options={MODES} onChange={(m, origin) => setMode(m, origin)} />
        </div>
        <FlipCoinButton mode={mode} skin={skin} />
      </div>
    </>
  )
}

/**
 * #10 · OKLCH 12 色等明度科目色轮卡片（参考 UI Moments Hue Orbit）：
 * 支持 `408 / 数学 / 英语 / 政治` 四大科目组独立旋转取色，组内子科目自动和谐偏移；
 * 终端极客采用离散 `[0°..330°]` TUI 色阶矩阵与步进键。
 */
export function HueOrbitCard({ skin: skinProp }: { skin?: SkinId }) {
  const hookSkin = useSkin()
  const skin = skinProp ?? hookSkin
  const palette = useSubjectPalette()
  const [activeGroup, setActiveGroup] = useState<GroupId>('cs408')

  const wheelRef = useRef<HTMLDivElement>(null)
  const coreRef = useRef<HTMLSpanElement>(null)
  const draggingRef = useRef(false)

  const resolved = resolvePaletteColors(palette)
  const activeHue = effectiveGroupHue(activeGroup, palette)
  const activeGroupMeta = GROUPS.find((g) => g.id === activeGroup) ?? GROUPS[0]
  const activeGroupHex = resolved.groups[activeGroup]
  const subList = subjectsOf(activeGroup)
  const isAllDefault = isDefaultSubjectPalette(palette)
  const isCurrentCustom = palette.hues[activeGroup] !== null

  const pulseCore = () => {
    const core = coreRef.current
    if (!core || typeof core.animate !== 'function' || prefersReducedMotion() || skin === 'terminal') return
    core.animate([{ scale: '1' }, { scale: '1.14' }, { scale: '1' }], {
      duration: 280,
      easing: 'cubic-bezier(0.3, 1.5, 0.5, 1)',
    })
  }

  const pickHue = (deg: number) => {
    const snapped = snapHueStep(deg)
    const prev = palette.hues[activeGroup]
    if (prev === snapped) return
    safeVibrate(6)
    setGroupHue(activeGroup, snapped)
    pulseCore()
  }

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = wheelRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const dx = clientX - (rect.left + rect.width / 2)
    const dy = clientY - (rect.top + rect.height / 2)
    if (Math.hypot(dx, dy) < 12) return
    const rawDeg = (Math.atan2(dx, -dy) * 180) / Math.PI
    pickHue(rawDeg)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    draggingRef.current = true
    e.currentTarget.setPointerCapture?.(e.pointerId)
    updateFromPointer(e.clientX, e.clientY)
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    updateFromPointer(e.clientX, e.clientY)
  }

  const onPointerEnd = () => {
    draggingRef.current = false
  }

  const onSliderKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const deltaMap: Record<string, number> = {
      ArrowRight: 30,
      ArrowUp: 30,
      ArrowLeft: -30,
      ArrowDown: -30,
    }
    if (e.key === 'Home') {
      e.preventDefault()
      pickHue(0)
      return
    }
    if (e.key === 'End') {
      e.preventDefault()
      pickHue(330)
      return
    }
    const d = deltaMap[e.key]
    if (d === undefined) return
    e.preventDefault()
    pickHue(activeHue + d)
  }

  return (
    <div className="card hue-orbit-card mt-3 p-4">
      <div className="hue-orbit-head">
        <div>
          <div className="text-[14px] font-semibold">科目配色</div>
          <div className="text-xs text-muted">OKLCH 12 色等明度色相环 · 子科目自动和谐配色</div>
        </div>
        <span className="hue-orbit-badge num">
          <span className="hue-group-dot" style={{ background: activeGroupHex }} />
          {activeGroupMeta.name} · {isCurrentCustom ? `${activeHue}°` : '默认'}
        </span>
      </div>

      <div className="hue-group-tabs" role="tablist" aria-label="选择要配色的科目大类">
        {GROUPS.map((g) => {
          const selected = g.id === activeGroup
          return (
            <button
              key={g.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className="hue-group-tab"
              onClick={() => {
                setActiveGroup(g.id)
                pulseCore()
              }}
            >
              <span className="hue-group-dot" style={{ background: resolved.groups[g.id] }} aria-hidden />
              <span>{g.name}</span>
            </button>
          )
        })}
      </div>

      {skin === 'terminal' ? (
        <div
          className="hue-tui-panel"
          role="slider"
          tabIndex={0}
          aria-label={`${activeGroupMeta.name}色相步进器`}
          aria-valuemin={0}
          aria-valuemax={330}
          aria-valuenow={activeHue}
          aria-valuetext={`${activeGroupMeta.name} ${activeHue}°`}
          onKeyDown={onSliderKeyDown}
        >
          <div className="hue-tui-stepper num">
            <button type="button" className="hue-tui-step-btn" onClick={() => pickHue(activeHue - 30)}>
              [-30°]
            </button>
            <span className="text-xs font-bold">
              HUE {String(activeHue).padStart(3, '0')}° ({activeGroupHex.toUpperCase()})
            </span>
            <button type="button" className="hue-tui-step-btn" onClick={() => pickHue(activeHue + 30)}>
              [+30°]
            </button>
          </div>
          <div className="hue-tui-grid num">
            {HUE_STEPS.map((step) => {
              const on = step === activeHue
              return (
                <button
                  key={step}
                  type="button"
                  data-on={on ? '' : undefined}
                  className="hue-tui-cell"
                  onClick={() => pickHue(step)}
                >
                  <span className="hue-tui-swatch" style={{ background: HUE_STEP_HEX[step] }} aria-hidden />
                  <span>{step}°</span>
                </button>
              )
            })}
          </div>
        </div>
      ) : (
        <div className="hue-orbit-body">
          <div
            ref={wheelRef}
            className="hue-orbit"
            role="slider"
            tabIndex={0}
            aria-label={`${activeGroupMeta.name} OKLCH 12色色相环`}
            aria-valuemin={0}
            aria-valuemax={330}
            aria-valuenow={activeHue}
            aria-valuetext={`${activeGroupMeta.name} ${activeHue}°`}
            style={{ '--core-hex': activeGroupHex } as CSSProperties}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onKeyDown={onSliderKeyDown}
          >
            {HUE_STEPS.map((step) => (
              <i
                key={step}
                data-on={step === activeHue ? '' : undefined}
                style={
                  {
                    '--h': `${step}deg`,
                    '--dot-hex': HUE_STEP_HEX[step],
                  } as CSSProperties
                }
                aria-hidden
              />
            ))}
            <span ref={coreRef} className="hue-orbit-core num" aria-hidden>
              <span>{activeHue}°</span>
            </span>
          </div>

          <div className="hue-side-panel">
            <div className="hue-subj-pills">
              {subList.map((s) => (
                <span key={s.id} className="hue-subj-pill c" style={tint(resolved.subjects[s.id] ?? s.color)}>
                  <span className="dot" />
                  <span>{s.short}</span>
                </span>
              ))}
            </div>
            <Bar pct={74} color={activeGroupHex} />
            <div className="hue-reset-row">
              <span>环向拖转或按 ← → 键调节</span>
              <button
                type="button"
                className="hue-reset-btn"
                disabled={isAllDefault}
                onClick={() => {
                  safeVibrate(8)
                  resetSubjectPalette()
                  pulseCore()
                }}
              >
                恢复默认色
              </button>
            </div>
          </div>
        </div>
      )}

      {skin === 'terminal' && (
        <div className="hue-side-panel">
          <div className="hue-subj-pills">
            {subList.map((s) => (
              <span key={s.id} className="hue-subj-pill c" style={tint(resolved.subjects[s.id] ?? s.color)}>
                <span className="dot" />
                <span>{s.short}</span>
              </span>
            ))}
          </div>
          <div className="hue-reset-row">
            <span>方向键 ← / → 步进调节</span>
            <button
              type="button"
              className="hue-reset-btn"
              disabled={isAllDefault}
              onClick={() => {
                safeVibrate(8)
                resetSubjectPalette()
              }}
            >
              恢复默认色
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
