<script lang="ts">
  import { onMount, setContext, untrack } from 'svelte'
  import { REF_CREATE } from './refcreate.js'
  import { ENTER_DONE, noNewline } from './text.js'
  import { formOf, fitsRank, MODEL, valuesIn, nameOf, placeSubtypes, setField, slugify, sourceKey, sourcesIn, transcriptOf, withoutSources, type EntryType, type FunctionRef, type NameValue, type Source, type Sources, type TextRole, type Value, type ValuesSpec } from '@editor/core'
  import { withObjectType, incomingRelations, isPhotoAlbum, FOLDER_TITLES, autoAddress, similarEntries, fullName, holderOf, hasFaces, idOf, calledOf, excludedTargets, fieldOfIssue, issueText, nameFieldOf, setRole, setValue, fieldLabel, titleOf, titleOfId, withSubtype, typeOf, usedTexts, withTitle, withValues, type FieldKind, type FolderKind } from './logic.js'
  import type { Workspace } from './workspace.svelte.js'
  import RefField from './RefField.svelte'
  import LinksField from './LinksField.svelte'
  import NamesField from './NamesField.svelte'
  import SourcesField from './SourcesField.svelte'
  import TagsField from './TagsField.svelte'
  import LocationField from './LocationField.svelte'
  import Dots from './Dots.svelte'
  import Switch from './Switch.svelte'
  import DatesField from './DatesField.svelte'
  import DayInput from './DayInput.svelte'
  import MomentField from './MomentField.svelte'
  import ValuesField from './ValuesField.svelte'
  import DepictedField from './DepictedField.svelte'
  import { tilesOf } from './pictures.svelte.js'
  import SuggestField from './SuggestField.svelte'
  import Select from './Select.svelte'
  import IncomingRelations from './IncomingRelations.svelte'
  import RelationsField from './RelationsField.svelte'
  import StatementsField from './StatementsField.svelte'
  import PeriodInput from './PeriodInput.svelte'
  import RepeatField from './RepeatField.svelte'
  import FilesField from './FilesField.svelte'
  import TranscriptField from './TranscriptField.svelte'
  import type { FileEntry } from './prepare.js'
  import TextRoles from './TextRoles.svelte'
  import { rolesOf } from '@editor/core'
  import { LISTS, orderOf } from './form-order.js'
  import Help from './Help.svelte'
  import { HELP } from './help.generated.js'
  import ConfirmDialog from './ConfirmDialog.svelte'

  /** The dates of a life stand beside their places. */
  const placeOf: Record<string, string> = { born: 'born_in', died: 'died_in' }
  let { ws, ondone }: { ws: Workspace; ondone: () => void } = $props()
  setContext(REF_CREATE, { allowed: () => ws.editable, make: (type: EntryType, label: string) => ws.make(type, label) })

  // The entry is fixed for the life of this form (Main keys it by path); its text changes.
  const entry = $derived(ws.selected!)
  const type = $derived(typeOf(entry))
  const model = $derived(type ? MODEL.types[type] : undefined)
  const dirty = $derived(ws.dirty.some((e) => e.path === entry.path))
  let view = $state<'form' | 'yaml'>('form')
  const shown = $derived(model && entry.data ? view : 'yaml')

  // The editor's own findings, and what the server refused with (the same ones, when it did).
  const all = $derived([...ws.issues, ...ws.refused.filter((r) => !ws.issues.some((i) => i.path === r.path && i.message === r.message))])
  /** The rule and the words for it stand at the switch "Wiederkehrend". */
  const REPEAT = ['rule', 'schedule']
  const forField = (name: string) => all.filter((i) => fieldOfIssue(i) === name || (type === 'event' && name === 'recurring' && REPEAT.includes(fieldOfIssue(i) ?? '')) || (type === 'place' && name === 'kind' && fieldOfIssue(i) === 'label'))
  const general = $derived(all.filter((i) => !model || !fieldOfIssue(i) || !(fieldOfIssue(i)! in model.fields)))
  const editable = $derived(ws.editable)

  const data = (name: string): any => entry.data?.[name]
  // What a kind of object decides: the fields that apply (`applies`), and the subtypes it has.
  const applies = (name: string, field: unknown) => {
    // What a place of this rank cannot have is shown only while it is there, to be taken out.
    if (type === 'place' && !fitsRank(name, data('subtype'))) return data(name) !== undefined
    const kinds = (field as { applies?: readonly string[] }).applies
    return !kinds || kinds.includes(String(data('kind')))
  }
  const kinds = $derived((model as { kinds?: Record<string, { label: string; subtypes: Record<string, string> }> } | undefined)?.kinds)
  // A kind of object can have no files of its own.
  const noFiles = $derived((kinds?.[String(data('kind'))] as { files?: { max?: number } } | undefined)?.files?.max === 0)
  // Of a type with kinds: the subtypes of the kind. Of a place: the rank, for the kinds that have one (localities).
  const subtypesFor = (kind: string): Record<string, string> => kinds?.[kind]?.subtypes ?? (type === 'place' ? placeSubtypes(kind) : {})
  const subtypes = $derived(subtypesFor(String(data('kind'))))
  // A folder has its subtype of its own: the app makes the folder of news, and personal folders are not offered.
  const subtypeOptions = $derived(type === 'folder' ? Object.fromEntries(Object.entries((model as { subtypes?: Record<string, string> } | undefined)?.subtypes ?? {}).filter(([value]) => value !== 'news' && value !== 'personal')) : subtypes)
  // A place opened without a kind, or an old Ortsteil (kind "district"): the helper looks at it at once.
  $effect(() => {
    const kind = data('kind')
    if (type === 'place' && (kind === 'district' || kind === undefined || kind === '')) ws.assistant.nudge(entry.path)
  })
  // The form is opened: the helper looks at what is still missing (it asks only for what is empty, and each state of the entry once).
  $effect(() => {
    void entry.path
    untrack(() => ws.assistant.opened(entry.path))
  })
  // The subtype belongs to the kind, and so do the use of a building and the word for another place: when the kind changes, those of the old one go.
  function setKind(value: string, label?: string) {
    ws.assistant.edited(entry.path, 'kind')
    if (type === 'object' && value) {
      ws.edit(withObjectType(entry, value))
      return ws.assistant.nudge(entry.path)
    }
    const first = setField(entry.text, 'kind', value || undefined, entry.data?.kind)
    if (!first.ok) return
    let text = first.text
    const old = entry.data?.subtype
    if (typeof old === 'string' && !(old in subtypesFor(value))) {
      const second = setField(text, 'subtype', undefined, old)
      if (second.ok) text = second.text
    }
    if (type === 'place') for (const [field, next] of [['use', value === 'building' ? data('use') : undefined], ['label', label]] as const) {
      const done = setField(text, field, next, data(field))
      if (done.ok) text = done.text
    }
    ws.edit(text)
    ws.assistant.nudge(entry.path)
  }
  /** The kinds of places: one of the model, or in words what another place is. */
  const placeKinds = MODEL.types.place.fields.kind.options as Record<string, string>
  const placeKind = $derived(data('kind') === 'other' ? String(data('label') ?? placeKinds.other) : (placeKinds[String(data('kind'))] ?? ''))
  const kindWords = $derived([...Object.entries(placeKinds).flatMap(([key, label]) => (key === 'other' ? [] : [label])), ...usedTexts(ws.entries, 'kind_labels')])
  function setPlaceKind(text: string) {
    const word = text.trim()
    const known = Object.entries(placeKinds).find(([key, label]) => key !== 'other' && label.toLowerCase() === word.toLowerCase())
    if (known) setKind(known[0])
    else setKind(word ? 'other' : '', word || undefined)
  }
  function setSubtype(value: string) {
    const result = withSubtype(entry.text, value, entry.data?.subtype)
    if (result.ok) ws.edit(result.text)
  }
  /** The page of an object that is chosen, and what is written on it: a document always has the field, a picture only when there is something. */
  let page = $state<string>()
  let pages = $state<ReturnType<typeof FilesField>>()
  let depicted = $state<ReturnType<typeof DepictedField>>()
  const markable = $derived(hasFaces(entry.data, ws.entries) && typeof tilesOf(entry, ws.user?.files)[0]?.preview === 'string')
  const files = $derived((type === 'object' && Array.isArray(data('files')) ? data('files') : []) as FileEntry[])
  const written = $derived.by(() => {
    const file = files.find((f) => f.sha256 === page) ?? files[0]
    if (!file) return undefined
    const sha = String(file.sha256)
    return data('kind') === 'document' || transcriptOf(file) || ws.transcriber.running.includes(sha) || ws.transcriber.said[sha] ? file : undefined
  })
  /** The width of the form: the rows of its lists take one line where it is wide enough. */
  let width = $state(0)
  /** The tags used anywhere (the internal ones are not suggested), the most used first. */
  const tags = $derived.by(() => {
    const count = new Map<string, number>()
    for (const e of ws.entries) for (const t of Array.isArray(e.data?.tags) ? e.data.tags : []) if (typeof t === 'string') count.set(t, (count.get(t) ?? 0) + 1)
    return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t)
  })
  /** A change by the person: the helper looks again after a moment. */
  /** A new entry whose name is the same or alike as that of one there is already: a hint to look at it first. */
  const similar = $derived(entry.sha === undefined ? similarEntries(entry, ws.entries) : [])
  const set = (name: string, kind: FieldKind, value: unknown) => {
    ws.assistant.edited(entry.path, name)
    ws.edit(setValue(entry, name, kind, value))
    ws.assistant.nudge(entry.path)
  }
  /** The entries in a field with the functions the persons are named in (author, about of a content): the field and the functions change together. */
  const functionsIn = (name: string): Record<string, FunctionRef> => Object.fromEntries(valuesIn(entry.data, name).flatMap((v) => (v.as ? [[v.value, v.as]] : [])))
  function setRefs(name: string, ids: string[], functions: Record<string, FunctionRef> = {}) {
    const have = valuesIn(entry.data, name)
    set(name, 'values', ids.map((id) => ({ ...have.find((v) => v.value === id), value: id, as: functions[id] })))
  }
  /**
   * What the name or the address of a place settles by itself: a house that lies in no place yet goes where its address says (the
   * parent, the kind, and the folder follows), and the address is made from the name as long as it is empty or was made like this before.
   */
  function setPlace(name: string, kind: FieldKind, value: unknown) {
    const before = autoAddress(entry, ws.entries)
    set(name, kind, value)
    let now = ws.selected
    if (!now || now.path !== entry.path) return
    const found = holderOf(now, ws.entries)
    if (found) {
      ws.edit(setValue(now, 'parent', 'string', idOf(found.parent)))
      now = ws.selected
      if (now && now.data?.kind === undefined) ws.edit(setValue(now, 'kind', 'string', 'building'))
      now = ws.selected
    }
    if (!now || now.path !== entry.path) return
    const made = autoAddress(now, ws.entries)
    const have = now.data?.address
    if (made !== (typeof have === 'string' ? have : undefined) && (!have || have === before) && (made !== undefined || have === before)) ws.edit(setValue(now, 'address', 'string', made ?? ''))
  }
  /** A house named only by its number gets the full name when the field is left ("3" in Niedernstraße becomes "Niedernstraße 3"). */
  function fullNameOf() {
    const now = ws.selected
    const full = now && fullName(now, ws.entries)
    if (now && full && full !== nameOf(now.data)) ws.edit(withTitle(now, full))
  }
  /** What a field is called here: the word for who stands in it in their form (Veranstalterin). */
  const labelOf = (name: string) => fieldLabel(entry.data, name, (id) => ws.entries.find((e) => idOf(e) === id)?.data)
  const setNames = (name: string, list: NameValue[]) => (type === 'place' ? setPlace(name, 'names', list) : set(name, 'names', list))
  /** The free texts used in other entries, offered again: labels of names, names of relations. */
  const labels = $derived(usedTexts(ws.entries, 'name_labels'))
  const occupations = $derived(usedTexts(ws.entries, 'occupations'))
  const uses = $derived(usedTexts(ws.entries, 'use_labels'))
  /** Of the statements without a field: those used at entries of the same type. */
  const statementLabels = $derived(usedTexts(ws.entries.filter((e) => typeOf(e) === type), 'other_labels'))
  const relationNames = $derived(usedTexts(ws.entries, 'relation_names'))
  /** What other entries say of this one: written there, shown here. */
  const seen = $derived(incomingRelations(entry, ws.entries))
  /** A source of the entry: the one that says the same, else a new one with a key of its own. */
  function makeSource(source: Source): string {
    const have = sourcesIn(entry.data)
    const same = Object.entries(have).find(([, s]) => s.entry === source.entry && s.text === source.text && s.note === source.note)?.[0]
    if (same) return same
    const key = sourceKey(slugify(source.entry ? (titleOfId(source.entry, ws.entries) ?? '') : (source.text ?? '')), Object.keys(have))
    set('sources', 'sources', { ...have, [key]: source })
    return key
  }
  /** The list of sources changed; what named one that is gone no longer does. */
  function setSources(sources: Sources) {
    const gone = new Set(Object.keys(sourcesIn(entry.data)).filter((key) => !(key in sources)))
    if (gone.size === 0) return set('sources', 'sources', sources)
    ws.assistant.edited(entry.path, 'sources')
    ws.edit(withValues(entry, withoutSources(entry.data ?? {}, gone)))
  }
  /** When a recurring event takes place: a rule, or words for it, never both. */
  function setRepeat({ rule, schedule = '' }: { rule?: { rrule: string; start: string }; schedule?: string }) {
    if ((data('schedule') ?? '') !== schedule) set('schedule', 'string', schedule)
    if (rule || data('rule') !== undefined) set('rule', 'rule', rule ?? { rrule: '', start: '' })
  }
  /** What went when "Wiederkehrend" was switched off: switched on again, it is there again, as long as the form is open. */
  let gone: { path: string; rule?: any; schedule?: any } | undefined
  function setFlag(name: string, on: boolean) {
    if (type === 'event' && name === 'recurring' && !on) gone = { path: entry.path, rule: data('rule'), schedule: data('schedule') }
    set(name, 'boolean', on)
    if (type !== 'event' || name !== 'recurring') return
    if (!on) setRepeat({})
    else if (gone?.path === entry.path) setRepeat(gone)
  }

  /** A news item lies in the folder of news, so its type is fixed: it is shown as text. */
  const inNews = $derived(type === 'content' && data('kind') === 'news' && ws.entries.find((e) => idOf(e) === data('parent'))?.data?.subtype === 'news')

  const labelField = $derived(type ? nameFieldOf(type) : undefined)
  /** Whether a field is in the form: what the kind of the entry has, and what is not set somewhere else. */
  function visible(name: string, field: { hidden?: boolean; readonly?: boolean }): boolean {
    if (field.hidden || (field.readonly && !data(name)) || !applies(name, field)) return false
    if (name === 'parent') return !!data(name) || type === 'folder'
    if (name === 'files') return !noFiles
    // What the assistant noted is there to be corrected, not to be filled in.
    if (name === 'ai_context') return !!data(name)
    // Said by Hübschen (corrected in its list or in the chat); they decide what is offered at the picture.
    if (name === 'faces' || name === 'writing') return false
    if (type === 'folder') {
      if (name === 'of' || name === 'upload_links') return false
      if (name === 'upload') return isPhotoAlbum(entry.data)
      if (name === 'upload_until') return data('upload') === true && isPhotoAlbum(entry.data)
    }
    if (type === 'place' && name === 'label') return false
    if (type === 'event' && (name === 'schedule' || name === 'rule')) return false // With the switch (RepeatField).
    return true
  }
  const fields = $derived((model?.fields ?? {}) as Record<string, any>)
  /** The fields that are shown, in the order of the form. */
  const shownFields = $derived(orderOf(type ?? '', Object.entries(fields).flatMap(([name, field]) => (visible(name, field) ? [name] : []))))

  const lists = $derived(shownFields.filter((name) => LISTS.includes(name)))

  // A new entry comes with a name to be replaced: the cursor is there, with the name selected.
  onMount(() => {
    if (entry.sha !== undefined || !labelField) return
    const input = document.getElementById(`f-${labelField}`)
    if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
      input.focus()
      input.select()
    }
  })

  const choicesOf = (options: Record<string, string> = {}) => [{ value: '', label: '–' }, ...Object.entries(options).map(([value, label]) => ({ value, label }))]

  /** Return in a field (one that is not busy with Return itself) finishes the form. */
  function finishing(node: HTMLElement) {
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented) return
      const target = event.target as HTMLElement
      // Return in a search field with its list open chooses from the list (that handler runs after this one, for events are delegated).
      if (target.matches('[role="combobox"][aria-expanded="true"]')) return
      const plain = target instanceof HTMLInputElement && ['text', 'search', 'url', 'email', 'number', ''].includes(target.type)
      const several = target instanceof HTMLTextAreaElement && (event.metaKey || event.ctrlKey)
      if (!plain && !several) return
      event.preventDefault()
      void done()
    }
    const enter = () => void done()
    node.addEventListener('keydown', keydown)
    node.addEventListener(ENTER_DONE, enter)
    return { destroy: () => { node.removeEventListener('keydown', keydown); node.removeEventListener(ENTER_DONE, enter) } }
  }

  /** Closes the form; what was changed in it is taken back (nothing, if nothing was changed). */
  function discard() {
    if (editable) ws.revert()
    ondone()
  }

  /** Saves and closes the form; if nothing was changed it only closes (that is "Abbrechen"). */
  async function done() {
    if (!dirty || !editable) return discard()
    if (await ws.finish(undefined, { wait: false })) ondone()
  }

  const duplicates = $derived(ws.duplicatesOf(entry))

  /** What the form is doing right now (it asks the server before entries are made one or taken away): the form shows the work, the button waits. */
  let doing = $state<'merge' | 'remove'>()
  async function busyWith(what: 'merge' | 'remove', work: () => Promise<boolean>) {
    doing = what
    try {
      if (await work()) ondone()
    } finally {
      doing = undefined
    }
  }

  const merge = () => busyWith('merge', () => ws.mergeInto(entry.path, duplicates.map((e) => e.path)))

  let deleting = $state(false)
  const references = $derived(deleting ? ws.referencesTo(entry.path) : 0)

  function remove() {
    deleting = false
    void busyWith('remove', () => ws.remove())
  }

</script>

<article class:working={doing !== undefined || ws.opening}>
  <header>
    <div class="title">
      <div class="muted small">{model?.label ?? 'Unbekannter Typ'}</div>
      <h1>{entry.sha === undefined && model && labelField && !calledOf(entry) ? `Neu: ${model.label}` : titleOf(entry)}</h1>
      <div class="muted mono small">{idOf(entry)}</div>
    </div>
    <div class="head-side">
    <div class="actions">
      <button onclick={discard}>{dirty ? 'Verwerfen' : 'Abbrechen'}</button>
      {#if duplicates.length > 0}<button onclick={merge} disabled={!editable || doing !== undefined} aria-busy={doing === 'merge'}>Zusammenführen</button>{/if}
      {#if type !== 'account'}<button class="danger" onclick={() => (deleting = true)} disabled={!editable || doing !== undefined} aria-busy={doing === 'remove'}>Löschen</button>{/if}
      <button class="primary" onclick={done} disabled={!dirty || !editable}>Speichern</button>
    </div>
      {#if ws.assistant.available}
        <label class="auto">Auto<Switch checked={ws.assistant.on} onchange={(event) => ws.assistant.setOn(event.currentTarget.checked)} /></label>
      {/if}
    </div>
  </header>

  <nav>
    <button class:on={shown === 'form'} onclick={() => (view = 'form')} disabled={!model || !entry.data}>Formular</button>
    <button class:on={shown === 'yaml'} onclick={() => (view = 'yaml')}>YAML</button>
    {#if entry.sha === undefined}<span class="muted new">neu</span>{:else if dirty}<span class="muted new">geändert</span>{/if}
  </nav>

  <!-- The general findings are not shown for now (too technical); a save that is refused says so. -->
  {#if false && general.length}
    <ul class="error-box issues">
      {#each general as issue}<li><span class="mono">{issue.path}</span> {issue.message}</li>{/each}
    </ul>
  {/if}

  {#if shown === 'yaml'}
    <textarea class="mono yaml" spellcheck="false" readonly={!editable} value={entry.text} oninput={(event) => ws.edit(event.currentTarget.value)}></textarea>
  {:else if model}
    <!-- Return in a field finishes the form (as "Speichern"); in a text with several lines Cmd/Ctrl+Return does. -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <fieldset class="fields" disabled={!editable} use:finishing bind:clientWidth={width}>
      {#each shownFields as name (name)}
        {@const field = fields[name]}
        {@const kind = field.kind as FieldKind}
        {#if LISTS.includes(name)}
          <!-- The lists that are empty stand side by side below those that are not; a list that gets a first row takes a line of its own. -->
          {#if name === lists[0]}<div class="lists">{#each lists as list (list)}{@render box(list, fields[list], fields[list].kind as FieldKind)}{/each}</div>{/if}
        {:else if name === 'kind'}
          <div class="pair">{@render box(name, field, kind)}{#if Object.keys(subtypes).length > 0}{@render subtype()}{/if}</div>
        {:else if type === 'person' && placeOf[name]}
          {@const place = placeOf[name]}
          <div class="pair">{@render box(name, field, kind)}{@render box(place, fields[place], fields[place].kind as FieldKind)}</div>
        {:else if type === 'person' && Object.values(placeOf).includes(name)}
          <!-- beside its date -->
        {:else if type === 'folder' && name === 'name' && data('subtype') !== 'news'}
          {@render box(name, field, kind)}
          {@render subtype()}
        {:else}
          {@render box(name, field, kind)}
          {#if name === 'title' && written}<TranscriptField {files} file={written} transcriber={ws.transcriber} path={entry.path} {editable} onopen={() => pages?.open(true)} />{/if}
        {/if}
      {/each}
    </fieldset>
  {/if}
</article>

{#snippet box(name: string, field: any, kind: FieldKind)}
  {@const filledIn = name === 'recurring' ? (REPEAT.find((f) => ws.assistant.filled[entry.path]?.[f]) ?? name) : name}
  {@const made = ws.assistant.filled[entry.path]?.[filledIn]}
  {@const looking = !!ws.assistant.asking[entry.path]?.includes(name) && (data(name) === undefined || data(name) === null || data(name) === '' || (Array.isArray(data(name)) && data(name).length === 0))}
  <div class="field" class:bad={forField(name).length > 0} class:ai={!!made} data-at={made?.at}>
    {#if kind !== 'text' && kind !== 'files'}
      <div class="head"><label for={`f-${name}`}>{labelOf(name)}{#if field.required}<span class="req" title="Pflichtfeld"> *</span>{/if}{#if looking && kind !== 'string' && kind !== 'location'}<span class="label-dots"><Dots /></span>{/if}{#if made}<button type="button" class="spark" title={`Vom Assistenten eingetragen${made.source ? ` (${made.source})` : ''}: zurücknehmen`} aria-label="Eintrag des Assistenten zurücknehmen" onclick={() => ws.assistant.undo(entry.path, filledIn)}>✦</button>{/if}</label>{#if kind === 'boolean'}<span class="switch"><Switch id={`f-${name}`} checked={data(name) === true} onchange={(event) => setFlag(name, event.currentTarget.checked)} /></span>{/if}{@render help(name)}</div>
    {/if}
    {#if (field as { readonly?: boolean }).readonly}
      <div class="static" id={`f-${name}`}>{kind === 'ref' ? (titleOfId(data(name), ws.entries) ?? data(name)) : data(name)}</div>
    {:else if kind === 'string' && (field as { multiline?: boolean }).multiline}
      <textarea id={`f-${name}`} rows="5" value={data(name) ?? ''} oninput={(event) => set(name, kind, event.currentTarget.value)}></textarea>
    {:else if kind === 'string'}
      <div class="ctl">
        <textarea id={`f-${name}`} class="wrap" rows="1" autocomplete="off" value={data(name) ?? ''} onkeydown={noNewline} oninput={(event) => (name === 'address' && type === 'place' ? setPlace(name, kind, event.currentTarget.value) : set(name, kind, event.currentTarget.value))}></textarea>
        {#if looking}<span class="in"><Dots /></span>{/if}
      </div>
    {:else if kind === 'choice' && name === 'kind' && inNews}
      <div id={`f-${name}`} class="fixed">{(field as { options?: Record<string, string> }).options?.[String(data(name))] ?? data(name)}</div>
    {:else if kind === 'choice' && name === 'kind' && type === 'place'}
      <div class="choice"><SuggestField id={`f-${name}`} label={field.label} placeholder="" late text={placeKind} suggestions={kindWords} ontext={setPlaceKind} /></div>
    {:else if kind === 'choice'}
      <Select id={`f-${name}`} value={String(data(name) ?? '')} options={choicesOf((field as { options?: Record<string, string> }).options)} onchange={(value) => (name === 'kind' && kinds ? setKind(value) : set(name, 'string', value))} />
    {:else if kind === 'datetime'}
      <MomentField id={`f-${name}`} value={String(data(name) ?? '')} onchange={(moment) => set(name, 'string', moment)} />
    {:else if kind === 'edtf'}
      <PeriodInput date={`f-${name}`} value={data(name)} onchange={(date) => set(name, kind, date)} />
    {:else if kind === 'date'}
      <DayInput id={`f-${name}`} day value={String(data(name) ?? '')} onchange={(day) => set(name, kind, day)} />
    {:else if kind === 'boolean'}
      <!-- Its switch stands beside the label. -->
      {#if name === 'recurring' && data(name) === true}<div class="under"><RepeatField id="f-rule" rule={data('rule')} schedule={data('schedule')} dates={data('dates')} onchange={setRepeat} /></div>{/if}
    {:else if kind === 'ref'}
      {#if (field as { single?: boolean }).single}
        <!-- One id, a string: the same chooser, with room for one. -->
        <RefField value={data(name) ? [data(name)] : []} targets={(field as { ref: readonly string[] }).ref} max={1} locked={name === 'parent'} top={type === 'folder' && name === 'parent' ? FOLDER_TITLES[String(data('of')) as FolderKind] : undefined} entries={ws.entries} exclude={excludedTargets(entry, name, ws.entries)} onchange={(ids) => set(name, 'string', ids[0] ?? '')} />
      {:else}
        <RefField value={data(name) ?? []} targets={(field as { ref: readonly string[] }).ref} max={(field as { max?: number }).max} entries={ws.entries} exclude={excludedTargets(entry, name, ws.entries)} onchange={(ids) => set(name, kind, ids)} />
      {/if}
    {:else if kind === 'links'}
      <LinksField value={data(name) ?? []} onchange={(links) => set(name, kind, links)} />
    {:else if kind === 'values' && field.function}
      <RefField value={valuesIn(entry.data, name).map((v) => v.value)} targets={field.ref} entries={ws.entries} exclude={excludedTargets(entry, name, ws.entries)} functions={functionsIn(name)} onchange={(ids, functions) => setRefs(name, ids, functions)} />
    {:else if kind === 'values' && field.at && data('kind') === 'image'}
      <DepictedField bind:this={depicted} tile={tilesOf(entry, ws.user?.files)[0]} base={ws.user?.files} {width} id={`f-${name}`} value={valuesIn(entry.data, name)} spec={field as ValuesSpec} sources={sourcesIn(entry.data)} entries={ws.entries} make={makeSource} onchange={(values) => set(name, kind, values)} />
    {:else if kind === 'values'}
      <ValuesField {width} id={`f-${name}`} value={valuesIn(entry.data, name)} spec={{ ...(field as ValuesSpec), at: undefined, label: labelOf(name) }} labels={name === 'use' ? uses : name === 'occupation' ? occupations : []} locked={name === 'parent'} sources={sourcesIn(entry.data)} entries={ws.entries} exclude={excludedTargets(entry, name, ws.entries)} make={makeSource} onchange={(list) => set(name, kind, list)} />
    {:else if kind === 'names'}
      <NamesField {width} id={`f-${name}`} value={data(name) ?? []} type={type ?? ''} {labels} sources={sourcesIn(entry.data)} entries={ws.entries} make={makeSource} onchange={(list) => setNames(name, list)} onleave={type === 'place' ? fullNameOf : undefined} />
      {#if similar.length > 0}
        <div class="similar"><span>Ähnlich:</span>{#each similar as other (other.path)}<button type="button" onclick={() => ws.select(other.path)}>{titleOf(other)}</button>{/each}</div>
      {/if}
    {:else if kind === 'statements'}
      <StatementsField {width} id={`f-${name}`} value={data(name) ?? []} labels={statementLabels} sources={sourcesIn(entry.data)} entries={ws.entries} make={makeSource} onchange={(list) => set(name, kind, list)} />
    {:else if kind === 'sources'}
      <SourcesField value={sourcesIn(entry.data)} entries={ws.entries} make={makeSource} onchange={setSources} />
    {:else if kind === 'tags'}
      <TagsField value={data(name) ?? []} suggestions={tags} onchange={(list) => set(name, kind, list)} />
    {:else if kind === 'location'}
      <LocationField value={data(name)} {looking} onchange={(value) => set(name, kind, value)} />
    {:else if kind === 'dates'}
      <DatesField {width} id={`f-${name}`} value={data(name) ?? []} rule={data('rule')} sources={sourcesIn(entry.data)} entries={ws.entries} make={makeSource} onchange={(dates) => set(name, kind, dates)} />
    {:else if kind === 'text'}
      <TextRoles {help} value={data(name) ?? {}} roles={rolesOf(data('kind'))} onchange={(role: TextRole, text: string) => ws.edit(setRole(entry, role, text))} />
    {:else if kind === 'relations'}
      <RelationsField {width} value={data(name) ?? []} entries={ws.entries} self={idOf(entry)} gender={formOf(entry.data)} type={type ?? ''} used={relationNames} sources={sourcesIn(entry.data)} make={makeSource} onchange={(list) => set(name, kind, list)} />
      {#if seen.length > 0}<div class="seen"><IncomingRelations {ws} rows={seen} /></div>{/if}
    {:else if kind === 'files'}
      <FilesField bind:this={pages} bind:chosen={page} {editable} writing={data('writing') === true} people={data('kind') === 'image' ? valuesIn(entry.data, 'about') : []} onmark={markable ? () => depicted?.mark() : undefined} value={data(name) ?? []} kind={String(data('kind'))} elsewhere={valuesIn(entry.data, 'found_at').length > 0} base={ws.user?.files} transcriber={ws.transcriber} path={entry.path} by={ws.user?.login} upload={(...args) => ws.upload(...args)} onchange={(files) => set(name, 'files', files)} />
    {:else}
      <span class="muted">Dieses Feld lässt sich nur im YAML ändern.</span>
    {/if}
    {#each new Set(forField(name).map((i) => issueText(i.message))) as text}<div class="issue">{text}</div>{/each}
  </div>
{/snippet}

{#snippet help(name: string)}{@const text = HELP[type ?? '']?.[name]}{#if text}<Help {text} />{/if}{/snippet}

{#snippet subtype()}
          <div class="field" class:bad={all.some((i) => i.path === '/subtype')}>
            <div class="head"><label for="f-subtype">Untertyp</label>{@render help('subtype')}</div>
            <Select id="f-subtype" value={String(data('subtype') ?? '')} options={choicesOf(subtypeOptions)} onchange={setSubtype} />
            {#each all.filter((i) => i.path === '/subtype') as issue}<div class="issue">{issueText(issue.message)}</div>{/each}
          </div>
        {/snippet}

{#if deleting}
  <ConfirmDialog
    title="„{titleOf(entry)}“ löschen?"
    text={references > 0 ? `${references === 1 ? 'Ein Eintrag verweist' : `${references} Einträge verweisen`} darauf. Die Verweise werden entfernt.` : ''}
    confirm="Löschen"
    danger
    onconfirm={remove}
    oncancel={() => (deleting = false)}
  />
{/if}

<style>
  .seen { margin-top: 10px; }
  article { padding: 16px 20px 40px; }
  header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 16px; align-items: flex-start; }
  header .title { flex: 1 1 12rem; min-width: 0; overflow-wrap: anywhere; }
  h1 { margin: 2px 0 4px; font-size: 1.5rem; }
  .small { font-size: 0.8rem; }
  .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
  nav { display: flex; gap: 6px; align-items: center; margin: 14px 0; border-bottom: 1px solid var(--line); padding-bottom: 8px; }
  nav button { border: 0; background: none; padding: 4px 10px; border-radius: 6px; }
  nav button.on { background: var(--accent-wash); color: var(--accent); }
  .new { margin-left: 8px; font-size: 0.8667rem; }
  .issues { margin: 0 0 14px; padding: 8px 12px 8px 28px; }
  .fields { display: flex; flex-direction: column; gap: 16px; border: 0; padding: 0; margin: 0; min-width: 0; }
  .pair { display: flex; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
  .pair > :global(.field) { min-width: 0; max-width: 100%; }
  .lists { display: flex; flex-wrap: wrap; gap: 16px 24px; align-items: flex-start; }
  .lists > .field { order: 1; min-width: 0; }
  .lists > .field:has(:global(.row), .seen, .issue) { order: 0; flex: 1 0 100%; }
  .static { padding: 0.3rem 0; color: var(--muted); overflow-wrap: anywhere; }
  .head { display: flex; align-items: baseline; margin-bottom: 4px; }
  .head > label { font-weight: 600; }
  .head:has(> .switch) { align-items: center; margin-bottom: 0; }
  .under { margin-top: 8px; }
  .switch { display: flex; margin: 0 2px 0 10px; }
  .req { color: var(--bad); }
  .fixed { padding: 6px 0; }
  .issue { color: var(--bad); font-size: 0.8667rem; margin-top: 3px; }
  .field.bad textarea, .field.bad :global(.select) { border-color: var(--bad); }
  .yaml { min-height: 28rem; }
  .field > :global(.select) { min-width: min(14rem, 100%); }
  .pair > .field:has(> :global(.select)) { flex: 0 1 14rem; }
  .choice { width: 14rem; max-width: 100%; }
  .head-side { display: flex; flex-direction: column; align-items: flex-end; justify-content: space-between; align-self: stretch; gap: 8px; flex: 0 1 auto; margin-left: auto; }
  .auto { display: inline-flex; align-items: center; gap: 8px; font-size: 0.8667rem; color: var(--muted); cursor: pointer; user-select: none; }
  .label-dots { margin-left: 8px; vertical-align: middle; }
  .ctl { position: relative; }
  .ctl > .in { position: absolute; left: 14px; top: 50%; margin-top: -2px; pointer-events: none; display: flex; }
  .spark { margin-left: 6px; padding: 0 4px; border: 0; background: none; color: var(--accent, #3b5bdb); font-size: 0.8rem; line-height: 1; cursor: pointer; opacity: 0.75; }
  .spark:hover { opacity: 1; }
  .field.ai { animation: ai-pulse 1.6s ease-out 1; border-radius: 6px; }
  @keyframes ai-pulse {
    0% { box-shadow: 0 0 0 0 rgba(59, 91, 219, 0.45); background: rgba(59, 91, 219, 0.1); }
    100% { box-shadow: 0 0 0 10px rgba(59, 91, 219, 0); background: transparent; }
  }
  @media (prefers-reduced-motion: reduce) { .field.ai { animation: none; } }
  .similar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 6px; font-size: 0.8667rem; color: var(--muted, #667); }
  .similar button { padding: 1px 8px; border: 1px solid var(--line, #d0d4dc); border-radius: 999px; background: none; color: inherit; font: inherit; cursor: pointer; }
  .similar button:hover { border-color: var(--accent, #3b5bdb); color: var(--accent, #3b5bdb); }
</style>
