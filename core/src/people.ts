// Where the pictures go that a person puts into their own stream (from their page on the photo site): an album per person, in the folder
// "Personen" (made inside "Alben"). Both ids are fixed, so that the api Worker, the editor and the photo site find them whatever they are called
// and wherever they are moved.

const CROCKFORD = '0123456789abcdefghjkmnpqrstvwxyz'

/** The folder that holds the albums of the people. */
export const PEOPLE_FOLDER_ID = '0000000000000000000000pers'

/** The album of a person (their stream): the time part of the person's id, its random part turned by a fixed step, so it is never the person's own id. */
export function personAlbumId(personId: string): string {
  const turned = [...personId.slice(10)].map((c) => CROCKFORD[(CROCKFORD.indexOf(c) + 17) % 32]).join('')
  return personId.slice(0, 10) + turned
}

/** Whether a folder is the album of a person (it lies in "Personen"). */
export const isPersonAlbum = (data: { parent?: unknown } | undefined): boolean => data?.parent === PEOPLE_FOLDER_ID
