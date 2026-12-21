import { existsSync, readFileSync } from 'node:fs'
import { loadEnv } from 'vite'
import { expect, it } from 'vitest'

const app = new URL('..', import.meta.url).pathname

it('has an icon in the tab with the colour of the environment: grey on the own machine, yellow on dev, green in production', () => {
  expect(readFileSync(`${app}index.html`, 'utf8')).toContain('href="/icons/%VITE_ICON%.svg"')
  delete process.env.VITE_ICON // Vitest has read .env itself, and what the process has goes before the files
  const colour = (mode: string) => {
    const file = `${app}public/icons/${loadEnv(mode, app).VITE_ICON}.svg`
    expect(existsSync(file), file).toBe(true)
    return /fill="(#\w+)"/.exec(readFileSync(file, 'utf8'))![1]
  }
  expect(colour('development')).toBe('#6b7280')
  expect(colour('fake')).toBe('#6b7280')
  expect(colour('dev')).toBe('#e0a100')
  expect(colour('production')).toBe('#94b539')
})
