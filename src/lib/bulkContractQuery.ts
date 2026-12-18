import type { ActiveContract, ActiveContractsRequest } from '@/types/canton'

export interface BulkQueryPartyResult {
  partyId: string
  contracts: ActiveContract[]
  error?: string
  truncated?: boolean
}

const TRUNCATED_MESSAGE = 'More than 200 contracts. Load this party individually.'

function isLimitError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { isLimitError?: boolean }).isLimitError)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Query failed'
}

function argumentOf(contract: ActiveContract): Record<string, unknown> | undefined {
  const args = contract.contractEntry?.JsActiveContract?.createdEvent?.createArgument
  return args && typeof args === 'object' ? args : undefined
}

/** Pick the uploaded party this contract belongs to. */
export function attributeContract(contract: ActiveContract, partyIds: readonly string[]): string | null {
  const partySet = new Set(partyIds)
  const event = contract.contractEntry?.JsActiveContract?.createdEvent
  if (!event) return null

  const owner = argumentOf(contract)?.owner
  if (typeof owner === 'string' && partySet.has(owner)) return owner

  for (const signatory of event.signatories ?? []) {
    if (partySet.has(signatory)) return signatory
  }
  for (const observer of event.observers ?? []) {
    if (partySet.has(observer)) return observer
  }
  return null
}

function assignContracts(partyIds: string[], contracts: ActiveContract[]): Map<string, ActiveContract[]> {
  const buckets = new Map<string, ActiveContract[]>(partyIds.map((id) => [id, []]))
  for (const contract of contracts) {
    const partyId = attributeContract(contract, partyIds) ?? (partyIds.length === 1 ? partyIds[0] : null)
    if (!partyId) continue
    buckets.get(partyId)?.push(contract)
  }
  return buckets
}

async function mapPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
  let index = 0
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = index
      index += 1
      await worker(items[current])
    }
  })
  await Promise.all(runners)
}

export async function queryPartiesByFilter(options: {
  partyIds: string[]
  buildRequest: (partyIds: string[]) => ActiveContractsRequest
  fetchContracts: (request: ActiveContractsRequest) => Promise<ActiveContract[]>
  initialBatchSize?: number
  concurrency?: number
  shouldCancel?: () => boolean
  onProgress?: (completed: number, total: number) => void
}): Promise<BulkQueryPartyResult[]> {
  const {
    partyIds,
    buildRequest,
    fetchContracts,
    initialBatchSize = 10,
    concurrency = 4,
    shouldCancel,
    onProgress,
  } = options

  const results = new Map<string, BulkQueryPartyResult>()
  let completed = 0

  const finish = (partyId: string, result: Omit<BulkQueryPartyResult, 'partyId'>) => {
    if (results.has(partyId)) return
    results.set(partyId, { partyId, ...result })
    completed += 1
    onProgress?.(completed, partyIds.length)
  }

  const queryBatch = async (ids: string[]): Promise<void> => {
    if (ids.length === 0 || shouldCancel?.()) return
    try {
      const contracts = await fetchContracts(buildRequest(ids))
      const buckets = assignContracts(ids, contracts)
      for (const id of ids) finish(id, { contracts: buckets.get(id) ?? [] })
    } catch (error) {
      if (isLimitError(error) && ids.length > 1) {
        const mid = Math.ceil(ids.length / 2)
        await queryBatch(ids.slice(0, mid))
        await queryBatch(ids.slice(mid))
        return
      }
      if (isLimitError(error)) {
        finish(ids[0], { contracts: [], truncated: true, error: TRUNCATED_MESSAGE })
        return
      }
      const message = errorMessage(error)
      for (const id of ids) finish(id, { contracts: [], error: message })
    }
  }

  const chunks: string[][] = []
  for (let i = 0; i < partyIds.length; i += initialBatchSize) {
    chunks.push(partyIds.slice(i, i + initialBatchSize))
  }

  await mapPool(chunks, Math.max(1, concurrency), async (chunk) => {
    if (shouldCancel?.()) return
    await queryBatch(chunk)
  })

  return partyIds.filter((id) => results.has(id)).map((id) => results.get(id)!)
}
