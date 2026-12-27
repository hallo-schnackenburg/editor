// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'
import MomentField from '../src/MomentField.svelte'
import RelationsField from '../src/RelationsField.svelte'
import RuleField from '../src/RuleField.svelte'
import { compose, emptyKit, kitOf } from '../src/rulekit.js'

describe('the parts of a rule', () => {
  it.each(['FREQ=YEARLY', 'FREQ=YEARLY;BYEASTER=-1', 'FREQ=YEARLY;BYEASTER=0', 'FREQ=YEARLY;INTERVAL=2;BYADVENT=7', 'FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=30', 'FREQ=MONTHLY;BYDAY=-1FR', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=10', 'FREQ=YEARLY;BYMONTH=8;BYDAY=2SA;UNTIL=20301231', 'FREQ=DAILY'])('say %s, there and back', (rule) => {
    expect(compose(kitOf(rule)!)).toBe(rule)
  })
  it('are read however the rule is written', () => {
    expect(compose(kitOf('RRULE:byday=WE,MO;FREQ=weekly;INTERVAL=1')!)).toBe('FREQ=WEEKLY;BYDAY=MO,WE')
  })
  it.each(['FREQ=MONTHLY;BYDAY=FR;BYSETPOS=3', 'FREQ=YEARLY;BYMONTH=4,5', 'FREQ=YEARLY;BYEASTER=-2,-1', 'FREQ=MONTHLY;BYDAY=1MO,3TU', 'FREQ=YEARLY;BYMONTH=4;BYEASTER=1', 'FREQ=MONTHLY;BYMONTHDAY=-1', 'FREQ=WEEKLY;WKST=SU', 'FREQ=DAILY;BYEASTER=1', 'FREQ=DAILY;COUNT=3;UNTIL=20301231', 'Unsinn', 'BYMONTH=4'])('do not say %s', (rule) => {
    expect(kitOf(rule)).toBeUndefined()
  })
  it('leave out what is not filled in', () => {
    expect(compose({ ...emptyKit(), interval: null, monthday: null, ending: 'until', until: '31.12' })).toBe('FREQ=YEARLY')
  })
})

let shown: Record<string, unknown> | undefined
afterEach(() => {
  if (shown) unmount(shown)
  shown = undefined
  document.body.innerHTML = ''
})
const type = (selector: string, text: string) => {
  const input = document.querySelector<HTMLInputElement>(selector)!
  input.value = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
  flushSync()
}
const click = (selector: string) => { document.querySelector<HTMLElement>(selector)!.click(); flushSync() }

describe('the field of a rule', () => {
  const field = (value?: object) => {
    const kept: any[] = []
    shown = mount(RuleField, { target: document.body, props: { id: 'f-rule', value: value as any, onchange: (rule: any) => kept.push(rule) } })
    flushSync()
    return kept
  }

  it('says the rule in words, its parts are behind "Ändern" and say what it says', () => {
    const kept = field({ rrule: 'FREQ=YEARLY;BYEASTER=-1', start: '2020-04-11T20:00' })
    expect(document.querySelector('.said')!.textContent).toContain('Jährlich am Samstag vor Ostersonntag')
    expect(document.body.textContent).not.toContain('FREQ')
    expect(document.querySelector('input')).toBeNull()
    click('.change')
    expect(document.querySelector<HTMLInputElement>('#f-rule')!.value).toBe('11.04.2020')
    expect(document.querySelector<HTMLInputElement>('[aria-label="Tage"]')!.value).toBe('1')
    type('[aria-label="Tage"]', '2')
    expect(kept.at(-1)).toEqual({ rrule: 'FREQ=YEARLY;BYEASTER=-2', start: '2020-04-11T20:00' })
  })

  it('that is new begins with the first date', () => {
    const kept = field()
    type('#f-rule', '30.4.2027')
    expect(kept.at(-1)).toEqual({ rrule: 'FREQ=YEARLY', start: '2027-04-30' })
    expect(document.querySelector('.said')!.textContent).toContain('Jährlich')
  })

  it('that says more than the parts is changed as text', () => {
    const kept = field({ rrule: 'FREQ=YEARLY;BYMONTH=4,5', start: '2020-04-11' })
    click('.change')
    expect(document.querySelector('[aria-label="Intervall"]')).toBeNull()
    type('[aria-label="Regel"]', 'FREQ=YEARLY;BYMONTH=4,6')
    expect(kept.at(-1).rrule).toBe('FREQ=YEARLY;BYMONTH=4,6')
  })

  it('that is changed from outside is shown in the parts too', () => {
    const props = $state({ id: 'f-rule', value: { rrule: 'FREQ=DAILY', start: '2020-04-11' }, onchange: () => {} })
    shown = mount(RuleField, { target: document.body, props })
    flushSync()
    click('.change')
    props.value = { rrule: 'FREQ=YEARLY;BYEASTER=3', start: '2020-04-11' }
    flushSync()
    expect(document.querySelector<HTMLInputElement>('[aria-label="Tage"]')?.value).toBe('3')
  })

  it('goes with ×', () => {
    const kept = field({ rrule: 'FREQ=DAILY', start: '2020-04-11' })
    click('.remove')
    expect(kept.at(-1)).toEqual({ rrule: '', start: '' })
    expect(document.querySelector('.said')!.textContent).toContain('Noch keine Regel')
  })
})

describe('a moment', () => {
  const field = (value: string) => {
    const kept: string[] = []
    shown = mount(MomentField, { target: document.body, props: { id: 'f-at', value, onchange: (at: string) => kept.push(at) } })
    flushSync()
    return kept
  }
  it('is a day and a time in Germany, stored with the offset of that day', () => {
    const kept = field('2026-11-21T00:00:00+01:00')
    expect([...document.querySelectorAll<HTMLInputElement>('input[type="text"]')].map((i) => i.value)).toEqual(['21.11.2026', '00:00'])
    type('#f-at', '4.7.2026')
    type('[aria-label="Uhrzeit"]', '18:30')
    expect(kept).toEqual(['2026-07-04T00:00:00+02:00', '2026-07-04T18:30:00+02:00'])
  })
  it('is nothing without a day, and what is no day is left as it is, marked', () => {
    const kept = field('2026-11-21T00:00:00+01:00')
    type('#f-at', '1888')
    expect([kept.at(-1), document.querySelector('#f-at')!.getAttribute('aria-invalid')]).toEqual(['1888', 'true'])
    type('#f-at', '')
    expect(kept.at(-1)).toBe('')
  })
})

it('the kind "Besitz" has its one name at once, the cursor goes to who it is', async () => {
  const kept: any[] = []
  shown = mount(RelationsField, { target: document.body, props: { width: 500, value: [], entries: [], self: 'x', type: 'thing', used: [], sources: {}, make: () => '', onchange: (list: any) => kept.push(list) } })
  flushSync()
  click('[aria-label="Relation hinzufügen"]')
  await tick()
  type('.row input', 'Besitz')
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"], .choices *')].find((o) => o.textContent!.trim() === 'Besitz')!
  for (const kind of ['pointerdown', 'mousedown', 'click']) option.dispatchEvent(new MouseEvent(kind, { bubbles: true }))
  flushSync()
  expect(kept.at(-1)).toEqual([{ kind: 'possession', name: 'owned' }])
})
