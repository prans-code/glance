export type Limit = { kind: string; percent: number; resetsAt?: string }
export type Usage = { contextPercent?: number; contextTokens?: number; limits: Limit[] }
export type SkillHit = { name: string; blurb: string }
export type Draft = { skills: SkillHit[] }
export type AgentLine = { id: string; model: string; tokens: number; doing: string }
export type ProjectNote = { lines: string[]; updated: string }

export type ModelName = 'Opus' | 'Sonnet' | 'Haiku' | 'Fable'
export type Tier = 'trivial' | 'routine' | 'standard' | 'complex' | 'critical'
// '' means the advisor is off; otherwise the advisor model's alias.
export type AdvisorModel = '' | 'opus' | 'fable'
export type Decision = {
  tier: Tier
  model: ModelName
  effort: string
  reason: string
  note: string
  judgedBy: 'haiku' | 'rules' | 'you'
  advisor: AdvisorModel
  steppedUp: boolean
  // Haiku was shown your past corrections for this message.
  learned: boolean
}
// One thing Glance learned: this message deserved this level.
export type Lesson = { text: string; tier: Tier; why: 'step-up' | 'override' | 'complaint'; at: number }
export type Report = { at: number; right: number; total: number; missed: string[] }
export type Learn = {
  lessons: Lesson[]
  // Learn without showing the Learned button.
  silent: boolean
  // Lessons added since you last opened the list.
  unseen: number
  report: Report | null
  // word -> skill -> how often you picked that skill after typing the word
  skillWords: Record<string, Record<string, number>>
}
export type Router = {
  mode: 'auto' | 'force' | 'paused'
  force: ModelName | ''
  last: Decision | null
  isJudging: boolean
  // The next reply is judged one level harder (the Step up button).
  boost: boolean
}
export type Advisor = {
  mode: 'auto' | 'off' | 'opus' | 'fable'
  // What the advisor is set to right now, as far as Glance knows.
  current: AdvisorModel
  // Whether this Claude Code has the /advisor command at all.
  isAvailable: boolean
  // The choices are showing (the selector is open).
  isPicking: boolean
}

declare module 'claude-code' {
  interface PluginState {
    glance: {
      usage: Shaped<Usage | null>
      model: string
      draft: Shaped<Draft>
      skillList: Shaped<SkillHit[]>
      showAll: boolean
      dismissed: string
      agents: Shaped<AgentLine[]>
      note: Shaped<ProjectNote | null>
      isProject: boolean
      noteOpen: boolean
      router: Shaped<Router>
      advisor: Shaped<Advisor>
      fableOk: boolean
      tally: Shaped<Record<string, number>>
      moreOpen: boolean
      learn: Shaped<Learn>
      learnOpen: boolean
      layout: string
    }
  }
}
