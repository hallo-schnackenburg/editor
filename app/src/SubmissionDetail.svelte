<script lang="ts">
  import { authorLabel, linkify } from '@editor/core'
  import { fieldChanges, lineDiff } from './diff.js'
  import { idOf, makeEntry, titleOf } from './logic.js'
  import { tick } from 'svelte'
  import ConfirmDialog from './ConfirmDialog.svelte'
  import type { SubmissionItem } from './api.js'
  import type { Workspace } from './workspace.svelte.js'

  // What a submission does: every entry it adds, changes and removes, one below the other (before and after), how the check stands, and
  // what was said about it. What can be done with it is with its card in the column on the right.
  let { ws, onopen }: { ws: Workspace; onopen: (path: string) => void } = $props()
  const review = $derived(ws.review)

  /** What the person did in this entry in the draft that is worked on (it can be taken back there). */
  const changeOf = (path: string) => ws.changes.find((c) => c.entry.path === path)
  function discard(path: string) {
    const change = changeOf(path)
    if (!change) return
    const kind: string = change.kind
    if (kind === 'removed') void ws.discard(path)
    else asking = { path, kind, title: titleOf(change.entry) }
  }
  /** The change that is asked about before it is taken back. */
  let asking = $state<{ path: string; kind: string; title: string }>()

  const KIND = { added: 'Neu', modified: 'Geändert', removed: 'Gelöscht' } as const
  const ORDER = { added: 0, modified: 1, removed: 2 } as const

  let yaml = $state(true)
  let draft = $state('')
  /** The comment that is being changed, and its text. */
  let editing = $state<{ id: number; text: string }>()

  const when = (iso: string) => new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })
  const nameOfId = (id: string) => {
    const found = ws.entries.find((e) => idOf(e) === id)
    return found ? titleOf(found) : undefined
  }
  const nameOf = (i: SubmissionItem) => titleOf(makeEntry(i.path, i.after ?? i.before ?? ''))
  // What is not known yet is read: what is known is shown at once, the running bar at the top says that more is coming.
  const waiting = $derived(review.detailState === 'loading' || ws.loading)
  const items = $derived([...(review.detail?.items ?? [])].sort((a, b) => ORDER[a.kind] - ORDER[b.kind]))

  // The change that was clicked in the list on the right is marked and brought into view.
  $effect(() => {
    const path = review.focus
    void review.detail
    if (!path) return
    void tick().then(() => [...document.querySelectorAll<HTMLElement>('.detail section.item[data-path]')].find((el) => el.dataset.path === path)?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  })

  /** Whether an entry can be opened from here: not one that is removed. */
  const openable = (i: SubmissionItem) => i.kind !== 'removed'

  // Whatever was typed belongs to the submission that was open.
  $effect(() => {
    void review.selected
    draft = ''
    editing = undefined
  })

  // Comments show at once, as they were typed; the server follows. A refusal brings the text back (the message is above the list).
  /** Comments on their way to the server, and the ones that are being changed or taken away. */
  let sending = $state<{ key: number; body: string }[]>([])
  let changed = $state<Record<number, string>>({})
  let removing = $state<number[]>([])

  async function change(event: Event) {
    event.preventDefault()
    if (!editing?.text.trim()) return
    const { id, text } = editing
    editing = undefined
    changed = { ...changed, [id]: text }
    const ok = await review.editComment(id, text)
    const { [id]: _, ...rest } = changed
    changed = rest
    if (!ok) editing = { id, text }
  }

  async function send(event: Event) {
    event.preventDefault()
    const body = draft
    if (!body.trim()) return
    const key = Date.now()
    draft = ''
    sending = [...sending, { key, body }]
    const ok = await review.comment(body)
    sending = sending.filter((c) => c.key !== key)
    if (!ok && !draft) draft = body
  }

  async function remove(id: number) {
    removing = [...removing, id]
    await review.removeComment(id)
    removing = removing.filter((r) => r !== id)
  }
</script>

{#if asking}
  <ConfirmDialog
    title={asking.kind === 'renamed' ? 'Umbenennung verwerfen?' : 'Änderung verwerfen?'}
    text={asking.kind === 'renamed' ? `„${asking.title.trim()}“ und alles, was dazugehört` : `„${asking.title.trim()}“`}
    confirm="Verwerfen"
    danger
    onconfirm={() => {
      if (asking) void ws.discard(asking.path)
      asking = undefined
    }}
    oncancel={() => (asking = undefined)}
  />
{/if}

{#if review.submission}
  {@const submission = review.submission}
  <div class="sub" class:working={waiting}>
    <header>
      <div>
        <h1>{submission.name}</h1>
        <div class="muted">{authorLabel(submission.author)} · {when(submission.updated)}{#if submission.state === 'draft'}{' · '}Entwurf{/if}</div>
      </div>
      <div class="actions">
        <button class:on={!yaml} onclick={() => (yaml = false)}>Felder</button>
        <button class:on={yaml} onclick={() => (yaml = true)}>YAML</button>
        <button onclick={() => (review.detailOpen = false)}>Schließen</button>
      </div>
    </header>

    {#if review.error}<p class="error-box">{review.error}</p>{/if}

    {#if review.detail}
      {#if !waiting}
        <p class="checks {review.detail.checks}">
          {#if review.detail.checks === 'success'}✓ Die automatische Prüfung ist bestanden.
          {:else if review.detail.checks === 'failure'}✗ Die automatische Prüfung ist fehlgeschlagen.
          {:else if review.detail.checks === 'pending'}… Die automatische Prüfung läuft noch.
          {:else}Keine automatische Prüfung.{/if}
          {#if review.blocked} {review.blocked}{/if}
        </p>
        {#if review.conflict}<p class="checks failure">✗ Die Fassung konfligiert mit der Hauptfassung.</p>{/if}
      {/if}

      {#each items as i (i.path)}
        <section class="item" class:marked={review.focus === i.path} data-path={i.path}>
          <div class="head">
            <span class="kind {i.kind}">{KIND[i.kind]}</span>
            <strong>{nameOf(i)}</strong>
            <span class="muted mono path">{i.path}</span>
            <span class="btns">
              {#if changeOf(i.path)}<button class="drop" onclick={() => discard(i.path)}>{changeOf(i.path)?.kind === 'removed' ? 'Wiederherstellen' : 'Verwerfen'}</button>{/if}
              {#if openable(i)}<button class="open" onclick={() => onopen(i.path)}>Öffnen</button>{/if}
            </span>
          </div>
          {#each review.problems.get(i.path) ?? [] as issue}<p class="error-box"><span class="mono">{issue.path}</span> {issue.message}</p>{/each}
          {#if yaml}
            <pre class="mono">{#each lineDiff(i.before, i.after) as line}<span class="line {line.kind}">{line.kind === 'add' ? '+ ' : line.kind === 'del' ? '- ' : '  '}{line.text}
</span>{/each}</pre>
          {:else}
            {#each fieldChanges(i.before, i.after, nameOfId, (id) => ws.entries.find((e) => idOf(e) === id)?.data) as field (field.field)}
              <div class="field">
                <div class="label">{field.label}</div>
                {#if field.list}
                  {#each field.list as line}<div class="row {line.kind}">{line.text}</div>{/each}
                {:else if field.parts}
                  <div class="row">{#each field.parts as part}{#if part.kind === 'same'}{part.text}{:else}<span class={part.kind}>{part.text}</span>{/if}{/each}</div>
                {:else}
                  {#if field.before !== undefined}<div class="row del">{field.before}</div>{/if}
                  {#if field.after !== undefined}<div class="row add">{field.after}</div>{/if}
                {/if}
              </div>
            {:else}
              <p class="muted">Keine Unterschiede.</p>
            {/each}
          {/if}
        </section>
      {:else}
        {#if !waiting}<p class="muted">Diese Fassung enthält noch nichts.</p>{/if}
      {/each}
      {#if review.detail.truncated}<p class="muted">Es sind mehr Einträge betroffen, als hier gezeigt werden.</p>{/if}
    {/if}

    {#if review.detail || review.comments.length > 0}
      <h2>Kommentare <span class="muted">{review.comments.length}</span></h2>
      <ul class="comments">
        {#each review.comments.filter((c) => !removing.includes(c.id)) as comment (comment.id)}
          <li class:pending={changed[comment.id] !== undefined}>
            <div class="muted">
              <strong>{comment.author}</strong> · {when(comment.created)}
              {#if comment.author === ws.user?.login && editing?.id !== comment.id}
                <button class="link" onclick={() => (editing = { id: comment.id, text: comment.body })}>Bearbeiten</button>
                <button class="link" onclick={() => void remove(comment.id)}>Löschen</button>
              {/if}
            </div>
            {#if editing?.id === comment.id}
              <form onsubmit={change}>
                <textarea rows="3" bind:value={editing.text}></textarea>
                <button type="submit" disabled={!editing.text.trim()}>Speichern</button>
                <button type="button" onclick={() => (editing = undefined)}>Abbrechen</button>
              </form>
            {:else}
              <div class="body">{#each linkify(changed[comment.id] ?? comment.body) as part}{#if part.href}<a href={part.href} target="_blank" rel="noopener noreferrer">{part.text}</a>{:else}{part.text}{/if}{/each}</div>
            {/if}
          </li>
        {/each}
        {#each sending as c (c.key)}
          <li class="pending">
            <div class="muted"><strong>{ws.user?.login}</strong></div>
            <div class="body">{c.body}</div>
          </li>
        {/each}
      </ul>
      <form onsubmit={send}>
        <textarea rows="3" bind:value={draft} placeholder="Kommentar schreiben ..."></textarea>
        <button type="submit" disabled={!draft.trim()}>Kommentieren</button>
      </form>
    {/if}
  </div>
{/if}

<style>
  .sub { padding: 16px 20px 32px; }
  .comments li.pending { opacity: 0.6; }
  header { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
  h1 { margin: 0 0 2px; font-size: 1.35rem; }
  h2 { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); margin: 18px 0 4px; }
  .actions { display: flex; gap: 8px; align-items: center; flex-shrink: 0; }
  .actions button.on { background: var(--accent-wash); color: var(--accent); }
  .checks { margin: 12px 0 0; font-size: 0.9333rem; }
  .checks.success { color: var(--ok); }
  .checks.failure { color: var(--bad); }
  .checks.pending, .checks.none { color: var(--muted); }
  .item.marked { background: var(--accent-wash); box-shadow: 0 0 0 6px var(--accent-wash); border-radius: 4px; }
  .item { scroll-margin-top: 16px; margin-top: 18px; padding-top: 12px; border-top: 1px solid var(--line); min-width: 0; }
  .head { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; margin-bottom: 8px; }
  .path { font-size: 0.8rem; }
  .btns { margin-left: auto; display: flex; gap: 6px; }
  .btns button { padding: 2px 10px; font-size: 0.8rem; opacity: 0; }
  .item:hover .btns button, .btns button:focus-visible { opacity: 1; }
  .kind { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  .kind.added { color: var(--ok); }
  .kind.removed { color: var(--bad); }
  .field { margin-bottom: 12px; }
  .label { font-weight: 600; font-size: 0.8667rem; margin-bottom: 2px; }
  .row { white-space: pre-wrap; padding: 2px 8px; border-radius: 4px; }
  .row.del { background: var(--bad-wash); text-decoration: line-through; color: var(--bad); }
  .row.add { background: #e9f5ec; margin-top: 2px; }
  .row span.del { background: var(--bad-wash); text-decoration: line-through; color: var(--bad); border-radius: 2px; }
  .row span.add { background: #cfeed7; border-radius: 2px; }
  pre { margin: 0; overflow: auto; background: var(--wash); border-radius: 6px; padding: 8px 0; }
  .line { display: block; padding: 0 10px; white-space: pre; }
  .line.add { background: #e9f5ec; }
  .line.del { background: var(--bad-wash); }
  .comments { list-style: none; margin: 0 0 10px; padding: 0; display: grid; gap: 10px; }
  .comments .body { white-space: pre-wrap; }
  form { display: grid; gap: 8px; justify-items: start; }
</style>
