import { describe, expect, it } from 'vitest'
import { migrateCredit } from '../scripts/migrate-license-credit.js'

describe('migrateCredit', () => {
  it('makes the credit line a credit and leaves everything else as it is', () => {
    expect(migrateCredit('id: x\nlicense: ©VSB\ntitle: A\n')).toBe('id: x\ncredit: ©VSB\ntitle: A\n')
    expect(migrateCredit('license: "Foto: B. Vogt"\n')).toBe('credit: "Foto: B. Vogt"\n')
  })

  it('leaves a value of the new choice and an object that has a credit already', () => {
    expect(migrateCredit('license: cc_by\n')).toBe('license: cc_by\n')
    expect(migrateCredit('credit: ©A\nlicense: ©B\n')).toBe('credit: ©A\nlicense: ©B\n')
  })

  it('can be run twice', () => {
    const once = migrateCredit('license: © Stephan Prieß\n')
    expect(migrateCredit(once)).toBe(once)
  })
})
