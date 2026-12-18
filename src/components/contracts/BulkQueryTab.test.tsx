// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ActiveContract, ActiveContractsRequest } from '@/types/canton'
import { getActiveContracts } from '@/api/canton'
import { BulkQueryTab } from './BulkQueryTab'

vi.mock('@/hooks/useCantonQuery', () => ({
  useNodeConfig: () => ({
    id: 'devnet',
    name: 'DevNet',
    color: '#fff',
    network: 'devnet',
    adminUser: 'admin',
    jsonApiUrl: 'http://localhost',
    jsonApiPort: 7575,
  }),
  useLedgerEnd: () => ({ data: { offset: '42' } }),
  useTemplateCatalog: () => ({
    data: [
      { templateId: '#pkg:Mod:Amulet', packageId: 'p', packageName: 'pkg', module: 'Mod', entity: 'Amulet' },
      { templateId: '#pkg:Mod:Holding', packageId: 'p', packageName: 'pkg', module: 'Mod', entity: 'Holding' },
    ],
    isLoading: false,
  }),
}))

vi.mock('@/api/canton', () => ({
  getAuthToken: vi.fn(async () => 'token'),
  getActiveContracts: vi.fn(async (node: unknown, token: string, request: ActiveContractsRequest) => {
    void node
    void token
    const partyIds = Object.keys(request.eventFormat.filtersByParty ?? {})
    return partyIds.map((partyId): ActiveContract => ({
      contractEntry: {
        JsActiveContract: {
          createdEvent: {
            contractId: `cid-${partyId}`,
            templateId: '#pkg:Mod:Holding',
            createArgument: { owner: partyId, amount: '4', instrument: { id: 'CBTC' } },
            signatories: [partyId],
            observers: [],
          },
          synchronizerId: 'sync',
          reassignmentCounter: 0,
        },
      },
    }))
  }),
  buildPartiesTemplateFilter: (partyIds: string[], templateId: string, activeAtOffset?: string) => ({
    eventFormat: {
      verbose: true,
      filtersByParty: Object.fromEntries(partyIds.map((id) => [id, {
        cumulative: [{ identifierFilter: { TemplateFilter: { value: { templateId, includeCreatedEventBlob: false } } } }],
      }])),
    },
    activeAtOffset,
  }),
  buildPartiesInterfaceFilter: (partyIds: string[], interfaceId: string, activeAtOffset?: string) => ({
    eventFormat: {
      verbose: true,
      filtersByParty: Object.fromEntries(partyIds.map((id) => [id, {
        cumulative: [{ identifierFilter: { InterfaceFilter: { value: { interfaceId, includeCreatedEventBlob: false, includeInterfaceView: true } } } }],
      }])),
    },
    activeAtOffset,
  }),
  streamActiveContractsWs: vi.fn(),
}))

afterEach(() => {
  cleanup()
  vi.mocked(getActiveContracts).mockClear()
})

function uploadParties() {
  const input = screen.getByLabelText('Party file')
  const file = new File(
    [JSON.stringify([
      { partyId: 'hint::aaa', user: { email: 'a@example.com' } },
      { partyId: 'hint::bbb', user: null },
    ])],
    'wallets.json',
    { type: 'application/json' },
  )
  fireEvent.change(input, { target: { files: [file] } })
}

describe('BulkQueryTab', () => {
  it('loads parties from a JSON export and queries them by the selected template', async () => {
    render(<BulkQueryTab />)
    uploadParties()

    expect(await screen.findByText('2 parties loaded')).toBeTruthy()
    expect(screen.getByText('a@example.com')).toBeTruthy()

    fireEvent.change(screen.getByPlaceholderText('Search or select a template...'), {
      target: { value: '#pkg:Mod:Holding' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Query contracts' }))

    expect(await screen.findByText('2 with contracts')).toBeTruthy()
    expect(vi.mocked(getActiveContracts)).toHaveBeenCalled()
    const request = vi.mocked(getActiveContracts).mock.calls[0][2]
    expect(Object.keys(request.eventFormat.filtersByParty ?? {})).toEqual(['hint::aaa', 'hint::bbb'])
    expect(request.activeAtOffset).toBe('42')
  })

  it('filters the identifier list by the template or interface radio', async () => {
    render(<BulkQueryTab />)

    fireEvent.focus(screen.getByPlaceholderText('Search or select a template...'))
    fireEvent.change(screen.getByPlaceholderText('Search or select a template...'), {
      target: { value: 'Amu' },
    })
    expect(await screen.findByRole('option', { name: /Amulet/ })).toBeTruthy()
    expect(screen.queryByRole('option', { name: /Allocation/ })).toBeNull()

    fireEvent.click(screen.getByRole('radio', { name: 'Interface ID' }))
    const interfaceInput = screen.getByPlaceholderText('Search or select an interface...')
    expect((interfaceInput as HTMLInputElement).value).toBe('')

    fireEvent.focus(interfaceInput)
    fireEvent.change(interfaceInput, { target: { value: 'Alloc' } })
    const allocationOptions = await screen.findAllByRole('option', { name: /Allocation/ })
    expect(allocationOptions.length).toBeGreaterThan(0)
    expect(screen.queryByRole('option', { name: /Amulet/ })).toBeNull()
  })

  it('hides wallets that have no user or email', async () => {
    render(<BulkQueryTab />)
    uploadParties()
    expect(await screen.findByText('2 parties loaded')).toBeTruthy()

    fireEvent.change(screen.getByPlaceholderText('Search or select a template...'), {
      target: { value: '#pkg:Mod:Holding' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Query contracts' }))

    expect(await screen.findByText('2 with contracts')).toBeTruthy()
    expect(screen.getAllByText('hint::bbb')).toHaveLength(2)

    fireEvent.click(screen.getByRole('switch', { name: 'Hide wallets without a user or email' }))

    expect(screen.getAllByText('hint::bbb')).toHaveLength(1)
    expect(screen.getAllByText('a@example.com').length).toBeGreaterThan(0)
  })
})
