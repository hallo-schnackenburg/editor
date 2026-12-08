<script lang="ts">
  import { onMount } from 'svelte'
  import { filesBase, open } from './db.js'
  import { detail, EMPTY, facets, search, type Detail, type Facets, type Filter, type Hit, type Run } from './query.js'
  import { format, parse } from './url.js'

  let run: Run | undefined = $state()
  let failure = $state('')
  let options: Facets = $state({ collections: [], places: [], persons: [] })
  let filter: Filter = $state({ ...EMPTY })
  let openId = $state('')
  let hits: Hit[] = $state([])
  let more = $state(false)
  let entry: Detail | undefined = $state()
  let zoom = $state('')
  let timer: ReturnType<typeof setTimeout> | undefined

  const url = (path: string | null) => (path ? `${filesBase}${path}` : '')
  const load = () => {
    if (!run) return
    ;({ hits, more } = search(run, filter))
    entry = openId ? detail(run, openId) : undefined
  }
  const push = (replace = false) => {
    history[replace ? 'replaceState' : 'pushState'](null, '', format({ filter, open: openId }))
    load()
  }
  const change = (patch: Partial<Filter>, replace = false) => {
    filter = { ...filter, page: 0, ...patch }
    push(replace)
  }
  const typing = (value: string) => {
    filter = { ...filter, q: value, page: 0 }
    clearTimeout(timer)
    timer = setTimeout(() => push(true), 200)
  }
  const show = (id: string) => {
    openId = id
    push()
  }
  const close = () => show('')
  const text = (v: unknown) => (typeof v === 'string' ? v : '')

  onMount(() => {
    const restore = () => {
      const state = parse(location.search)
      filter = state.filter
      openId = state.open
      load()
    }
    open()
      .then((r) => {
        run = r
        options = facets(r)
        restore()
      })
      .catch((e) => (failure = String(e.message ?? e)))
    addEventListener('popstate', restore)
    return () => removeEventListener('popstate', restore)
  })

  const keys = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    if (zoom) zoom = ''
    else if (openId) close()
  }
</script>

<svelte:window onkeydown={keys} />

{#if failure}
  <p class="fail">{failure}</p>
{:else if !run}
  <p class="wait">…</p>
{:else}
  <header>
    <input type="search" placeholder="Suche" value={filter.q} oninput={(e) => typing(e.currentTarget.value)} />
    <select value={filter.collection} onchange={(e) => change({ collection: e.currentTarget.value })}>
      <option value="">Sammlung</option>
      {#each options.collections as c}<option value={c.id}>{c.title}</option>{/each}
    </select>
    <select value={filter.place} onchange={(e) => change({ place: e.currentTarget.value })}>
      <option value="">Ort</option>
      {#each options.places as c}<option value={c.id}>{c.title}</option>{/each}
    </select>
    <select value={filter.person} onchange={(e) => change({ person: e.currentTarget.value })}>
      <option value="">Person</option>
      {#each options.persons as c}<option value={c.id}>{c.title}</option>{/each}
    </select>
    <span class="years">
      <input inputmode="numeric" placeholder="von" value={filter.from} onchange={(e) => change({ from: e.currentTarget.value })} />
      <input inputmode="numeric" placeholder="bis" value={filter.to} onchange={(e) => change({ to: e.currentTarget.value })} />
    </span>
  </header>

  <main>
    <ul class="grid">
      {#each hits as hit (hit.id)}
        <li>
          <button class:active={hit.id === openId} onclick={() => show(hit.id)}>
            {#if hit.preview}<img src={url(hit.preview)} alt="" loading="lazy" />{:else}<span class="blank"></span>{/if}
            <span class="title">{hit.title}</span>
            {#if hit.date}<span class="date">{hit.date}</span>{/if}
          </button>
        </li>
      {/each}
    </ul>
    {#if filter.page > 0 || more}
      <nav class="pages">
        <button disabled={filter.page === 0} onclick={() => change({ page: filter.page - 1 })}>←</button>
        <span>{filter.page + 1}</span>
        <button disabled={!more} onclick={() => change({ page: filter.page + 1 })}>→</button>
      </nav>
    {/if}
  </main>

  {#if entry}
    <aside>
      <button class="close" onclick={close} aria-label="Schließen">×</button>
      {#if entry.trail.length}
        <p class="trail">
          {#each entry.trail as t, i}{#if i} · {/if}<button class="link" onclick={() => show(t.id)}>{t.title}</button>{/each}
        </p>
      {/if}
      <h1>{entry.title}</h1>
      {#if entry.date}<p class="date">{entry.date}</p>{/if}
      <div class="pictures">
        {#each entry.files.filter((f) => f.preview) as f}
          <button class="picture" onclick={() => (zoom = url(f.path))}><img src={url(f.preview)} alt={text(entry.data.alt)} /></button>
        {/each}
      </div>
      {#each entry.texts as t}<p class="text">{t.markdown}</p>{/each}
      {#if entry.refs.length}
        <ul class="refs">
          {#each entry.refs as r}<li><button class="link" onclick={() => show(r.id)}>{r.title}</button></li>{/each}
        </ul>
      {/if}
      {#if entry.incoming.length}
        <ul class="grid small">
          {#each entry.incoming as o (o.id)}
            <li>
              <button onclick={() => show(o.id)}>
                {#if o.preview}<img src={url(o.preview)} alt="" loading="lazy" />{:else}<span class="blank"></span>{/if}
                <span class="title">{o.title}</span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </aside>
  {/if}

  {#if zoom}
    <div class="lightbox" role="presentation" onclick={() => (zoom = '')}><img src={zoom} alt="" /></div>
  {/if}
{/if}

<style>
  :global(body) { margin: 0; font: 15px/1.4 system-ui, sans-serif; color: #222; background: #fafafa; }
  :global(button) { font: inherit; color: inherit; }
  header { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 12px; background: #fff; border-bottom: 1px solid #ddd; }
  header input[type='search'] { flex: 1 1 220px; }
  header input, header select { font: inherit; padding: 6px 8px; border: 1px solid #ccc; border-radius: 4px; background: #fff; min-width: 0; }
  .years input { width: 64px; }
  main { padding: 12px; }
  .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
  .grid.small { grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); margin-top: 16px; }
  .grid button { width: 100%; display: flex; flex-direction: column; gap: 2px; padding: 0; border: 1px solid #ddd; border-radius: 4px; background: #fff; cursor: pointer; text-align: left; overflow: hidden; }
  .grid button.active { border-color: #222; }
  .grid img, .blank { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; background: #eee; display: block; }
  .title { padding: 4px 8px 0; font-size: 13px; }
  .date { padding: 0 8px 6px; color: #777; font-size: 12px; }
  aside .date { padding: 0; }
  .pages { display: flex; gap: 12px; justify-content: center; align-items: center; padding: 16px; }
  aside { position: fixed; inset: 0 0 0 auto; width: min(520px, 100%); overflow: auto; padding: 16px; background: #fff; border-left: 1px solid #ddd; z-index: 3; box-sizing: border-box; }
  aside h1 { font-size: 20px; margin: 8px 0; }
  .close { position: absolute; right: 8px; top: 4px; border: 0; background: none; font-size: 28px; cursor: pointer; }
  .trail { margin: 0; color: #777; font-size: 13px; }
  .link { border: 0; background: none; padding: 0; color: #1a5fb4; cursor: pointer; text-decoration: underline; }
  .pictures { display: flex; flex-direction: column; gap: 8px; }
  .picture { border: 0; padding: 0; background: none; cursor: zoom-in; }
  .picture img { max-width: 100%; display: block; }
  .text { white-space: pre-wrap; }
  .refs { padding-left: 18px; }
  .lightbox { position: fixed; inset: 0; z-index: 10; display: grid; place-items: center; background: rgba(0, 0, 0, 0.88); cursor: zoom-out; }
  .lightbox img { max-width: 96vw; max-height: 96vh; }
  .fail, .wait { padding: 24px; }
</style>
