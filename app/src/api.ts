// Everything the app asks of the server goes through this interface: the Worker (HttpApi), or, for trying things
// out without GitHub, a copy of the examples in memory (fake.ts).

import type { Choice, IndexEntry, Issue, TreeConflict } from '@editor/core'
import type { Exif } from './exif.js'
import { Live, liveUrl, type News } from './live.js'
import type { ActivityEvent, Doing, TeamMessage } from './team.js'
import type { FileEntry } from './prepare.js'
import { S3Store, type UploadResult, type Variants } from './uploader.js'

export type { News } from './live.js'

export interface User {
  login: string
  name: string
  avatar: string
  role: string
  /** The address the files of the bucket are read from (it is public); none if the server has no bucket. */
  files?: string
}

/** An entry as the server has it: where it is, the version it is at (sha), and its text. */
export interface RemoteEntry {
  path: string
  sha: string
  text: string
}

/** The index of the entries (one line each, see core's index-build): the base branch, or the base branch with the changes of a submission. */
export interface IndexResult {
  base: string
  branch: string | null
  exists: boolean
  /** The commit of the base branch the entries are as of. */
  commit: string
  /** The commit of the submission's branch (the base commit if there is none). */
  head: string
  entries: IndexEntry[]
}

/** A submission is a branch with a pull request: draft (being worked on), submitted (waits for somebody to accept it), merged (accepted) or closed. */
export type UpdateResult = { state: 'current' } | { state: 'conflicts'; conflicts: TreeConflict[] } | { state: 'updated'; head: string; merged: number; cleaned: number }

export type SubmissionState = 'draft' | 'submitted' | 'merged' | 'closed'

/** The number of a submission that is shown before the server has made it (its pull request does not exist yet). */
export const PENDING = 0

export interface Submission {
  number: number
  name: string
  branch: string
  /** The login of the person who started it. */
  author: string
  state: SubmissionState
  url: string
  updated: string
  /** The newest commit of its branch: what was read of the branch at this commit is still right. */
  head: string
}

/** What a submission does to one entry. `before` is missing for an added entry, `after` for a removed one. */
export interface SubmissionItem {
  path: string
  kind: 'added' | 'modified' | 'removed'
  before?: string
  after?: string
}

/** How the automatic checks of a submission stand. */
export type Checks = 'none' | 'pending' | 'success' | 'failure'

export interface SubmissionDetail {
  submission: Submission
  items: SubmissionItem[]
  /** There were more entries than are shown. */
  truncated: boolean
  checks: Checks
  /** The submission cannot be merged into the main version as it is (the same entry was changed there too); missing: not known (yet). */
  conflict?: boolean
}

export interface Comment {
  id: number
  author: string
  avatar: string
  body: string
  created: string
}

/** The submission a save belongs to: its branch, and its name (the title of the pull request, made with the first save). */
export interface SubmissionRef {
  branch: string
  name: string
}

/** A connection for news; `nudge` tries to open it again at once (the page came to the front, the network is back). */
export interface Listener {
  stop(): void
  nudge(): void
  /** Says what the person works on (presence). */
  say(doing: Doing): void
}

/** A file in the list of the person's staged files: put into the object store, listed on the branch `staged-objects`. */
export interface StagedItem {
  name: string
  added: string
  /** What the camera wrote into the picture. */
  exif?: Exif
  /** The id of the object that holds the file, once there is one. */
  object?: string
  entry: FileEntry
}

/** What is changed in the list: files added (by their entry), taken out, or given to an object (or freed again with `null`). */
export interface StagedChange {
  add?: { name: string; entry: FileEntry; exif?: Exif }[]
  /** Off the list and out of the store (unless something still refers to the file). */
  remove?: string[]
  /** Off the list only: an object has the file now. */
  release?: string[]
  assign?: { sha256: string; object: string | null }[]
}

export interface Api {
  /** The staged files of the signed-in person. */
  staged(): Promise<StagedItem[]>
  /** Changes the list; the answer is the list as it is then, and the files that an object has on main already (by their sha256, with its title) and so were not put on it. */
  changeStaged(change: StagedChange): Promise<{ files: StagedItem[]; duplicates: Record<string, string> }>
  /** Puts a file (and its pictures) into the object store; only what is not there yet is sent. */
  upload(file: File, entry: FileEntry, onProgress: (fraction: number) => void, pictures?: Variants): Promise<UploadResult>
  /** The link to give out for an album (made by the Worker, which has the secret), or null if it cannot make one. */
  albumLink(id: string, version: string, name?: string): Promise<string | null>
  /** Null if nobody is signed in. */
  me(): Promise<User | null>
  /** The entries of a submission's branch (of the base branch without one, or while the submission has no branch yet). */
  /** The index of a submission (of the base branch without one, or while the submission has no branch yet). */
  index(branch?: string): Promise<IndexResult>
  /** One entry, from the submission's branch if it has the file there, else from the base branch. Null if there is none. */
  entry(path: string, branch?: string): Promise<RemoteEntry | null>
  /** The texts of all entries of the base branch as one gzip stream of lines of JSON (made by CI), or null if there is none (yet). */
  bundle(): Promise<ReadableStream<Uint8Array> | null>
  /** Several entries at once, as `entry` gives them (those that are not there are left out). */
  read(paths: string[], branch?: string): Promise<RemoteEntry[]>
  /** `sha` is the version the submission is based on; missing for a new entry. Returns the new version, and the pull request if there is one now. */
  save(path: string, text: string, sha: string | undefined, submission: SubmissionRef): Promise<{ sha: string; pull?: number }>
  remove(path: string, sha: string, submission: SubmissionRef): Promise<void>
  /** Several entries in ONE commit (a renaming: files move, references are rewritten). Returns the pull request if there is one now. */
  commit(writes: { path: string; text: string }[], removals: string[], submission: SubmissionRef, message?: string, known?: { head: string; pull: number }): Promise<{ pull?: number; commit?: string }>
  submissions(): Promise<Submission[]>
  submission(number: number): Promise<SubmissionDetail>
  /** The draft is ready for review. */
  submit(number: number): Promise<void>
  /** Accept the submission: it is squashed into the base branch. */
  merge(number: number): Promise<void>
  close(number: number): Promise<void>
  /** Brings the submission up to date with the base branch; with conflicts nothing is changed and they are returned, to be answered by their keys. */
  update(number: number, answers?: Record<string, Choice>): Promise<UpdateResult>
  /** The name of a submission that is not finished (the title of its pull request). */
  rename(number: number, name: string): Promise<void>
  comments(number: number): Promise<Comment[]>
  comment(number: number, body: string): Promise<Comment>
  /** Changes the text of a comment (only the person's own). */
  editComment(number: number, id: number, body: string): Promise<Comment>
  /** Removes a comment (only the person's own). */
  removeComment(number: number, id: number): Promise<void>
  /** Tells about news (see live.ts); `onOpen` says whether the connection is there. */
  listen(onNews: (news?: News) => void, onOpen: (open: boolean) => void, onTeam?: (message: TeamMessage) => void): Listener
  /** The newest lines of the activity stream (those before the line `before` if given), and the id up to which the person has read. */
  activity(before?: number): Promise<{ events: ActivityEvent[]; seen: number }>
  /** The person has read the stream up to this line. */
  seen(upto: number): Promise<void>
  logout(): Promise<void>
}

export class SignedOut extends Error {
  constructor() {
    super('Du bist nicht mehr angemeldet.')
  }
}

/** The server refused: `issues` are the problems the checks found (a 422), `conflict` that somebody changed the entry. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly issues: Issue[] = [],
  ) {
    super(message)
  }
  get conflict() {
    return this.status === 409
  }
}

export class HttpApi implements Api {
  constructor(private base = '/api') {}

  upload(file: File, entry: FileEntry, onProgress: (fraction: number) => void, pictures?: Variants): Promise<UploadResult> {
    return new S3Store(this.base).upload(file, entry, onProgress, pictures)
  }

  private async call(path: string, init?: RequestInit): Promise<Response> {
    try {
      return await fetch(`${this.base}${path}`, init)
    } catch {
      throw new Error('Der Server ist nicht erreichbar. Läuft der Worker (npm run local:worker)?')
    }
  }

  private async json<T>(response: Response): Promise<T> {
    const data = (await response.json().catch(() => ({}))) as T & { error?: string; issues?: Issue[] }
    if (response.status === 401) throw new SignedOut()
    if (!response.ok) throw new ApiError(data.error ?? `Der Server antwortete mit ${response.status}.`, response.status, data.issues)
    return data
  }

  private send<T>(method: string, path: string, body?: unknown): Promise<T> {
    return this.call(path, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }).then((r) => this.json<T>(r))
  }

  async staged(): Promise<StagedItem[]> {
    return (await this.call('/repo/staged').then((r) => this.json<{ files: StagedItem[] }>(r))).files
  }

  async changeStaged(change: StagedChange): Promise<{ files: StagedItem[]; duplicates: Record<string, string> }> {
    const answer = await this.send<{ files: StagedItem[]; duplicates?: Record<string, string> }>('POST', '/repo/staged', change)
    return { files: answer.files, duplicates: answer.duplicates ?? {} }
  }

  async albumLink(id: string, version: string, name = ''): Promise<string | null> {
    const response = await this.call(`/album-link?id=${encodeURIComponent(id)}&version=${encodeURIComponent(version)}&name=${encodeURIComponent(name)}`)
    return response.status === 503 ? null : (await this.json<{ link: string }>(response)).link
  }

  async me(): Promise<User | null> {
    const response = await this.call('/auth/me')
    return response.status === 401 ? null : this.json<User>(response)
  }


  index(branch?: string): Promise<IndexResult> {
    return this.call(`/repo/index${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`).then((r) => this.json<IndexResult>(r))
  }

  async entry(path: string, branch?: string): Promise<RemoteEntry | null> {
    const response = await this.call(`/repo/entry?path=${encodeURIComponent(path)}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`)
    return response.status === 404 ? null : this.json<RemoteEntry>(response)
  }

  async bundle(): Promise<ReadableStream<Uint8Array> | null> {
    const response = await this.call('/repo/bundle')
    if (response.status === 404) return null
    if (!response.ok || !response.body) throw new ApiError(`Der Server antwortete mit ${response.status}.`, response.status)
    return response.body
  }

  async read(paths: string[], branch?: string): Promise<RemoteEntry[]> {
    return (await this.send<{ entries: RemoteEntry[] }>('POST', '/repo/read', { paths, branch })).entries
  }

  save(path: string, text: string, sha: string | undefined, submission: SubmissionRef): Promise<{ sha: string; pull?: number }> {
    return this.send('PUT', '/repo/entry', { path, text, sha, branch: submission.branch, name: submission.name })
  }

  async remove(path: string, sha: string, submission: SubmissionRef): Promise<void> {
    await this.send('DELETE', '/repo/entry', { path, sha, branch: submission.branch, name: submission.name })
  }

  commit(writes: { path: string; text: string }[], removals: string[], submission: SubmissionRef, message?: string, known?: { head: string; pull: number }): Promise<{ pull?: number; commit?: string }> {
    return this.send('POST', '/repo/commit', { writes, removals, message, branch: submission.branch, name: submission.name, ...(known ? { head: known.head, pull: known.pull } : {}) })
  }

  async submissions(): Promise<Submission[]> {
    return (await this.send<{ submissions: Submission[] }>('GET', '/repo/submissions')).submissions
  }

  submission(number: number): Promise<SubmissionDetail> {
    return this.send('GET', `/repo/submissions/${number}`)
  }

  async submit(number: number): Promise<void> {
    await this.send('POST', `/repo/submissions/${number}/submit`)
  }

  async merge(number: number): Promise<void> {
    await this.send('POST', `/repo/submissions/${number}/merge`)
  }

  async close(number: number): Promise<void> {
    await this.send('POST', `/repo/submissions/${number}/close`)
  }

  update(number: number, answers: Record<string, Choice> = {}): Promise<UpdateResult> {
    return this.send('POST', `/repo/submissions/${number}/update`, { answers })
  }

  async rename(number: number, name: string): Promise<void> {
    await this.send('POST', `/repo/submissions/${number}/rename`, { name })
  }

  async comments(number: number): Promise<Comment[]> {
    return (await this.send<{ comments: Comment[] }>('GET', `/repo/submissions/${number}/comments`)).comments
  }

  comment(number: number, body: string): Promise<Comment> {
    return this.send('POST', `/repo/submissions/${number}/comments`, { body })
  }

  editComment(number: number, id: number, body: string): Promise<Comment> {
    return this.send('PATCH', `/repo/submissions/${number}/comments/${id}`, { body })
  }

  async removeComment(number: number, id: number): Promise<void> {
    await this.send('DELETE', `/repo/submissions/${number}/comments/${id}`)
  }

  listen(onNews: (news?: News) => void, onOpen: (open: boolean) => void, onTeam?: (message: TeamMessage) => void): Listener {
    const live = new Live(liveUrl(this.base, window.location.href), onNews, onOpen, undefined, onTeam)
    live.start()
    return { stop: () => live.stop(), nudge: () => live.nudge(), say: (doing) => live.say(doing) }
  }

  activity(before?: number): Promise<{ events: ActivityEvent[]; seen: number }> {
    return this.call(`/activity${before ? `?before=${before}` : ''}`).then((r) => this.json(r))
  }

  async seen(upto: number): Promise<void> {
    await this.send('POST', '/activity/seen', { upto })
  }

  async logout(): Promise<void> {
    await this.call('/auth/logout', { method: 'POST' })
  }
}
