import { AnimatePresence, motion, type Transition } from 'framer-motion'
import { useState, type FormEvent, type ReactNode } from 'react'
import { MAX_GOALS_PER_DAY, MAX_GOAL_TEXT_LENGTH, type DailyGoal } from '../dailyGoals'
import { IconClose } from './icons'

export interface DailyGoalsHeaderState {
  adding: boolean
  canAdd: boolean
  doneCount: number
  totalCount: number
  allDone: boolean
  toggleAdding: () => void
}

export interface DailyGoalsListProps {
  goals: DailyGoal[]
  onAdd: (text: string) => boolean
  onToggle: (id: string) => void
  onRemove: (id: string) => void
  renderHeader: (state: DailyGoalsHeaderState) => ReactNode
  legend: string
  removeAriaLabel: (text: string) => string
  inputPlaceholder: string
  emptyContent?: ReactNode
  formFooter?: ReactNode
  listContainerClassName?: string
  listClassName?: string
  rowTransition?: Transition
  stopFormPointerDown?: boolean
  defaultAdding?: boolean
}

export function DailyGoalsList({
  goals,
  onAdd,
  onToggle,
  onRemove,
  renderHeader,
  legend,
  removeAriaLabel,
  inputPlaceholder,
  emptyContent,
  formFooter,
  listContainerClassName,
  listClassName,
  rowTransition,
  stopFormPointerDown = false,
  defaultAdding = false,
}: DailyGoalsListProps) {
  const [adding, setAdding] = useState(defaultAdding)
  const [draft, setDraft] = useState('')

  const doneCount = goals.filter((g) => g.done).length
  const totalCount = goals.length
  const allDone = totalCount > 0 && doneCount === totalCount
  const canAdd = totalCount < MAX_GOALS_PER_DAY
  const showForm = adding && canAdd

  const toggleAdding = () => setAdding((v) => !v)

  const submitDraft = (e: FormEvent) => {
    e.preventDefault()
    if (onAdd(draft)) {
      setDraft('')
      if (totalCount + 1 >= MAX_GOALS_PER_DAY) setAdding(false)
    }
  }

  const renderRow = (g: DailyGoal, withKey = false) => (
    <div key={withKey ? g.id : undefined} className="stroke-row">
      <label className="stroke-item">
        <input type="checkbox" checked={g.done} onChange={() => onToggle(g.id)} />
        <span className="stroke-box" aria-hidden>
          <svg viewBox="0 0 16 16">
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
        </span>
        <span className="stroke-text">{g.text}</span>
      </label>
      <button
        type="button"
        className="stroke-del"
        aria-label={removeAriaLabel(g.text)}
        onClick={() => onRemove(g.id)}
      >
        <IconClose size={13} />
      </button>
    </div>
  )

  const fieldsetClassName = listClassName ? `stroke-list ${listClassName}` : 'stroke-list'
  const listNode = (
    <fieldset className={fieldsetClassName}>
      <legend className="sr-only">{legend}</legend>
      {rowTransition ? (
        <AnimatePresence initial={false}>
          {goals.map((g) => (
            <motion.div
              key={g.id}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={rowTransition}
              className="overflow-hidden"
            >
              {renderRow(g)}
            </motion.div>
          ))}
        </AnimatePresence>
      ) : (
        goals.map((g) => renderRow(g, true))
      )}
    </fieldset>
  )

  const formNode = (
    <>
      <form
        className="goals-form"
        onSubmit={submitDraft}
        onPointerDown={stopFormPointerDown ? (e) => e.stopPropagation() : undefined}
      >
        <input
          type="text"
          className="field py-1.5! text-sm!"
          placeholder={inputPlaceholder}
          maxLength={MAX_GOAL_TEXT_LENGTH}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit" className="btn btn-primary py-1.5! px-3! text-sm! shrink-0" disabled={!draft.trim()}>
          加入
        </button>
      </form>
      {formFooter}
    </>
  )

  return (
    <>
      {renderHeader({ adding: showForm, canAdd, doneCount, totalCount, allDone, toggleAdding })}

      {totalCount > 0 ? (
        listContainerClassName ? (
          <div className={listContainerClassName}>{listNode}</div>
        ) : (
          listNode
        )
      ) : (
        !showForm && emptyContent
      )}

      {rowTransition ? (
        <AnimatePresence initial={false}>
          {showForm && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={rowTransition}
              className="overflow-hidden"
            >
              {formNode}
            </motion.div>
          )}
        </AnimatePresence>
      ) : (
        showForm && formNode
      )}
    </>
  )
}
