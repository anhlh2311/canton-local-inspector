import { describe, expect, it, vi } from 'vitest'
import type { ActiveContract, ActiveContractsRequest } from '@/types/canton'
import { queryPartiesByFilter } from './bulkContractQuery'

function contract(partyId: string, amount = '1.5'): ActiveContract {
  return {
    contractEntry: {
      JsActiveContract: {
        createdEvent: {
          contractId: `cid-${partyId}`,
          templateId: '#pkg:Mod:Holding',
          createArgument: { owner: partyId, amount, instrument: { id: 'CBTC' } },
          signatories: [partyId],
          observers: [],
        },
        synchronizerId: 'sync',
        reassignmentCounter: 0,
      },
    },
  }
}

function requestFor(partyIds: string[]): ActiveContractsRequest {
  return {
    eventFormat: { filtersByParty: Object.fromEntries(partyIds.map((id) => [id, { cumulative: [] }])), verbose: true },
  }
}

describe('queryPartiesByFilter', () => {
  it('attributes contracts from one batch back to each party', async () => {
    const fetchContracts = vi.fn(async () => [contract('party::a', '2'), contract('party::b', '3')])

    const results = await queryPartiesByFilter({
      partyIds: ['party::a', 'party::b'],
      buildRequest: requestFor,
      fetchContracts,
      initialBatchSize: 10,
      concurrency: 1,
    })

    expect(fetchContracts).toHaveBeenCalledTimes(1)
    expect(results.find((r) => r.partyId === 'party::a')?.contracts).toHaveLength(1)
    expect(results.find((r) => r.partyId === 'party::b')?.contracts[0].contractEntry.JsActiveContract.createdEvent.contractId)
      .toBe('cid-party::b')
  })

  it('splits a batch that hits the active-contract limit', async () => {
    const limit = Object.assign(new Error('Too many contracts'), { isLimitError: true })
    const seen: string[][] = []
    const fetchContracts = vi.fn(async (request: ActiveContractsRequest) => {
      const ids = Object.keys(request.eventFormat.filtersByParty ?? {})
      seen.push(ids)
      if (ids.length > 1) throw limit
      return [contract(ids[0])]
    })

    const results = await queryPartiesByFilter({
      partyIds: ['party::a', 'party::b'],
      buildRequest: requestFor,
      fetchContracts,
      initialBatchSize: 10,
      concurrency: 1,
    })

    expect(seen).toEqual([['party::a', 'party::b'], ['party::a'], ['party::b']])
    expect(results.every((r) => r.contracts.length === 1 && !r.truncated)).toBe(true)
  })

  it('marks a single party as truncated when it alone exceeds the limit', async () => {
    const limit = Object.assign(new Error('Too many contracts'), { isLimitError: true })
    const results = await queryPartiesByFilter({
      partyIds: ['party::a'],
      buildRequest: requestFor,
      fetchContracts: async () => { throw limit },
      initialBatchSize: 10,
      concurrency: 1,
    })

    expect(results).toEqual([
      { partyId: 'party::a', contracts: [], truncated: true, error: 'More than 200 contracts. Load this party individually.' },
    ])
  })

  it('assigns an unattributed contract when the batch is a single party', async () => {
    const orphan = contract('someone-else')
    orphan.contractEntry.JsActiveContract.createdEvent.signatories = ['someone-else']

    const results = await queryPartiesByFilter({
      partyIds: ['party::a'],
      buildRequest: requestFor,
      fetchContracts: async () => [orphan],
    })

    expect(results[0].contracts).toHaveLength(1)
  })

  it('does not start another batch after cancel', async () => {
    let calls = 0
    const results = await queryPartiesByFilter({
      partyIds: ['party::a', 'party::b'],
      buildRequest: requestFor,
      fetchContracts: async (request) => {
        calls += 1
        return Object.keys(request.eventFormat.filtersByParty ?? {}).map((id) => contract(id))
      },
      initialBatchSize: 1,
      concurrency: 1,
      shouldCancel: () => calls >= 1,
    })

    expect(results.map((r) => r.partyId)).toEqual(['party::a'])
  })

  it('records a non-limit error against each party in the failed batch', async () => {
    const results = await queryPartiesByFilter({
      partyIds: ['party::a'],
      buildRequest: requestFor,
      fetchContracts: async () => { throw new Error('participant unavailable') },
    })

    expect(results[0].error).toBe('participant unavailable')
    expect(results[0].contracts).toEqual([])
    expect(results[0].truncated).toBeUndefined()
  })
})
