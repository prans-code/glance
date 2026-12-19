// Glance: a strip above the message box.
// - Usage: smooth meters for the 5-hour and weekly allowances and this chat.
// - Router: judges each message (a tiny Haiku call), then sets the model and
//   effort for that reply itself, and says why. Cache-aware in longer chats.
//   One click forces Opus, Sonnet, Haiku or Fable (when your account has it),
//   pauses it, or steps the next reply up a level.
// - Advisor: lets the working model consult a stronger one (Claude Code's
//   /advisor). Auto turns it on for hard work done on a lighter model.
// - Agents running, this project's Current state, one timely piece of advice,
//   and skills that match what you type.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionContextUsage, SessionRateLimit } from 'claude-code'

import type { Advisor, AdvisorModel, AgentLine, Decision, Draft, Learn, Lesson, ModelName, ProjectNote, Router, SkillHit, Tier, Usage } from '../types'

const P = 'glance'
const usageA = atom({ plugin: 'glance', key: 'usage' } as const, null, { shape: 'usage-2' })
const modelA = atom({ plugin: 'glance', key: 'model' } as const, '')
const draftA = atom({ plugin: 'glance', key: 'draft' } as const, { skills: [] }, { shape: 'draft-2' })
const skillListA = atom({ plugin: 'glance', key: 'skillList' } as const, [], { shape: 'skills-1' })
const showAllA = atom({ plugin: 'glance', key: 'showAll' } as const, false)
const dismissedA = atom({ plugin: 'glance', key: 'dismissed' } as const, '')
const agentsA = atom({ plugin: 'glance', key: 'agents' } as const, [], { shape: 'agents-1' })
const noteA = atom({ plugin: 'glance', key: 'note' } as const, null, { shape: 'note-1' })
const isProjectA = atom({ plugin: 'glance', key: 'isProject' } as const, false)
const noteOpenA = atom({ plugin: 'glance', key: 'noteOpen' } as const, false)
const routerA = atom(
  { plugin: 'glance', key: 'router' } as const,
  { mode: 'auto', force: '', last: null, isJudging: false, boost: false },
  { shape: 'router-3' },
)
const advisorA = atom(
  { plugin: 'glance', key: 'advisor' } as const,
  { mode: 'auto', current: '', isAvailable: false, isPicking: false },
  { shape: 'advisor-1' },
)
const fableOkA = atom({ plugin: 'glance', key: 'fableOk' } as const, false)
const tallyA = atom({ plugin: 'glance', key: 'tally' } as const, {}, { shape: 'tally-1' })
const moreOpenA = atom({ plugin: 'glance', key: 'moreOpen' } as const, false)
const NO_LEARN: Learn = { lessons: [], silent: false, unseen: 0, report: null, skillWords: {} }
const learnA = atom({ plugin: 'glance', key: 'learn' } as const, NO_LEARN, { shape: 'learn-1' })
const learnOpenA = atom({ plugin: 'glance', key: 'learnOpen' } as const, false)
// 'strip' above the message box, 'slim' one line, or 'widget' (a movable pop-out).
const layoutA = atom({ plugin: 'glance', key: 'layout' } as const, 'strip')
const PANE = 'glance'

// ---------- usage ----------
const LIMIT_SHORT: Record<string, string> = { five_hour: '5-hour', seven_day: 'Week', spend_limit: 'Spend' }

function toUsage(context: SessionContextUsage, limits: readonly SessionRateLimit[]): Usage {
  return {
    contextPercent: context.percent,
    contextTokens: context.tokens,
    limits: limits.map(l => ({ kind: l.kind, percent: l.percentUsed, resetsAt: l.resetsAt })),
  }
}

function resetText(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const sameDay = d.toDateString() === new Date().toDateString()
  return sameDay ? time : `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`
}

const tone = (pct: number) => (pct >= 90 ? 'error' : pct >= 75 ? 'warning' : undefined)
const barColor = (pct: number) => tone(pct) ?? 'success'

function modelName(id: string): string {
  const m = id.toLowerCase()
  if (m.includes('opus')) return 'Opus'
  if (m.includes('sonnet')) return 'Sonnet'
  if (m.includes('haiku')) return 'Haiku'
  if (m.includes('fable')) return 'Fable'
  return id
}
const asModel = (id: string): ModelName | null => {
  const n = modelName(id)
  return n === 'Opus' || n === 'Sonnet' || n === 'Haiku' || n === 'Fable' ? n : null
}
const MODEL_COLOR: Record<ModelName, string> = { Opus: 'claude', Sonnet: 'suggestion', Haiku: 'success', Fable: 'merged' }
const ALIAS: Record<ModelName, string> = { Opus: 'opus', Sonnet: 'sonnet', Haiku: 'haiku', Fable: 'fable' }
const RANK: Record<ModelName, number> = { Haiku: 0, Sonnet: 1, Opus: 2, Fable: 3 }

// ---------- the router ----------
// What each kind of task gets when nothing else weighs in. Auto never picks
// Fable: that is your call, by its button.
const PICK: Record<Tier, { model: ModelName; effort: string }> = {
  trivial: { model: 'Haiku', effort: '' },
  routine: { model: 'Sonnet', effort: 'low' },
  standard: { model: 'Sonnet', effort: 'medium' },
  complex: { model: 'Opus', effort: 'medium' },
  critical: { model: 'Opus', effort: 'high' },
}
const TIERS: Tier[] = ['trivial', 'routine', 'standard', 'complex', 'critical']
export const stepUp = (t: Tier): Tier => TIERS[Math.min(TIERS.indexOf(t) + 1, TIERS.length - 1)] ?? t

export type RouteInput = {
  tier: Tier
  contextTokens: number
  lastModel: ModelName | null
  fiveHour: number
  isPaceTight: boolean
  force: ModelName | ''
}

// Pure: the model and effort for one reply, and why.
export function route(i: RouteInput): { model: ModelName; effort: string; note: string } {
  const want = PICK[i.tier]
  const effortFor = (m: ModelName, e: string) => (m === 'Haiku' ? '' : e || 'low')

  if (i.force) return { model: i.force, effort: effortFor(i.force, want.effort), note: 'your pick' }

  let target = want.model
  let effort = want.effort
  let note = ''

  // Allowance pressure: complex (not critical) work drops to Sonnet thinking harder.
  if (i.tier === 'complex' && (i.fiveHour >= 85 || i.isPaceTight)) {
    target = 'Sonnet'
    effort = 'high'
    note = 'saving allowance'
  }

  const last = i.lastModel
  if (!last || last === target) return { model: target, effort: effortFor(target, effort), note }

  // Cache: switching model makes the whole chat be read again at full price.
  const ctx = i.contextTokens
  const isUp = RANK[target] > RANK[last]
  const gap = Math.abs(RANK[target] - RANK[last])
  const keep = (why: string) => ({
    model: last,
    effort: effortFor(last, isUp ? 'high' : effort),
    note: why,
  })

  if (ctx < 30_000) return { model: target, effort: effortFor(target, effort), note: note || `was ${last}` }
  if (ctx < 100_000) {
    if (isUp) return { model: target, effort: effortFor(target, effort), note: note || `up from ${last}` }
    if (gap >= 2 || i.tier === 'trivial' || (i.tier === 'routine' && ctx < 60_000)) {
      return { model: target, effort: effortFor(target, effort), note: note || `down from ${last}` }
    }
    return keep('kept: avoids re-read')
  }
  if (isUp && i.tier === 'critical') return { model: target, effort: effortFor(target, effort), note: `up from ${last}` }
  return keep('kept: long chat')
}

// ---------- the advisor ----------
export type AdvisorInput = {
  mode: Advisor['mode']
  tier: Tier
  model: ModelName
  current: AdvisorModel
  contextTokens: number
  fableOk: boolean
}

// Pure: what the advisor should be for one reply. Auto turns on an Opus
// advisor for complex or critical work done by Haiku or Sonnet, and leaves it
// off otherwise. Turning the advisor on or off changes the tools the request
// carries, which (we assume, as with a model switch) makes the chat be read
// again in full, so longer chats change it less often.
export function advisorFor(i: AdvisorInput): AdvisorModel {
  if (i.mode === 'off') return ''
  if (i.mode === 'opus') return 'opus'
  if (i.mode === 'fable') return i.fableOk ? 'fable' : 'opus'
  const isHard = i.tier === 'complex' || i.tier === 'critical'
  const want: AdvisorModel = isHard && RANK[i.model] < RANK.Opus ? 'opus' : ''
  if (want === i.current) return want
  if (i.contextTokens < 30_000) return want
  if (i.contextTokens < 100_000 && want !== '') return want
  return i.current
}

// ---------- the judge ----------
const JUDGE_SYSTEM = `You route each request to the right AI model. Rate how much reasoning the assistant's NEXT reply needs.
Reply with exactly one line: <label> | <reason in at most 8 words>
Add " | weak" at the end only when the request says the assistant's previous reply was wrong, poor, incomplete or not what was asked ("that's wrong", "too basic", "you missed the point", "not what I asked", "ভুল হয়েছে"). Do not add it when the user retries something that failed for an outside reason: a flaky test, a network or server error, a timeout, a crash, a rate limit, a command that errored ("try again", "run it again" after a failure). Do not add it for new requests or changes of mind.
Labels, with examples:
trivial: greeting, thanks, yes/no, acknowledging, one simple fact. "thanks!", "what's today's date?"
routine: a small, clear, mechanical job. "rename this file", "fix the typo in line 3", "translate this paragraph", "summarise this email", "run the tests", "commit this".
standard: normal writing, coding or analysis that needs some thought. "write a cover letter for this job", "add a search box to this page", "explain this error".
complex: multi-step planning, debugging, design or architecture, research synthesis, strategy, careful judgement, building a feature across several files. "plan the rebuild", "why does this crash only on Windows?", "review this pull request".
critical: the reply itself carries real risk: legal, financial, medical or security advice; an irreversible action (deleting, force-pushing, publishing, sending); a big personal or business decision. Ordinary building, debugging or checking work that merely mentions money, auth, data or security is complex, not critical.
Short replies such as "yes", "ok", "go ahead", "continue" or "make it shorter": rate the specific next step they approve, using the recent conversation, not the whole project. Approving one small mechanical step (a rename, a commit, running tests, a shorter version) is routine. Approving a multi-step plan, or continuing hard debugging, is complex. Approving an irreversible action is critical.
Earlier file edits or tool use do not by themselves make a request harder.
If truly unsure between two labels, choose the higher; otherwise choose the label that fits best.
When past corrections from this user are given, follow them for similar requests.`

// Free fallback when the Haiku call fails.
const ROUTINE = /\b(fix (a |the )?typo|rename|reformat|format|translate|summari[sz]e|shorten|proofread|spell ?check|list|convert|tidy|clean up|move|copy|delete|count|what is|quick question)\b/i
const HEAVY = /\b(plan|strategy|architect|design|research|analy[sz]e|compare|decide|debug|why does|root cause|business model|review|build|implement)\b/i
// Pure: only a whole message that is a greeting or thanks. "ok" and "yes" are
// left out: they approve a step, so they depend on the conversation.
export function quickTier(text: string): Tier | null {
  return /^(thanks|thank you|thx|cheers|hi|hello|hey)[\s!.]*$/i.test(text.trim()) ? 'trivial' : null
}

export function ruleTier(text: string): Tier {
  const t = text.trim()
  if (HEAVY.test(t)) return 'complex'
  if (/^(thanks|thank you|ok|okay|cool|great|hi|hello)\b/i.test(t) && t.length < 40) return 'trivial'
  if (ROUTINE.test(t) || t.length < 60) return 'routine'
  return 'standard'
}

export function parseJudge(text: string): { tier: Tier; reason: string; isWeak: boolean } | null {
  const m = text.trim().match(/^\**\s*(trivial|routine|standard|complex|critical)\**\s*[|:-]\s*(.*)$/im)
  if (!m) return null
  let rest = (m[2] ?? '').trim()
  const WEAK = /\|\s*\**weak\**\s*\.?$/i
  const isWeak = WEAK.test(rest)
  if (isWeak) rest = rest.replace(WEAK, '').trim()
  return { tier: (m[1] ?? 'standard').toLowerCase() as Tier, reason: rest.replace(/[.\s]+$/, '').slice(0, 80), isWeak }
}

// ---------- learning: lessons from your corrections ----------
const MAX_LESSONS = 40

// Pure: add or replace a lesson (same message text replaces), newest last, capped.
export function addLesson(list: readonly Lesson[], l: Lesson): Lesson[] {
  const key = l.text.trim().toLowerCase()
  return [...list.filter(x => x.text.trim().toLowerCase() !== key), l].slice(-MAX_LESSONS)
}

// Pure: up to three past lessons that share at least two words with the request.
export function relatedLessons(text: string, list: readonly Lesson[], skip = ''): Lesson[] {
  const typed = new Set(words(text))
  if (typed.size === 0) return []
  return list
    .filter(l => l.text !== skip)
    .map(l => ({ l, n: words(l.text).filter(w => typed.has(w)).length }))
    .filter(x => x.n >= 2)
    .sort((a, b) => b.n - a.n || b.l.at - a.l.at)
    .slice(0, 3)
    .map(x => x.l)
}

// What a forced model says about the message just judged, or null when it says nothing.
export function tierForForce(force: ModelName, judged: ModelName): Tier | null {
  if (force === judged) return null
  const isUp = RANK[force] > RANK[judged]
  if (force === 'Haiku') return 'trivial'
  if (force === 'Sonnet') return isUp ? 'standard' : 'routine'
  if (force === 'Opus') return isUp ? 'complex' : null
  return 'critical'
}

// Pure: word -> skill counts, one more pick of `skill` after typing `text`; capped at 300 words.
export function recordSkill(map: Learn['skillWords'], text: string, skill: string): Learn['skillWords'] {
  const out: Learn['skillWords'] = { ...map }
  for (const w of [...new Set(words(text))].slice(0, 12)) out[w] = { ...(out[w] ?? {}), [skill]: (out[w]?.[skill] ?? 0) + 1 }
  const keys = Object.keys(out)
  if (keys.length > 300) {
    const total = (k: string) => Object.values(out[k] ?? {}).reduce((a, b) => a + b, 0)
    keys.sort((a, b) => total(a) - total(b)).slice(0, keys.length - 300).forEach(k => delete out[k])
  }
  return out
}

export function lessonBlock(list: readonly Lesson[]): string {
  if (list.length === 0) return ''
  return `Past corrections from this user:\n${list.map(l => `- "${l.text.slice(0, 120)}" → ${l.tier}`).join('\n')}`
}

type Msg = { role: string; text: string; toolUses?: readonly { name?: string; tool?: string }[] }

// Pure: the recent conversation, short, for the judge: the last two exchanges
// and the tools the assistant used lately.
export function judgeContext(msgs: readonly Msg[]): string {
  const recent = msgs.filter(m => (m.role === 'user' || m.role === 'assistant') && (m.text.trim() || m.toolUses?.length)).slice(-4)
  const lines = recent
    .filter(m => m.text.trim())
    .map(m => {
      const t = m.text.trim().replace(/\s+/g, ' ')
      return m.role === 'user' ? `User: ${t.slice(0, 300)}` : `Assistant: …${t.slice(-500)}`
    })
  const tools = [
    ...new Set(
      msgs
        .slice(-6)
        .filter(m => m.role === 'assistant')
        .flatMap(m => (m.toolUses ?? []).map(u => u.name ?? u.tool ?? ''))
        .filter(Boolean),
    ),
  ]
  return [
    lines.length ? `Recent conversation:\n${lines.join('\n')}` : '',
    tools.length ? `Tools the assistant used lately: ${tools.slice(0, 8).join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

async function judge(
  $: EngineInterface,
  text: string,
  contextTokens: number,
  lessons: readonly Lesson[] = [],
  withChat = true,
): Promise<{ tier: Tier; reason: string; by: 'haiku' | 'rules'; isWeak: boolean; learned: boolean }> {
  // Rules first: a bare greeting or thanks needs no model call.
  const quick = quickTier(text)
  if (quick) return { tier: quick, reason: 'a greeting or thanks', by: 'rules', isWeak: false, learned: false }
  let context = ''
  try {
    if (!withChat) throw new Error('no chat context wanted')
    const msgs = await $.session.messages()
    if (!('deny' in msgs)) context = judgeContext(msgs as readonly Msg[])
  } catch {
    // context is a bonus
  }
  const related = relatedLessons(text, lessons)
  const prompt = [
    related.length ? `${lessonBlock(related)}\n` : '',
    context ? `${context}\n` : '',
    `Request to rate:\n${text.slice(0, 3000)}`,
    `\nThe conversation so far is about ${Math.round(contextTokens / 1000)}k tokens long.`,
  ].join('\n')
  try {
    const r = await $.model.complete({ model: 'haiku', system: JUDGE_SYSTEM, prompt, maxTokens: 40, timeoutMs: 4000 })
    if (r.isAnswered) {
      const parsed = parseJudge(r.text)
      if (parsed) return { ...parsed, by: 'haiku', learned: related.length > 0 }
    }
  } catch {
    // fall through to the free rules
  }
  // A lesson for this very message beats the word rules when Haiku is away.
  const exact = lessons.find(l => l.text.trim().toLowerCase() === text.trim().toLowerCase())
  return { tier: exact?.tier ?? ruleTier(text), reason: 'simple rules (Haiku unavailable)', by: 'rules', isWeak: false, learned: !!exact }
}

// One decision per main-loop turn, applied to every step of that turn.
const decisions = new Map<string, Promise<Decision | null>>()
let lastModel: ModelName | null = null

// ---------- learning, kept across sessions in $.store ----------
let lastJudged: { text: string; tier: Tier; model: ModelName; at: number } | null = null

async function setLearn($: EngineInterface, l: Learn) {
  learnedSkills = l.skillWords
  await update($, learnA, () => l)
  await $.store.set('learn', l)
}
async function learn($: EngineInterface, fn: (l: Learn) => Learn) {
  await setLearn($, fn(await read($, learnA)))
}
// One lesson: this message deserved this level. Messages too short to say
// anything on their own ("go ahead") teach nothing.
async function teach($: EngineInterface, text: string, tier: Tier, why: Lesson['why']) {
  const t = text.trim().slice(0, 300)
  if (words(t).length < 2) return
  const at = await $.clock.now()
  await learn($, l => ({ ...l, lessons: addLesson(l.lessons, { text: t, tier, why, at }), unseen: l.unseen + 1 }))
}

const WEEK = 7 * 24 * 3600e3
// Once a week, with 8 or more lessons: judge each lesson's message again
// (shown the other lessons, not its own) and count how many come out right.
async function weeklyCheck($: EngineInterface) {
  const l = await read($, learnA)
  const now = await $.clock.now()
  if (l.lessons.length < 8 || (l.report && now - l.report.at < WEEK)) return
  let right = 0
  const missed: string[] = []
  for (const lesson of l.lessons) {
    const others = l.lessons.filter(x => x !== lesson)
    const j = await judge($, lesson.text, 0, others, false)
    if (j.by !== 'haiku') return // Haiku away: try another day
    if (j.tier === lesson.tier) right++
    else missed.push(`"${lesson.text.slice(0, 100)}" should be ${lesson.tier}, judged ${j.tier}`)
  }
  await learn($, x => ({ ...x, report: { at: now, right, total: l.lessons.length, missed: missed.slice(0, 10) } }))
}

// ---------- Fable: can this account use it? (one tiny call a day) ----------
const DAY = 24 * 3600e3
const FABLE_NO = new Set(['invalid_request', 'model_not_found', 'authentication_failed', 'billing_error', 'oauth_org_not_allowed'])

async function checkFable($: EngineInterface) {
  const now = await $.clock.now()
  if (asModel(await $.session.model()) === 'Fable') return setFable($, true, now)
  const saved = (await $.store.get('fable')) as { ok?: boolean; at?: number } | undefined
  if (saved && typeof saved.at === 'number' && now - saved.at < DAY) {
    await update($, fableOkA, () => saved.ok === true)
    return
  }
  try {
    const r = await $.model.complete({ model: 'fable', prompt: 'Reply with: OK', maxTokens: 1, timeoutMs: 8000 })
    if (r.isAnswered || r.reason === 'empty-reply') return setFable($, true, now)
    if (r.reason === 'api-error' && (FABLE_NO.has(r.error) || r.status === 403 || r.status === 404)) return setFable($, false, now)
    // Busy or offline: no verdict; try again next session.
  } catch {
    // Refused before sending (not on this account's list of models).
    return setFable($, false, now)
  }
}
async function setFable($: EngineInterface, ok: boolean, at: number) {
  await update($, fableOkA, () => ok)
  await $.store.set('fable', { ok, at })
}

// ---------- the advisor, applied ----------
async function applyAdvisor($: EngineInterface, want: AdvisorModel) {
  const a = await read($, advisorA)
  if (!a.isAvailable || want === a.current) return
  try {
    await $.command.run({ command: 'advisor', args: want || 'off' })
    await update($, advisorA, x => ({ ...x, current: want }))
  } catch {
    // leave it as it was
  }
}

// ---------- pace ----------
const WINDOW_MS: Record<string, number> = { five_hour: 5 * 3600e3, seven_day: 7 * 24 * 3600e3 }
const clock = (ms: number, withDay: boolean) => {
  const d = new Date(ms)
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return withDay ? `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}` : time
}

type Hint = { id: string; text: string; color?: string; wrapUp?: boolean }

function paceHint(u: Usage | null, now: number): Hint | null {
  for (const l of u?.limits ?? []) {
    const len = WINDOW_MS[l.kind]
    if (!len || !l.resetsAt || l.percent < 15 || l.percent >= 100) continue
    const reset = new Date(l.resetsAt).getTime()
    if (Number.isNaN(reset)) continue
    const elapsed = now - (reset - len)
    if (elapsed < 15 * 60e3) continue
    const hitAt = now + ((100 - l.percent) / l.percent) * elapsed
    if (hitAt >= reset) continue
    const isWeek = l.kind === 'seven_day'
    return {
      id: `pace-${l.kind}-${Math.round(hitAt / 600e3)}`,
      text: `At this pace you'll reach your ${isWeek ? 'weekly' : '5-hour'} limit around ${clock(hitAt, isWeek)}, before it resets at ${clock(reset, isWeek)}.`,
      color: 'warning',
    }
  }
  return null
}

function pickHint(u: Usage | null, r: Router, now: number): Hint | null {
  const ctx = u?.contextPercent ?? 0
  const fiveHour = u?.limits.find(l => l.kind === 'five_hour')?.percent ?? 0
  if (ctx >= 80) {
    return {
      id: 'fresh-high',
      text: `This chat is ${ctx}% full, and every message re-sends all of it. Wrap up, then start a new chat (Ctrl+N).`,
      color: 'warning',
      wrapUp: true,
    }
  }
  const pace = paceHint(u, now)
  if (pace) return pace
  if (ctx >= 60) {
    return {
      id: 'fresh-mid',
      text: `This chat is ${ctx}% full, and every message re-sends all of it. Wrap up, then start a new chat (Ctrl+N).`,
      wrapUp: true,
    }
  }
  if (r.mode !== 'auto' && fiveHour >= 75) {
    return { id: 'limit', text: `${Math.round(fiveHour)}% of your 5-hour allowance is used. Turning the router back to Auto makes the rest last longer.`, color: 'warning' }
  }
  return null
}

// ---------- skills that match what you type (word matching, no tokens) ----------
const STOP = new Set(
  'this that with from your have will what when where which their there them they then than into also only must should could would about after before every other these those such some more most make made using used uses user users want wants need needs like just even does done skill skills claude file files help task tasks thing things work working create creating write writing whenever trigger triggers include includes including mention mentions anything something whether while because however without within being been were here each same both very much many well good best always never instead rather simple asks asked request requests please plugin plugins tool tools code'.split(
    ' ',
  ),
)
export const words = (t: string) => (t.toLowerCase().match(/[a-zঀ-৿]{4,}/g) ?? []).filter(w => !STOP.has(w))

// Shortcuts: a phrase that clearly calls for a skill, by the skill's name (or
// the part after its plugin's colon). The first of these that exists wins.
const BOOSTS: Array<[RegExp, string[]]> = [
  [/\b(word doc|docx|word document|\.dotx)\b/i, ['docx']],
  [/\b(excel|spreadsheet|xlsx|csv)\b/i, ['xlsx']],
  [/\b(powerpoint|pptx|slide ?deck|slides|presentation)\b/i, ['pptx']],
  [/\bpdfs?\b/i, ['pdf']],
  [/\b(cv|resume|cover letter|job application|apply for)\b/i, ['job-application-writer']],
  [/\b(research|literature review|compare (the )?options)\b/i, ['deep-research']],
  [/\b(humani[sz]e|sounds? (like )?ai|ai-sounding|robotic)\b/i, ['humanizer']],
  [/\b(teach me|explain how|quiz me|flashcards?|eli5)\b/i, ['learn']],
  [/\b(new skill|make a skill|create a skill|improve (my|the) skill)\b/i, ['skill-creator']],
  [/\b(where did my tokens|token usage|explain (my )?usage)\b/i, ['explain-usage']],
  [/\b(chart|graph|plot|dashboard)\b/i, ['dataviz']],
  [/\b(poster|artwork|visual art)\b/i, ['canvas-design']],
  [/\b(grant|funder|donor)\b/i, ['grant-proposal-writing']],
  [/\b(review (my|the|this) (code|diff|changes|pr|pull request))\b/i, ['code-review']],
  [/\b(security (review|check|audit)|vulnerab\w*)\b/i, ['security-review']],
  [/\b(simplify|refactor|clean ?up (the |my )?code)\b/i, ['simplify']],
  [/\b(bangla|bengali)\b|[ঀ-৿]/i, ['upgp:translate', 'translate']],
  [/\b(brac|upg|ultra[- ]poor|graduation (programme|program|approach))\b/i, ['upgp:programme', 'programme']],
  [/\b(fact[- ]check|check (the )?(figures|numbers|stats))\b/i, ['upgp:facts', 'facts']],
  [/\b(safeguarding|consent form)\b/i, ['upgp:safeguarding', 'safeguarding']],
  [/\b(memo|proposal|report|handbook|policy doc)\b/i, ['docs']],
  [/\b(browser test|playwright|end-to-end test|e2e)\b/i, ['playwright-cli']],
  [/\b(glance|my mod|a mod|status line|theme|slash command)\b/i, ['plugin-authoring']],
  [/\b(settings\.json|permission rule|allow (the )?command|hook)\b/i, ['update-config']],
  [/\b(every (day|week|morning|monday)|recurring|on a schedule|schedule (a|it))\b/i, ['schedule']],
]

let skills: Array<SkillHit & { words: Set<string>; nameWords: Set<string> }> = []

let learnedSkills: Learn['skillWords'] = {}

export function matchSkills(text: string, list = skills, learned: Learn['skillWords'] = learnedSkills): SkillHit[] {
  if (text.trim().length < 12 || text.trimStart().startsWith('/')) return []
  const out: SkillHit[] = []
  const add = (s: SkillHit) => {
    if (!out.some(o => o.name === s.name)) out.push({ name: s.name, blurb: s.blurb })
  }
  for (const [re, names] of BOOSTS) {
    if (!re.test(text)) continue
    for (const n of names) {
      const hit = list.find(s => s.name === n || s.name.endsWith(`:${n}`))
      if (hit) {
        add(hit)
        break
      }
    }
  }
  // Words in the skill's own name count double; words you have used before
  // picking a skill count up to double too; three points to suggest it.
  const typed = new Set(words(text))
  const mine = (w: string, name: string) => Math.min(learned[w]?.[name] ?? 0, 2)
  list
    .map(s => ({ s, score: [...typed].reduce((n, w) => n + (s.nameWords.has(w) ? 2 : s.words.has(w) ? 1 : 0) + mine(w, s.name), 0) }))
    .filter(x => x.score >= 3)
    .sort((a, b) => b.score - a.score || a.s.words.size - b.s.words.size)
    .forEach(x => add(x.s))
  return out.slice(0, 3)
}

export function toSkill(c: { name: string; description: string }) {
  return {
    name: c.name,
    blurb: (c.description.split(/(?<=\.)\s/)[0] ?? '').slice(0, 100),
    words: new Set([...words(c.name.replace(/[:_-]/g, ' ')), ...words(c.description)]),
    nameWords: new Set(words((c.name.split(':').pop() ?? c.name).replace(/[_-]/g, ' '))),
  }
}

let lastDraftKey = ''
async function refreshDraft($: EngineInterface, text: string) {
  const d: Draft = { skills: matchSkills(text.trim()) }
  const key = JSON.stringify(d)
  if (key === lastDraftKey) return
  lastDraftKey = key
  await update($, draftA, () => d)
}

async function loadSkills($: EngineInterface) {
  const cmds = await $.command.list()
  const hasAdvisor = cmds.some(c => c.name === 'advisor')
  await update($, advisorA, a => (a.isAvailable === hasAdvisor ? a : { ...a, isAvailable: hasAdvisor }))
  skills = cmds
    .filter(c => c.source !== 'builtin' && c.plugin !== P)
    .map(toSkill)
    .sort((a, b) => a.name.localeCompare(b.name))
  await update($, skillListA, () => skills.map(s => ({ name: s.name, blurb: s.blurb })))
}

// ---------- agents running now ----------
const kTokens = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
let lastAgentsKey = ''

async function refreshAgents($: EngineInterface) {
  const list = await $.agent.list()
  const lines: AgentLine[] = list
    .filter(a => a.status === 'running' || a.status === 'pending' || a.status === 'waiting')
    .map(a => ({ id: a.id, model: a.model ? modelName(a.model) : '', tokens: a.tokenCount, doing: a.description }))
  const key = JSON.stringify(lines)
  if (key === lastAgentsKey) return
  lastAgentsKey = key
  await update($, agentsA, () => lines)
}

// ---------- this project's Current state note ----------
export function parseNote(text: string): ProjectNote | null {
  const all = text.split(/\r?\n/)
  const start = all.findIndex(l => /^##\s+Current state\s*$/i.test(l.trim()))
  if (start === -1) return null
  const lines: string[] = []
  let updated = ''
  for (const raw of all.slice(start + 1)) {
    const l = raw.trim()
    if (/^##\s/.test(l) || l.startsWith('<!--')) break
    if (!l || /^#{3,}\s/.test(l)) continue
    const m = l.match(/^_[^_]*?(\d{1,2} [A-Za-z]+ \d{4})[^_]*_$/)
    if (m) {
      updated = m[1] ?? ''
      continue
    }
    if (/^_.*_$/.test(l)) continue
    lines.push(l.replace(/^[-*]\s+|^\d+\.\s+/, ''))
  }
  return lines.length ? { lines: lines.slice(0, 8), updated } : null
}

let lastNoteKey = ''
async function refreshNote($: EngineInterface) {
  const root = await $.session.root()
  const isProject = !/scratch-workspaces|\\AppData\\Local\\Temp\\/i.test(root)
  if (isProject !== (await read($, isProjectA))) await update($, isProjectA, () => isProject)
  const path = `${root}\\CLAUDE.md`
  const note = isProject && (await $.fs.exists(path)) ? parseNote(await $.fs.read(path)) : null
  const key = JSON.stringify(note)
  if (key === lastNoteKey) return
  lastNoteKey = key
  await update($, noteA, () => note)
}

async function setLayout($: EngineInterface, layout: string) {
  await update($, layoutA, () => layout)
  await update($, moreOpenA, () => false)
  await $.store.set('layout', layout)
  if (layout === 'widget') await $.ui.open({ id: PANE, title: 'Glance', placement: 'widget' })
  else await $.ui.close({ id: PANE })
}

const ADVISOR_LABEL: Record<Advisor['mode'], string> = { auto: 'Auto', off: 'Off', opus: 'Opus', fable: 'Fable' }

// Pure: "Haiku 12 · Sonnet 8 · Opus 3", strongest last; '' before any reply.
export function tallyText(t: Record<string, number>): string {
  return (['Haiku', 'Sonnet', 'Opus', 'Fable'] as const)
    .filter(m => (t[m] ?? 0) > 0)
    .map(m => `${m} ${t[m]}`)
    .join(' · ')
}

// where: 'strip' (above the message box) or 'pane' (the expanded pop-out)
async function drawGlance($: EngineInterface, el: any, where: 'strip' | 'pane') {
  const { Box, Text, Button, Progress } = el
  const u = await read($, usageA)
  const d = await read($, draftA)
  const showAll = await read($, showAllA)
  const dismissed = await read($, dismissedA)
  const agents = await read($, agentsA)
  const note = await read($, noteA)
  const isProject = await read($, isProjectA)
  const noteOpen = await read($, noteOpenA)
  const r = await read($, routerA)
  const adv = await read($, advisorA)
  const fableOk = await read($, fableOkA)
  const tally = tallyText(await read($, tallyA))
  const moreOpen = await read($, moreOpenA)
  const lrn = await read($, learnA)
  const learnOpen = await read($, learnOpenA)
  const hint = pickHint(u, r, await $.clock.now())
  const visibleHint = hint && hint.id !== dismissed ? hint : null

  const use = (name: string) => async () => {
    const box = await $.prompt.read()
    const rest = box.text.replace(/^\/\S+\s*/, '')
    if (rest.trim()) await learn($, l => ({ ...l, skillWords: recordSkill(l.skillWords, rest, name) }))
    await $.prompt.fill({ text: `/${name} ${rest}` })
    await update($, showAllA, () => false)
  }
  const setMode = (mode: Router['mode'], force: Router['force']) => async () => {
    // Forcing a model within two minutes of an Auto pick is a correction of that pick.
    if (r.mode === 'auto' && mode === 'force' && force && lastJudged && (await $.clock.now()) - lastJudged.at < 120e3) {
      const t = tierForForce(force, lastJudged.model)
      if (t) await teach($, lastJudged.text, t, 'override')
    }
    await update($, routerA, x => ({ ...x, mode, force, boost: mode === 'auto' ? x.boost : false }))
    await $.store.set('router', { mode, force })
  }
  const setAdvisor = (mode: Advisor['mode']) => async () => {
    await update($, advisorA, x => ({ ...x, mode, isPicking: false }))
    await $.store.set('advisor', mode)
    // A fixed choice applies now; Auto decides at your next message.
    if (mode !== 'auto') await applyAdvisor($, advisorFor({ mode, tier: 'standard', model: 'Sonnet', current: adv.current, contextTokens: 0, fableOk }))
  }
  const section = (label: string) => (
    <Text size="caption" weight="medium" dimColor>
      {label.toUpperCase()}
    </Text>
  )

  const meters = [
    ...(u?.limits ?? []).map(l => ({
      key: l.kind,
      label: [LIMIT_SHORT[l.kind] ?? l.kind, resetText(l.resetsAt)].filter(Boolean).join(' · '),
      pct: Math.round(l.percent),
    })),
    ...(u?.contextPercent !== undefined ? [{ key: 'ctx', label: 'This chat', pct: u.contextPercent }] : []),
  ]

  // Router: which choice is active, as a segmented control. Fable shows only
  // when this account can use it (or when it is already the forced choice).
  const choices: Array<{ key: string; label: string; mode: Router['mode']; force: Router['force'] }> = [
    { key: 'auto', label: 'Auto', mode: 'auto', force: '' },
    { key: 'opus', label: 'Opus', mode: 'force', force: 'Opus' },
    { key: 'sonnet', label: 'Sonnet', mode: 'force', force: 'Sonnet' },
    { key: 'haiku', label: 'Haiku', mode: 'force', force: 'Haiku' },
    ...(fableOk || r.force === 'Fable' ? [{ key: 'fable', label: 'Fable', mode: 'force' as const, force: 'Fable' as const }] : []),
    { key: 'off', label: 'Off', mode: 'paused', force: '' },
  ]
  const isActive = (c: (typeof choices)[number]) => c.mode === r.mode && (c.mode !== 'force' || c.force === r.force)
  const last = r.last
  const canStepUp = r.mode === 'auto' && last !== null && !(last.tier === 'critical')

  const decisionText = r.isJudging
    ? 'Judging your message…'
    : r.mode === 'paused'
      ? 'Off: your model picker decides.'
      : last
        ? ''
        : r.mode === 'force'
          ? `Every reply uses ${r.force}.`
          : 'Ready for your next message.'

  const advisorChoices: Advisor['mode'][] = ['auto', 'off', 'opus', ...(fableOk || adv.mode === 'fable' ? (['fable'] as const) : [])]
  const advisorNow = adv.current ? `${adv.current === 'fable' ? 'Fable' : 'Opus'} on` : 'off now'

  return (
    <Box flexDirection="column" rowGap="md" paddingY="xs">
      {/* Row 1: meters on the left, Current state on the right */}
      <Box key="row1" flexDirection="row" flexWrap="wrap" columnGap="xl" rowGap="sm" alignItems="flex-start" justifyContent="space-between">
        <Box key="meters" flexDirection="row" columnGap="lg" alignItems="flex-start">
          {meters.length > 0 ? (
            meters.map(m => (
              <Box key={`m-${m.key}`} width={17}>
                <Progress label={m.label} value={m.pct} max={100} valueText={`${m.pct}%`} color={barColor(m.pct)} />
              </Box>
            ))
          ) : (
            <Text key="waiting" size="caption" dimColor>
              Usage appears after Claude's first reply.
            </Text>
          )}
        </Box>
        {note ? (
          <Box key="note" flexDirection="column" rowGap="xs" width={44} flexShrink={1}>
            <Box flexDirection="row" columnGap="sm" alignItems="center">
              {section(note.updated ? `Current state · ${note.updated}` : 'Current state')}
              <Button key="note-toggle" plain dimColor label={noteOpen ? 'Hide' : 'Show all'} onPress={() => update($, noteOpenA, v => !v)} />
              <Button key="note-update" plain label="Update" onPress={() => $.prompt.fill({ text: 'wrap up' })} />
            </Box>
            {noteOpen ? null : (
              <Text size="caption" wrap="wrap" maxLines={2}>
                {note.lines[0] ?? ''}
              </Text>
            )}
          </Box>
        ) : isProject ? (
          <Box key="note-none" flexDirection="column" rowGap="xs" width={44} flexShrink={1}>
            {section('Current state')}
            <Box flexDirection="row" columnGap="sm" alignItems="center">
              <Text size="caption" dimColor>
                No note yet.
              </Text>
              <Button key="note-add" plain label="Add one" onPress={() => $.prompt.fill({ text: 'wrap up' })} />
            </Box>
          </Box>
        ) : null}
      </Box>

      {noteOpen && note ? (
        <Box key="note-lines" flexDirection="column" rowGap="xs">
          {note.lines.map((l, i) => (
            <Text key={`nl-${i}`} size="caption" wrap="wrap">
              {`• ${l}`}
            </Text>
          ))}
        </Box>
      ) : null}

      {/* Row 2: router, its decision and why; advisor; then agents, skills and the ⋯ button */}
      <Box key="row2" flexDirection="row" flexWrap="wrap" columnGap="lg" rowGap="sm" alignItems="center" justifyContent="space-between">
        <Box key="router" flexDirection="row" flexWrap="wrap" columnGap="sm" rowGap="xs" alignItems="center" flexShrink={1}>
          {section('Router')}
          {choices.map(c => (
            <Button
              key={`rc-${c.key}`}
              label={c.label}
              variant={isActive(c) ? 'primary' : undefined}
              plain={isActive(c) ? undefined : true}
              dimColor={!isActive(c)}
              onPress={setMode(c.mode, c.force)}
            />
          ))}
          {decisionText ? (
            <Text key="state" size="caption" dimColor>
              {decisionText}
            </Text>
          ) : last ? (
            <Box key="decision" flexDirection="row" columnGap="sm" alignItems="center" flexShrink={1}>
              <Text size="caption" weight="semibold" color={MODEL_COLOR[last.model]} wrap="truncate-end">
                {`● ${last.model}`}
              </Text>
              <Text size="caption" dimColor wrap="truncate-end">
                {[last.effort, last.tier, last.steppedUp ? 'stepped up' : '', last.learned ? 'from your lessons' : '', last.note].filter(Boolean).join(' · ')}
              </Text>
              {last.reason && last.judgedBy !== 'you' ? (
                <Text key="why" size="caption" wrap="truncate-end">
                  {`“${last.reason}”`}
                </Text>
              ) : null}
            </Box>
          ) : null}
          {canStepUp ? (
            <Button
              key="step-up"
              plain={r.boost ? undefined : true}
              variant={r.boost ? 'primary' : undefined}
              label={r.boost ? 'Next reply: stronger ✓' : 'Step up'}
              onPress={async () => {
                // Stepping up says the last message deserved more; undoing takes the lesson back.
                if (lastJudged) {
                  const j = lastJudged
                  if (!r.boost) await teach($, j.text, stepUp(j.tier), 'step-up')
                  else await learn($, l => ({ ...l, lessons: l.lessons.filter(x => !(x.text === j.text.trim().slice(0, 300) && x.why === 'step-up')) }))
                }
                await update($, routerA, x => ({ ...x, boost: !x.boost }))
              }}
            />
          ) : null}
        </Box>
        <Box key="right" flexDirection="row" flexWrap="wrap" columnGap="lg" rowGap="xs" alignItems="center">
          {adv.isAvailable ? (
            <Box key="advisor" flexDirection="row" columnGap="sm" alignItems="center">
              {section('Advisor')}
              {adv.isPicking ? (
                advisorChoices.map(m => (
                  <Button
                    key={`ad-${m}`}
                    label={ADVISOR_LABEL[m]}
                    variant={m === adv.mode ? 'primary' : undefined}
                    plain={m === adv.mode ? undefined : true}
                    onPress={setAdvisor(m)}
                  />
                ))
              ) : (
                <Button key="advisor-pick" variant="secondary" label={`${ADVISOR_LABEL[adv.mode]} ▾`} onPress={() => update($, advisorA, x => ({ ...x, isPicking: true }))} />
              )}
              {adv.isPicking ? null : (
                <Text key="advisor-now" size="caption" dimColor>
                  {advisorNow}
                </Text>
              )}
            </Box>
          ) : null}
          {tally ? (
            <Text key="tally" size="caption" dimColor>
              {tally}
            </Text>
          ) : null}
          {!lrn.silent && lrn.lessons.length > 0 ? (
            <Button
              key="learned"
              plain={lrn.unseen > 0 ? undefined : true}
              variant={lrn.unseen > 0 ? 'secondary' : undefined}
              dimColor={lrn.unseen === 0}
              label={`Learned ${lrn.lessons.length}${lrn.unseen > 0 ? ` (+${lrn.unseen})` : ''}`}
              onPress={async () => {
                await update($, learnOpenA, v => !v)
                await learn($, l => ({ ...l, unseen: 0 }))
              }}
            />
          ) : null}
          {agents.length > 0 ? (
            <Box key="agents-mark" flexDirection="row" columnGap="sm" alignItems="center">
              {section('Agents')}
              <Text size="caption" color="claude">
                {`${agents.length} running`}
              </Text>
            </Box>
          ) : null}
          {d.skills.length > 0 ? (
            <Box key="skills" flexDirection="row" columnGap="sm" alignItems="center">
              {section('Could help')}
              {d.skills.map(s => (
                <Button key={`s-${s.name}`} variant="secondary" label={s.name.split(':').pop() ?? s.name} onPress={use(s.name)} />
              ))}
            </Box>
          ) : null}
          {where === 'strip' ? (
            <Button key="more" plain dimColor label={moreOpen ? '×' : '⋯'} onPress={() => update($, moreOpenA, v => !v)} />
          ) : (
            <Button key="dock" variant="secondary" label="Dock above message box" onPress={() => setLayout($, 'strip')} />
          )}
        </Box>
      </Box>

      {moreOpen || where === 'pane' ? (
        <Box key="more-row" flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center" justifyContent="flex-end">
          <Button key="toggle-skills" plain dimColor label={showAll ? 'Hide skills' : 'Browse skills'} onPress={() => update($, showAllA, v => !v)} />
          {lrn.silent ? <Button key="learn-show" plain dimColor label="What Glance learned" onPress={() => update($, learnOpenA, v => !v)} /> : null}
          {where === 'strip' ? <Button key="slim" variant="secondary" label="Slim line" onPress={() => setLayout($, 'slim')} /> : null}
          {where === 'strip' ? <Button key="popout" variant="secondary" label="Pop out" onPress={() => setLayout($, 'widget')} /> : null}
        </Box>
      ) : null}

      {agents.length > 0 ? (
        <Box key="agents" flexDirection="column" rowGap="xs">
          {agents.slice(0, 3).map(a => (
            <Box key={`ag-${a.id}`} flexDirection="row" columnGap="sm" alignItems="center">
              <Text color={a.model in MODEL_COLOR ? MODEL_COLOR[a.model as ModelName] : 'claude'}>●</Text>
              <Text size="caption" weight="semibold">
                {a.model || 'Agent'}
              </Text>
              <Text size="caption" dimColor>
                {a.tokens > 0 ? `${kTokens(a.tokens)} tokens` : 'starting'}
              </Text>
              <Text size="caption" wrap="truncate-end">
                {a.doing}
              </Text>
            </Box>
          ))}
        </Box>
      ) : null}

      {learnOpen ? (
        <Box key="learn-list" flexDirection="column" rowGap="xs">
          <Box flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center">
            {section('What Glance learned')}
            <Text size="caption" dimColor>
              {lrn.report
                ? `Weekly check: ${lrn.report.right} of ${lrn.report.total} lessons judged right.`
                : 'Weekly check runs once there are 8 or more lessons.'}
            </Text>
            {lrn.report && lrn.report.missed.length >= 2 ? (
              <Button
                key="improve"
                plain
                label="Improve rules"
                onPress={() =>
                  $.prompt.fill({
                    text: `Improve Glance's router judge rules (E:\\Claude\\Mods\\glance\\hooks\\register.tsx, JUDGE_SYSTEM) so it gets these right without hurting the rest. Propose the change for my OK first:\n${(lrn.report?.missed ?? []).map(m => `- ${m}`).join('\n')}`,
                  })
                }
              />
            ) : null}
            <Button
              key="silent"
              plain
              dimColor
              label={lrn.silent ? 'Show the Learned button' : 'Learn silently'}
              onPress={async () => {
                await learn($, l => ({ ...l, silent: !l.silent }))
                await update($, learnOpenA, () => false)
              }}
            />
          </Box>
          {lrn.lessons.length === 0 ? (
            <Text size="caption" dimColor>
              Nothing yet. Glance learns when you press Step up, force a model just after an Auto pick, or say a reply was wrong.
            </Text>
          ) : (
            [...lrn.lessons].reverse().map(l => (
              <Box key={`ls-${l.at}`} flexDirection="row" columnGap="sm" alignItems="center">
                <Button
                  key={`forget-${l.at}`}
                  plain
                  dimColor
                  label="×"
                  onPress={() => learn($, x => ({ ...x, lessons: x.lessons.filter(y => y.at !== l.at) }))}
                />
                <Text size="caption" weight="semibold">
                  {l.tier}
                </Text>
                <Text size="caption" wrap="truncate-end">
                  {l.text}
                </Text>
                <Text size="caption" dimColor>
                  {l.why === 'step-up' ? 'you stepped up' : l.why === 'override' ? 'you picked a model' : 'you said it was weak'}
                </Text>
              </Box>
            ))
          )}
        </Box>
      ) : null}

      {visibleHint ? (
        <Box key="hint" flexDirection="row" flexWrap="wrap" columnGap="sm" alignItems="center">
          <Text color={visibleHint.color ?? 'suggestion'}>◆</Text>
          <Text color={visibleHint.color} weight="medium">
            {visibleHint.text}
          </Text>
          {visibleHint.wrapUp ? (
            <Button key="wrap" variant="primary" label="Wrap up" onPress={() => $.prompt.fill({ text: 'wrap up' })} />
          ) : null}
          <Button key="dismiss" plain dimColor label="Dismiss" onPress={() => update($, dismissedA, () => visibleHint.id)} />
        </Box>
      ) : null}

      {showAll ? (
        <Box key="all" flexDirection="column" rowGap="xs">
          {(await read($, skillListA)).slice(0, 40).map(s => (
            <Box key={`a-${s.name}`} flexDirection="row" columnGap="sm" alignItems="center">
              <Button variant="secondary" label={s.name.split(':').pop() ?? s.name} onPress={use(s.name)} />
              <Text size="caption" dimColor wrap="truncate-end">
                {s.blurb}
              </Text>
            </Box>
          ))}
        </Box>
      ) : null}
    </Box>
  )
}

// One slim line: the meters as figures, the router's choice, and the controls.
async function drawSlim($: EngineInterface, el: any) {
  const { Box, Text, Button } = el
  const u = await read($, usageA)
  const r = await read($, routerA)
  const figures = [
    ...(u?.limits ?? []).map(l => `${LIMIT_SHORT[l.kind] ?? l.kind} ${Math.round(l.percent)}%`),
    ...(u?.contextPercent !== undefined ? [`Chat ${u.contextPercent}%`] : []),
  ]
  const worst = Math.max(0, ...(u?.limits ?? []).map(l => l.percent), u?.contextPercent ?? 0)
  return (
    <Box flexDirection="row" columnGap="md" alignItems="center">
      <Text size="caption" color={tone(worst)} dimColor={!tone(worst)}>
        {figures.length ? figures.join('  ·  ') : 'Glance'}
      </Text>
      {r.last && r.mode !== 'paused' ? (
        <Text size="caption" weight="semibold" color={MODEL_COLOR[r.last.model]}>
          {`● ${r.last.model}${r.last.effort ? ` ${r.last.effort}` : ''}`}
        </Text>
      ) : null}
      <Button key="expand" variant="secondary" label="+" onPress={() => setLayout($, 'strip')} />
      <Button key="popout" plain dimColor label="Pop out" onPress={() => setLayout($, 'widget')} />
    </Box>
  )
}

// The widget's small form: read at a glance, no buttons (clicks may not reach it).
async function drawWidget($: EngineInterface, el: any) {
  const { Box, Text } = el
  const u = await read($, usageA)
  const r = await read($, routerA)
  const agents = await read($, agentsA)
  return (
    <Box flexDirection="column" rowGap="xs" paddingX="xs">
      {(u?.limits ?? []).map(l => (
        <Text key={`w-${l.kind}`} size="caption" color={tone(Math.round(l.percent))}>
          {`${LIMIT_SHORT[l.kind] ?? l.kind}  ${Math.round(l.percent)}%`}
        </Text>
      ))}
      {u?.contextPercent !== undefined ? (
        <Text key="w-ctx" size="caption" color={tone(u.contextPercent)}>
          {`Chat  ${u.contextPercent}%`}
        </Text>
      ) : null}
      {r.last && r.mode !== 'paused' ? (
        <Text key="w-model" size="caption" weight="semibold" color={MODEL_COLOR[r.last.model]}>
          {`● ${r.last.model}${r.last.effort ? ` ${r.last.effort}` : ''}`}
        </Text>
      ) : null}
      {agents.length > 0 ? (
        <Text key="w-agents" size="caption" color="claude">
          {`${agents.length} agent${agents.length > 1 ? 's' : ''} running`}
        </Text>
      ) : null}
    </Box>
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await loadSkills($)
    const u = await $.session.usage()
    await update($, usageA, () => toUsage(u.context, u.rateLimits))
    const m = await $.session.model()
    await update($, modelA, () => m)
    // After a reload, the router's last pick is still in the session's state.
    lastModel = lastModel ?? (await read($, routerA)).last?.model ?? asModel(m)
    // The router's and the advisor's modes are remembered across sessions.
    const saved = (await $.store.get('router')) as { mode?: Router['mode']; force?: Router['force'] } | undefined
    if (saved?.mode) await update($, routerA, r => ({ ...r, mode: saved.mode ?? 'auto', force: saved.force ?? '' }))
    const savedAdvisor = (await $.store.get('advisor')) as Advisor['mode'] | undefined
    let current: AdvisorModel = ''
    try {
      const s = await $.settings.read({ key: 'advisorModel' })
      const name = typeof s === 'string' ? modelName(s) : ''
      current = name === 'Fable' ? 'fable' : name ? 'opus' : ''
    } catch {
      // unknown: assume off
    }
    await update($, advisorA, a => ({ ...a, mode: savedAdvisor ?? a.mode, current }))
    await refreshNote($)
    const layout = (await $.store.get('layout')) as string | undefined
    if (layout === 'slim' || layout === 'widget') await update($, layoutA, () => layout)
    if (layout === 'widget') await $.ui.open({ id: PANE, title: 'Glance', placement: 'widget' })
    // Not awaited: the Fable check must never slow the start.
    void checkFable($).catch(() => undefined)
    const savedLearn = (await $.store.get('learn')) as Partial<Learn> | undefined
    if (savedLearn) await setLearn($, { ...NO_LEARN, ...savedLearn })
    void weeklyCheck($).catch(() => undefined)
    return started
  })

  on('session.measure', async ($, e, next) => {
    const now = toUsage(e.context, e.rateLimits)
    await update($, usageA, () => now)
    const m = await $.session.model()
    if (m !== (await read($, modelA))) await update($, modelA, () => m)
    await refreshAgents($)
    return next(e)
  }).catch(($, e, next) => next(e))

  // ---------- router and advisor: judge at the start of each of your turns ----------
  on('turn.start', async ($, e, next) => {
    if (!e.agentId && e.text.trim()) {
      const r = await read($, routerA)
      const adv = await read($, advisorA)
      // The advisor is no longer switched per message (it is deprecated in Claude Code):
      // it stays as you last set it, so only the router needs a judge.
      if (r.mode !== 'paused') {
        const needsJudge = r.mode === 'auto'
        await update($, routerA, x => ({ ...x, isJudging: needsJudge }))
        const u = await read($, usageA)
        const now = await $.clock.now()
        const work = (async (): Promise<Decision | null> => {
          const ctxTokens = u?.contextTokens ?? 0
          const previous = lastJudged
          const lessons = (await read($, learnA)).lessons
          const j = needsJudge
            ? await judge($, e.text, ctxTokens, lessons)
            : { tier: 'standard' as Tier, reason: '', by: 'rules' as const, isWeak: false, learned: false }
          // You said the last reply was poor (not a flaky retry): that message deserved more.
          if (j.isWeak && previous) await teach($, previous.text, stepUp(previous.tier), 'complaint')
          const boosted = r.mode === 'auto' && r.boost
          const tier = boosted ? stepUp(j.tier) : j.tier
          const pick = route({
            tier,
            contextTokens: ctxTokens,
            lastModel,
            fiveHour: u?.limits.find(l => l.kind === 'five_hour')?.percent ?? 0,
            isPaceTight: paceHint(u, now) !== null,
            force: r.mode === 'force' ? r.force : '',
          })
          const advisor: AdvisorModel = adv.isAvailable ? adv.current : ''
          if (r.mode === 'paused') {
            await update($, routerA, x => ({ ...x, isJudging: false }))
            return null
          }
          const d: Decision = {
            tier,
            model: pick.model,
            effort: pick.effort,
            reason: r.mode === 'force' ? 'your choice' : j.reason,
            note: pick.note,
            judgedBy: r.mode === 'force' ? 'you' : j.by,
            advisor,
            steppedUp: boosted,
            learned: j.learned,
          }
          lastModel = d.model
          if (r.mode === 'auto') lastJudged = { text: e.text, tier: j.tier, model: d.model, at: now }
          await update($, routerA, x => ({ ...x, last: d, isJudging: false, boost: false }))
          await update($, tallyA, t => ({ ...t, [d.model]: (t[d.model] ?? 0) + 1 }))
          return d
        })().catch(async () => {
          await update($, routerA, x => ({ ...x, isJudging: false })).catch(() => undefined)
          return null
        })
        decisions.set(e.turnId, work)
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // ---------- router: apply the decision to every step of that turn ----------
  // turn.step streams, so its hook is an async generator that forwards the stream.
  on('turn.step', async function* ($, e, next) {
    const pending = e.agentId ? undefined : decisions.get(e.turnId)
    const d = pending ? await pending : null
    if (!d) return yield* next(e)
    const effort = d.effort === 'low' || d.effort === 'medium' || d.effort === 'high' ? d.effort : undefined
    return yield* next({ ...e, model: ALIAS[d.model], ...(effort && e.effort !== undefined ? { effort } : {}) })
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (!e.agentId) decisions.delete(e.turnId)
    await refreshAgents($)
    if (!e.agentId) await refreshNote($)
    return r
  }).catch(($, e, next) => next(e))

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    await refreshAgents($)
    return r
  }).catch(($, e, next) => next(e))

  // Typed keys and pastes arrive as prompt.edit; recalls, clears and fills as prompt.change.
  on('prompt.edit', async ($, e, next) => {
    const box = await next(e)
    await refreshDraft($, box.text)
    return box
  }).catch(($, e, next) => next(e))

  on('prompt.change', async ($, e, next) => {
    await refreshDraft($, e.text)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    // Typing /skill and some words teaches which words lead you to that skill.
    const m = e.text.match(/^\/(\S+)\s+([\s\S]+)/)
    if (m && skills.some(s => s.name === m[1])) await learn($, l => ({ ...l, skillWords: recordSkill(l.skillWords, m[2] ?? '', m[1] ?? '') }))
    const r = await next(e)
    await refreshDraft($, '')
    return r
  }).catch(($, e, next) => next(e))

  // ---------- the strip ----------
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const layout = await read($, layoutA)
    if (layout === 'widget') return next(e)
    const el = $.ui.resolve(e)
    return layout === 'slim' ? drawSlim($, el) : drawGlance($, el, 'strip')
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const el = $.ui.resolve(e)
    return e.props.placement === 'widget' ? drawWidget($, el) : drawGlance($, el, 'pane')
  })

  // Closing the pop-out by hand brings the strip back, so Glance never disappears.
  on('ui.close', async ($, e, next) => {
    const r = await next(e)
    if (e.id === PANE && e.origin.kind === 'person') {
      await update($, layoutA, () => 'strip')
      await $.store.set('layout', 'strip')
    }
    return r
  }).catch(($, e, next) => next(e))

  // ---------- richer agent rows in the app's own list ----------
  on('ui.render', { component: 'AgentRow' }, ($, e, next) => {
    const a = e.props
    const bits = [a.model ? modelName(a.model) : '', a.tokenCount > 0 ? `${kTokens(a.tokenCount)} tokens` : ''].filter(Boolean)
    if (bits.length === 0) return next(e)
    const doing = (a.label.split('\n')[0] ?? '').trim()
    return next({ ...e, props: { ...a, label: `${bits.join(' · ')}${doing ? ` · ${doing}` : ''}` } })
  }).catch(($, e, next) => next(e))
}

export { TIERS }
