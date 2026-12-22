export type GroupId = 'cs408' | 'math' | 'english' | 'politics'

export interface Group {
  id: GroupId
  name: string
  color: string
}

export interface Subject {
  id: string
  name: string
  short: string
  group: GroupId
  color: string
  /** 模拟测试项：整张卷子的考试时长（分钟）。计时面板据此显示倒计时，时长计入所在的科目组 */
  examMinutes?: number
}

/** 考研初试每科都是 180 分钟 */
const EXAM_MINUTES = 180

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

export const GROUPS: Group[] = [
  { id: 'cs408', name: '408', color: `var(--grp-cs408, ${DEFAULT_GROUP_HEX.cs408})` },
  { id: 'math', name: '数学', color: `var(--grp-math, ${DEFAULT_GROUP_HEX.math})` },
  { id: 'english', name: '英语', color: `var(--grp-english, ${DEFAULT_GROUP_HEX.english})` },
  { id: 'politics', name: '政治', color: `var(--grp-politics, ${DEFAULT_GROUP_HEX.politics})` },
]

// 科目 id 一经使用就不要再改，历史记录靠它关联
export const SUBJECTS: Subject[] = [
  { id: 'ds', name: '数据结构', short: '数据结构', group: 'cs408', color: `var(--sub-ds, ${DEFAULT_SUBJECT_HEX.ds})` },
  { id: 'co', name: '计算机组成原理', short: '计组', group: 'cs408', color: `var(--sub-co, ${DEFAULT_SUBJECT_HEX.co})` },
  { id: 'os', name: '操作系统', short: '操作系统', group: 'cs408', color: `var(--sub-os, ${DEFAULT_SUBJECT_HEX.os})` },
  { id: 'cn', name: '计算机网络', short: '计网', group: 'cs408', color: `var(--sub-cn, ${DEFAULT_SUBJECT_HEX.cn})` },
  { id: 'mock-408', name: '408 模拟测试', short: '408 模拟', group: 'cs408', color: `var(--sub-mock-408, ${DEFAULT_SUBJECT_HEX['mock-408']})`, examMinutes: EXAM_MINUTES },
  { id: 'calc', name: '高等数学', short: '高数', group: 'math', color: `var(--sub-calc, ${DEFAULT_SUBJECT_HEX.calc})` },
  { id: 'la', name: '线性代数', short: '线代', group: 'math', color: `var(--sub-la, ${DEFAULT_SUBJECT_HEX.la})` },
  { id: 'prob', name: '概率论', short: '概率论', group: 'math', color: `var(--sub-prob, ${DEFAULT_SUBJECT_HEX.prob})` },
  { id: 'mock-math', name: '数学模拟测试', short: '数学模拟', group: 'math', color: `var(--sub-mock-math, ${DEFAULT_SUBJECT_HEX['mock-math']})`, examMinutes: EXAM_MINUTES },
  { id: 'english', name: '英语', short: '英语', group: 'english', color: `var(--sub-english, ${DEFAULT_SUBJECT_HEX.english})` },
  { id: 'mock-english', name: '英语模拟测试', short: '英语模拟', group: 'english', color: `var(--sub-mock-english, ${DEFAULT_SUBJECT_HEX['mock-english']})`, examMinutes: EXAM_MINUTES },
  { id: 'politics', name: '政治', short: '政治', group: 'politics', color: `var(--sub-politics, ${DEFAULT_SUBJECT_HEX.politics})` },
  { id: 'mock-politics', name: '政治模拟测试', short: '政治模拟', group: 'politics', color: `var(--sub-mock-politics, ${DEFAULT_SUBJECT_HEX['mock-politics']})`, examMinutes: EXAM_MINUTES },
]

const SUBJECT_MAP = new Map(SUBJECTS.map((s) => [s.id, s]))

export function getSubject(id: string): Subject | undefined {
  return SUBJECT_MAP.get(id)
}

export function subjectsOf(group: GroupId): Subject[] {
  return SUBJECTS.filter((s) => s.group === group)
}

export function isMockSubject(idOrSubject: string | Subject | null | undefined): boolean {
  if (!idOrSubject) return false
  const sub = typeof idOrSubject === 'string' ? getSubject(idOrSubject) : idOrSubject
  return (sub?.examMinutes ?? 0) > 0
}
