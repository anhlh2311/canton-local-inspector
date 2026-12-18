import { describe, expect, it } from 'vitest'
import {
  buildAnyPartyTemplateFilter,
  buildInterfaceFilter,
  buildPartiesInterfaceFilter,
  buildPartiesTemplateFilter,
  buildTemplateFilter,
  buildWildcardFilter,
} from './canton'

/**
 * Canton 3.6 rejects top-level filter/verbose on /v2/state/active-contracts.
 * These builders are what the UI and WebSocket "Load All" path send.
 */
describe('active-contracts request shape', () => {
  it('nests a party template filter under eventFormat', () => {
    const body = buildTemplateFilter('party::abc', '#pkg:Mod:Template', '42')

    expect(body).not.toHaveProperty('filter')
    expect(body).not.toHaveProperty('verbose')
    expect(body.activeAtOffset).toBe('42')
    expect(body.eventFormat).toEqual({
      filtersByParty: {
        'party::abc': {
          cumulative: [{
            identifierFilter: {
              TemplateFilter: {
                value: { templateId: '#pkg:Mod:Template', includeCreatedEventBlob: false },
              },
            },
          }],
        },
      },
      verbose: true,
    })
  })

  it('nests an interface filter under eventFormat', () => {
    const body = buildInterfaceFilter('party::abc', '#pkg:Mod:SomeInterface')

    expect(body).not.toHaveProperty('filter')
    expect(body).not.toHaveProperty('verbose')
    expect(body.eventFormat).toEqual({
      filtersByParty: {
        'party::abc': {
          cumulative: [{
            identifierFilter: {
              InterfaceFilter: {
                value: {
                  interfaceId: '#pkg:Mod:SomeInterface',
                  includeCreatedEventBlob: false,
                  includeInterfaceView: true,
                },
              },
            },
          }],
        },
      },
      verbose: true,
    })
  })

  it('nests filtersForAnyParty under eventFormat', () => {
    const body = buildAnyPartyTemplateFilter('#pkg:Mod:Template')

    expect(body).not.toHaveProperty('filter')
    expect(body.eventFormat.filtersForAnyParty).toEqual({
      cumulative: [{
        identifierFilter: {
          TemplateFilter: {
            value: { templateId: '#pkg:Mod:Template', includeCreatedEventBlob: false },
          },
        },
      }],
    })
    expect(body.eventFormat.verbose).toBe(true)
    expect(body.activeAtOffset).toBeUndefined()
  })

  it('puts the same template filter on every party in a bulk query', () => {
    const body = buildPartiesTemplateFilter(['party::a', 'party::b'], '#pkg:Mod:Template', '9')

    expect(body.activeAtOffset).toBe('9')
    expect(body.eventFormat.verbose).toBe(true)
    expect(Object.keys(body.eventFormat.filtersByParty ?? {})).toEqual(['party::a', 'party::b'])
    expect(body.eventFormat.filtersByParty?.['party::b']).toEqual(
      body.eventFormat.filtersByParty?.['party::a'],
    )
    expect(body.eventFormat.filtersByParty?.['party::a'].cumulative[0].identifierFilter.TemplateFilter)
      .toEqual({ value: { templateId: '#pkg:Mod:Template', includeCreatedEventBlob: false } })
  })

  it('puts the same interface filter on every party in a bulk query', () => {
    const body = buildPartiesInterfaceFilter(['party::a', 'party::b'], '#pkg:Mod:Holding')

    expect(body.eventFormat.filtersByParty?.['party::a'].cumulative[0].identifierFilter.InterfaceFilter)
      .toEqual({
        value: {
          interfaceId: '#pkg:Mod:Holding',
          includeCreatedEventBlob: false,
          includeInterfaceView: true,
        },
      })
    expect(body.eventFormat.filtersByParty?.['party::b'].cumulative[0].identifierFilter.InterfaceFilter?.value.interfaceId)
      .toBe('#pkg:Mod:Holding')
  })

  it('nests a party wildcard under eventFormat', () => {
    const body = buildWildcardFilter('party::abc')

    expect(body.eventFormat.filtersByParty?.['party::abc'].cumulative[0].identifierFilter.WildcardFilter)
      .toEqual({ value: { includeCreatedEventBlob: false } })
    expect(body.eventFormat.verbose).toBe(true)
  })
})
