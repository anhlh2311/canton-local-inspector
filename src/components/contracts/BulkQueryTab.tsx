import { useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Download, RefreshCw, Upload, X } from 'lucide-react'
import { AutocompleteInput, type AutocompleteOption } from '@/components/common/AutocompleteInput'
import { ErrorDisplay } from '@/components/common/ErrorDisplay'
import { IdDisplay } from '@/components/common/IdDisplay'
import { JsonViewer } from '@/components/common/JsonViewer'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import {
  buildPartiesInterfaceFilter,
  buildPartiesTemplateFilter,
  getActiveContracts,
  getAuthToken,
} from '@/api/canton'
import type { TemplateIndexEntry } from '@/api/canton'
import { useLedgerEnd, useNodeConfig, useTemplateCatalog } from '@/hooks/useCantonQuery'
import { queryPartiesByFilter, type BulkQueryPartyResult } from '@/lib/bulkContractQuery'
import { stampedExportName } from '@/lib/exportName'
import { KNOWN_INTERFACE_OPTIONS } from '@/lib/knownInterfaces'
import { parsePartyFile, type PartyRecord } from '@/lib/partyFile'
import { cn } from '@/lib/utils'
import type { ActiveContract } from '@/types/canton'

type FilterMode = 'template' | 'interface'

const BATCH_SIZE = 10
const CONCURRENCY = 4

function isValidIdentifier(id: string): boolean {
  return id.includes(':') && id.split(':').length >= 3
}

function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'))
    reader.readAsText(file)
  })
}

function toTemplateOptions(templates: TemplateIndexEntry[]): AutocompleteOption[] {
  const byPackage: Record<string, TemplateIndexEntry[]> = {}
  for (const template of templates) {
    const key = template.packageName || template.templateId.split(':')[0] || ''
    if (!byPackage[key]) byPackage[key] = []
    byPackage[key].push(template)
  }
  const options: AutocompleteOption[] = []
  for (const [packageName, group] of Object.entries(byPackage).sort((a, b) => a[0].localeCompare(b[0]))) {
    const sorted = [...group].sort((a, b) => (a.entity || '').localeCompare(b.entity || ''))
    for (const template of sorted) {
      options.push({
        value: template.templateId,
        label: template.entity || template.templateId.split(':').pop() || template.templateId,
        sublabel: template.module,
        group: packageName,
      })
    }
  }
  return options
}

function amountOf(args: Record<string, unknown>): number | null {
  const amulet = args.amulet as Record<string, unknown> | undefined
  const amuletAmount = amulet?.amount as Record<string, unknown> | undefined
  if (typeof amuletAmount?.initialAmount === 'string') {
    const value = Number.parseFloat(amuletAmount.initialAmount)
    if (!Number.isNaN(value)) return value
  }
  if (args.amount && typeof args.amount === 'object') {
    const initial = (args.amount as Record<string, unknown>).initialAmount
    if (typeof initial === 'string') {
      const value = Number.parseFloat(initial)
      if (!Number.isNaN(value)) return value
    }
  }
  if (typeof args.amount === 'string') {
    const value = Number.parseFloat(args.amount)
    if (!Number.isNaN(value)) return value
  }
  return null
}

function instrumentOf(args: Record<string, unknown>): string {
  const instrument = args.instrument as Record<string, unknown> | undefined
  if (typeof instrument?.id === 'string' && instrument.id) return instrument.id
  if (args.amulet || (args.amount && typeof args.amount === 'object')) return 'Amulet'
  return 'amount'
}

function partyTotals(contracts: ActiveContract[]): { instrument: string; sum: number }[] {
  const totals = new Map<string, number>()
  for (const contract of contracts) {
    const args = contract.contractEntry?.JsActiveContract?.createdEvent?.createArgument
    if (!args) continue
    const amount = amountOf(args)
    if (amount == null) continue
    const instrument = instrumentOf(args)
    totals.set(instrument, (totals.get(instrument) ?? 0) + amount)
  }
  return [...totals.entries()]
    .map(([instrument, sum]) => ({ instrument, sum }))
    .sort((a, b) => b.sum - a.sum)
}

function formatAmount(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 6 })
}

function download(filename: string, contents: string, type: string) {
  const blob = new Blob([contents], { type })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

function csvCell(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

interface ResultRow extends BulkQueryPartyResult {
  label?: string
}

function PartyResultCard({ row }: { row: ResultRow }) {
  const [expanded, setExpanded] = useState(false)
  const totals = useMemo(() => partyTotals(row.contracts), [row.contracts])
  const hint = row.label || row.partyId.split('::')[0] || row.partyId

  return (
    <div className="rounded-lg border border-border/50 overflow-hidden">
      <div
        role="button"
        tabIndex={0}
        className="w-full text-left p-3 hover:bg-muted/30 transition-colors cursor-pointer"
        onClick={() => setExpanded((open) => !open)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            setExpanded((open) => !open)
          }
        }}
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2 min-w-0">
            {expanded ? <ChevronDown className="h-4 w-4 shrink-0 mt-0.5" /> : <ChevronRight className="h-4 w-4 shrink-0 mt-0.5" />}
            <div className="min-w-0">
              <p className="text-sm font-medium truncate">{hint}</p>
              <IdDisplay id={row.partyId} truncate={12} className="text-xs" />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
            <Badge variant="outline" className="text-[10px]">
              {row.contracts.length} contract{row.contracts.length === 1 ? '' : 's'}
            </Badge>
            {totals.map((total) => (
              <Badge key={total.instrument} variant="secondary" className="text-[10px] font-mono">
                {formatAmount(total.sum)} {total.instrument}
              </Badge>
            ))}
            {row.truncated && <Badge variant="destructive" className="text-[10px]">Over 200</Badge>}
            {row.error && !row.truncated && <Badge variant="destructive" className="text-[10px]">Failed</Badge>}
          </div>
        </div>
        {row.error && <p className="text-xs text-destructive mt-2 pl-6">{row.error}</p>}
      </div>
      {expanded && (
        <div className="border-t border-border/50 p-2 space-y-2 bg-muted/10">
          {row.contracts.length === 0 && (
            <p className="text-xs text-muted-foreground px-2 py-1">No contracts for this party.</p>
          )}
          {row.contracts.map((contract) => {
            const event = contract.contractEntry?.JsActiveContract?.createdEvent
            if (!event) return null
            const args = event.createArgument
            const amount = args ? amountOf(args) : null
            return (
              <div key={event.contractId} className="rounded-md border border-border/40 p-2 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="text-[10px] font-mono">
                    {event.templateId?.split(':').pop() ?? 'Contract'}
                  </Badge>
                  {amount != null && args && (
                    <Badge variant="secondary" className="text-[10px] font-mono">
                      {formatAmount(amount)} {instrumentOf(args)}
                    </Badge>
                  )}
                </div>
                <IdDisplay id={event.contractId} truncate={16} />
                <JsonViewer data={event.createArgument} />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function BulkQueryTab() {
  const node = useNodeConfig()
  const ledgerEnd = useLedgerEnd()
  const catalog = useTemplateCatalog()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const cancelRef = useRef(false)

  const [parties, setParties] = useState<PartyRecord[]>([])
  const [fileName, setFileName] = useState('')
  const [parseError, setParseError] = useState<string | null>(null)
  const [skipped, setSkipped] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [mode, setMode] = useState<FilterMode>('template')
  const [identifier, setIdentifier] = useState('')
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<{ completed: number; total: number } | null>(null)
  const [results, setResults] = useState<BulkQueryPartyResult[] | null>(null)
  const [cancelled, setCancelled] = useState(false)
  const [hideEmpty, setHideEmpty] = useState(true)
  const [hideUnlabeled, setHideUnlabeled] = useState(false)
  const [search, setSearch] = useState('')

  const [seenNodeId, setSeenNodeId] = useState(node.id)
  if (node.id !== seenNodeId) {
    setSeenNodeId(node.id)
    cancelRef.current = true
    setRunning(false)
    setResults(null)
    setProgress(null)
  }

  const templateOptions = useMemo(() => toTemplateOptions(catalog.data ?? []), [catalog.data])
  const identifierOptions = mode === 'template' ? templateOptions : KNOWN_INTERFACE_OPTIONS
  const trimmedId = identifier.trim()
  const canQuery = parties.length > 0 && isValidIdentifier(trimmedId) && !running

  const rows = useMemo<ResultRow[]>(() => {
    if (!results) return []
    const labels = new Map(parties.map((party) => [party.partyId, party.label]))
    return results
      .map((result) => ({ ...result, label: labels.get(result.partyId) }))
      .sort((a, b) => b.contracts.length - a.contracts.length || a.partyId.localeCompare(b.partyId))
  }, [results, parties])

  const visibleRows = useMemo(() => {
    const query = search.trim().toLowerCase()
    return rows.filter((row) => {
      if (hideEmpty && row.contracts.length === 0 && !row.error && !row.truncated) return false
      if (hideUnlabeled && !row.label?.trim()) return false
      if (!query) return true
      return row.partyId.toLowerCase().includes(query) || (row.label?.toLowerCase().includes(query) ?? false)
    })
  }, [rows, hideEmpty, hideUnlabeled, search])

  const withContracts = rows.filter((row) => row.contracts.length > 0).length
  const empty = rows.filter((row) => row.contracts.length === 0 && !row.error && !row.truncated).length
  const failed = rows.filter((row) => row.error || row.truncated).length

  async function loadFile(file: File) {
    try {
      const text = await readText(file)
      const parsed = parsePartyFile(text, file.name)
      setFileName(file.name)
      setSkipped(parsed.skipped)
      setParseError(parsed.error ?? null)
      setParties(parsed.error ? [] : parsed.parties)
      setResults(null)
      setCancelled(false)
      setProgress(null)
    } catch (error) {
      setParseError(error instanceof Error ? error.message : 'Could not read file')
      setParties([])
    }
  }

  function clearParties() {
    cancelRef.current = true
    setParties([])
    setFileName('')
    setParseError(null)
    setSkipped(0)
    setResults(null)
    setProgress(null)
    setCancelled(false)
    setRunning(false)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function selectMode(next: FilterMode) {
    setMode(next)
    setIdentifier('')
  }

  async function runQuery() {
    if (!canQuery) return
    cancelRef.current = false
    setRunning(true)
    setCancelled(false)
    setResults(null)
    setProgress({ completed: 0, total: parties.length })
    const partyIds = parties.map((party) => party.partyId)
    const offset = ledgerEnd.data?.offset
    try {
      const fetched = await queryPartiesByFilter({
        partyIds,
        initialBatchSize: BATCH_SIZE,
        concurrency: CONCURRENCY,
        shouldCancel: () => cancelRef.current,
        onProgress: (completed, total) => setProgress({ completed, total }),
        buildRequest: (ids) => mode === 'template'
          ? buildPartiesTemplateFilter(ids, trimmedId, offset)
          : buildPartiesInterfaceFilter(ids, trimmedId, offset),
        fetchContracts: async (request) => {
          const token = await getAuthToken(node)
          return getActiveContracts(node, token, request)
        },
      })
      if (!cancelRef.current || fetched.length > 0) {
        setResults(fetched)
        setCancelled(cancelRef.current)
      }
    } finally {
      setRunning(false)
    }
  }

  function exportSummary() {
    if (!rows.length) return
    const header = ['partyId', 'label', 'contractCount', 'amounts', 'status', 'error']
    const lines = rows.map((row) => {
      const amounts = partyTotals(row.contracts).map((total) => `${total.instrument} ${formatAmount(total.sum)}`).join('; ')
      const status = row.truncated ? 'truncated' : row.error ? 'error' : 'ok'
      return [row.partyId, row.label ?? '', String(row.contracts.length), amounts, status, row.error ?? '']
        .map(csvCell)
        .join(',')
    })
    download(stampedExportName(`bulk-contracts-${mode}`, 'csv'), [header.join(','), ...lines].join('\n'), 'text/csv')
  }

  function exportContracts() {
    if (!rows.length) return
    const payload = rows.flatMap((row) => row.contracts.map((contract) => {
      const event = contract.contractEntry?.JsActiveContract?.createdEvent
      return {
        partyId: row.partyId,
        label: row.label ?? null,
        contractId: event?.contractId ?? '',
        templateId: event?.templateId ?? '',
        packageName: event?.packageName ?? '',
        signatories: event?.signatories ?? [],
        observers: event?.observers ?? [],
        createArgument: event?.createArgument ?? {},
      }
    }))
    download(stampedExportName(`bulk-contracts-${mode}`, 'json'), JSON.stringify(payload, null, 2), 'application/json')
  }

  const preview = parties.slice(0, 8)

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Parties</CardTitle>
          <CardDescription>
            Upload a CSV or JSON file with a partyId field. Wallet exports that use partyId or a Party ID column work as-is.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div
            className={cn(
              'rounded-lg border border-dashed p-4 flex flex-col sm:flex-row sm:items-center gap-3',
              dragging ? 'border-primary bg-primary/5' : 'border-border',
            )}
            onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragging(false)
              const file = event.dataTransfer.files?.[0]
              if (file) void loadFile(file)
            }}
          >
            <input
              ref={fileInputRef}
              id="bulk-party-file"
              aria-label="Party file"
              type="file"
              accept=".csv,.json,text/csv,application/json"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void loadFile(file)
                event.target.value = ''
              }}
            />
            <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
              <Upload className="h-3.5 w-3.5 mr-1.5" />
              Upload CSV or JSON
            </Button>
            <p className="text-xs text-muted-foreground">or drop a file here</p>
          </div>

          {parseError && <ErrorDisplay error={parseError} />}

          {parties.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">{parties.length} {parties.length === 1 ? 'party' : 'parties'} loaded</p>
                  {fileName && <p className="text-xs text-muted-foreground">{fileName}{skipped > 0 ? ` · ${skipped} rows skipped` : ''}</p>}
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={clearParties}>
                  <X className="h-3.5 w-3.5 mr-1" />
                  Clear
                </Button>
              </div>
              <ul className="text-xs text-muted-foreground space-y-1">
                {preview.map((party) => (
                  <li key={party.partyId} className="truncate">{party.label || party.partyId}</li>
                ))}
                {parties.length > preview.length && (
                  <li>and {parties.length - preview.length} more</li>
                )}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Filter</CardTitle>
          <CardDescription>
            Choose a template or an interface, then query every loaded party on {node.name}.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div role="radiogroup" aria-label="Filter contracts by" className="inline-flex rounded-md border border-border p-0.5">
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'template'}
              className={cn(
                'rounded px-3 py-1 text-xs font-medium',
                mode === 'template' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground',
              )}
              onClick={() => selectMode('template')}
            >
              Template ID
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'interface'}
              className={cn(
                'rounded px-3 py-1 text-xs font-medium',
                mode === 'interface' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground',
              )}
              onClick={() => selectMode('interface')}
            >
              Interface ID
            </button>
          </div>

          <div>
            <label className="text-xs text-muted-foreground mb-1 block">
              {mode === 'template' ? 'Template ID' : 'Interface ID'}
            </label>
            <AutocompleteInput
              placeholder={mode === 'template' ? 'Search or select a template...' : 'Search or select an interface...'}
              value={identifier}
              onChange={setIdentifier}
              options={identifierOptions}
              loading={mode === 'template' && catalog.isLoading}
            />
            {mode === 'template' && !catalog.isLoading && templateOptions.length === 0 && (
              <p className="text-[10px] text-muted-foreground mt-1">
                No indexed templates for this node yet. Type an ID such as #package:Module:Entity.
              </p>
            )}
            {mode === 'interface' && (
              <p className="text-[10px] text-muted-foreground mt-1">
                Suggestions are the Splice token interfaces. Any other interface ID can be typed in.
              </p>
            )}
            {trimmedId.length > 0 && !isValidIdentifier(trimmedId) && (
              <p className="text-[10px] text-muted-foreground mt-1">
                Use a full ID with three parts, such as #package:Module:Entity.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" onClick={() => void runQuery()} disabled={!canQuery}>
              {running ? <RefreshCw className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : null}
              Query contracts
            </Button>
            {running && (
              <Button type="button" variant="outline" size="sm" onClick={() => { cancelRef.current = true }}>
                Cancel
              </Button>
            )}
          </div>

          {running && progress && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">{progress.completed} / {progress.total} parties</p>
              <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${progress.total === 0 ? 0 : (progress.completed / progress.total) * 100}%` }}
                />
              </div>
            </div>
          )}
          <p className="text-[10px] text-muted-foreground">
            Parties are sent in batches of {BATCH_SIZE}. A party with more than 200 matching contracts is marked instead of partially loaded.
          </p>
        </CardContent>
      </Card>

      {results && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <CardTitle className="text-sm">Results</CardTitle>
                <CardDescription className="mt-1">
                  <span className="font-medium text-foreground">{withContracts} with contracts</span>
                  {' · '}{empty} empty{' · '}{failed} failed
                  {cancelled ? ' · stopped early' : ''}
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={exportSummary} disabled={rows.length === 0}>
                  <Download className="h-3.5 w-3.5 mr-1.5" />
                  Summary CSV
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={exportContracts} disabled={withContracts === 0}>
                  <Download className="h-3.5 w-3.5 mr-1.5" />
                  Contracts JSON
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Filter by party or user..."
                className="h-8 w-full sm:max-w-xs rounded-md border border-input bg-transparent px-3 text-sm"
                aria-label="Filter results"
              />
              <div className="flex flex-col gap-2 sm:items-end">
                <div className="flex items-center gap-2">
                  <Switch id="hide-empty-parties" checked={hideEmpty} onCheckedChange={setHideEmpty} />
                  <label htmlFor="hide-empty-parties" className="text-xs text-muted-foreground">
                    Hide parties with no contracts
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <Switch id="hide-unlabeled-parties" checked={hideUnlabeled} onCheckedChange={setHideUnlabeled} />
                  <label htmlFor="hide-unlabeled-parties" className="text-xs text-muted-foreground">
                    Hide wallets without a user or email
                  </label>
                </div>
              </div>
            </div>
            <div className="space-y-2 max-h-[80vh] overflow-y-auto">
              {visibleRows.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {hideEmpty && empty > 0 && withContracts === 0
                    ? 'None of the queried parties have contracts for this filter.'
                    : hideUnlabeled
                      ? 'No parties with a user or email match this filter.'
                      : 'No parties match this filter.'}
                </p>
              ) : (
                visibleRows.map((row) => <PartyResultCard key={row.partyId} row={row} />)
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
