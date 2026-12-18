export interface PartyRecord {
  partyId: string
  label?: string
}

export interface PartyFileParseResult {
  parties: PartyRecord[]
  skipped: number
  error?: string
}

const PARTY_KEYS = new Set(['partyid', 'party'])
const LABEL_KEYS = ['user', 'email', 'username', 'name']
const WRAPPER_KEYS = ['wallets', 'parties', 'data', 'items', 'results']

function normalizeKey(key: string): string {
  return key.trim().toLowerCase().replace(/[\s_-]+/g, '')
}

function labelFrom(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed || undefined
  }
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  for (const key of LABEL_KEYS) {
    const nested = labelFrom(record[key])
    if (nested) return nested
  }
  return undefined
}

function partyIdFromRecord(record: Record<string, unknown>): string | undefined {
  for (const [key, value] of Object.entries(record)) {
    if (!PARTY_KEYS.has(normalizeKey(key))) continue
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number') return String(value)
  }
  return undefined
}

function labelFromRecord(record: Record<string, unknown>): string | undefined {
  for (const key of LABEL_KEYS) {
    const match = Object.entries(record).find(([name]) => normalizeKey(name) === key)
    if (!match) continue
    const label = labelFrom(match[1])
    if (label) return label
  }
  return undefined
}

function dedupe(records: { partyId?: string; label?: string; skipped: boolean }[]): PartyFileParseResult {
  const parties: PartyRecord[] = []
  const seen = new Set<string>()
  let skipped = 0
  for (const record of records) {
    if (!record.partyId) {
      if (record.skipped) skipped += 1
      continue
    }
    if (seen.has(record.partyId)) continue
    seen.add(record.partyId)
    parties.push(record.label ? { partyId: record.partyId, label: record.label } : { partyId: record.partyId })
  }
  return { parties, skipped }
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  const src = text.replace(/^\uFEFF/, '')

  for (let i = 0; i < src.length; i++) {
    const char = src[i]
    if (inQuotes) {
      if (char === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        cell += char
      }
      continue
    }
    if (char === '"') {
      inQuotes = true
    } else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && src[i + 1] === '\n') i += 1
      row.push(cell)
      if (row.some((value) => value.trim() !== '')) rows.push(row)
      row = []
      cell = ''
    } else {
      cell += char
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    if (row.some((value) => value.trim() !== '')) rows.push(row)
  }
  return rows
}

function parseCsv(text: string): PartyFileParseResult {
  const rows = parseCsvRows(text)
  if (rows.length === 0) return { parties: [], skipped: 0, error: 'File is empty' }

  const headers = rows[0].map(normalizeKey)
  const partyIndex = headers.findIndex((header) => PARTY_KEYS.has(header))
  if (partyIndex < 0) {
    return { parties: [], skipped: 0, error: 'No party id column found. Expected partyId or Party ID.' }
  }
  const labelIndex = headers.findIndex((header) => LABEL_KEYS.includes(header))

  const records = rows.slice(1).map((row) => {
    const partyId = row[partyIndex]?.trim()
    const label = labelIndex >= 0 ? row[labelIndex]?.trim() : undefined
    return { partyId: partyId || undefined, label: label || undefined, skipped: !partyId }
  })
  return dedupe(records)
}

function asRecordList(value: unknown): Record<string, unknown>[] | null {
  if (Array.isArray(value)) {
    return value.filter((item) => item && typeof item === 'object' && !Array.isArray(item)) as Record<string, unknown>[]
  }
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  for (const key of WRAPPER_KEYS) {
    if (Array.isArray(record[key])) return asRecordList(record[key])
  }
  const arrayValue = Object.values(record).find((item) => Array.isArray(item))
  if (arrayValue) return asRecordList(arrayValue)
  if (partyIdFromRecord(record)) return [record]
  return null
}

function parseJson(text: string): PartyFileParseResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { parties: [], skipped: 0, error: 'Invalid JSON' }
  }

  if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) {
    return dedupe(parsed.map((partyId) => ({ partyId: partyId.trim(), skipped: !partyId.trim() })))
  }

  const records = asRecordList(parsed)
  if (!records) {
    return { parties: [], skipped: 0, error: 'JSON must be a list of objects with a partyId field.' }
  }

  const extracted = records.map((record) => {
    const partyId = partyIdFromRecord(record)
    return { partyId, label: labelFromRecord(record), skipped: !partyId }
  })
  const result = dedupe(extracted)
  if (result.parties.length === 0) {
    return { ...result, error: 'JSON must be a list of objects with a partyId field.' }
  }
  return result
}

export function parsePartyFile(text: string, filename: string): PartyFileParseResult {
  const trimmed = text.trim()
  if (!trimmed) return { parties: [], skipped: 0, error: 'File is empty' }

  const lower = filename.toLowerCase()
  if (lower.endsWith('.json') || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const json = parseJson(trimmed)
    if (!json.error || lower.endsWith('.json')) return json
  }
  return parseCsv(trimmed)
}
