/** UTC stamp safe for file names, matching wallet exports: 2026-12-18T02-35-50-143Z */
export function stampedExportName(base: string, extension: string, now = new Date()): string {
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  return `${base}-${stamp}.${extension}`
}
