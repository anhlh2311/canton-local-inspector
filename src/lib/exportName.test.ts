import { describe, expect, it } from 'vitest'
import { stampedExportName } from './exportName'

describe('stampedExportName', () => {
  it('appends a UTC date and time that is safe in a file name', () => {
    const name = stampedExportName(
      'bulk-contracts-template',
      'csv',
      new Date('2026-12-18T02:35:50.143Z'),
    )

    expect(name).toBe('bulk-contracts-template-2026-12-18T02-35-50-143Z.csv')
  })
})
