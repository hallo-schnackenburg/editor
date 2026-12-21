<script lang="ts">
  import ChangesPane from './ChangesPane.svelte'
  import ConfirmDialog from './ConfirmDialog.svelte'
  import type { Workspace } from './workspace.svelte.js'
  import { PENDING, type Submission } from './api.js'
  import { arrowList } from './keys.js'
  import { MODEL, authorLabel, type Choice, type TreeConflict } from '@editor/core'
  import { idOf, typeOf } from './logic.js'

  // The submissions that can still be changed, in one list, and the database (the main branch) above them. A click makes one the one
  // that is worked on (its details show in the middle, and it opens here: what it changes, and what can be done with it); another click on it folds what is below it away, the next unfolds it.
  let { ws, onopen, onlook }: { ws: Workspace; onopen?: () => void; onlook?: (path: string) => void } = $props()
  const review = $derived(ws.review)

  let asking = $state<'merge' | 'close'>()
  let renaming = $state(false)
  let name = $state('')
  /** A new submission is being started: nothing exists on GitHub before the first save, so the card only holds its name until then. */
  let starting = $state(false)
  let starter: HTMLInputElement | undefined = $state()
  $effect(() => {
    if (ws.branch !== undefined) starting = false
  })
  $effect(() => {
    if (starting) starter?.focus()
  })
  async function start() {
    onopen?.()
    if (!(await ws.switchTo(undefined))) return
    name = ''
    starting = true
  }

  const when = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { dateStyle: 'short' })
  const canPropose = $derived(ws.editable && ws.draft !== undefined && ws.draft.number !== PENDING && !ws.formOpen)

  // Whatever was asked for belongs to the submission that was active.
  // A number of its own: the active submission is a new object whenever the list is read again (after a refused answer, say), and that must not close the question.
  const activeNumber = $derived(ws.active?.number)
  $effect(() => {
    const number = activeNumber
    asking = undefined
    renaming = false
    // The list comes back with the same version (a change of the tab): it stays as it was left. (`folded` is only written here: reading it would make this run again as soon as it is set.)
    if (number === ws.review.foldedFor) return
    ws.review.foldedFor = number
    const landing = landed !== undefined && landed === number
    if (landing) landed = undefined
    ws.review.folded = landing
  })

  async function pick(submission: Submission) {
    // The active one is a switch for what is shown below its card (the changes and what can be done): the details in the middle stay.
    if (ws.active?.number === submission.number) {
      ws.review.folded = !ws.review.folded
      return
    }
    onopen?.()
    await ws.work(submission)
  }

  /** The version the cursor keys went to: when it becomes the active one, its changes start folded (a click starts them open). */
  let landed: number | undefined
  /** The cursor keys land on a version as a click would, but its changes stay folded: right opens them. */
  function land(row: HTMLElement): boolean {
    const submission = review.shown.find((c) => String(c.number) === row.dataset.number)
    if (!submission) return false
    if (ws.active?.number === submission.number) ws.review.folded = true
    else {
      onopen?.()
      landed = submission.number
      void ws.work(submission)
    }
    return true
  }

  /** Right on a version: its changes are open, and the cursor is on the first one (they may still be on their way). */
  function enter(row: HTMLElement) {
    const holder = row.closest('li')
    const until = Date.now() + 4000
    const look = () => {
      const first = holder?.querySelector<HTMLElement>('.item .open')
      if (first) {
        first.focus()
        first.click()
      } else if (Date.now() < until && row.isConnected) requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  }

  async function pickMain() {
    starting = false
    onopen?.()
    await ws.switchTo(undefined)
  }

  /** Alt (Option on the Mac) is held: "Vorschlagen" becomes "Sofort annehmen", and "Aktualisieren" is shown (hidden otherwise). */
  let shortcut = $state(false)
  const modifier = (e: KeyboardEvent) => (shortcut = e.altKey)
  let acceptingNow = $state(false)
  const propose = (e: MouseEvent) => {
    if (e.altKey) acceptingNow = true
    else void ws.submit()
  }
  let accepting = $state(false)
  // The draft stops being one as soon as it is proposed: its name is kept for the dialog while it is accepted.
  let named = $state('')
  $effect(() => {
    if (ws.draft && !accepting) named = ws.draft.name
  })
  async function acceptNow() {
    accepting = true
    try {
      if (await ws.acceptNow()) acceptingNow = false
    } finally {
      accepting = false
    }
  }

  // What the branch cannot take over from the main version by itself: each conflict is answered with one of the two sides.
  let answers = $state<Record<string, Choice>>({})
  const undecided = $derived(ws.conflicts.filter((c) => answers[c.key] === undefined).length)
  $effect(() => {
    if (ws.conflicts.length > 0) answers = {}
  })
  const fieldLabel = (c: TreeConflict): string => {
    if (!c.field) return 'Eintrag'
    const entry = ws.entries.find((e) => idOf(e) === c.id)
    const type = entry ? typeOf(entry) : undefined
    return (type ? (MODEL.types[type].fields as Record<string, { label?: string }>)[c.field]?.label : undefined) ?? c.field
  }
  const valueText = (value: unknown): string => (typeof value === 'string' ? value : value === undefined || value === null || value === '' ? '(leer)' : JSON.stringify(value))
  function resolve() {
    const given = { ...answers }
    ws.conflicts = []
    void ws.bringUpToDate(given)
  }

  // The acceptance was refused because of a conflict (the answer of the server is read again, so it is known): the question turns into the way out.
  const conflicting = $derived(asking === 'merge' && review.conflict)
  function update() {
    asking = undefined
    review.error = ''
    void ws.bringUpToDate()
  }

  async function confirm(action: 'merge' | 'close') {
    // A refusal (a conflict, say) stays in the dialog, where it is seen; only what worked closes it.
    if (await review.act(action, ws.active?.number)) asking = undefined
  }

  function startRename() {
    name = ws.active?.name ?? ''
    renaming = true
  }

  async function rename(event: Event) {
    event.preventDefault()
    await ws.rename(name)
    renaming = false
  }
</script>

<svelte:window onkeydown={modifier} onkeyup={modifier} onblur={() => (shortcut = false)} />

<aside>
  <ul use:arrowList={{ selector: 'li > button.card', current: 'li.open > button.card', select: land, enter }}>
    <li class:open={ws.branch === undefined && !starting} class:plain={true}>
      <button class="card" onclick={() => void pickMain()}>
        <span class="name">Hauptfassung</span>
      </button>
      {#if ws.editable}<button class="new" title="Neue Fassung" aria-label="Neue Fassung" onclick={() => void start()}>+</button>{/if}
    </li>
    {#if starting}
      <li class="open">
        <form class="card" onsubmit={(event) => { event.preventDefault(); void ws.rename(name) }}>
          <input type="text" bind:this={starter} bind:value={name} maxlength="100" placeholder="Name der Fassung" aria-label="Name der Fassung" onchange={() => void ws.rename(name)} />
        </form>
      </li>
    {/if}
    {#each review.shown as submission (submission.number)}
      {@const current = ws.active?.number === submission.number}
      {@const made = submission.number !== PENDING}
      <li class:open={current} class:expanded={current && !ws.review.folded}>
        <button class="card" data-number={submission.number} aria-expanded={current && !ws.review.folded} onclick={() => void pick(submission)}>
          <span class="name">{submission.name}</span>
          <span class="meta muted"><span>{authorLabel(submission.author)} · {when(submission.updated)}</span>{#if submission.state === 'draft'}<span class="draft">Entwurf</span>{/if}</span>
        </button>
        {#if current}<button class="diffs" class:on={review.detailOpen} aria-pressed={review.detailOpen} onclick={() => (review.detailOpen = !review.detailOpen)}>Diffs</button>{/if}
        {#if current && !ws.review.folded}
          <ChangesPane {ws} {onlook} />
          <div class="actions">
            {#if renaming}
              <form onsubmit={rename}>
                <input type="text" bind:value={name} maxlength="100" aria-label="Name der Fassung" />
                <button class="primary" type="submit" disabled={!name.trim()}>Speichern</button>
                <button type="button" onclick={() => (renaming = false)}>Abbrechen</button>
              </form>
            {:else}
              {#if submission.state === 'draft'}<button class="primary" disabled={!canPropose || (shortcut && !!review.blocked)} onclick={propose}>{shortcut ? 'Sofort annehmen' : 'Vorschlagen'}</button>{/if}
              {#if submission.state === 'submitted'}
                {#if review.conflict}
                  <button class="primary" onclick={() => void ws.bringUpToDate()} disabled={!made || !ws.editable || ws.updating}>{ws.updating ? 'Einen Moment ...' : 'Aktualisieren'}</button>
                {:else}
                  <span title={review.blocked ?? ''}><button class="primary" disabled={!!review.blocked} onclick={() => (asking = 'merge')}>Annehmen</button></span>
                {/if}
              {/if}
              <button onclick={startRename} disabled={!made}>Umbenennen</button>
              {#if (shortcut || ws.updating) && !(submission.state === 'submitted' && review.conflict)}
                <button onclick={() => void ws.bringUpToDate()} disabled={!made || !ws.editable || ws.updating}>{ws.updating ? 'Einen Moment ...' : 'Aktualisieren'}</button>
              {/if}
              <button class="danger" onclick={() => (asking = 'close')} disabled={!made}>Verwerfen</button>
              {#if made}<a href={submission.url} target="_blank" rel="noreferrer">Auf GitHub ansehen</a>{/if}
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
</aside>

{#if asking}
  <ConfirmDialog
    title={conflicting ? 'Konflikt' : asking === 'merge' ? `Die Fassung „${ws.active?.name ?? ''}“ in die Hauptfassung übernehmen?` : 'Änderungen verwerfen?'}
    text={conflicting ? 'Die Fassung konfligiert mit der Hauptfassung.' : asking === 'merge' ? '' : `„${ws.active?.name ?? ''}“`}
    confirm={conflicting ? 'Aktualisieren' : asking === 'merge' ? 'Ja, übernehmen' : 'Ja, verwerfen'}
    danger={asking === 'close'}
    busy={!!review.acting || ws.updating}
    error={conflicting ? '' : review.error}
    onconfirm={() => (conflicting ? update() : void confirm(asking!))}
    oncancel={() => {
      asking = undefined
      review.error = ''
    }}
  />
{/if}

{#if acceptingNow}
  <ConfirmDialog
    title="Sofort annehmen?"
    text={`Die Fassung „${named}“ wird sofort Teil der Hauptfassung, ohne Durchsicht von anderen.`}
    confirm="Ja, annehmen"
    danger
    busy={accepting}
    error={review.error}
    onconfirm={() => void acceptNow()}
    oncancel={() => (acceptingNow = false)}
  />
{/if}

{#if ws.conflicts.length > 0}
  <ConfirmDialog title="Verschieden geändert" confirm="Übernehmen" wide disabled={undecided > 0} onconfirm={resolve} oncancel={() => (ws.conflicts = [])}>
    <div class="resolve">
      {#each ws.conflicts as c (c.key)}
        <fieldset>
          <legend><strong>{c.name}</strong> · {fieldLabel(c)}</legend>
          <label><input type="radio" name={c.key} value="mine" bind:group={answers[c.key]} /> <span class="who">Diese Fassung</span> {valueText(c.mine)}</label>
          <label><input type="radio" name={c.key} value="theirs" bind:group={answers[c.key]} /> <span class="who">Hauptfassung</span> {valueText(c.theirs)}</label>
        </fieldset>
      {/each}
    </div>
  </ConfirmDialog>
{/if}

<style>
  aside { background: var(--paper); border: 1px solid var(--line); border-radius: 8px; display: flex; flex-direction: column; min-height: 0; flex: 1; }
  ul { list-style: none; margin: 0; padding: 6px; overflow: auto; display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; align-content: start; }
  li { border: 1px solid transparent; border-radius: 6px; position: relative; }
  .new { position: absolute; top: 6px; right: 8px; padding: 0 8px; line-height: 1.4; }
  .diffs { position: absolute; top: 6px; right: 8px; padding: 0 8px; line-height: 1.5; font-size: 0.8667rem; background: transparent; border-color: transparent; color: var(--muted); opacity: 0; }
  li:hover > .diffs, .diffs:focus-visible, .diffs.on { opacity: 1; }
  .diffs:hover { background: var(--paper); border-color: var(--line); color: inherit; }
  .diffs.on { background: var(--paper); border-color: var(--line); }
  form.card { display: block; }
  form.card input { width: 100%; box-sizing: border-box; }
  li.open { border-color: var(--accent); }
  .card { display: grid; gap: 2px; width: 100%; text-align: left; border: 0; padding: 7px 8px; border-radius: 6px; background: none; }
  :global(html:not(.keys)) .card:hover { background: var(--wash); }
  .card:focus, .card:focus-visible { outline: none; box-shadow: none; }
  li.open .card { background: var(--accent-wash); }
  li.expanded .card { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
  .name { font-weight: 600; }
  /* room for the button Diffs that stands over the top right corner of the open card */
  li.open .name { padding-right: 52px; }
  .draft { padding: 0 9px; border-radius: 999px; background: #fbefb0; color: #6b5a05; font-size: 0.8rem; line-height: 1.5; }
  .meta { display: flex; justify-content: space-between; gap: 8px; font-size: 0.8667rem; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 8px; border-top: 1px solid var(--line); }
  .actions form { display: flex; flex-wrap: wrap; gap: 8px; width: 100%; }
  .actions input { flex: 1; min-width: 8rem; }
  .actions a { margin-left: auto; color: var(--accent); font-size: 0.8667rem; }
  .resolve fieldset { border: 0; border-top: 1px solid var(--line); margin: 0; padding: 10px 0; display: grid; gap: 4px; }
  .resolve legend { padding: 0 0 4px; float: left; width: 100%; }
  .resolve label { display: flex; gap: 8px; align-items: baseline; overflow-wrap: anywhere; }
  .resolve .who { color: var(--muted); min-width: 7rem; flex-shrink: 0; }
</style>
