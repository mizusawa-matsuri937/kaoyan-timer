import type { Transition } from 'framer-motion'
import { addDailyGoal, removeDailyGoal, toggleDailyGoal, useDailyGoals } from '../dailyGoals'
import { useSkin } from '../skin'
import { DailyGoalsList } from './DailyGoalsList'
import { IconPlus } from './icons'

const QUICK_PRESETS = ['高数错题复盘', '408 真题一套', '英语阅读 2 篇', '政治选择题 1 章'] as const

/**
 * #10D · 今日微目标划掉清单（参考 UI Moments Stroke Checklist）：
 * - 勾选时：复选框弹性缩放 + SVG 勾号沿 stroke-dashoffset 流畅描绘 + 文字钢笔横向划掉；
 * - 默认收起在轻巧折叠栏里，不抢占计时器首屏注意力，点「添加」或快捷预设即可 1 秒记下今日 3–5 项核心任务。
 */
export function DailyGoalsCard() {
  const goals = useDailyGoals()
  const skin = useSkin()

  const allDone = goals.length > 0 && goals.every((g) => g.done)

  const rowTransition: Transition =
    skin === 'terminal'
      ? { duration: 0.12, ease: 'linear' }
      : skin === 'brutal'
        ? { type: 'spring', stiffness: 480, damping: 30 }
        : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }

  return (
    <section className="card goals-card mt-3" data-all-done={allDone ? '' : undefined}>
      <DailyGoalsList
        goals={goals}
        onAdd={addDailyGoal}
        onToggle={toggleDailyGoal}
        onRemove={removeDailyGoal}
        legend="今日微目标清单"
        removeAriaLabel={(text) => `移除「${text}」`}
        inputPlaceholder="写一个今天要啃下的小目标（如：高数 30 题）"
        rowTransition={rowTransition}
        renderHeader={({ adding, canAdd, doneCount, totalCount, allDone: headerAllDone, toggleAdding }) => (
          <div className="goals-head">
            <div className="flex items-center gap-2 min-w-0">
              <span className="section-title">今日微目标</span>
              {totalCount > 0 && (
                <span className="goals-badge num" data-complete={headerAllDone ? '' : undefined}>
                  {headerAllDone
                    ? skin === 'terminal'
                      ? '[ALL DONE]'
                      : `✓ ${doneCount}/${totalCount}`
                    : `${doneCount}/${totalCount}`}
                </span>
              )}
            </div>
            {canAdd && (
              <button
                type="button"
                className="goals-add-btn"
                aria-expanded={adding}
                onClick={toggleAdding}
              >
                <IconPlus size={14} />
                <span>{adding ? '收起' : '添加'}</span>
              </button>
            )}
          </div>
        )}
        emptyContent={
          <div className="goals-empty">
            {QUICK_PRESETS.slice(0, 3).map((preset) => (
              <button key={preset} type="button" className="goals-preset" onClick={() => addDailyGoal(preset)}>
                + {preset}
              </button>
            ))}
          </div>
        }
        formFooter={
          <div className="goals-presets-row">
            {QUICK_PRESETS.filter((p) => !goals.some((g) => g.text === p)).map((preset) => (
              <button key={preset} type="button" className="goals-preset" onClick={() => addDailyGoal(preset)}>
                + {preset}
              </button>
            ))}
          </div>
        }
      />
    </section>
  )
}
