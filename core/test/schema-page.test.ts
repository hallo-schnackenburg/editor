import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url))

it('the readable schema is built from the schema of today (else: ruby doc/schema/build.rb)', () => {
  const hash = createHash('sha256')
  for (const file of ['contents.yaml', 'doc/schema/build.rb', 'doc/schema/entwurf.yaml', 'doc/schema/style.css', 'doc/schema/texte.yaml']) hash.update(read(file))
  expect(read('doc/schema/site/index.html').toString()).toContain(`<meta name="made-of" content="${hash.digest('hex')}">`)
})
