import { mkdtempSync, readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import YAML from 'yaml'
import { classifyCaption, describePicture, fixObjects, importImages, pictures, titleFromFile, type Fetcher } from '../scripts/import-images.js'

const SITE = 'https://schnackenburg.de'
const CONTENT = `id: kirche\ntype: content\ntitle: Kirche\ntext:\n  body: |\n    ## Kirchen\n\n    ![Dorfkirche ©Kayser](${SITE}/wp-content/uploads/a.png)\n\n    Text.\n\n    ![Turm](${SITE}/wp-content/uploads/b.jpg)\n\n    ![Dorfkirche ©Kayser](${SITE}/wp-content/uploads/a.png)\n`

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'imp-'))
  mkdirSync(join(dir, 'contents/ort'), { recursive: true })
  writeFileSync(join(dir, 'contents/ort/kirche.yaml'), CONTENT)
  return dir
}
const fetcher = (calls: string[] = []): Fetcher => async (url) => {
  calls.push(url)
  return { bytes: new TextEncoder().encode(`bytes of ${url}`), mime: url.endsWith('.png') ? 'image/png' : 'image/jpeg' }
}
const objects = (dir: string, top = 'objects') => readdirSync(join(dir, top), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => YAML.parse(readFileSync(join(f.parentPath, f.name), 'utf8')))

describe('import-images', () => {
  it('finds the pictures of the site in a text', () => {
    expect(pictures(CONTENT, SITE).map((p) => p.url)).toEqual([`${SITE}/wp-content/uploads/a.png`, `${SITE}/wp-content/uploads/b.jpg`, `${SITE}/wp-content/uploads/a.png`])
    expect(pictures('![x](https://other.org/a.png)', SITE)).toEqual([])
  })

  it('changes nothing without --write', async () => {
    const dir = repo()
    const calls: string[] = []
    const result = await importImages(dir, join(dir, 'out'), { write: false, site: SITE, fetch: fetcher(calls) })
    expect(result.pictures).toBe(2)
    expect(calls).toEqual([])
    expect(existsSync(join(dir, 'objects'))).toBe(false)
    expect(readFileSync(join(dir, 'contents/ort/kirche.yaml'), 'utf8')).toBe(CONTENT)
  })

  it('makes an object per picture in a group, stores the files by their hash and points the content at them', async () => {
    const dir = repo()
    const out = join(dir, 'out')
    const result = await importImages(dir, out, { write: true, site: SITE, fetch: fetcher() })
    expect(result).toMatchObject({ pictures: 2, fetched: 2, objects: 2, contents: 1 })
    const all = objects(dir)
    const group = objects(dir, 'folders')[0]
    const images = all.filter((o) => o.kind === 'image')
    expect(group).toMatchObject({ type: 'folder', of: 'object', name: 'Bilder der alten Website' })
    expect(images).toHaveLength(2)
    expect(images[0].parent).toBe(group.id)
    const file = images.find((o) => o.import.url.endsWith('a.png')).files[0]
    expect(file).toMatchObject({ role: 'main', mime: 'image/png', path: expect.stringMatching(/^files\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{64}\/original\.png$/) })
    expect(existsSync(join(out, file.path))).toBe(true)
    const content = YAML.parse(readFileSync(join(dir, 'contents/ort/kirche.yaml'), 'utf8'))
    const a = images.find((o) => o.import.url.endsWith('a.png')).id
    expect(content.text.body).toContain(`![Dorfkirche ©Kayser](object:${a})`)
    expect(content.text.body).not.toContain('wp-content')
    expect(content.objects).toHaveLength(2)
  })

  it('does not fetch again what has an object', async () => {
    const dir = repo()
    await importImages(dir, join(dir, 'out'), { write: true, site: SITE, fetch: fetcher() })
    writeFileSync(join(dir, 'contents/ort/zwei.yaml'), CONTENT.replace('id: kirche', 'id: zwei'))
    const calls: string[] = []
    await importImages(dir, join(dir, 'out'), { write: true, site: SITE, fetch: fetcher(calls) })
    expect(calls).toEqual([])
    expect(objects(dir).filter((o) => o.kind === 'image')).toHaveLength(2)
  })

  it('stops when three addresses give the same file (the placeholder of the site)', async () => {
    const dir = repo()
    writeFileSync(join(dir, 'contents/ort/kirche.yaml'), `id: kirche\ntype: content\ntitle: Kirche\ntext:\n  body: |\n    ![x](${SITE}/wp-content/uploads/c.png)\n\n    ![y](${SITE}/wp-content/uploads/d.png)\n\n    ![z](${SITE}/wp-content/uploads/e.png)\n`)
    const same: Fetcher = async () => ({ bytes: new TextEncoder().encode('Stop! hotlinked'), mime: 'image/png' })
    await expect(importImages(dir, join(dir, 'out'), { write: true, site: SITE, fetch: same })).rejects.toThrow(/Platzhalter/)
    expect(existsSync(join(dir, 'objects'))).toBe(false)
  })

  it('takes a picture that was uploaded twice as two objects of one file', async () => {
    const dir = repo()
    const logs: string[] = []
    const twice: Fetcher = async () => ({ bytes: new TextEncoder().encode('the same'), mime: 'image/png' })
    const result = await importImages(dir, join(dir, 'out'), { write: true, site: SITE, fetch: twice, log: (l) => logs.push(l) })
    expect(result.objects).toBe(2)
    expect(logs.some((l) => l.startsWith('Gleiche Datei'))).toBe(true)
  })
})

describe('a picture that is gone', () => {
  it('stays a link, and the others are taken', async () => {
    const dir = repo()
    const gone: Fetcher = async (url) => {
      if (url.endsWith('b.jpg')) throw new Error(`${url}: 404`)
      return { bytes: new TextEncoder().encode(url), mime: 'image/png' }
    }
    const result = await importImages(dir, join(dir, 'out'), { write: true, site: SITE, fetch: gone })
    expect(result).toMatchObject({ objects: 1, failed: [`${SITE}/wp-content/uploads/b.jpg: 404`] })
    const content = YAML.parse(readFileSync(join(dir, 'contents/ort/kirche.yaml'), 'utf8'))
    expect(content.text.body).toContain(`![Turm](${SITE}/wp-content/uploads/b.jpg)`)
    expect(content.objects).toHaveLength(1)
  })
})

describe('the bucket', () => {
  it('reads its settings from a secrets file', async () => {
    const { bucketConfig } = await import('../scripts/import-images.js')
    const config = bucketConfig('# x\nSESSION_SECRET=abc\nS3_ENDPOINT=https://nbg1.example.com\nS3_BUCKET="b"\nS3_ACCESS_KEY_ID=id\nS3_SECRET_ACCESS_KEY=key=\n')
    expect(config).toEqual({ endpoint: 'https://nbg1.example.com', bucket: 'b', accessKeyId: 'id', secretAccessKey: 'key=' })
    expect(() => bucketConfig('S3_BUCKET=b')).toThrow(/S3_ENDPOINT/)
  })

  it('uploads what is not there, and only that', async () => {
    const { bucketUploader } = await import('../scripts/import-images.js')
    const sent: string[] = []
    const fake = (async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return (sent.push(url), new Response(null, { status: 200 }))
      return new Response(null, { status: url.includes('/there/') ? 200 : 404, headers: { 'content-length': '3' } })
    }) as unknown as typeof fetch
    const upload = bucketUploader({ endpoint: 'https://nbg1.example.com', bucket: 'b', accessKeyId: 'id', secretAccessKey: 'key' }, fake)
    expect(await upload('files/aa/bb/new/original.png', new Uint8Array(3), 'image/png')).toBe('uploaded')
    expect(await upload('files/aa/bb/there/original.png', new Uint8Array(3), 'image/png')).toBe('there')
    await expect(upload('files/aa/bb/there/original.png', new Uint8Array(4), 'image/png')).rejects.toThrow(/schon etwas anderes/)
    expect(sent).toHaveLength(1)
  })
})

describe('titles of pictures', () => {
  it('makes the title from the name of the file', () => {
    expect(titleFromFile(`${SITE}/wp-content/uploads/Dorfkirche-Kapern_001_Kayser.png`)).toBe('Dorfkirche Kapern 001 Kayser')
    expect(titleFromFile(`${SITE}/wp-content/uploads/WhatsApp-Bild-2025-04-03-um-17.43.17_4fe66a6a.jpg`)).toBe('WhatsApp Bild 2025 04 03 Um 17.43.17')
    expect(titleFromFile(`${SITE}/wp-content/uploads/ovspende.png`)).toBe('Ovspende')
    expect(titleFromFile(`${SITE}/wp-content/uploads/DRK_004-300x200.jpg`)).toBe('DRK 004')
    expect(titleFromFile(`${SITE}/wp-content/uploads/Gr%C3%BCnes%20Band.jpg`)).toBe('Grünes Band')
  })
  it('tells a caption from who made it and from a file name', () => {
    expect(classifyCaption('Der Hafen von Schnackenburg')).toEqual({ caption: 'Der Hafen von Schnackenburg' })
    expect(classifyCaption('©VSB')).toEqual({ maker: 'VSB' })
    expect(classifyCaption('Foto: B. Vogt')).toEqual({ maker: 'B. Vogt' })
    expect(classifyCaption('Snackautomat.jpg')).toEqual({})
    expect(describePicture(`${SITE}/a/Hafen.jpg`, 'Der Hafen')).toEqual({ title: 'Hafen', alt: 'Der Hafen', caption: 'Der Hafen' })
  })
  it('brings the objects of an earlier run to these rules, and leaves edited ones alone', async () => {
    const dir = repo()
    await importImages(dir, join(dir, 'out'), { write: true, site: SITE, fetch: fetcher() })
    const files = readdirSync(join(dir, 'objects'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
    for (const f of files) {
      const path = join(f.parentPath, f.name)
      const data = YAML.parse(readFileSync(path, 'utf8'))
      if (data.kind !== 'image') continue
      const old = data.import.url.endsWith('a.png') ? '©Kayser' : 'Turm'
      writeFileSync(path, YAML.stringify({ ...data, title: old, alt: old, caption: old, ...(old === 'Turm' ? { title: 'Von Hand' } : {}) }))
    }
    expect(fixObjects(dir)).toBe(1)
    const all = objects(dir).filter((o) => o.kind === 'image')
    const a = all.find((o) => o.import.url.endsWith('a.png'))
    expect(a).toMatchObject({ title: 'A', made_by: [{ value: 'other', label: 'Kayser' }] })
    expect(a.alt).toBeUndefined()
    expect(all.find((o) => o.import.url.endsWith('b.jpg')).title).toBe('Von Hand')
  })
})
