import type { ContentBlock, Question, SolutionActivityEvent } from '../types'

export const MAX_ACTIVITY_RANGE_DAYS = 31

// ─── Local Calendar Date Helpers ──────────────────────────────────────────────

export function toLocalDateKey(input: number | Date): string {
  const d = typeof input === 'number' ? new Date(input) : input
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function parseLocalDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

export function isValidDateKey(val: string | null | undefined): val is string {
  return !!val && /^\d{4}-\d{2}-\d{2}$/.test(val)
}

export function addDays(dateKey: string, delta: number): string {
  const d = parseLocalDateKey(dateKey)
  d.setDate(d.getDate() + delta)
  return toLocalDateKey(d)
}

export function daysBetweenInclusive(a: string, b: string): number {
  const d1 = parseLocalDateKey(a)
  const d2 = parseLocalDateKey(b)
  const msPerDay = 24 * 60 * 60 * 1000
  const utc1 = Date.UTC(d1.getFullYear(), d1.getMonth(), d1.getDate())
  const utc2 = Date.UTC(d2.getFullYear(), d2.getMonth(), d2.getDate())
  return Math.abs(Math.round((utc2 - utc1) / msPerDay)) + 1
}

export function normalizeRange(a: string, b: string): { from: string; to: string } {
  return a <= b ? { from: a, to: b } : { from: b, to: a }
}

export function formatDateLabel(dateKey: string, includeYear = true): string {
  const d = parseLocalDateKey(dateKey)
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(includeYear ? { year: 'numeric' } : {}),
  })
}

export function formatRangeLabel(from: string, to: string): string {
  if (from === to) return formatDateLabel(from, true)
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return `${formatDateLabel(from, !sameYear)} – ${formatDateLabel(to, true)}`
}

// ─── Meaningful Solution Content Diffing ──────────────────────────────────────

export function hasSolutionContent(block?: ContentBlock): boolean {
  if (!block || !Array.isArray(block.segments)) return false
  return block.segments.some(seg =>
    seg.type === 'image' ? Boolean(seg.imageId) : seg.text.trim().length > 0
  )
}

/**
 * Canonical, order-independent fingerprint of a solution ContentBlock.
 * - Ignores blank markdown segments
 * - Ignores segment IDs and ordering (reordering is NOT a content change)
 * - Ignores image displayWidth and crop adjustments (only imageId & caption count)
 */
export function solutionContentFingerprint(block?: ContentBlock): string {
  if (!block || !Array.isArray(block.segments)) return ''
  const tokens: string[] = []
  for (const seg of block.segments) {
    if (seg.type === 'markdown') {
      const trimmed = seg.text.trim()
      if (trimmed.length > 0) {
        tokens.push(`md:${trimmed}`)
      }
    } else if (seg.type === 'image' && seg.imageId) {
      const caption = (seg.caption ?? '').trim()
      tokens.push(`img:${seg.imageId}|${caption}`)
    }
  }
  tokens.sort()
  return tokens.join('\n')
}

export function hasMeaningfulSolutionChange(
  prev?: ContentBlock,
  next?: ContentBlock
): boolean {
  return solutionContentFingerprint(prev) !== solutionContentFingerprint(next)
}

/**
 * Computes the updated solutionHistory array when saving a question.
 * Only records an event when solutionContent has a meaningful content change
 * and the resulting solution is non-empty. Coalesces multiple edits on the same
 * local day into one entry per (question, date).
 */
export function computeNextSolutionHistory(
  prev: Question | undefined,
  next: Question,
  now = Date.now()
): SolutionActivityEvent[] | undefined {
  const baseHistory: SolutionActivityEvent[] = Array.isArray(prev?.solutionHistory)
    ? [...prev.solutionHistory]
    : Array.isArray(next.solutionHistory)
    ? [...next.solutionHistory]
    : []

  if (!hasSolutionContent(next.solutionContent)) {
    return baseHistory.length > 0 ? baseHistory : undefined
  }

  if (!hasMeaningfulSolutionChange(prev?.solutionContent, next.solutionContent)) {
    return baseHistory.length > 0 ? baseHistory : undefined
  }

  const hadPriorSolution = hasSolutionContent(prev?.solutionContent)
  const kind: 'added' | 'updated' = hadPriorSolution ? 'updated' : 'added'
  const today = toLocalDateKey(now)

  const existingIdx = baseHistory.findIndex(e => e.date === today)
  if (existingIdx >= 0) {
    const existing = baseHistory[existingIdx]
    baseHistory[existingIdx] = {
      date: today,
      timestamp: now,
      // Preserve 'added' if the solution was first added earlier today
      kind: existing.kind === 'added' ? 'added' : kind,
    }
  } else {
    baseHistory.push({ date: today, timestamp: now, kind })
  }

  baseHistory.sort((a, b) => a.date.localeCompare(b.date))
  return baseHistory
}

// ─── Range Querying Helpers ───────────────────────────────────────────────────

export function getActivityEventsInRange(
  question: Question,
  from: string,
  to: string
): SolutionActivityEvent[] {
  if (!question.solutionHistory || question.solutionHistory.length === 0) return []
  return question.solutionHistory.filter(e => e.date >= from && e.date <= to)
}

export function getLatestActivityInRange(
  question: Question,
  from: string,
  to: string
): SolutionActivityEvent | null {
  const events = getActivityEventsInRange(question, from, to)
  if (events.length === 0) return null
  return events.reduce((latest, curr) => (curr.timestamp > latest.timestamp ? curr : latest))
}
