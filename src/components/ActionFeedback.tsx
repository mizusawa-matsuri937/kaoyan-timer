import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { SyncStatus } from '../store'
import { IconCloud } from './icons'
import './SettingsMoments.css'

function safeVibrate(ms = 8) {
  if (typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive) {
    navigator.vibrate?.(ms)
  }
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/**
 * #07 · 导出备份变形进度环按钮（参考 UI Moments Download Ring）：
 * 点击后宽按钮弹簧收缩成圆环、绘制真实打包进度，完成后切完成态画勾并展回原样。
 */
export function DownloadRingButton({
  label = '导出备份',
  onDownload,
  className = '',
}: {
  label?: string
  onDownload: () => Promise<void> | void
  className?: string
}) {
  const [phase, setPhase] = useState<'idle' | 'loading' | 'done'>('idle')
  const [progress, setProgress] = useState(0)
  const rafRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const busyRef = useRef(false)

  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current)
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const run = async () => {
    if (busyRef.current) return
    busyRef.current = true

    if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
      try {
        await onDownload()
        setPhase('done')
        timerRef.current = setTimeout(() => {
          setPhase('idle')
          busyRef.current = false
        }, 1200)
      } catch {
        setPhase('idle')
        busyRef.current = false
      }
      return
    }

    setPhase('loading')
    setProgress(0)
    const start = performance.now()
    const minVisualMs = 560

    let downloadDone = false
    let failed = false
    const work = Promise.resolve()
      .then(() => onDownload())
      .then(
        () => {
          downloadDone = true
        },
        () => {
          failed = true
          downloadDone = true
        },
      )

    const tick = (now: number) => {
      const elapsed = now - start
      const target = downloadDone ? Math.min(1, elapsed / minVisualMs) : Math.min(0.84, elapsed / (minVisualMs * 1.15))
      setProgress(target)
      if (target < 1) {
        rafRef.current = requestAnimationFrame(tick)
      } else {
        if (failed) {
          setPhase('idle')
          busyRef.current = false
          return
        }
        setPhase('done')
        timerRef.current = setTimeout(() => {
          setPhase('idle')
          setProgress(0)
          busyRef.current = false
        }, 1450)
      }
    }
    rafRef.current = requestAnimationFrame(tick)
    await work
  }

  const CIRC = 81.7
  const dashOffset = CIRC * (1 - progress)

  return (
    <div className={`dl-ring-slot ${className}`.trim()}>
      <button
        type="button"
        className="btn btn-secondary dl-ring-btn"
        data-state={phase}
        aria-label={phase === 'loading' ? '正在打包备份' : phase === 'done' ? '备份已导出' : label}
        onClick={() => void run()}
      >
        <span className="dl-ring-label">
          <svg viewBox="0 0 20 20" aria-hidden>
            <path d="M10 3v10m0 0-4-4m4 4 4-4M4 16.5h12" />
          </svg>
          <span>{label}</span>
        </span>
        <svg className="dl-ring-svg" viewBox="0 0 32 32" aria-hidden>
          <circle className="track" cx={16} cy={16} r={13} />
          <circle className="arc" cx={16} cy={16} r={13} style={{ strokeDashoffset: dashOffset }} />
        </svg>
        <svg className="dl-ring-check" viewBox="0 0 20 20" aria-hidden>
          <path d="M4.5 10.5l3.5 3.5 7.5-8" />
        </svg>
      </button>
    </div>
  )
}

/**
 * #07 · 纸飞机起飞同步按钮（参考 UI Moments Paper Plane）：
 * 点击后纸飞机后仰蓄力并向右上呼啸起飞，文字无缝切换为「已备份」，结束后滑翔归位。
 */
export function PaperPlaneSyncButton({
  label,
  doneLabel = '已备份',
  syncStatus,
  disabled,
  variant = 'primary',
  onClick,
}: {
  label: string
  doneLabel?: string
  syncStatus: SyncStatus
  disabled?: boolean
  variant?: 'primary' | 'secondary'
  onClick: () => Promise<void> | void
}) {
  const planeRef = useRef<HTMLSpanElement>(null)
  const animRef = useRef<Animation | null>(null)
  const [sentFlash, setSentFlash] = useState(false)
  const prevStatusRef = useRef<SyncStatus>(syncStatus)
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const glideBack = () => {
    animRef.current?.cancel()
    animRef.current = null
    const el = planeRef.current
    if (el && typeof el.animate === 'function' && !prefersReducedMotion()) {
      const a = el.animate(
        [
          { transform: 'translate(-44px, 14px) rotate(10deg) scale(0.6)', opacity: 0 },
          { transform: 'none', opacity: 1 },
        ],
        { duration: 420, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1.15)' },
      )
      animRef.current = a
      a.onfinish = () => {
        if (animRef.current === a) animRef.current = null
      }
    }
  }

  useEffect(() => {
    const prev = prevStatusRef.current
    prevStatusRef.current = syncStatus
    if (prev === 'syncing' && syncStatus !== 'syncing') {
      if (safetyTimerRef.current) {
        clearTimeout(safetyTimerRef.current)
        safetyTimerRef.current = null
      }
      if (syncStatus === 'ok') {
        setSentFlash(true)
        if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
        resetTimerRef.current = setTimeout(() => {
          setSentFlash(false)
          glideBack()
        }, 1600)
      } else {
        setSentFlash(false)
        glideBack()
      }
    }
  }, [syncStatus])

  useEffect(() => {
    return () => {
      animRef.current?.cancel()
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
      if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current)
    }
  }, [])

  const handleClick = () => {
    if (disabled) return
    const el = planeRef.current
    if (el && typeof el.animate === 'function' && !prefersReducedMotion()) {
      animRef.current?.cancel()
      animRef.current = el.animate(
        [
          { transform: 'none', opacity: 1 },
          { transform: 'translate(-4px, 3px) rotate(9deg)', opacity: 1, offset: 0.22 },
          { transform: 'translate(58px, -38px) rotate(-14deg) scale(0.48)', opacity: 0 },
        ],
        { duration: 500, easing: 'cubic-bezier(0.5, 0, 0.75, 0)', fill: 'forwards' },
      )
      // 若离线或被拦截未进入 syncing 状态，兜底让纸飞机滑翔归位
      if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current)
      safetyTimerRef.current = setTimeout(() => {
        if (prevStatusRef.current !== 'syncing') glideBack()
      }, 900)
    }
    void onClick()
  }

  const syncing = syncStatus === 'syncing'

  return (
    <button
      type="button"
      disabled={disabled || syncing}
      data-done={sentFlash ? '' : undefined}
      data-syncing={syncing ? '' : undefined}
      className={`btn btn-${variant} plane-btn`}
      onClick={handleClick}
    >
      <span ref={planeRef} className="plane-ico" aria-hidden>
        <svg viewBox="0 0 20 20">
          <path d="M17.5 2.5 9 11M17.5 2.5l-5 15-3.5-6.5L2.5 7.5l15-5Z" />
        </svg>
      </span>
      <span className="plane-swap">
        <span>{syncing ? '同步中…' : label}</span>
        <span aria-hidden={!sentFlash}>{doneLabel}</span>
      </span>
    </button>
  )
}

/**
 * #07 · Token 眨眼显隐 + 4 段格式自检条（参考 UI Moments Strength Meter）：
 * 切换明暗文时眼皮真实眨动 + 斜线收放；下方 4 段校验条随输入实时评估 GitHub Token 格式。
 */
export function TokenStrengthInput({
  value,
  onChange,
  pasted,
  onPaste,
}: {
  value: string
  onChange: (next: string) => void
  pasted: boolean
  onPaste: () => void
}) {
  const [show, setShow] = useState(false)
  const [focused, setFocused] = useState(false)
  const eyeRef = useRef<HTMLButtonElement>(null)

  const trimmed = value.trim()
  let score = 0
  if (trimmed.length > 0) score = 1
  if (trimmed.length >= 16) score = 2
  if (/^(github_pat_|ghp_)/.test(trimmed)) score = Math.max(score, 3)
  if (/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(trimmed)) score = 4

  const levels: Array<[label: string, tone: string]> = [
    ['未填写', 'var(--faint)'],
    ['长度过短', 'var(--danger)'],
    ['建议使用 github_pat_ 前缀', '#d97706'],
    ['格式接近，请确认完整粘贴', 'var(--accent)'],
    ['Token 格式完整 ✓', 'var(--accent)'],
  ]
  const [gradeLabel, tone] = levels[score]

  const toggleShow = () => {
    const next = !show
    setShow(next)
    const eye = eyeRef.current
    if (eye && !prefersReducedMotion()) {
      eye.querySelectorAll<SVGElement>('.token-eye-lid').forEach((lid) => {
        if (typeof lid.animate === 'function') {
          lid.animate([{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.1)' }, { transform: 'scaleY(1)' }], {
            duration: 240,
            easing: 'ease-in-out',
          })
        }
      })
    }
  }

  return (
    <div className="token-strength" style={{ '--token-tone': tone } as CSSProperties}>
      <div className="field-token-wrap">
        <input
          className="field !pr-20"
          type={show ? 'text' : 'password'}
          placeholder="Fine-grained Token（github_pat_…）"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onPaste={onPaste}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <div className="field-token-actions">
          {pasted && <span className="token-pasted-badge">已粘贴</span>}
          <button
            ref={eyeRef}
            type="button"
            className="field-eye token-eye-btn"
            aria-pressed={show}
            aria-label={show ? '隐藏 Token' : '显示 Token'}
            onClick={toggleShow}
          >
            <svg viewBox="0 0 20 20" aria-hidden>
              <path className="token-eye-lid" d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10Z" />
              <circle className="token-eye-lid" cx={10} cy={10} r={2.4} />
              <path className="token-eye-slash" d="M3.5 3.5l13 13" />
            </svg>
          </button>
        </div>
      </div>
      {(focused || trimmed.length > 0) && (
        <div className="token-meter-wrap">
          <div className="token-meter" aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <i key={i} data-on={i < score ? '' : undefined} style={{ '--n': i } as CSSProperties} />
            ))}
          </div>
          <div className="token-meter-note">
            <span>Token 格式校验</span>
            <strong>{gradeLabel}</strong>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * #10 · 云端同步信号回波徽章（参考 UI Moments Signal Return）：
 * `syncing` 时显示纯 CSS 折线往返数据包脉冲与双端雷达环；切换至 `ok` / `error` 时触发弹性跳动或微震反馈。
 */
export function SignalReturnCloud({
  status,
  statusText,
}: {
  status: SyncStatus
  statusText: string
}) {
  const prevRef = useRef<SyncStatus>(status)
  const [pulse, setPulse] = useState<'ok' | 'error' | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const prev = prevRef.current
    prevRef.current = status
    if (prev !== status && (status === 'ok' || status === 'error')) {
      setPulse(status)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setPulse(null), 460)
    }
  }, [status])

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const statusColor =
    status === 'ok' || status === 'syncing'
      ? 'var(--accent)'
      : status === 'error'
        ? 'var(--danger)'
        : 'var(--muted)'

  return (
    <span
      className="sr-cloud-badge"
      data-status={status}
      data-pulse={pulse ?? undefined}
      style={{ color: statusColor }}
    >
      {status === 'syncing' ? (
        <span className="signal-return" data-active="" aria-hidden>
          <span className="sr-route sr-out" />
          <span className="sr-route sr-back" />
          <span className="sr-term sr-start" />
          <span className="sr-term sr-end" />
          <span className="sr-dot" />
        </span>
      ) : (
        <IconCloud size={14} />
      )}
      <span>{statusText}</span>
    </span>
  )
}

/**
 * #10 · 对称「保存并同步 / 开启备份」按钮：
 * 与旁侧 `PaperPlaneSyncButton` 对称的垂直槽滚切换 + 同步状态追踪 + 校验失败微震反馈。
 */
export function SaveSyncButton({
  label,
  doneLabel = '已保存同步 ✓',
  syncStatus,
  disabled,
  variant = 'primary',
  onClick,
}: {
  label: string
  doneLabel?: string
  syncStatus: SyncStatus
  disabled?: boolean
  variant?: 'primary' | 'secondary'
  onClick: () => Promise<boolean | void> | boolean | void
}) {
  const [doneFlash, setDoneFlash] = useState(false)
  const [shake, setShake] = useState(false)
  const armedRef = useRef(false)
  const prevStatusRef = useRef<SyncStatus>(syncStatus)
  const doneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const shakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const prev = prevStatusRef.current
    prevStatusRef.current = syncStatus
    if (armedRef.current && prev === 'syncing' && syncStatus !== 'syncing') {
      armedRef.current = false
      if (syncStatus === 'ok') {
        setDoneFlash(true)
        if (doneTimerRef.current) clearTimeout(doneTimerRef.current)
        doneTimerRef.current = setTimeout(() => setDoneFlash(false), 1650)
      }
    }
  }, [syncStatus])

  useEffect(() => {
    return () => {
      if (doneTimerRef.current) clearTimeout(doneTimerRef.current)
      if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current)
    }
  }, [])

  const handleClick = async () => {
    if (disabled || syncStatus === 'syncing') return
    armedRef.current = true
    const ok = await onClick()
    if (ok === false) {
      armedRef.current = false
      setShake(true)
      if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current)
      shakeTimerRef.current = setTimeout(() => setShake(false), 400)
      return
    }
    safeVibrate(8)
    if (prevStatusRef.current === 'ok') {
      armedRef.current = false
      setDoneFlash(true)
      if (doneTimerRef.current) clearTimeout(doneTimerRef.current)
      doneTimerRef.current = setTimeout(() => setDoneFlash(false), 1650)
    }
  }

  const syncing = syncStatus === 'syncing'

  return (
    <button
      type="button"
      disabled={disabled || syncing}
      data-done={doneFlash ? '' : undefined}
      data-syncing={syncing ? '' : undefined}
      data-shake={shake ? '' : undefined}
      className={`btn btn-${variant} act-feedback-btn save-sync-btn`}
      onClick={() => void handleClick()}
    >
      <svg className="act-ico" viewBox="0 0 20 20" aria-hidden>
        <path d="M5.5 15.5h9a3.5 3.5 0 0 0 .4-6.98A4.8 4.8 0 0 0 5.6 7.2 3.8 3.8 0 0 0 5.5 15.5Z" />
        <path className="save-sync-arrow" d="M10 13.2V8.4m0 0-2.2 2.2M10 8.4l2.2 2.2" />
      </svg>
      <span className="act-swap">
        <span>{syncing ? '保存中…' : label}</span>
        <span aria-hidden={!doneFlash}>{doneLabel}</span>
      </span>
    </button>
  )
}

/**
 * #10 · 导入备份托盘接收按钮：
 * 选择备份 JSON 导入成功后托盘下压回弹，并弹出弹簧 `+N`（或 `✓`）计数徽章与垂直槽滚文字。
 */
export function ImportTrayButton({
  label = '导入备份',
  onImportFile,
  className = '',
}: {
  label?: string
  onImportFile: (file: File) => Promise<number | null>
  className?: string
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const [done, setDone] = useState(false)
  const [shake, setShake] = useState(false)
  const [importedCount, setImportedCount] = useState<number>(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const shakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
      if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current)
    }
  }, [])

  const handleFile = async (f: File) => {
    const count = await onImportFile(f)
    if (count === null) {
      setShake(true)
      if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current)
      shakeTimerRef.current = setTimeout(() => setShake(false), 400)
      return
    }
    safeVibrate(10)
    setImportedCount(count)
    setDone(true)
    const svg = svgRef.current
    if (svg && typeof svg.animate === 'function' && !prefersReducedMotion()) {
      svg.animate(
        [
          { transform: 'translateY(-6px) scale(0.92, 1.08)' },
          { transform: 'translateY(2px) scale(1.16, 0.84)', offset: 0.55 },
          { transform: 'none' },
        ],
        { duration: 420, easing: 'cubic-bezier(0.3, 1.4, 0.5, 1)' },
      )
    }
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setDone(false), 1850)
  }

  const doneText = importedCount > 0 ? `已导入 +${importedCount} 条` : '记录已最新 ✓'
  const badgeText = importedCount > 0 ? `+${importedCount}` : '✓'

  return (
    <>
      <button
        type="button"
        data-done={done ? '' : undefined}
        data-shake={shake ? '' : undefined}
        className={`btn btn-secondary act-feedback-btn import-tray-btn ${className}`.trim()}
        onClick={() => fileRef.current?.click()}
      >
        <svg ref={svgRef} className="act-ico import-tray-svg" viewBox="0 0 20 20" aria-hidden>
          <path d="M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5" />
          <path d="M3.5 13v3.5h13V13" />
        </svg>
        <span className="act-swap">
          <span>{label}</span>
          <span aria-hidden={!done}>{doneText}</span>
        </span>
        <span className="import-tray-badge" aria-hidden>
          {badgeText}
        </span>
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void handleFile(f)
          e.target.value = ''
        }}
      />
    </>
  )
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* fallback below */
  }
  if (typeof document === 'undefined') return false
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.readOnly = true
    ta.style.position = 'fixed'
    ta.style.top = '-9999px'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

/**
 * #10 · 战报复制变形按钮（参考 UI Moments Copy Morph）：
 * 点击将格式化考研学习战报写入剪贴板，剪贴板图标坍缩变形为描边对勾，文字垂直槽滚切换。
 */
export function CopySummaryButton({
  label = '复制今日学习战报',
  doneLabel = '已复制战报 ✓',
  getSummaryText,
  onCopied,
  className = '',
}: {
  label?: string
  doneLabel?: string
  getSummaryText: () => string
  onCopied?: (text: string, ok: boolean) => void
  className?: string
}) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const handleCopy = async () => {
    const text = getSummaryText()
    const ok = await copyTextWithFallback(text)
    safeVibrate(8)
    setCopied(true)
    onCopied?.(text, ok)
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), 1700)
  }

  return (
    <button
      type="button"
      data-done={copied ? '' : undefined}
      className={`btn btn-secondary act-feedback-btn copy-morph-btn ${className}`.trim()}
      onClick={() => void handleCopy()}
    >
      <span className="copy-morph-icon" aria-hidden>
        <svg className="copy-morph-clip" viewBox="0 0 20 20">
          <rect x={6.5} y={6.5} width={10} height={10} rx={2.5} />
          <path d="M13.5 6.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v7A1.5 1.5 0 0 0 5 13.5h1.5" />
        </svg>
        <svg className="copy-morph-check" viewBox="0 0 20 20">
          <path d="M4.5 10.5l3.5 3.5 7.5-8" />
        </svg>
      </span>
      <span className="act-swap">
        <span>{label}</span>
        <span aria-hidden={!copied}>{doneLabel}</span>
      </span>
      <span className="sr-only" aria-live="polite">
        {copied ? doneLabel : ''}
      </span>
    </button>
  )
}
