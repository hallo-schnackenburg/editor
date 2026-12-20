// The upload link of an album: the code is made from the album and the version of its last `upload_links` with UPLOAD_LINK_SECRET.
// The photos API checks it, and the editor shows it.

export interface AlbumLinkEnv {
  /** The secret the upload links of the albums are made with. */
  UPLOAD_LINK_SECRET?: string
  /** The pages that may call the pictures API (exact origins, separated by commas). */
  PHOTOS_ORIGINS?: string
}

const ID = /^[0-7][0-9a-hjkmnp-tv-z]{25}$/
const encoder = new TextEncoder()

/** The letters of the code of a link: lowercase, without the ones that look alike (no i, l, o, 0, 1). */
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789'
export const CODE_LENGTH = 4
export const LINK = /^(?:[a-z0-9-]*-)?([a-hjkmnp-z2-9]{4})$/

/** The name of an album as it stands in front of the code: only for the eye, it is not checked. */
export function linkSlug(name: string): string {
  const plain = name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  return plain.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '')
}

/** The code of an album and a version of its link (a new last entry in `upload_links` makes the old code stop working). */
export async function linkCode(secret: string, albumId: string, version: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`${albumId}:${version}`)))
  return Array.from(mac.slice(0, CODE_LENGTH), (byte) => CODE_CHARS[byte % CODE_CHARS.length]).join('')
}

/** The link of an album: its name (for the eye) and the code. */
export async function linkToken(secret: string, albumId: string, version: string, name = ''): Promise<string> {
  const code = await linkCode(secret, albumId, version)
  const slug = linkSlug(name)
  return slug ? `${slug}-${code}` : code
}


/** The link to give out for an album (the editor shows it): the address of the photo site (an https one if there is one), the name of the album and the code of the album and its version. */
export async function albumLink(env: AlbumLinkEnv, albumId: string, version: string, name = ''): Promise<string | null> {
  if (!env.UPLOAD_LINK_SECRET || !ID.test(albumId)) return null
  const origins = (env.PHOTOS_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean)
  const origin = origins.find((o) => o.startsWith('https://')) ?? origins[0]
  return origin ? `${origin}/hochladen/#${await linkToken(env.UPLOAD_LINK_SECRET, albumId, version, name)}` : null
}
