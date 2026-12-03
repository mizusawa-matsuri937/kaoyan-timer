import { AnimatePresence, motion, useDragControls, type Transition } from 'framer-motion'
import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type InputHTMLAttributes,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { useSkin, type SkinId, type TransitionOrigin } from '../skin'
import { dismissToast, pauseToasts, resumeToasts, useApp, type Toast } from '../store'
import { IconClose } from './icons'
import './SettingsMoments.css'

/** 把科目色交给 CSS：配合 .c 类，由当前皮肤决定怎么用这个颜色 */
export const tint = (color: string) => ({ '--c': color }) as CSSProperties

const SHEET_TRANSITION: Record<SkinId, Transition> = {
  terminal: { duration: 0.16, ease: [0.16, 1, 0.3, 1] },
  brutal: { type: 'spring', damping: 28, stiffness: 460, mass: 0.9 },
  paper: { duration: 0.38, ease: [0.22, 1, 0.36, 1] },
}

const TOAST_TRANSITION: Record<SkinId, Transition> = {
  terminal: { duration: 0.12, ease: 'linear' },
  brutal: { type: 'spring', damping: 24, stiffness: 520 },
  paper: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
}

export function clickOrigin(e: MouseEvent<HTMLElement>): TransitionOrigin {
  if (e.clientX !== 0 || e.clientY !== 0) return { x: e.clientX, y: e.clientY }
  const r = e.currentTarget.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
}

/** 底部弹出面板（支持无障碍焦点闭环、ESC 关闭，以及不可关闭时的物理阻尼微震） */
export function Sheet({
  open,
  onClose,
  title,
  dismissible = true,
  flushBody = false,
  children,
}: {
  open: boolean
  onClose: () => void
  title?: ReactNode
  dismissible?: boolean
  flushBody?: boolean
  children: ReactNode
}) {
  const skin = useSkin()
  const titleId = useId()
  const controls = useDragControls()
  const sheetRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const [nudgeSeq, setNudgeSeq] = useState(0)

  const triggerNudge = () => setNudgeSeq((n) => n + 1)

  useEffect(() => {
    if (!open || typeof document === 'undefined') return
    const prevOverflow = document.body?.style ? document.body.style.overflow : ''
    const prevFocus = document.activeElement as HTMLElement | null
    if (document.body?.style) document.body.style.overflow = 'hidden'

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (dismissible) onCloseRef.current()
        else triggerNudge()
      }
    }
    if (typeof window !== 'undefined') window.addEventListener('keydown', onKeyDown)

    return () => {
      if (document.body?.style) document.body.style.overflow = prevOverflow
      if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeyDown)
      prevFocus?.focus?.()
    }
  }, [open, dismissible])

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="overlay fixed inset-0 z-50 flex items-end justify-center" initial="hidden" animate="show" exit="hidden">
          <motion.div
            className="absolute inset-0"
            style={{ background: 'var(--backdrop)' }}
            variants={{ hidden: { opacity: 0 }, show: { opacity: 1 } }}
            transition={{ duration: skin === 'paper' ? 0.26 : 0.16 }}
            onClick={() => (dismissible ? onClose() : triggerNudge())}
          />
          <motion.div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={title ? titleId : undefined}
            className="sheet safe-bottom relative w-full max-w-lg"
            style={{ maxHeight: '88dvh' }}
            variants={{ hidden: { y: '100%' }, show: { y: 0 } }}
            transition={SHEET_TRANSITION[skin]}
            drag="y"
            dragListener={false}
            dragControls={controls}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: dismissible ? 0.6 : 0.14 }}
            onDragEnd={(_, info) => {
              if (!dismissible) {
                if (info.offset.y > 18) triggerNudge()
                return
              }
              if (info.offset.y > 120 || info.velocity.y > 600) onClose()
            }}
          >
            <div key={nudgeSeq || undefined} className={nudgeSeq > 0 ? 'sheet-nudge' : undefined}>
              <div className="touch-none" onPointerDown={(e) => controls.start(e)}>
                <div className="flex justify-center pt-2.5 pb-1">
                  <div className="sheet-handle" data-locked={!dismissible ? '' : undefined} />
                </div>
                {title && (
                  <div id={titleId} className="sheet-title px-5 pt-1 pb-3">
                    {title}
                  </div>
                )}
              </div>
              {flushBody ? (
                <div className="overflow-hidden" style={{ height: 'min(calc(84dvh - 70px), 680px)' }}>
                  {children}
                </div>
              ) : (
                <div className="overflow-y-auto overscroll-contain px-5 pb-6" style={{ maxHeight: 'calc(88dvh - 70px)' }}>
                  {children}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/**
 * #03 · 3D 翻叶分段控件（参考 UI Moments Leaf Tabs）：
 * 纸感/新粗野切换时滑块沿 3D 透视平面起跳翻转（rotateY ±180° + translateZ）；终端极客保持干脆分步平推。
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (v: T, origin?: TransitionOrigin) => void
}) {
  const skin = useSkin()
  const index = options.findIndex((o) => o.value === value)
  const trackRef = useRef<HTMLDivElement>(null)
  const leafRef = useRef<HTMLSpanElement>(null)
  const prevIdxRef = useRef<number>(index)
  const flipAnimRef = useRef<Animation | null>(null)

  useLayoutEffect(() => {
    const prev = prevIdxRef.current
    prevIdxRef.current = index
    const track = trackRef.current
    const leaf = leafRef.current
    if (!track || !leaf || index < 0 || prev < 0 || prev === index) return
    if (
      typeof leaf.animate !== 'function' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
      skin === 'terminal'
    ) {
      return
    }
    const buttons = track.querySelectorAll<HTMLButtonElement>('.seg-item')
    const fromBtn = buttons[prev]
    const toBtn = buttons[index]
    if (!fromBtn || !toBtn) return

    const pad = parseFloat(getComputedStyle(track).getPropertyValue('--seg-pad')) || 0
    const fromX = fromBtn.offsetLeft - pad
    const toX = toBtn.offsetLeft - pad
    const turn = index > prev ? -180 : 180
    flipAnimRef.current?.cancel()
    flipAnimRef.current = leaf.animate(
      [
        { transform: `translateX(${fromX.toFixed(1)}px) rotateY(0deg)`, filter: 'brightness(1)' },
        {
          transform: `translateX(${((fromX + toX) / 2).toFixed(1)}px) translateZ(14px) rotateY(${turn / 2}deg) scaleY(1.07)`,
          filter: 'brightness(0.86)',
          offset: 0.5,
        },
        { transform: `translateX(${toX.toFixed(1)}px) rotateY(${turn}deg)`, filter: 'brightness(1)' },
      ],
      {
        duration: skin === 'brutal' ? 360 : 440,
        easing: 'cubic-bezier(0.45, 0.05, 0.25, 1)',
      },
    )
    return () => {
      flipAnimRef.current?.cancel()
    }
  }, [index, skin])

  return (
    <div
      ref={trackRef}
      className="seg"
      data-leaf=""
      style={{ '--seg-n': options.length, '--seg-i': index } as CSSProperties}
      data-none={index < 0 ? '' : undefined}
    >
      {index >= 0 && <span ref={leafRef} className="seg-leaf" aria-hidden />}
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={(e) => onChange(o.value, clickOrigin(e))}
          aria-pressed={value === o.value}
          className="seg-item"
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/**
 * #10 · 墨滴扩散开关（参考 UI Moments Ink Switch）：
 * 纸感/新粗野开启时拇指果冻挤压滑移、墨色自左侧 19px 径向满溢并溅出 3 滴墨珠，关闭时向右侧 45px 径向回吸；
 * 终端极客保持地道 `[ ON* ]` / `[ OFF ]` 字符反显分步闪烁。
 */
export function Toggle({
  on,
  onChange,
  label,
  skin: skinProp,
}: {
  on: boolean
  onChange: (v: boolean) => void
  label?: string
  skin?: SkinId
}) {
  const hookSkin = useSkin()
  const skin = skinProp ?? hookSkin
  const fillRef = useRef<HTMLSpanElement>(null)
  const knobRef = useRef<HTMLSpanElement>(null)
  const splashRef = useRef<HTMLSpanElement>(null)
  const tuiRef = useRef<HTMLButtonElement>(null)
  const animsRef = useRef<Animation[]>([])

  useEffect(() => {
    return () => {
      animsRef.current.forEach((a) => a.cancel())
      animsRef.current = []
    }
  }, [])

  const handleClick = () => {
    const next = !on
    if (typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive) {
      navigator.vibrate?.(8)
    }

    const reduced =
      typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    if (skin === 'terminal') {
      const btn = tuiRef.current
      if (btn && !reduced) {
        btn.removeAttribute('data-flash')
        void btn.offsetWidth
        btn.setAttribute('data-flash', '')
      }
      onChange(next)
      return
    }

    animsRef.current.forEach((a) => a.cancel())
    animsRef.current = []

    const fill = fillRef.current
    const knob = knobRef.current
    const splash = splashRef.current
    if (!reduced && fill && knob && typeof knob.animate === 'function') {
      if (next) {
        animsRef.current.push(
          knob.animate(
            [
              { scale: '1 1' },
              { scale: '1.3 0.84', offset: 0.32 },
              { scale: '0.94 1.06', offset: 0.68 },
              { scale: '1 1' },
            ],
            { duration: 520, easing: 'cubic-bezier(0.3, 0.7, 0.4, 1)' },
          ),
        )
        animsRef.current.push(
          fill.animate(
            [
              { clipPath: 'circle(0px at 19px 50%)' },
              { clipPath: 'circle(14px at 19px 50%)', offset: 0.18 },
              { clipPath: 'circle(84px at 19px 50%)' },
            ],
            { duration: 620, easing: 'cubic-bezier(0.2, 0.75, 0.25, 1)' },
          ),
        )
        splash?.querySelectorAll('i').forEach((drop, index) => {
          const angle = ((-60 + index * 60) * Math.PI) / 180
          const dx = Math.cos(angle) * (18 + index * 3.5)
          const dy = Math.sin(angle) * 11
          animsRef.current.push(
            drop.animate(
              [
                { opacity: 1, transform: 'translate(0, 0) scale(1)' },
                { opacity: 1, transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(0.9)`, offset: 0.55 },
                { opacity: 0, transform: `translate(${(dx * 1.25).toFixed(1)}px, ${(dy * 1.25).toFixed(1)}px) scale(0)` },
              ],
              { duration: 450, delay: 35 + index * 28, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
            ),
          )
        })
      } else {
        animsRef.current.push(
          knob.animate(
            [
              { scale: '1 1' },
              { scale: '1.22 0.88', offset: 0.34 },
              { scale: '0.95 1.05', offset: 0.7 },
              { scale: '1 1' },
            ],
            { duration: 460, easing: 'cubic-bezier(0.3, 0.7, 0.4, 1)' },
          ),
        )
        animsRef.current.push(
          fill.animate(
            [
              { clipPath: 'circle(84px at 45px 50%)' },
              { clipPath: 'circle(16px at 45px 50%)', offset: 0.7 },
              { clipPath: 'circle(0px at 45px 50%)' },
            ],
            { duration: 450, easing: 'cubic-bezier(0.5, 0, 0.3, 1)' },
          ),
        )
      }
    }

    onChange(next)
  }

  if (skin === 'terminal') {
    return (
      <button
        ref={tuiRef}
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        onAnimationEnd={(e) => e.currentTarget.removeAttribute('data-flash')}
        onClick={handleClick}
        className="toggle-tui num"
      >
        {on ? '[ ON* ]' : '[ OFF ]'}
      </button>
    )
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={handleClick}
      className="ink-switch"
    >
      <span ref={fillRef} className="ink-fill" aria-hidden />
      <span ref={splashRef} className="ink-splash" aria-hidden>
        <i />
        <i />
        <i />
      </span>
      <span ref={knobRef} className="ink-knob" aria-hidden />
    </button>
  )
}

export function Button({
  children,
  onClick,
  variant = 'primary',
  className = '',
  disabled,
  type = 'button',
}: {
  children: ReactNode
  onClick?: () => void
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'
  className?: string
  disabled?: boolean
  type?: 'button' | 'submit'
}) {
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={`btn btn-${variant} ${className}`}>
      {children}
    </button>
  )
}

/**
 * 占满一行的日期时间输入框。
 * iOS Safari 的原生日期输入框不按 border-box 算宽度，直接给它 width:100% 加内边距会超出容器，
 * 所以边框和内边距交给外层 label，输入框本身零内边距、零边框，怎么算都是同一个宽度。
 */
export function DateTimeField({ className = '', ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return (
    <label className={`field field-box ${className}`}>
      <input type="datetime-local" {...props} />
    </label>
  )
}

function ToastItem({
  toast,
  index,
  skin,
  onHoldChange,
}: {
  toast: Toast
  index: number
  skin: SkinId
  onHoldChange: (holding: boolean) => void
}) {
  const [dragY, setDragY] = useState(0)
  const startYRef = useRef<number | null>(null)

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return
    startYRef.current = e.clientY
    onHoldChange(true)
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (startYRef.current === null) return
    const dy = e.clientY - startYRef.current
    setDragY(dy < 0 ? dy : dy * 0.18)
  }

  const finishPointer = (e: PointerEvent<HTMLDivElement>) => {
    if (startYRef.current === null) return
    const dy = e.clientY - startYRef.current
    startYRef.current = null
    onHoldChange(false)
    if (dy < -22) {
      dismissToast(toast.id)
    } else {
      setDragY(0)
    }
  }

  return (
    <motion.div
      layout
      initial={skin === 'brutal' ? { opacity: 0, y: -18, scale: 0.92 } : { opacity: 0, y: -12, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -12, scale: 0.95 }}
      transition={TOAST_TRANSITION[skin]}
      className="toast-slot pointer-events-auto"
      style={{ '--toast-idx': index, zIndex: 30 - index } as CSSProperties}
    >
      <div
        className="toast select-none"
        data-kind={toast.kind}
        data-has-bar={toast.action ? '' : undefined}
        style={dragY !== 0 ? { transform: `translateY(${dragY.toFixed(1)}px)`, transition: 'none' } : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={() => {
          startYRef.current = null
          setDragY(0)
          onHoldChange(false)
        }}
      >
        <span className="dot" />
        <span className="min-w-0 flex-1 truncate">{toast.text}</span>
        {toast.action && (
          <button
            type="button"
            className="toast-act"
            onClick={() => {
              const fn = toast.action?.onClick
              dismissToast(toast.id)
              fn?.()
            }}
          >
            {toast.action.label}
          </button>
        )}
        <button
          type="button"
          className="toast-close"
          aria-label="关闭通知"
          onClick={() => dismissToast(toast.id)}
        >
          <IconClose size={13} />
        </button>
        {toast.action && (
          <span
            className="toast-progress"
            style={{ animationDuration: `${toast.durationMs}ms` }}
            aria-hidden
          />
        )}
      </div>
    </motion.div>
  )
}

export function ToastHost() {
  const toasts = useApp((s) => s.toasts)
  const skin = useSkin()
  const [hovered, setHovered] = useState(false)
  const [holding, setHolding] = useState(false)

  const paused = toasts.length > 0 && (hovered || holding)
  useEffect(() => {
    if (toasts.length === 0) {
      setHovered(false)
      setHolding(false)
      return
    }
    if (paused) pauseToasts()
    else resumeToasts()
  }, [paused, toasts.length])

  // 最新一条排在最前 (index = 0)，旧消息依次向后层叠
  const visible = [...toasts].reverse()

  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-[60] flex justify-center px-4"
      style={{ top: 'max(env(safe-area-inset-top), 12px)' }}
    >
      <div
        className="toast-stack"
        data-paused={paused ? '' : undefined}
        data-expanded={paused && visible.length > 1 ? '' : undefined}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <AnimatePresence mode="popLayout">
          {visible.map((t, idx) => (
            <ToastItem key={t.id} toast={t} index={idx} skin={skin} onHoldChange={setHolding} />
          ))}
        </AnimatePresence>
      </div>
    </div>
  )
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="sec-head">
      <h2 className="section-title">{children}</h2>
      {right}
    </div>
  )
}

/** 数据小卡：标签 + 大号数字。color 是这项数据的代表色，具体怎么上色由皮肤决定 */
export function Stat({
  label,
  value,
  unit,
  color,
  icon,
  footer,
  badge,
  overlay,
  className = '',
  compact = false,
}: {
  label: string
  value: ReactNode
  unit?: string
  color: string
  icon?: ReactNode
  footer?: ReactNode
  badge?: ReactNode
  overlay?: ReactNode
  className?: string
  compact?: boolean
}) {
  return (
    <div className={`card stat c ${className}`} style={tint(color)} data-compact={compact ? '' : undefined}>
      <div className="stat-head">
        <div className="stat-label">
          {icon ?? <span className="dot" />}
          {label}
        </div>
        {badge}
      </div>
      <div className="stat-value">
        {value}
        {unit && <span className="stat-unit">{unit}</span>}
      </div>
      {footer}
      {overlay}
    </div>
  )
}

/** 进度条；不传 color 时用主题强调色；传入 delayIndex 时随数据切换做错峰弹性联动 */
export const Bar = memo(function Bar({
  pct,
  color,
  height,
  delayIndex,
}: {
  pct: number
  color?: string
  height?: number
  delayIndex?: number
}) {
  const clamped = Math.round(Math.max(0, Math.min(100, pct)) * 100) / 100
  const style = {
    ...(color ? tint(color) : null),
    ...(height ? { '--bar-h': `${height}px` } : null),
    ...(delayIndex !== undefined ? { '--bar-idx': delayIndex } : null),
  } as CSSProperties
  return (
    <div className={`bar ${color ? 'c' : ''}`} data-stagger={delayIndex !== undefined ? '' : undefined} style={style}>
      <i style={{ width: `${clamped}%` }} />
    </div>
  )
})
