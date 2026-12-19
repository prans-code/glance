import { expect, test } from 'claude-code/testing'

import { addLesson, advisorFor, judgeContext, matchSkills, parseJudge, quickTier, recordSkill, relatedLessons, route, ruleTier, stepUp, tallyText, tierForForce, toSkill } from './register'

const BAND = {
  plugin: 'glance',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 40,
    bodyColumns: 140,
    scroll: { offset: 0, bodyRows: 39 },
    view: {},
  },
} as const

const NOW = Date.parse('2026-11-26T03:00:00Z')

type Opts = {
  ctx?: number
  ctxTokens?: number
  fiveHour?: number
  fiveHourReset?: string
  model?: string
  claudeMd?: string
  agents?: unknown[]
  judge?: string
  fable?: 'ok' | 'no'
  advisor?: boolean
  ran?: string[]
  judges?: string[]
  prompts?: string[]
  saved?: Record<string, unknown>
}

function engine(on: any, o: Opts) {
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('command.list', () => ({
    value: [
      { name: 'anthropic-skills:docx', description: 'Create and edit Word documents. More text.', source: 'plugin', plugin: 'anthropic-skills' },
      { name: 'help', description: 'Built in.', source: 'builtin' },
      ...(o.advisor ? [{ name: 'advisor', description: 'Let Claude consult a stronger model at key moments', source: 'builtin' }] : []),
    ],
  }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200000, tokens: o.ctxTokens ?? (o.ctx ?? 10) * 2000, percent: o.ctx ?? 10 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: o.fiveHour ?? 10, resetsAt: o.fiveHourReset },
        { kind: 'seven_day', percentUsed: 7 },
      ],
    },
  }))
  on('session.model', () => ({ value: o.model ?? 'claude-sonnet-5-5' }))
  on('session.root', () => ({ value: 'E:\\Claude\\Projects\\demo' }))
  on('session.messages', () => ({ value: [{ role: 'assistant', text: 'Here is the plan.', toolUses: [] }] }))
  on('clock.now', () => ({ value: NOW }))
  on('fs.exists', () => ({ value: o.claudeMd !== undefined }))
  on('fs.read', () => ({ value: o.claudeMd ?? '' }))
  on('agent.list', () => ({ value: o.agents ?? [] }))
  on('store.get', (_: unknown, e: any) => ({ value: o.saved?.[e.key] }))
  on('store.set', (_: unknown, e: any) => {
    if (o.saved) o.saved[e.key] = e.value
    return { value: undefined }
  })
  on('session.measure', (_: unknown, e: any) => ({ changed: e.changed }))
  on('model.complete', (_: unknown, e: any) => {
    if (e.model === 'fable') {
      return o.fable === 'ok'
        ? { value: { isAnswered: true, text: 'OK', usage: { input_tokens: 1, output_tokens: 1 } } }
        : { value: { isAnswered: false, reason: 'api-error', status: 404, error: 'model_not_found', usage: { input_tokens: 0, output_tokens: 0 } } }
    }
    o.prompts?.push(e.prompt)
    const text = o.judges?.shift() ?? o.judge ?? 'standard | normal task'
    return { value: { isAnswered: true, text, usage: { input_tokens: 1, output_tokens: 1 } } }
  })
  on('command.run', (_: unknown, e: any) => {
    o.ran?.push(`${e.command} ${e.args}`)
    return { value: { text: '' } }
  })
}

async function strip($: any, surface: 'desktop' | 'terminal' = 'desktop') {
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  return $.ui.mount({ ...BAND, surface })
}

// ---------- router decisions (pure) ----------
const base = { contextTokens: 5_000, lastModel: 'Opus' as const, fiveHour: 10, isPaceTight: false, force: '' as const }

test('router: each kind of task gets the right model in a short chat', () => {
  expect(route({ ...base, tier: 'trivial' })).toMatchObject({ model: 'Haiku', effort: '' })
  expect(route({ ...base, tier: 'routine' })).toMatchObject({ model: 'Sonnet', effort: 'low' })
  expect(route({ ...base, tier: 'standard' })).toMatchObject({ model: 'Sonnet', effort: 'medium' })
  expect(route({ ...base, tier: 'complex' })).toMatchObject({ model: 'Opus', effort: 'medium' })
  expect(route({ ...base, tier: 'critical' })).toMatchObject({ model: 'Opus', effort: 'high' })
})

test('router: a medium chat steps up freely but only drops for big gaps', () => {
  const mid = { ...base, contextTokens: 50_000 }
  expect(route({ ...mid, lastModel: 'Sonnet', tier: 'complex' })).toMatchObject({ model: 'Opus' })
  expect(route({ ...mid, tier: 'standard' })).toMatchObject({ model: 'Opus', effort: 'medium' })
  expect(route({ ...mid, tier: 'routine' })).toMatchObject({ model: 'Sonnet', effort: 'low' })
  expect(route({ ...mid, tier: 'trivial' })).toMatchObject({ model: 'Haiku' })
})

test('router: a long chat keeps its model and changes effort, except for critical work', () => {
  const long = { ...base, contextTokens: 150_000 }
  expect(route({ ...long, tier: 'routine' })).toMatchObject({ model: 'Opus', effort: 'low' })
  expect(route({ ...long, lastModel: 'Sonnet', tier: 'complex' })).toMatchObject({ model: 'Sonnet', effort: 'high' })
  expect(route({ ...long, lastModel: 'Sonnet', tier: 'critical' })).toMatchObject({ model: 'Opus', effort: 'high' })
})

test('router: allowance pressure moves complex work to Sonnet, never critical work', () => {
  expect(route({ ...base, tier: 'complex', fiveHour: 90 })).toMatchObject({ model: 'Sonnet', effort: 'high' })
  expect(route({ ...base, tier: 'complex', isPaceTight: true })).toMatchObject({ model: 'Sonnet', effort: 'high' })
  expect(route({ ...base, tier: 'critical', fiveHour: 95 })).toMatchObject({ model: 'Opus', effort: 'high' })
})

test('router: your forced choice always wins', () => {
  expect(route({ ...base, tier: 'critical', force: 'Haiku' })).toMatchObject({ model: 'Haiku', effort: '' })
  expect(route({ ...base, tier: 'trivial', force: 'Opus' })).toMatchObject({ model: 'Opus', effort: 'low' })
})

test('judge replies are read even when slightly messy; rules are the fallback', () => {
  expect(parseJudge('complex | multi-step plan for a feature')).toEqual({ tier: 'complex', reason: 'multi-step plan for a feature', isWeak: false })
  expect(parseJudge('**Routine**: rename a file')).toEqual({ tier: 'routine', reason: 'rename a file', isWeak: false })
  expect(parseJudge('I think it is hard')).toBe(null)
  expect(parseJudge('standard | user says reply missed the point | weak')).toEqual({ tier: 'standard', reason: 'user says reply missed the point', isWeak: true })
  expect(ruleTier('thanks!')).toBe('trivial')
  expect(ruleTier('design the business strategy for next year')).toBe('complex')
})

// ---------- the router in a real turn ----------
test('a turn is judged by Haiku and its reply is sent on the chosen model', async ($, on) => {
  engine(on, { judge: 'complex | plan a multi-step feature', model: 'claude-sonnet-5-5' })
  let sentModel = ''
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  const engineStep: any = async function* (_: unknown, e: any) {
    sentModel = e.model
    return { turnId: e.turnId, index: e.index, answer: 'done', toolUses: [] }
  }
  on('turn.step', engineStep)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Plan and build the new export feature end to end', turnId: 't1' })
  const stream = $.turn.step({ turnId: 't1', index: 0, model: 'claude-sonnet-5-5', effort: 'medium', messageCount: 3 })
  for await (const _ of stream) {
    // drain
  }
  expect(sentModel).toBe('opus')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^● Opus$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^medium · complex/ })).toBeTruthy()
  // Haiku's reason is shown, and the tally counts the reply.
  expect(await ui.find({ type: 'Text', text: /plan a multi-step feature/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Opus 1$/ })).toBeTruthy()
  await ui.unmount()
})

// ---------- the strip ----------
test('a long chat gets the fresh-start nudge', async ($, on) => {
  engine(on, { ctx: 70, model: 'claude-opus-5-5' })
  const ui = await strip($)
    expect(await ui.find({ type: 'Text', text: /Wrap up, then start a new chat/ })).toBeTruthy()
  await ui.unmount()
})

test('pace warning: 60% used in 2 hours of a 5-hour window', async ($, on) => {
  engine(on, { fiveHour: 60, fiveHourReset: '2026-11-26T06:00:00Z' })
  const ui = await strip($)
  expect(await ui.find({ type: 'Text', text: /At this pace you'll reach your 5-hour limit around/ })).toBeTruthy()
  await ui.unmount()
})

test('no pace warning when usage is on track', async ($, on) => {
  engine(on, { fiveHour: 20, fiveHourReset: '2026-11-26T06:00:00Z' })
  const ui = await strip($)
  expect(await ui.find({ type: 'Text', text: /At this pace/ })).toBeFalsy()
  await ui.unmount()
})

test('the Current state note shows with its date and first line', async ($, on) => {
  engine(on, {
    claudeMd: '# Rules\n\n## Current state\n_Last updated 26 November 2026._\n- Done: built the strip\n- Next: test it\n\n## Other\nx',
  })
  const ui = await strip($)
  expect(await ui.find({ type: 'Text', text: /CURRENT STATE · 26 NOVEMBER 2026/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Done: built the strip$/ })).toBeTruthy()
  // Tidy: nothing about agents or skills when there is nothing to say.
  expect(await ui.find({ type: 'Text', text: /AGENTS|none running/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /COULD HELP/ })).toBeFalsy()
  await ui.unmount()
})

test('a project without a note offers to add one', async ($, on) => {
  engine(on, {})
  const ui = await strip($)
  expect(await ui.find({ type: 'Text', text: /No note yet/ })).toBeTruthy()
  await ui.unmount()
})

test('running agents are listed with model and size', async ($, on) => {
  engine(on, {
    agents: [
      { id: 'a1', description: 'Research usage limits', status: 'running', model: 'claude-sonnet-5-5', tokenCount: 42000 },
      { id: 'a2', description: 'Old job', status: 'completed', model: 'claude-haiku-5-5', tokenCount: 9000 },
    ],
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.measure({ context: { window: 200000, tokens: 20000, percent: 10 }, rateLimits: [], changed: ['context'] })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^1 running$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^42k tokens$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Old job/ })).toBeFalsy()
  await ui.unmount()
})

// ---------- shrink and pop out ----------
test('the – button folds the strip into one slim line, and + opens it again', async ($, on) => {
  engine(on, { fiveHour: 48 })
  on('ui.close', () => ({ value: undefined }))
  const ui = await strip($)
  await ui.press({ key: 'more' })
  await ui.press({ key: 'slim' })
  expect(await ui.find({ type: 'Text', text: /^5-hour 48%/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /No note yet/ })).toBeFalsy()
  await ui.press({ key: 'expand' })
  expect(await ui.find({ type: 'Text', text: /No note yet/ })).toBeTruthy()
  await ui.unmount()
})

test('Pop out hides the strip and opens the movable widget', async ($, on) => {
  engine(on, { fiveHour: 48 })
  let opened = ''
  on('ui.open', (_: unknown, e: any) => {
    opened = e.placement ?? 'none'
    return { value: { isPlaced: true } }
  })
  const ui = await strip($)
  await ui.press({ key: 'more' })
  await ui.press({ key: 'popout' })
  expect(opened).toBe('widget')
  expect(await ui.find({ type: 'Text', text: /No note yet/ })).toBeFalsy()
  await ui.unmount()
  const w = await $.ui.mount({
    plugin: 'glance',
    component: 'Pane',
    requestId: 'glance',
    surface: 'desktop',
    props: { title: 'Glance', isFocused: false, bodyColumns: 30, placement: 'widget', anchoredEdges: ['bottom', 'right'], scroll: { offset: 0, bodyRows: 10 }, view: {} },
  } as any)
  expect(await w.find({ type: 'Text', text: /^5-hour {2}48%$/ })).toBeTruthy()
  await w.unmount()
})

async function turn($: any, text: string, turnId: string) {
  await $.turn.start({ text, turnId })
  for await (const _ of $.turn.step({ turnId, index: 0, model: 'claude-sonnet-5-5', effort: 'medium', messageCount: 3 })) {
    // drain
  }
}
const stepStub: any = async function* (_: unknown, e: any) {
  return { turnId: e.turnId, index: e.index, answer: 'done', toolUses: [] }
}

// ---------- new: Fable, advisor, step up, tally, smarter judge, skills ----------
test('router: Fable only when you force it; Auto never picks it', () => {
  expect(route({ ...base, tier: 'critical', force: 'Fable' })).toMatchObject({ model: 'Fable', effort: 'high' })
  for (const tier of ['trivial', 'routine', 'standard', 'complex', 'critical'] as const) {
    expect(route({ ...base, tier }).model).not.toBe('Fable')
  }
})

test('step up moves one level and stops at critical', () => {
  expect(stepUp('routine')).toBe('standard')
  expect(stepUp('complex')).toBe('critical')
  expect(stepUp('critical')).toBe('critical')
})

test('advisor: Auto helps lighter models on hard work, and is careful in long chats', () => {
  const a = { mode: 'auto' as const, current: '' as const, contextTokens: 5_000, fableOk: false }
  expect(advisorFor({ ...a, tier: 'complex', model: 'Sonnet' })).toBe('opus')
  expect(advisorFor({ ...a, tier: 'critical', model: 'Opus' })).toBe('')
  expect(advisorFor({ ...a, tier: 'routine', model: 'Sonnet' })).toBe('')
  // Medium chat: may switch it on, never off.
  expect(advisorFor({ ...a, current: 'opus', tier: 'routine', model: 'Sonnet', contextTokens: 50_000 })).toBe('opus')
  expect(advisorFor({ ...a, tier: 'complex', model: 'Sonnet', contextTokens: 50_000 })).toBe('opus')
  // Long chat: leave it as it is.
  expect(advisorFor({ ...a, tier: 'complex', model: 'Sonnet', contextTokens: 150_000 })).toBe('')
  // Fixed choices; Fable falls back to Opus when the account lacks it.
  expect(advisorFor({ ...a, mode: 'off', tier: 'critical', model: 'Haiku' })).toBe('')
  expect(advisorFor({ ...a, mode: 'fable', tier: 'trivial', model: 'Haiku' })).toBe('opus')
  expect(advisorFor({ ...a, mode: 'fable', tier: 'trivial', model: 'Haiku', fableOk: true })).toBe('fable')
})

test('the judge sees the last two exchanges and recent tools', () => {
  const ctx = judgeContext([
    { role: 'user', text: 'old message' },
    { role: 'assistant', text: 'old answer' },
    { role: 'user', text: 'Fix the login bug' },
    { role: 'assistant', text: 'I found the cause in auth.ts.', toolUses: [{ name: 'Edit' }, { name: 'Bash' }] },
    { role: 'user', text: 'yes, go ahead' },
    { role: 'assistant', text: 'Shall I also add a test?' },
  ])
  expect(ctx).toContain('User: Fix the login bug')
  expect(ctx).toContain('User: yes, go ahead')
  expect(ctx).not.toContain('old message')
  expect(ctx).toContain('Tools the assistant used lately: Edit, Bash')
})

test('tally reads lightest to strongest', () => {
  expect(tallyText({})).toBe('')
  expect(tallyText({ Opus: 3, Haiku: 12, Sonnet: 8 })).toBe('Haiku 12 · Sonnet 8 · Opus 3')
})

test('skills: shortcuts for your common work, and a skill name counts double', () => {
  const list = [
    toSkill({ name: 'upgp:translate', description: 'Translate between English and Bangla for the programme.' }),
    toSkill({ name: 'upgp:programme', description: 'Facts about the Ultra-Poor Graduation programme.' }),
    toSkill({ name: 'anthropic-skills:docs', description: 'Editable docs people share.' }),
    toSkill({ name: 'anthropic-skills:humanizer', description: 'Rewrite AI-sounding text so it reads naturally.' }),
  ]
  expect(matchSkills('please put this paragraph into Bangla', list).map(s => s.name)).toContain('upgp:translate')
  expect(matchSkills('a short brief on the BRAC UPG model', list).map(s => s.name)).toContain('upgp:programme')
  expect(matchSkills('write a proposal for the donor meeting', list).map(s => s.name)).toContain('anthropic-skills:docs')
  expect(matchSkills('humanizer pass over this rewrite', list).map(s => s.name)).toContain('anthropic-skills:humanizer')
  expect(matchSkills('what time is it in Dhaka now', list)).toEqual([])
})

test('Fable button shows only when the daily check says the account has it', async ($, on) => {
  engine(on, { fable: 'ok' })
  const ui = await strip($)
  // The check runs in the background so it never slows the start; give it a moment.
  let found = await ui.find({ key: 'rc-fable' })
  for (let i = 0; i < 20 && !found; i++) {
    await $.session.measure({ context: { window: 200000, tokens: 20000, percent: 10 }, rateLimits: [], changed: ['context'] })
    found = await ui.find({ key: 'rc-fable' })
  }
  expect(found).toBeTruthy()
  await ui.unmount()
})

test('no Fable button when the account cannot use it', async ($, on) => {
  engine(on, { fable: 'no' })
  const ui = await strip($)
  expect(await ui.find({ key: 'rc-fable' })).toBeFalsy()
  expect(await ui.find({ key: 'rc-opus' })).toBeTruthy()
  await ui.unmount()
})

test('advisor selector: hidden without /advisor; it is only changed by your pick, never per message', async ($, on) => {
  const ran: string[] = []
  engine(on, { advisor: true, ran, judge: 'complex | multi-step plan', fiveHour: 90 })
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.step', stepStub)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^ADVISOR$/ })).toBeTruthy()
  await turn($, 'Plan the whole rebuild of the reports page', 't1')
  // Auto no longer switches the advisor on a hard message: it stays as it was.
  expect(ran).not.toContain('advisor opus')
  expect(await ui.find({ type: 'Text', text: /^off now$/ })).toBeTruthy()
  // Your own pick still works.
  await ui.press({ key: 'advisor-pick' })
  await ui.press({ key: 'ad-opus' })
  expect(ran).toContain('advisor opus')
  expect(await ui.find({ type: 'Text', text: /^Opus on$/ })).toBeTruthy()
  await ui.press({ key: 'advisor-pick' })
  await ui.press({ key: 'ad-off' })
  expect(ran).toContain('advisor off')
  await ui.unmount()
})

test('a bare greeting or thanks is handled by rules, with no Haiku call', async ($, on) => {
  const prompts: string[] = []
  engine(on, { judge: 'complex | should not be used', prompts })
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.step', stepStub)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await turn($, 'thanks!', 't1')
  expect(prompts).toHaveLength(0)
  // A longer message still goes to Haiku.
  await turn($, 'thanks, now plan the export feature', 't2')
  expect(prompts.length).toBeGreaterThan(0)
})

test('quickTier: only a whole greeting or thanks; approvals like ok still go to the judge', () => {
  expect(quickTier('thanks!')).toBe('trivial')
  expect(quickTier('Hello')).toBe('trivial')
  expect(quickTier('ok')).toBe(null)
  expect(quickTier('ok, now plan x')).toBe(null)
})

test('no advisor selector when this Claude Code lacks /advisor', async ($, on) => {
  engine(on, {})
  const ui = await strip($)
  expect(await ui.find({ type: 'Text', text: /^ADVISOR$/ })).toBeFalsy()
  await ui.unmount()
})

test('Step up makes the next reply one level stronger', async ($, on) => {
  engine(on, { judge: 'routine | rename a file' })
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.step', stepStub)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await turn($, 'rename the file', 't1')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^low · routine/ })).toBeTruthy()
  await ui.press({ key: 'step-up' })
  expect(await ui.find({ type: 'Button', text: /Next reply: stronger/ })).toBeTruthy()
  await turn($, 'rename the other file', 't2')
  expect(await ui.find({ type: 'Text', text: /^medium · standard · stepped up/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Sonnet 2$/ })).toBeTruthy()
  await ui.unmount()
})


// ---------- learning ----------
const L = (text: string, tier: any, at: number) => ({ text, tier, why: 'step-up' as const, at })

test('lessons: same message replaces, newest kept, at most 40', () => {
  let list = addLesson([], L('write the donor report', 'standard', 1))
  list = addLesson(list, L('Write the donor report', 'complex', 2))
  expect(list).toHaveLength(1)
  expect(list[0]?.tier).toBe('complex')
  for (let i = 0; i < 50; i++) list = addLesson(list, L(`message number ${i} words`, 'routine', 10 + i))
  expect(list).toHaveLength(40)
})

test('lessons: only clearly similar ones are shown to the judge, at most three', () => {
  const list = [L('write the quarterly donor report', 'complex', 1), L('rename the budget file', 'routine', 2), L('draft donor report summary', 'complex', 3)]
  expect(relatedLessons('please write the donor report for March', list).map(l => l.at)).toEqual([3, 1])
  expect(relatedLessons('what time is it', list)).toEqual([])
})

test('forcing a model teaches the matching level', () => {
  expect(tierForForce('Opus', 'Sonnet')).toBe('complex')
  expect(tierForForce('Sonnet', 'Opus')).toBe('routine')
  expect(tierForForce('Sonnet', 'Haiku')).toBe('standard')
  expect(tierForForce('Haiku', 'Sonnet')).toBe('trivial')
  expect(tierForForce('Opus', 'Opus')).toBe(null)
})

test('skills you pick after certain words are suggested for those words', () => {
  const list = [toSkill({ name: 'upgp:writing', description: 'House style for programme writing.' })]
  expect(matchSkills('tidy up this case story please', list, {})).toEqual([])
  let map = recordSkill({}, 'tidy up this case story', 'upgp:writing')
  map = recordSkill(map, 'another case story to tidy', 'upgp:writing')
  expect(matchSkills('tidy up this case story please', list, map).map(s => s.name)).toEqual(['upgp:writing'])
})

test('Step up records a lesson; the Learned list shows it and × forgets it', async ($, on) => {
  const saved: Record<string, unknown> = {}
  engine(on, { judge: 'routine | small edit', saved })
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.step', stepStub)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await turn($, 'update the grant budget narrative', 't1')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'step-up' })
  expect(await ui.find({ type: 'Button', text: /^Learned 1 \(\+1\)$/ })).toBeTruthy()
  expect((saved.learn as any).lessons[0]).toMatchObject({ text: 'update the grant budget narrative', tier: 'standard', why: 'step-up' })
  await ui.press({ key: 'learned' })
  expect(await ui.find({ type: 'Text', text: /^update the grant budget narrative$/ })).toBeTruthy()
  const at = (saved.learn as any).lessons[0].at
  await ui.press({ key: `forget-${at}` })
  expect((saved.learn as any).lessons).toHaveLength(0)
  await ui.unmount()
})

test('a real complaint teaches; the lesson reaches the judge next time', async ($, on) => {
  const saved: Record<string, unknown> = {}
  const prompts: string[] = []
  engine(on, { judges: ['routine | short summary', 'standard | user says summary too shallow | weak', 'standard | summary'], saved, prompts })
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.step', stepStub)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await turn($, 'summarise the evaluation findings report', 't1')
  await turn($, 'that is far too shallow, you missed the main findings', 't2')
  expect((saved.learn as any).lessons[0]).toMatchObject({ text: 'summarise the evaluation findings report', tier: 'standard', why: 'complaint' })
  await turn($, 'summarise the midline evaluation findings', 't3')
  expect(prompts[2]).toContain('Past corrections from this user')
  expect(prompts[2]).toContain('summarise the evaluation findings report')
})

test('silent mode: learns but shows no Learned button; lessons survive a new session', async ($, on) => {
  const saved: Record<string, unknown> = {
    learn: { lessons: [L('plan the field visit schedule', 'complex', 5)], silent: true, unseen: 1, report: null, skillWords: {} },
  }
  engine(on, { saved })
  const ui = await strip($)
  expect(await ui.find({ key: 'learned' })).toBeFalsy()
  await ui.press({ key: 'more' })
  await ui.press({ key: 'learn-show' })
  expect(await ui.find({ type: 'Text', text: /^plan the field visit schedule$/ })).toBeTruthy()
  await ui.unmount()
})
