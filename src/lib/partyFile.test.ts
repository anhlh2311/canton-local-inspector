import { describe, expect, it } from 'vitest'
import { parsePartyFile } from './partyFile'

describe('parsePartyFile', () => {
  it('reads the wallet CSV export and keeps the first user label', () => {
    const csv = [
      'Party ID,User,Hosted (UTC),Event Kind',
      'hint::aaa,a@example.com,2026-12-17T02:50:25.356Z,added',
      'hint::bbb,,2026-12-17T02:50:23.047Z,added',
      'hint::aaa,dup@example.com,2026-12-17T02:50:20.483Z,added',
      ',,2026-12-17T02:50:19.000Z,added',
    ].join('\n')

    expect(parsePartyFile(csv, 'wallets.csv')).toEqual({
      parties: [
        { partyId: 'hint::aaa', label: 'a@example.com' },
        { partyId: 'hint::bbb' },
      ],
      skipped: 1,
    })
  })

  it('reads a JSON wallet export, including a nested user email', () => {
    const json = JSON.stringify([
      { partyId: 'hint::aaa', user: { email: 'a@example.com', username: 'a' } },
      { partyId: 'hint::bbb', user: null },
      { hostedAt: '2026-12-17T00:00:00.000Z' },
    ])

    expect(parsePartyFile(json, 'wallets.json')).toEqual({
      parties: [
        { partyId: 'hint::aaa', label: 'a@example.com' },
        { partyId: 'hint::bbb' },
      ],
      skipped: 1,
    })
  })

  it('accepts a wrapped array and party_id', () => {
    const json = JSON.stringify({ wallets: [{ party_id: 'hint::ccc', email: 'c@example.com' }] })

    expect(parsePartyFile(json, 'export.json').parties).toEqual([
      { partyId: 'hint::ccc', label: 'c@example.com' },
    ])
  })

  it('parses a quoted CSV cell', () => {
    const csv = 'partyId,user\n"hint::ddd","last, first"\n'

    expect(parsePartyFile(csv, 'parties.csv').parties).toEqual([
      { partyId: 'hint::ddd', label: 'last, first' },
    ])
  })

  it('reports a JSON file that is not a party list', () => {
    const result = parsePartyFile('{ "ok": true }', 'wallets.json')

    expect(result.parties).toEqual([])
    expect(result.error).toMatch(/party/i)
  })

  it('reports a CSV with no party column', () => {
    const result = parsePartyFile('Name,Email\na,a@example.com\n', 'people.csv')

    expect(result.parties).toEqual([])
    expect(result.error).toMatch(/party/i)
  })
})
