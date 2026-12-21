<script lang="ts">
  import { tick } from 'svelte'
  import { PromptHistory } from './history.js'
  import { titleOf } from './logic.js'
  import { dollars, MODEL_CHOICES, spend, type ModelChoice } from './spend.svelte.js'
  import type { Workspace } from './workspace.svelte.js'

  // `height` and `open` belong to the layout of the page (Browse), which has the borders that change them.
  let { ws, height, open = $bindable() }: { ws: Workspace; height: number; open: boolean } = $props()

  let text = $state('')
  const history = new PromptHistory(typeof localStorage === 'undefined' ? undefined : localStorage)
  /** The search in the older prompts (ctrl-r): what is looked for, and which prompt is shown (an index of the history). */
  let search = $state<{ query: string; at: number; draft: string } | undefined>()
  let searchInput: HTMLInputElement | undefined = $state()
  let input: HTMLTextAreaElement | undefined = $state()
  let log: HTMLDivElement | undefined = $state()

  // The input grows with its text, up to a limit.
  $effect(() => {
    text
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${Math.min(input.scrollHeight, 140)}px`
  })

  // The latest message stays in view.
  $effect(() => {
    ws.chat.length
    ws.thinking
    void tick().then(() => log && (log.scrollTop = log.scrollHeight))
  })

  // The picked files count (also the ones that are still being read: the message waits for them).
  const ready = $derived(ws.listed.filter((s) => ws.picked.includes(s.id)))
  let over = $state(false)
  let showLog = $state(false)

  function submit() {
    if (ws.thinking || (!text.trim() && ready.length === 0)) return
    const message = text.trim() ? text : 'Ich habe Dateien hochgeladen.'
    history.add(text)
    search = undefined
    text = ''
    void ws.send(message)
  }

  const take = (files: FileList | File[] | null) => files && ws.stage([...files])

  const toEnd = () => void tick().then(() => input?.setSelectionRange(text.length, text.length))

  /** Typing anywhere on the page goes to the chat: a printable key outside of a field moves the focus to the composer (the key is typed there). */
  function typing(event: KeyboardEvent) {
    if (!open || !input || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return
    const target = event.target as HTMLElement | null
    if (target?.closest('input, textarea, select, [contenteditable], dialog, [role="dialog"]')) return
    // A space on a button or a link is its click.
    if (event.key === ' ' && target?.closest('button, a, summary, [role="button"]')) return
    input.focus()
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      submit()
      return
    }
    if (event.isComposing || event.shiftKey || event.altKey || event.metaKey) return
    if (event.ctrlKey && event.key === 'r') {
      event.preventDefault()
      search = { query: '', at: history.items.length, draft: text }
      void tick().then(() => searchInput?.focus())
      return
    }
    if (event.ctrlKey || !input || input.selectionStart !== input.selectionEnd) return
    // Up and down move through the prompts only on the first and the last line, so that a text of several lines can still be walked through.
    if (event.key === 'ArrowUp' && !text.slice(0, input.selectionStart).includes('\n')) {
      const older = history.up(text)
      if (older !== undefined) {
        event.preventDefault()
        text = older
        toEnd()
      }
    } else if (event.key === 'ArrowDown' && !text.slice(input.selectionEnd).includes('\n')) {
      const newer = history.down()
      if (newer !== undefined) {
        event.preventDefault()
        text = newer
        toEnd()
      }
    }
  }

  function look(from?: number) {
    if (!search) return
    const at = history.find(search.query, from)
    if (at >= 0) {
      search.at = at
      text = history.items[at]
    } else if (from === undefined) {
      search.at = history.items.length
      text = search.draft
    }
  }

  function closeSearch(take: boolean) {
    if (!search) return
    if (!take) text = search.draft
    search = undefined
    toEnd()
    void tick().then(() => input?.focus())
  }

  function onsearchkey(event: KeyboardEvent) {
    if (event.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      closeSearch(true)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closeSearch(false)
    } else if (event.ctrlKey && event.key === 'r') {
      event.preventDefault()
      look(search?.at)
    }
  }

  const subject = $derived(ws.marked.length > 1 ? `${ws.marked.length} Einträge` : ws.labeling.focused ? `Hübschen: ${ws.labeling.focused.current.title}` : ws.selected ? `Eintrag: ${titleOf(ws.selected)}` : '')
</script>

<svelte:window onkeydown={typing} />

<section
  class="chat"
  class:closed={!open}
  class:over
  style:height={open ? `${height}px` : undefined}
  aria-label="Chat"
  ondragover={(event) => { if (event.dataTransfer?.types.includes('Files')) { event.preventDefault(); over = true } }}
  ondragleave={() => (over = false)}
  ondrop={(event) => { event.preventDefault(); over = false; take(event.dataTransfer?.files ?? null) }}
>
  <header>
    <button class="title" onclick={() => (open = !open)} aria-expanded={open}>
      <span class="arrow" aria-hidden="true">{open ? '▾' : '▸'}</span> Chat
    </button>
    {#if subject}<span class="subject" title={subject}>{subject}</span>{/if}
    {#if ws.thinking}<span class="spinner" role="status" aria-label="Der Assistent arbeitet"></span>{/if}
    <span class="spacer"></span>
    {#if open}<button class="link" onclick={() => (showLog = !showLog)} aria-pressed={showLog}>Protokoll</button>{/if}
    {#if open && ws.chat.length > 0}<button class="link" onclick={() => ws.clearChat()} disabled={ws.thinking}>Neu beginnen</button>{/if}
    {#if open}
      <span class="spend">{dollars(spend.session)}<span class="month">{' · '}Monat {dollars(spend.month)}</span></span>
      <select class="model" aria-label="Modell" value={spend.model} onchange={(event) => spend.choose(event.currentTarget.value as ModelChoice)}>
        {#each MODEL_CHOICES as choice (choice.key)}<option value={choice.key}>{choice.label}</option>{/each}
      </select>
    {/if}
  </header>

  {#if open}
    <div class="log" bind:this={log}>
      {#if showLog}
        {#each ws.log as line}
          <p class="status"><span class="muted">{line.time}</span> {line.text}</p>
        {:else}
          <div class="empty"><span>Noch nichts.</span></div>
        {/each}
      {:else}
      {#each ws.chat as message}
        {#if message.role === 'confirm' && message.pending}
          <div class="confirm" class:over={message.pending.state !== 'open'}>
            <p>{message.text}</p>
            {#if message.pending.state === 'open'}
              <div class="buttons">
                <button class="primary" onclick={() => void ws.confirm(message)}>Ja, {message.pending.label.charAt(0).toLowerCase() + message.pending.label.slice(1)}</button>
                <button onclick={() => ws.dismiss(message)}>Nein</button>
              </div>
            {:else if message.pending.state === 'running'}
              <small class="muted">Einen Moment ...</small>
            {:else}
              <small class="muted">{message.pending.state === 'done' ? 'Erledigt.' : 'Nicht gemacht.'}</small>
            {/if}
          </div>
        {:else if message.undo}
          <div class="statusline">
            <p class="status">{message.text}</p>
            {#if message.undo.state === 'open'}<button class="link" onclick={() => void ws.undo(message)}>Rückgängig</button>{/if}
          </div>
        {:else if message.choices}
          <div class="confirm">
            <p class="assistant">{message.text}</p>
            <div class="buttons">
              {#each message.choices.options as option}
                <button disabled={message.choices.chosen !== undefined || ws.thinking} class:primary={message.choices.chosen === option} onclick={() => { message.choices!.chosen = option; void ws.send(option) }}>{option}</button>
              {/each}
            </div>
          </div>
        {:else}
          <p class={message.role}>{message.text}</p>
        {/if}
      {:else}
        <div class="empty">
          <span>Wobei kann ich helfen?</span>
        </div>
      {/each}
      {#if ws.thinking}<p class="assistant wait" role="status" aria-label="Der Assistent arbeitet"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span></p>{/if}
      {/if}
    </div>

    {#if ws.stagedTarget.length > 0}
      <ul class="staged" aria-label="Dateien dieser Nachricht">
        {#each ws.stagedTarget.slice(0, 4) as file (file.id)}
          <li>
            <span class="name" title={file.name}>Datei: {file.name}</span>
            {#if ws.picked.includes(file.id)}<button class="link" onclick={() => ws.pick(file.id, { toggle: true })} aria-label="Abwählen">×</button>{/if}
          </li>
        {/each}
        {#if ws.stagedTarget.length > 4}<li><span class="muted">+ {ws.stagedTarget.length - 4}</span></li>{/if}
      </ul>
    {/if}
    <div class="composer">
      <label class="attach" aria-label="Dateien anhängen" title="Dateien anhängen">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.5l-8.5 8.5a5 5 0 01-7-7L14 5.5a3.2 3.2 0 014.5 4.5L10 18.5a1.4 1.4 0 01-2-2L15 9.5" /></svg>
        <input type="file" multiple hidden onchange={(event) => { take(event.currentTarget.files); event.currentTarget.value = '' }} />
      </label>
      {#if search}
        <input class="search" type="text" bind:this={searchInput} bind:value={search.query} oninput={() => look()} onkeydown={onsearchkey} onblur={() => closeSearch(true)} placeholder="Verlauf durchsuchen ..." aria-label="Verlauf durchsuchen" />
      {/if}
      <textarea bind:this={input} bind:value={text} {onkeydown} rows="1" placeholder="Schreib in den Chat ..."></textarea>
      <button class="send" onclick={submit} disabled={ws.thinking || (!text.trim() && ready.length === 0)} aria-label="Senden" class:working={ws.thinking}>
        {#if ws.thinking}<span class="spinner light" aria-hidden="true"></span>{:else}<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>{/if}
      </button>
    </div>
  {/if}
</section>

<style>
  .confirm { align-self: flex-start; max-width: 90%; display: flex; flex-direction: column; gap: 16px; white-space: pre-wrap; }
  .confirm p { margin: 0; padding: 2px 0; max-width: none; align-self: flex-start; }
  .confirm.over p { color: var(--muted); }
  .confirm .buttons { display: flex; gap: 6px; }
  .statusline { display: flex; align-items: flex-start; gap: 10px; }
  .statusline .link { font-size: 0.8rem; padding: 0; white-space: nowrap; }
  .chat { display: flex; flex-direction: column; min-height: 0; max-height: calc(100% - 120px); flex: none; background: var(--paper); border: 1px solid var(--line); border-radius: 8px; }
  .chat.over { border-color: var(--accent); background: var(--accent-wash); }
  .staged { list-style: none; margin: 0 12px 6px; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
  .staged li { display: flex; align-items: center; gap: 6px; padding: 2px 8px; border: 1px solid var(--line); border-radius: 999px; font-size: 0.8rem; max-width: 100%; }
  .staged .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 16rem; }
  .attach { display: grid; place-items: center; width: 26px; flex: none; cursor: pointer; color: var(--muted); }
  .chat.closed { height: auto; flex: none; }
  header { display: flex; align-items: center; gap: 10px; padding: 6px 12px; min-width: 0; }
  .title { flex: none; white-space: nowrap; border: 0; background: none; padding: 2px 0; font-weight: 600; cursor: pointer; }
  .arrow { display: inline-block; width: 1em; color: var(--muted); }
  .subject { font-size: 0.8rem; color: var(--accent); background: var(--accent-wash); padding: 1px 8px; border-radius: 999px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  /* In a narrow column there is no room for a readable name and the sum of the month. */
  @container (max-width: 290px) { .subject, .month { display: none; } }
  .spacer { flex: 1; }
  .spend { flex: none; white-space: nowrap; font-size: 0.78rem; color: #888; }
  .model { flex: none; width: auto; min-width: 0; margin: 0; padding: 2px 4px; font: inherit; font-size: 0.78rem; color: #666; border: 0; border-radius: 4px; background: transparent; box-shadow: none; appearance: none; cursor: pointer; }
  .model:hover { background: var(--wash); }
  header .link { flex: none; white-space: nowrap; }
  .log { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 8px; padding: 4px 12px 8px; }
  p { margin: 0; padding: 6px 10px; border-radius: 8px; max-width: 88%; white-space: pre-line; font-size: 0.9333rem; }
  .user { align-self: flex-end; background: var(--accent-wash); }
  .assistant { align-self: flex-start; background: var(--wash); }
  .status { align-self: flex-start; max-width: none; padding: 0 0 0 8px; border-left: 3px solid var(--line); border-radius: 0; color: var(--muted); font-size: 0.8rem; }
  .wait { color: var(--muted); display: flex; align-items: center; gap: 8px; }
  .spinner { width: 10px; height: 10px; border: 1.5px solid var(--line); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
  .spinner.light { width: 12px; height: 12px; border-color: rgba(255, 255, 255, 0.4); border-top-color: #fff; }
  .send.working:disabled { background: var(--accent); }
  .dots { display: inline-flex; gap: 4px; align-items: center; height: 1.4em; }
  .dots i { width: 6px; height: 6px; border-radius: 50%; background: var(--muted); opacity: 0.35; animation: pulse 1.2s ease-in-out infinite; }
  .dots i:nth-child(2) { animation-delay: 0.2s; }
  .dots i:nth-child(3) { animation-delay: 0.4s; }
  @keyframes pulse { 0%, 80%, 100% { opacity: 0.25; } 40% { opacity: 1; } }
  @keyframes spin { to { transform: rotate(360deg); } }
  .empty { margin: auto; text-align: center; display: flex; flex-direction: column; gap: 4px; color: var(--muted); max-width: 30rem; }
  .composer { position: relative; display: flex; margin: 0 12px 10px; padding: 6px 10px; border: 1px solid var(--line); border-radius: 10px; background: #fff; }
  .search { position: absolute; left: 0; right: 0; bottom: 100%; margin-bottom: 4px; box-sizing: border-box; }
  .composer:focus-within { border-color: var(--accent); }
  textarea { flex: 1; resize: none; font: inherit; line-height: 1.4; min-height: 1.4em; padding: 2px 36px 2px 4px; border: 0; outline: none; background: transparent; }
  .composer textarea, .composer textarea:focus { border: 0; outline: none; box-shadow: none; background: transparent; }
  .send { position: absolute; right: 6px; bottom: 6px; width: 26px; height: 26px; display: grid; place-items: center; padding: 0; border: 0; border-radius: 50%; background: var(--accent); color: #fff; cursor: pointer; }
  .send:disabled { background: var(--line); cursor: default; }
</style>
