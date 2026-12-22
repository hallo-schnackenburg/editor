// Suggestions of the people of the sign-in service (cookie `id_token`, see id-token.ts): somebody who is not an editor proposes a date for the
// calendar, and a submission (a Fassung: branch and pull request) is made of it for the editors to look at. Nothing reaches the data before an
// editor accepts it.
//
//   POST /suggestions/event   {title, start, end?, places?: [{id} | {name}], organizers?: [{id} | {name}], description?}
//   POST /suggestions/news    {title, text}   (the person is the author: the person entry of that name, or a new one in the same submission)
//
// The branch is `submission/id-<account>/<slug>` (the login of the person is not known, only the account of the sign-in service), so the editor
// lists it among the submissions and tells it from the ones of the editors by the `id-` in front of the author. The title of the submission says who
// suggested it: "Neuer Termin (Otto): Frühjahrsputz". A place or an organizer is picked from the list (`id`), or typed (`name`): an entry of that
// name that exists already is used, else a new one is made in the same submission. The pull request is opened by the GitHub App (app-token.ts),
// not as a draft; the validation of the data runs on it like on every other.

import { entryPath, nameOf, newId, readObject, splitType, submissionBranch } from '@editor/core'
import { installationToken } from '@editor/lib/app-token'
import { Refused, failure, json, readBody } from '@editor/lib/common'
import { call } from '@editor/lib/github'
import { readIdPerson } from './id-token.js'
import { readIndex } from '@editor/lib/index-read'
import { toYaml } from '@editor/lib/yaml'
import type { PhotosEnv } from './photos.js'
import { Repo } from '@editor/lib/repository'
import { checkBeforeSaving } from '@editor/lib/checks'

export interface SuggestEnv extends PhotosEnv {
  /** The pages that may send suggestions (exact origins, separated by commas). */
  SUGGEST_ORIGINS?: string
}

/** How many suggestions of one person may wait for an editor at the same time. */
export const MAX_OPEN = 3
const MAX_PLACES = 3
const MAX_ORGANIZERS = 3
const ID = /^[0-7][0-9a-hjkmnp-tv-z]{25}$/
const DAY = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/
const SUFFIX = 'abcdefghjkmnpqrstuvwxyz23456789'

const answer = (body: unknown, status = 200) => {
  const response = json(body, status)
  response.headers.set('cache-control', 'no-store')
  return response
}

/** A line of text: blanks are squeezed, `max` characters at most. */
function line(value: unknown, max: number, what: string, required = false): string | undefined {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Refused(`${what} fehlt.`)
    return undefined
  }
  if (typeof value !== 'string') throw new Refused(`${what} ist kein Text.`)
  const trimmed = value.replace(/\s+/g, ' ').trim()
  if (trimmed.length > max) throw new Refused(`${what} ist zu lang.`)
  if (!trimmed && required) throw new Refused(`${what} fehlt.`)
  return trimmed || undefined
}

/** A text of several lines (paragraphs stay). */
function paragraphs(value: unknown, max: number, what: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') throw new Refused(`${what} ist kein Text.`)
  const trimmed = value.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  if (trimmed.length > max) throw new Refused(`${what} ist zu lang.`)
  return trimmed || undefined
}

/** A day (2027-04-03) or a day and time (2027-04-03T10:00) that exists. */
function moment(value: unknown, what: string, required = false): string | undefined {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Refused(`${what} fehlt.`)
    return undefined
  }
  const match = typeof value === 'string' ? DAY.exec(value) : null
  if (!match) throw new Refused(`${what} ist ungültig.`)
  const [, y, m, d, hh, mm] = match
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  const real = date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d)
  if (!real || (hh !== undefined && (Number(hh) > 23 || Number(mm) > 59))) throw new Refused(`${what} ist ungültig.`)
  return value as string
}

const normal = (name: string) => name.toLocaleLowerCase('de').replace(/\s+/g, ' ').trim()

type Pick = { id: string } | { name: string }

function picks(value: unknown, max: number, what: string): Pick[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Refused(`${what} sind ungültig.`)
  if (value.length > max) throw new Refused(`Höchstens ${max} ${what}.`)
  return value.map((item): Pick => {
    const { id, name } = (item ?? {}) as Record<string, unknown>
    if (typeof id === 'string' && id !== '') {
      if (!ID.test(id)) throw new Refused(`${what}: die Auswahl ist ungültig.`)
      return { id }
    }
    return { name: line(name, 120, 'Der Name', true)! }
  })
}

const originAllowed = (request: Request, env: SuggestEnv): boolean => {
  const origin = request.headers.get('origin')
  return !!origin && (env.SUGGEST_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean).includes(origin)
}

const randomSuffix = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => SUFFIX[b % SUFFIX.length]).join('')

export async function handleSuggestions(request: Request, route: string, env: SuggestEnv, fetchFn: typeof fetch): Promise<Response | null> {
  if (!route.startsWith('/suggestions/')) return null
  const kind = route === '/suggestions/event' ? 'event' : route === '/suggestions/news' ? 'news' : undefined
  if (!kind || request.method !== 'POST') return answer({ error: 'Not found.' }, 404)
  const repo = env.DATA_REPO
  if (!repo) return answer({ error: 'The server has no DATA_REPO.' }, 500)
  // A page of another site (also another subdomain: the cookie goes to all of them) must not be able to act for the person.
  if (!originAllowed(request, env)) return answer({ error: 'Wrong origin.' }, 403)

  const idFetch: typeof fetch = env.ID ? (input, init) => env.ID!.fetch(new Request(input, init)) : fetchFn
  const person = await readIdPerson(request, env, idFetch)
  if (!person || !ID.test(person.sub)) return answer({ error: 'Bitte melde dich an.' }, 401)
  const who = person.name ?? person.handle
  if (!who) return answer({ error: 'Bitte trage in deinem Konto deinen Namen ein.' }, 403)

  try {
    const data = await readBody(request)
    const title = line(data.title, 100, 'Der Titel', true)!
    const start = kind === 'event' ? moment(data.start, 'Der Beginn', true)! : ''
    const end = kind === 'event' ? moment(data.end, 'Das Ende') : undefined
    if (end && end < start) throw new Refused('Das Ende liegt vor dem Beginn.')
    const places = kind === 'event' ? picks(data.places, MAX_PLACES, 'Orte') : []
    const organizers = kind === 'event' ? picks(data.organizers, MAX_ORGANIZERS, 'Veranstalter') : []
    const description = kind === 'event' ? paragraphs(data.description, 4000, 'Die Beschreibung') : undefined
    const body = kind === 'news' ? paragraphs(data.text, 4000, 'Der Text') : undefined
    if (kind === 'news' && !body) throw new Refused('Der Text fehlt.')

    const base = env.BASE_BRANCH ?? 'main'
    const token = await installationToken(env, fetchFn)

    // Only so many suggestions of one person wait at the same time.
    const open = await call<{ head: { ref: string } }[]>(fetchFn, token, 'GET', `/repos/${repo}/pulls?state=open&base=${encodeURIComponent(base)}&per_page=100`)
    if (open.filter((p) => p.head.ref.startsWith(`submission/id-${person.sub}/`)).length >= MAX_OPEN) {
      throw new Refused(`Du hast schon ${MAX_OPEN} Vorschläge offen. Sobald einer geprüft ist, kannst du den nächsten schicken.`, 429)
    }

    const { entries } = await readIndex(token, repo, base, undefined, fetchFn)
    const typeOf = (entry: { type: string }) => splitType(entry.type).type
    const files: { path: string; content: string }[] = []
    /** The entry of the pick: the one chosen, one of the same name, or a new one (made in this submission). */
    const resolve = (pick: Pick, types: string[], make: string): string => {
      if ('id' in pick) {
        if (!entries.some((e) => e.id === pick.id && types.includes(typeOf(e)))) throw new Refused('Die Auswahl gibt es nicht mehr.', 404)
        return pick.id
      }
      const same = entries.find((e) => types.includes(typeOf(e)) && normal(e.title) === normal(pick.name))
      if (same) return same.id
      const made = files.find((f) => normal(String(nameOf(readObject(f.content)))) === normal(pick.name) && types.includes(String(readObject(f.content)?.type)))
      if (made) return String(readObject(made.content)!.id)
      const id = newId()
      files.push({ path: entryPath(make as 'place' | 'organization', id), content: toYaml({ id, type: make, name: [{ value: pick.name }] }) })
      return id
    }
    const id = newId()
    if (kind === 'news') {
      // The author is the person the team connected the account with; without one the team decides (the submission names the account).
      const author = entries.find((e) => e.id === person.sub && typeOf(e) === 'account')?.person
      files.push({ path: entryPath('content', id), content: toYaml({ id, type: 'content', kind: 'news', title, text: { body }, ...(author ? { author: [{ value: author }] } : {}) }) })
    } else {
      const placeIds = [...new Set(places.map((p) => resolve(p, ['place'], 'place')))]
      const organizerIds = [...new Set(organizers.map((p) => resolve(p, ['person', 'organization'], 'organization')))]
      files.push({
        path: entryPath('event', id),
        content: toYaml({
          id,
          type: 'event',
          name: [{ value: title }],
          dates: [{ start, ...(end ? { end } : {}) }],
          place: placeIds.map((value) => ({ value })),
          organizer: organizerIds.map((value) => ({ value })),
          description,
        }),
      })
    }
    for (const file of files) {
      const issues = checkBeforeSaving(file.path, file.content)
      if (issues.length > 0) throw new Refused('Der Vorschlag ist nicht gültig.', 422, issues)
    }

    const what = kind === 'news' ? 'Neue Neuigkeit' : 'Neuer Termin'
    const name = `${what} (${who}): ${title}`.slice(0, 100)
    const branch = submissionBranch(`id-${person.sub}`, `${title.slice(0, 40)} ${randomSuffix()}`)
    const repository = new Repo(token, repo, base, fetchFn)
    await repository.save(branch, files, [], `Vorschlag: ${what} „${title}“ von ${who}`)
    const pull = await repository.submit(branch, name, `Vorschlag von ${who} (Konto ${person.sub}).`)
    return answer({ number: pull.number, name })
  } catch (error) {
    return failure(error)
  }
}
