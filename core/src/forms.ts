// The form of a word for the entry it is about: Veranstalterin for a woman and for the Stadt, Veranstalter for a man and for a Verein, else the neutral one.
// A person has a gender. An organization has the grammatical gender of the word in its name that says what it is; a name without such a word stays neutral.

import { nameOf } from './values.js'

export interface Words {
  label: string
  /** The label for a gender; the label itself is the neutral one. */
  forms?: { female?: string; male?: string }
}
export type Form = 'female' | 'male'
type Data = Record<string, unknown>

/** Whole words: abbreviations, and words too short or too common as an ending. */
const WHOLE: Record<string, Form> = { ag: 'female', gmbh: 'female', kg: 'female', ohg: 'female', gbr: 'female', eg: 'female', sg: 'female', dlrg: 'female', wehr: 'female', band: 'female', bank: 'female', kita: 'female', sv: 'male', tsv: 'male', fc: 'male', sc: 'male', vfl: 'male', tus: 'male', land: 'male', amt: 'male', rat: 'male', hof: 'male', team: 'male' }
/** The ends of words, for the last part of a compound says what it is (Förderverein, Samtgemeinde). A neuter noun takes the male form (das Museum ist Veranstalter). */
const FEMALE = ['stadt', 'gemeinde', 'feuerwehr', 'gilde', 'zunft', 'innung', 'gruppe', 'kapelle', 'kirche', 'schule', 'firma', 'partei', 'polizei', 'initiative', 'kammer', 'behörde', 'stiftung', 'verwaltung', 'vereinigung', 'abteilung', 'zeitung', 'versicherung', 'regierung', 'schaft', 'erei', 'sparkasse', 'jugend', 'republik', 'redaktion', 'union', 'universität', 'akademie', 'apotheke', 'werft', 'reederei', 'praxis', 'klinik', 'bibliothek', 'fraktion', 'hilfe']
const MALE = ['verein', 'verband', 'bund', 'club', 'klub', 'chor', 'kreis', 'stadtrat', 'gemeinderat', 'beirat', 'vorstand', 'betrieb', 'verlag', 'laden', 'markt', 'dienst', 'konzern', 'handel', 'ausschuss', 'gasthof', 'museum', 'archiv', 'haus', 'werk', 'institut', 'unternehmen', 'büro', 'gymnasium', 'hotel', 'restaurant', 'gericht', 'ministerium', 'theater', 'kreuz', 'zentrum', 'orchester', 'ensemble', 'parlament', 'kloster', 'bauamt', 'ordnungsamt', 'forstamt', 'wasserstraßenamt', 'schifffahrtsamt', 'landesamt', 'bundesamt', 'standesamt', 'finanzamt', 'pfarramt']

function formOfWord(word: string): Form | undefined {
  if (Object.hasOwn(WHOLE, word)) return WHOLE[word]
  if (FEMALE.some((end) => word.endsWith(end))) return 'female'
  return MALE.some((end) => word.endsWith(end)) ? 'male' : undefined
}

/** The form for an entry (its data, or only a gender); nothing when it is not known. The first word of a name that says it counts (Förderverein Grenzland-Museum). */
export function formOf(data: Data | undefined): Form | undefined {
  if (data?.type === 'organization') {
    for (const word of (nameOf(data) ?? '').toLocaleLowerCase('de').split(/[^\p{L}-]+/u)) {
      const form = formOfWord(word)
      if (form) return form
    }
    return undefined
  }
  return data?.gender === 'female' || data?.gender === 'male' ? data.gender : undefined
}

/** A label in the form for an entry. */
export function worded(words: Words, holder?: Data): string {
  const form = formOf(holder)
  return (form && words.forms?.[form]) ?? words.label
}

/** The label of a field in the form of the entries that stand in it; the neutral one when there are none, one is not known, or they differ. */
export function wordedFor(words: Words, holders: readonly (Data | undefined)[]): string {
  const forms = new Set(holders.map(formOf))
  const [form] = forms
  return (forms.size === 1 && form && words.forms?.[form]) || words.label
}
