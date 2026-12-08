// The calendar as one page for a phone: the preview of a pull request (what its changes do to the dates) and the list of all dates below.
// Self-contained (no assets), not for search engines. The page of the website is made by the website itself (website/lib/calendar.rb).

import type { Calendar, CalendarEvent, CalendarPart } from './calendar.js'
import type { CalendarChange } from './calendar-diff.js'

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag']
const SHORT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const dayOf = (text: string) => new Date(`${text.slice(0, 10)}T12:00:00Z`)
const timeOf = (text: string | undefined) => (text && text.length > 10 ? text.slice(11, 16) : undefined)

/** "Fr., 17. Juli", "Fr., 17. – So., 19. Juli", "Do., 30. Juli – So., 2. August". */
export function daysText(event: { start: string; end?: string }): string {
  const first = dayOf(event.start)
  const last = dayOf(event.end ?? event.start)
  const short = (d: Date) => `${SHORT[d.getUTCDay()]}., ${d.getUTCDate()}.`
  if (first.getTime() === last.getTime()) return `${short(first)} ${MONTHS[first.getUTCMonth()]}`
  if (first.getUTCMonth() === last.getUTCMonth() && first.getUTCFullYear() === last.getUTCFullYear()) return `${short(first)} – ${short(last)} ${MONTHS[last.getUTCMonth()]}`
  return `${short(first)} ${MONTHS[first.getUTCMonth()]} – ${short(last)} ${MONTHS[last.getUTCMonth()]}`
}

/** "16:00 Uhr", "16:00–18:00 Uhr", or nothing for a date without a time. */
export function timeText(start: string, end?: string): string | undefined {
  const from = timeOf(start)
  if (!from) return undefined
  const to = end && end.slice(0, 10) === start.slice(0, 10) ? timeOf(end) : undefined
  return `${from}${to ? `–${to}` : ''} Uhr`
}

const when = (e: { start: string; end?: string }) => [daysText(e), timeText(e.start, e.end)].filter(Boolean).join(' · ')

function parts(list: CalendarPart[]): string {
  if (list.length === 0) return ''
  let previous = ''
  const rows = list.map((p) => {
    const day = p.start.slice(0, 10)
    const weekday = day === previous ? '' : WEEKDAYS[dayOf(day).getUTCDay()]
    previous = day
    return `<tr><th scope="row">${weekday}</th><td>${esc(timeText(p.start, p.end) ?? '')}</td><td>${esc(p.title)}</td></tr>`
  })
  return `<table class="parts">${rows.join('')}</table>`
}

function entry(event: CalendarEvent, badge?: { kind: string; text: string }, before?: CalendarEvent): string {
  const place = event.places.map((p) => p.name).join(', ')
  const meta = [place, event.note].filter(Boolean).join(' · ')
  const was = before && JSON.stringify(before) !== JSON.stringify(event) ? `<p class="was">vorher: ${esc(when(before))}${before.title !== event.title ? ` · ${esc(before.title)}` : ''}</p>` : ''
  return `<li class="entry${badge ? ` ${badge.kind}` : ''}">
<p class="days">${badge ? `<span class="badge ${badge.kind}">${badge.text}</span> ` : ''}${esc(when(event))}</p>
<h3>${esc(event.title)}</h3>${meta ? `\n<p class="meta">${esc(meta)}</p>` : ''}${was ? `\n${was}` : ''}
${parts(event.parts)}</li>`
}

const BADGES = { new: { kind: 'new', text: 'Neu' }, changed: { kind: 'changed', text: 'Geändert' }, removed: { kind: 'removed', text: 'Entfällt' } } as const

/** The page. `changes` are what the pull request does; without them it is the plain calendar. */
export function renderCalendarPage(calendar: Calendar, today: string, options: { title: string; changes?: CalendarChange[] }): string {
  const changes = options.changes ?? []
  const upcoming = calendar.events.filter((e) => (e.end ?? e.start).slice(0, 10) >= today)
  const months = new Map<string, CalendarEvent[]>()
  for (const e of upcoming) {
    const key = e.start.slice(0, 10) < today ? today.slice(0, 7) : e.start.slice(0, 7)
    months.set(key, [...(months.get(key) ?? []), e])
  }
  const monthName = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`
  const counts = (['new', 'changed', 'removed'] as const).map((k) => [k, changes.filter((c) => c.kind === k).length] as const).filter(([, n]) => n > 0)
  const summary = counts.map(([k, n]) => `${n} ${BADGES[k].text}`).join(' · ')
  const changed = changes.length
    ? `<section><h2>Änderungen${summary ? ` <small>${summary}</small>` : ''}</h2><ul class="list">${changes.map((c) => entry(c.event, BADGES[c.kind], c.before)).join('\n')}</ul></section>`
    : ''
  const nav = [...months.keys()].map((k) => `<a href="#m${k}">${esc(monthName(k))}</a>`).join('')
  const all = [...months].map(([k, list]) => `<section id="m${k}"><h2>${esc(monthName(k))}</h2><ul class="list">${list.map((e) => entry(e)).join('\n')}</ul></section>`).join('\n')
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(options.title)}</title>
<style>${CSS}</style>
</head>
<body>
<header><h1>${esc(options.title)}</h1><p class="meta">Stand ${esc(today.split('-').reverse().join('.'))}</p></header>
${changed}
${nav ? `<nav aria-label="Monate">${nav}</nav>` : ''}
${all || '<p class="meta">Keine Termine.</p>'}
</body>
</html>
`
}

const CSS = `
:root{--text:#1c1f22;--muted:#5f6870;--line:#dde2e6;--bg:#fff;--new:#1a7f37;--new-bg:#e6f4ea;--changed:#9a6700;--changed-bg:#fff4d6;--removed:#b42318;--removed-bg:#fde8e6}
*{box-sizing:border-box}
body{margin:0;padding:0 1rem 3rem;font:1rem/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--text);background:var(--bg);max-width:42rem;margin-inline:auto}
header{padding-top:1rem}
h1{font-size:1.5rem;margin:0 0 .25rem}
h2{font-size:1.2rem;margin:2rem 0 .25rem;position:sticky;top:0;background:var(--bg);padding:.4rem 0;border-bottom:1px solid var(--line)}
h2 small{font-weight:normal;color:var(--muted);font-size:.85rem}
h3{font-size:1.05rem;margin:.1rem 0 .15rem}
p{margin:0}
.meta,.days{color:var(--muted);font-size:.9rem}
nav{display:flex;gap:.5rem;overflow-x:auto;margin-top:1.5rem;padding-bottom:.25rem}
nav a{white-space:nowrap;padding:.45rem .8rem;border:1px solid var(--line);border-radius:2rem;color:inherit;text-decoration:none;font-size:.9rem}
.list{list-style:none;margin:0;padding:0}
.entry{padding:.9rem 0;border-bottom:1px solid var(--line)}
.entry.new{border-left:.3rem solid var(--new);padding-left:.7rem}
.entry.changed{border-left:.3rem solid var(--changed);padding-left:.7rem}
.entry.removed{border-left:.3rem solid var(--removed);padding-left:.7rem}
.entry.removed h3{text-decoration:line-through}
.badge{display:inline-block;font-size:.75rem;font-weight:600;padding:.05rem .5rem;border-radius:1rem}
.badge.new{color:var(--new);background:var(--new-bg)}
.badge.changed{color:var(--changed);background:var(--changed-bg)}
.badge.removed{color:var(--removed);background:var(--removed-bg)}
.was{color:var(--muted);font-size:.9rem;text-decoration:line-through}
.parts{border-collapse:collapse;margin-top:.5rem;width:100%;font-size:.95rem}
.parts th,.parts td{text-align:left;font-weight:normal;padding:.2rem .75rem .2rem 0;vertical-align:top}
.parts th{color:var(--muted);white-space:nowrap}
.parts td:nth-child(2){white-space:nowrap}
@media(max-width:26rem){.parts,.parts tbody,.parts tr,.parts th,.parts td{display:block}.parts tr{padding:.25rem 0}.parts th:empty{display:none}.parts td:nth-child(2){display:inline;color:var(--muted)}.parts td:nth-child(2):not(:empty)::after{content:" · "}.parts td:nth-child(3){display:inline}}
`
