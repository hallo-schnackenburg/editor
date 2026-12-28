// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'
import MomentField from '../src/MomentField.svelte'
import RelationsField from '../src/RelationsField.svelte'
import RepeatField from '../src/RepeatField.svelte'
import { compose, emptyKit, filled, firstOf, kitOf, presetAt, presetOf, presetsFor, windowKit } from '../src/rulekit.js'

describe('the parts of a rule', () => {
  it.each(['FREQ=YEARLY', 'FREQ=YEARLY;BYEASTER=-1', 'FREQ=YEARLY;BYEASTER=0', 'FREQ=YEARLY;INTERVAL=2;BYADVENT=7', 'FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=30', 'FREQ=MONTHLY;BYDAY=-1FR', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=10', 'FREQ=YEARLY;BYMONTH=8;BYDAY=2SA;UNTIL=20301231', 'FREQ=DAILY'])('say %s, there and back', (rule) => {
    expect(compose(kitOf(rule)!)).toBe(rule)
  })
  it('are read however the rule is written', () => {
    expect(compose(kitOf('RRULE:byday=WE,MO;FREQ=weekly;INTERVAL=1')!)).toBe('FREQ=WEEKLY;BYDAY=MO,WE')
  })
  it.each(['FREQ=YEARLY;BYDAY=FR;BYSETPOS=3', 'FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=1', 'FREQ=YEARLY;BYMONTH=4,5', 'FREQ=YEARLY;BYEASTER=-2,-1', 'FREQ=MONTHLY;BYDAY=1MO,3TU', 'FREQ=YEARLY;BYMONTH=4;BYEASTER=1', 'FREQ=MONTHLY;BYMONTHDAY=-1', 'FREQ=WEEKLY;WKST=SU', 'FREQ=DAILY;BYEASTER=1', 'FREQ=DAILY;COUNT=3;UNTIL=20301231', 'Unsinn', 'BYMONTH=4'])('do not say %s', (rule) => {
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

describe('the sentences a first day suggests', () => {
  const labels = (day: string) => presetsFor(day).map((p) => p.label)
  it('are the date, its weekday in the month, and the week', () => {
    expect(labels('2026-07-17')).toEqual(['Jährlich am 17. Juli', 'Jährlich am dritten Freitag im Juli', 'Monatlich am dritten Freitag', 'Wöchentlich freitags'])
    expect(labels('2026-08-29')).toEqual(['Jährlich am 29. August', 'Jährlich am letzten Samstag im August', 'Monatlich am letzten Samstag', 'Wöchentlich samstags'])
    expect(labels('2026-07-28')).toContain('Jährlich am vierten Dienstag im Juli')
    expect(labels('2026-07-28')).toContain('Jährlich am letzten Dienstag im Juli')
  })
  it('have Easter and Advent when they are near', () => {
    expect(labels('2026-04-04')).toContain('Jährlich am Samstag vor Ostersonntag')
    expect(labels('2026-05-24')).toContain('Jährlich am Pfingstsonntag')
    expect(labels('2026-11-21')).toContain('Jährlich am Samstag, 8 Tage vor dem 1. Advent')
    expect(labels('2026-12-20')).toContain('Jährlich am 4. Advent')
    expect(labels('2026-03-10').join()).not.toMatch(/Oster/)
    expect(labels('2026-12-31').join()).not.toMatch(/Advent/)
  })
  it('are nothing for what is no day', () => expect([presetsFor(''), presetsFor('1888~')]).toEqual([[], []]))
  it('know a rule again, and are the same for another day, or the nearest there is', () => {
    expect(presetOf('FREQ=YEARLY;BYMONTH=7;BYDAY=FR;BYSETPOS=3', '2026-07-17')).toBe('nth')
    expect(presetOf('FREQ=YEARLY;INTERVAL=2;BYMONTH=7;BYMONTHDAY=17', '2026-07-17')).toBeUndefined()
    expect([presetAt('nth', '2026-08-08'), presetAt('nth', '2026-08-29'), presetAt('easter', '2026-08-08')].map((p) => p!.label)).toEqual(['Jährlich am zweiten Samstag im August', 'Jährlich am letzten Samstag im August', 'Jährlich am 8. August'])
  })
  it('begin with the first day the rule has', () => {
    expect(firstOf({ rrule: 'FREQ=YEARLY;BYMONTH=10;BYMONTHDAY=3', start: '2026-12-08T15:00' })).toBe('2027-10-03T15:00')
  })
})

describe('the parts the window shows', () => {
  it('are only those that go with how often', () => {
    for (const rule of ['FREQ=DAILY', 'FREQ=WEEKLY;BYDAY=MO,WE', 'FREQ=MONTHLY;BYDAY=2SA', 'FREQ=MONTHLY;BYMONTHDAY=3', 'FREQ=YEARLY;BYMONTH=7;BYDAY=3FR;UNTIL=20301231', 'FREQ=YEARLY;BYEASTER=-1', 'FREQ=YEARLY']) expect(windowKit(rule), rule).toBeDefined()
    for (const rule of ['FREQ=DAILY;BYMONTH=7', 'FREQ=MONTHLY;BYDAY=FR', 'FREQ=MONTHLY;BYDAY=1SA,1SU', 'FREQ=YEARLY;BYDAY=1FR', 'FREQ=MONTHLY;BYMONTHDAY=13;BYDAY=FR', 'FREQ=YEARLY;BYMONTH=4,5']) expect(windowKit(rule), rule).toBeUndefined()
  })
  it('are filled in from the day', () => {
    const at = (rule: string) => compose(filled(windowKit(rule)!, '2026-07-17'))
    expect([at('FREQ=YEARLY'), at('FREQ=MONTHLY'), at('FREQ=WEEKLY'), at('FREQ=DAILY')]).toEqual(['FREQ=YEARLY;BYMONTH=7;BYMONTHDAY=17', 'FREQ=MONTHLY;BYMONTHDAY=17', 'FREQ=WEEKLY;BYDAY=FR', 'FREQ=DAILY'])
  })
})

describe('when it comes again', () => {
  const field = (repeat: { rule?: object; schedule?: string } = {}) => {
    const kept: any[] = []
    const props = $state<any>({ id: 'f-rule', ...repeat, onchange: (r: any) => { kept.push(r); props.rule = r.rule; props.schedule = r.schedule } })
    shown = mount(RepeatField, { target: document.body, props })
    flushSync()
    return { kept, props }
  }
  const how = () => document.querySelector<HTMLTextAreaElement>('[aria-label="Wann"]')!
  const say = (text: string) => { how().focus(); type('[aria-label="Wann"]', text); how().blur(); flushSync() }
  const choose = (label: string) => {
    how().blur()
    how().focus()
    flushSync()
    const row = [...document.querySelectorAll('.how li')].find((li) => li.textContent === label)!
    row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    flushSync()
  }
  const button = (text: string) => { [...document.querySelectorAll('button')].find((b) => b.textContent!.trim() === text)!.click(); flushSync() }

  it('is a day and a sentence; every year on that date at first', () => {
    const { kept } = field()
    type('#f-rule', '17.7.2026')
    expect([how().value, kept.at(-1)]).toEqual(['Jährlich am 17. Juli', { rule: { rrule: 'FREQ=YEARLY;BYMONTH=7;BYMONTHDAY=17', start: '2026-07-17' } }])
    choose('Jährlich am dritten Freitag im Juli')
    type('[aria-label="Uhrzeit"]', '19:00')
    expect(kept.at(-1)).toEqual({ rule: { rrule: 'FREQ=YEARLY;BYMONTH=7;BYDAY=3FR', start: '2026-07-17T19:00' } })
    // another day keeps the kind of sentence
    type('#f-rule', '8.8.2026')
    expect(how().value).toBe('Jährlich am zweiten Samstag im August')
  })

  it('names the next dates without those that are cancelled', () => {
    const { props } = field({ rule: { rrule: 'FREQ=YEARLY;BYMONTH=7;BYMONTHDAY=17', start: '2026-07-17' } })
    const next = () => document.querySelector('.next')!.textContent!.match(/\d{4}/g)!.map(Number)
    const [first] = next()
    expect(next()).toEqual([first, first + 1, first + 2])
    props.dates = [{ start: `${first}-07-17`, cancelled: true }]
    flushSync()
    expect(next()).toEqual([first + 1, first + 2, first + 3])
  })

  it('takes several days', () => {
    const { kept } = field()
    type('#f-rule', '17.–19.7.2026')
    expect(kept.at(-1).rule).toEqual({ rrule: 'FREQ=YEARLY;BYMONTH=7;BYMONTHDAY=17', start: '2026-07-17', days: 3 })
  })

  it('shows what the entry has, also when it was changed from outside, and writes nothing by itself', () => {
    const { kept, props } = field({ rule: { rrule: 'FREQ=YEARLY;BYMONTH=7;BYDAY=FR;BYSETPOS=3', start: '2026-07-17', days: 3 } })
    expect([document.querySelector<HTMLInputElement>('#f-rule')!.value, how().value]).toEqual(['17.07.2026–19.07.2026', 'Jährlich am dritten Freitag im Juli'])
    props.rule = { rrule: 'FREQ=YEARLY;BYEASTER=-1', start: '2026-01-01' }
    flushSync()
    expect([document.querySelector<HTMLInputElement>('#f-rule')!.value, how().value, kept]).toEqual(['04.04.2026', 'Jährlich am Samstag vor Ostersonntag', []])
  })

  it('is a text of its own where there is no rule; the day goes', () => {
    const { kept } = field({ rule: { rrule: 'FREQ=DAILY', start: '2026-07-17' } })
    say('jährlich, wenn der Pegel es zulässt')
    expect(kept.at(-1)).toEqual({ schedule: 'jährlich, wenn der Pegel es zulässt' })
    expect([document.querySelector<HTMLInputElement>('#f-rule')!.value, document.querySelector('fieldset')!.disabled]).toEqual(['', true])
  })

  it('makes a rule of "jährlich" as soon as there is a day', () => {
    const { kept } = field({ schedule: 'jährlich' })
    expect(document.querySelector('fieldset')!.disabled).toBe(false)
    type('#f-rule', '3.10.2026')
    expect(kept.at(-1)).toEqual({ rule: { rrule: 'FREQ=YEARLY;BYMONTH=10;BYMONTHDAY=3', start: '2026-10-03' } })
  })

  it('has every other rule in a window; it counts with "Ok", and begins on its first day', () => {
    const { kept } = field({ rule: { rrule: 'FREQ=WEEKLY;BYDAY=FR', start: '2026-07-17' } })
    choose('Andere …')
    expect(document.querySelector('[aria-label="Freitag"]')!.getAttribute('aria-pressed')).toBe('true')
    click('[aria-label="Freitag"]')
    click('[aria-label="Dienstag"]')
    type('[aria-label="Intervall"]', '2')
    expect([document.querySelector('.sentence')!.textContent, kept]).toEqual(['Alle 2 Wochen dienstags', []])
    button('Abbrechen')
    expect([document.querySelector('[role="dialog"]'), kept]).toEqual([null, []])
    choose('Andere …')
    click('[aria-label="Freitag"]')
    click('[aria-label="Dienstag"]')
    button('Ok')
    expect(kept).toEqual([{ rule: { rrule: 'FREQ=WEEKLY;BYDAY=TU', start: '2026-07-21' } }])
  })

  it('takes Return in the window as "Ok", not as the end of the form, and has the cursor back', async () => {
    const outer = vi.fn()
    document.body.addEventListener('keydown', outer)
    const { kept } = field({ rule: { rrule: 'FREQ=WEEKLY;BYDAY=FR', start: '2026-07-17' } })
    choose('Andere …')
    type('[aria-label="Intervall"]', '2')
    document.querySelector('[aria-label="Intervall"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await new Promise((r) => setTimeout(r))
    document.body.removeEventListener('keydown', outer)
    expect([outer.mock.calls.length, kept.at(-1)?.rule.rrule, document.activeElement]).toEqual([0, 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR', how()])
  })

  it('has a rule the window cannot say as text there', () => {
    const { kept } = field({ rule: { rrule: 'FREQ=YEARLY;BYMONTH=4,5', start: '2026-04-01' } })
    choose('Andere …')
    type('[aria-label="Regel"]', 'Unsinn')
    expect([...document.querySelectorAll('button')].find((b) => b.textContent === 'Ok')!.disabled).toBe(true)
    type('[aria-label="Regel"]', 'FREQ=YEARLY;BYMONTH=4,6')
    button('Ok')
    expect(kept.at(-1).rule.rrule).toBe('FREQ=YEARLY;BYMONTH=4,6')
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
