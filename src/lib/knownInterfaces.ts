import type { AutocompleteOption } from '@/components/common/AutocompleteInput'

/** Splice token interfaces the wallet backend queries. Typed values outside this list still work. */
export const KNOWN_INTERFACE_OPTIONS: AutocompleteOption[] = [
  {
    value: '#splice-api-token-holding-v1:Splice.Api.Token.HoldingV1:Holding',
    label: 'Holding',
    sublabel: 'Splice.Api.Token.HoldingV1',
    group: 'splice-api-token-holding-v1',
  },
  {
    value: '#splice-api-token-allocation-v1:Splice.Api.Token.AllocationV1:Allocation',
    label: 'Allocation',
    sublabel: 'Splice.Api.Token.AllocationV1',
    group: 'splice-api-token-allocation-v1',
  },
  {
    value: '#splice-api-token-allocation-v2:Splice.Api.Token.AllocationV2:Allocation',
    label: 'Allocation',
    sublabel: 'Splice.Api.Token.AllocationV2',
    group: 'splice-api-token-allocation-v2',
  },
  {
    value: '#splice-api-token-transfer-instruction-v1:Splice.Api.Token.TransferInstructionV1:TransferInstruction',
    label: 'TransferInstruction',
    sublabel: 'Splice.Api.Token.TransferInstructionV1',
    group: 'splice-api-token-transfer-instruction-v1',
  },
]
