import { useState, useEffect, useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  CalendarDays, ChevronLeft, ChevronRight, Eye, Search,
  ExternalLink, Sparkles, Edit3, CheckCircle2, Clock, X
} from 'lucide-react'
import { db } from '../db/schema'
import { getActiveWorkspaceId, setActiveWorkspaceId } from '../db/workspaces'
import { WorkspaceSidebar } from '../components/Workspace/WorkspaceSidebar'
import { CircularWorkspaceSwitcher } from '../components/Workspace/CircularWorkspaceSwitcher'
import { WorkspaceModal } from '../components/Workspace/WorkspaceModal'
import { Button } from '../components/UI'
import { useBroadcast, broadcast } from '../hooks/useBroadcast'
import type { Question, Tag, Project, SolutionActivityEvent } from '../types'
import {
  MAX_ACTIVITY_RANGE_DAYS,
  toLocalDateKey,
  parseLocalDateKey,
  addDays,
  daysBetweenInclusive,
  normalizeRange,
  formatDateLabel,
  formatRangeLabel,
  getActivityEventsInRange,
} from '../utils/solutionActivity'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

interface MatchedEntry {
  question: Question
  event: SolutionActivityEvent
}

export default function ActivityWindow() {
  const params = new URLSearchParams(window.location.search)
  const initWorkspace = params.get('workspace')

  const todayKey = useMemo(() => toLocalDateKey(new Date()), [])
  const todayDate = useMemo(() => parseLocalDateKey(todayKey), [todayKey])

  const [activeWsId, setActiveWsId] = useState<string>(initWorkspace ?? 'default-workspace')
  const [circularSwitcherOpen, setCircularSwitcherOpen] = useState(false)
  const [newWsModalOpen, setNewWsModalOpen] = useState(false)

  // Calendar navigation state
  const [viewYear, setViewYear] = useState<number>(todayDate.getFullYear())
  const [viewMonth, setViewMonth] = useState<number>(todayDate.getMonth()) // 0-indexed

  // Selection state (single day or range <= 31 days)
  const [selectionMode, setSelectionMode] = useState<'day' | 'range'>('day')
  const [rangeStart, setRangeStart] = useState<string>(todayKey)
  const [rangeEnd, setRangeEnd] = useState<string>(todayKey)
  const [pendingAnchor, setPendingAnchor] = useState<string | null>(null)
  const [rangeWarning, setRangeWarning] = useState<string | null>(null)

  // Search filter within selected set
  const [search, setSearch] = useState('')

  useEffect(() => {
    if (!initWorkspace) {
      getActiveWorkspaceId().then(setActiveWsId)
    }
  }, [initWorkspace])

  useBroadcast(msg => {
    if (msg.type === 'workspace:switched') {
      setActiveWsId(msg.payload.id)
    }
  })

  const handleSelectWorkspace = async (id: string) => {
    setActiveWsId(id)
    await setActiveWorkspaceId(id)
    broadcast({ type: 'workspace:switched', payload: { id } })
  }

  // Tab shortcut for Circular Workspace Switcher
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        const isInput = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement
        if (!isInput) {
          e.preventDefault()
          setCircularSwitcherOpen(o => !o)
        }
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  // Workspace-scoped Dexie queries
  const currentWorkspace = useLiveQuery(
    () => (activeWsId ? db.workspaces.get(activeWsId) : undefined),
    [activeWsId]
  )

  const questions = useLiveQuery(
    () => (activeWsId ? db.questions.where('workspaceId').equals(activeWsId).toArray() : db.questions.toArray()),
    [activeWsId]
  ) ?? []

  const allTags = useLiveQuery(
    () => (activeWsId ? db.tags.where('workspaceId').equals(activeWsId).toArray() : db.tags.toArray()),
    [activeWsId]
  ) ?? []

  const allProjects = useLiveQuery(
    () => (activeWsId ? db.projects.where('workspaceId').equals(activeWsId).toArray() : db.projects.toArray()),
    [activeWsId]
  ) ?? []

  const tagMap = useMemo(() => new Map<string, Tag>(allTags.map(t => [t.id, t])), [allTags])
  const projectMap = useMemo(() => new Map<string, Project>(allProjects.map(p => [p.id, p])), [allProjects])

  // Build day -> { total, added, updated } map for the current workspace
  const activityByDay = useMemo(() => {
    const map = new Map<string, { total: number; added: number; updated: number }>()
    for (const q of questions) {
      if (!q.solutionHistory) continue
      for (const ev of q.solutionHistory) {
        const entry = map.get(ev.date) ?? { total: 0, added: 0, updated: 0 }
        entry.total += 1
        if (ev.kind === 'added') entry.added += 1
        else entry.updated += 1
        map.set(ev.date, entry)
      }
    }
    return map
  }, [questions])

  // Available years for dropdown
  const availableYears = useMemo(() => {
    const years = new Set<number>([todayDate.getFullYear(), viewYear])
    for (const dateKey of activityByDay.keys()) {
      const y = Number(dateKey.slice(0, 4))
      if (y) years.add(y)
    }
    const minY = Math.min(...years) - 1
    const maxY = Math.max(...years) + 1
    const result: number[] = []
    for (let y = maxY; y >= minY; y--) result.push(y)
    return result
  }, [activityByDay, todayDate, viewYear])

  // Monthly stats for currently viewed month
  const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`
  const monthStats = useMemo(() => {
    let activeDays = 0
    let added = 0
    let updated = 0
    for (const [dateKey, counts] of activityByDay.entries()) {
      if (dateKey.startsWith(monthPrefix)) {
        activeDays += 1
        added += counts.added
        updated += counts.updated
      }
    }
    return { activeDays, added, updated, total: added + updated }
  }, [activityByDay, monthPrefix])

  // Calendar grid cells for (viewYear, viewMonth)
  const calendarCells = useMemo(() => {
    const firstDayOfMonth = new Date(viewYear, viewMonth, 1)
    const startWeekday = firstDayOfMonth.getDay() // 0 = Sun
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()
    const cells: { dateKey: string; day: number; inMonth: boolean }[] = []

    // Leading days from previous month
    const prevMonthLastDay = new Date(viewYear, viewMonth, 0).getDate()
    for (let i = startWeekday - 1; i >= 0; i--) {
      const d = new Date(viewYear, viewMonth - 1, prevMonthLastDay - i)
      cells.push({ dateKey: toLocalDateKey(d), day: d.getDate(), inMonth: false })
    }

    // Current month days
    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(viewYear, viewMonth, day)
      cells.push({ dateKey: toLocalDateKey(d), day, inMonth: true })
    }

    // Trailing days to complete 6 rows (42 cells) or clean week
    while (cells.length % 7 !== 0) {
      const offset = cells.length - (startWeekday + daysInMonth) + 1
      const d = new Date(viewYear, viewMonth + 1, offset)
      cells.push({ dateKey: toLocalDateKey(d), day: d.getDate(), inMonth: false })
    }

    return cells
  }, [viewYear, viewMonth])

  // Active normalized range
  const activeRange = useMemo(() => normalizeRange(rangeStart, rangeEnd), [rangeStart, rangeEnd])
  const selectedDayCount = useMemo(
    () => daysBetweenInclusive(activeRange.from, activeRange.to),
    [activeRange]
  )

  // Matched questions grouped by date (newest date first) + deduplicated unique question count
  const { groupedByDate, uniqueMatchedCount } = useMemo(() => {
    const qLower = search.trim().toLowerCase()
    const groups = new Map<string, MatchedEntry[]>()
    const uniqueIds = new Set<string>()

    for (const q of questions) {
      const events = getActivityEventsInRange(q, activeRange.from, activeRange.to)
      if (events.length === 0) continue

      // Apply optional search filter
      if (qLower) {
        const mdText = q.questionContent.segments
          .filter(s => s.type === 'markdown')
          .map(s => (s as any).text ?? '')
          .join(' ')
          .toLowerCase()
        const tagNames = q.tagIds.map(id => tagMap.get(id)?.name ?? '').join(' ').toLowerCase()
        const projName = (q.projectId ? projectMap.get(q.projectId)?.name ?? '' : '').toLowerCase()
        const src = (q.source ?? '').toLowerCase()
        if (!mdText.includes(qLower) && !tagNames.includes(qLower) && !projName.includes(qLower) && !src.includes(qLower)) {
          continue
        }
      }

      uniqueIds.add(q.id)
      for (const ev of events) {
        const list = groups.get(ev.date) ?? []
        list.push({ question: q, event: ev })
        groups.set(ev.date, list)
      }
    }

    const sortedDates = Array.from(groups.keys()).sort((a, b) => b.localeCompare(a))
    const grouped = sortedDates.map(date => ({
      date,
      entries: groups.get(date)!.sort((a, b) => b.event.timestamp - a.event.timestamp),
    }))

    return { groupedByDate: grouped, uniqueMatchedCount: uniqueIds.size }
  }, [questions, activeRange, search, tagMap, projectMap])

  // Handlers
  const goToPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear(y => y - 1)
      setViewMonth(11)
    } else {
      setViewMonth(m => m - 1)
    }
  }

  const goToNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear(y => y + 1)
      setViewMonth(0)
    } else {
      setViewMonth(m => m + 1)
    }
  }

  const applyPreset = (from: string, to: string, mode: 'day' | 'range') => {
    setSelectionMode(mode)
    setPendingAnchor(null)
    setRangeWarning(null)
    setRangeStart(from)
    setRangeEnd(to)
    const target = parseLocalDateKey(to)
    setViewYear(target.getFullYear())
    setViewMonth(target.getMonth())
  }

  const handleDayClick = (dateKey: string, shiftKey: boolean) => {
    setRangeWarning(null)

    if (selectionMode === 'day' && !shiftKey) {
      setRangeStart(dateKey)
      setRangeEnd(dateKey)
      setPendingAnchor(null)
      return
    }

    // Shift-click from single-day mode or Range mode
    const anchor = pendingAnchor ?? rangeStart
    if (selectionMode === 'range' && !pendingAnchor) {
      setPendingAnchor(dateKey)
      setRangeStart(dateKey)
      setRangeEnd(dateKey)
      return
    }

    const span = daysBetweenInclusive(anchor, dateKey)
    if (span > MAX_ACTIVITY_RANGE_DAYS) {
      setRangeWarning(`Date range cannot exceed ${MAX_ACTIVITY_RANGE_DAYS} days (1 month).`)
      return
    }

    const norm = normalizeRange(anchor, dateKey)
    setSelectionMode('range')
    setRangeStart(norm.from)
    setRangeEnd(norm.to)
    setPendingAnchor(null)
  }

  const openSetInViewer = (questionId?: string) => {
    const { from, to } = activeRange
    const url = `${window.location.origin}${window.location.pathname}?window=viewer&workspace=${activeWsId}&activityFrom=${from}&activityTo=${to}${
      questionId ? `&question=${questionId}` : ''
    }`
    window.open(url, 'mockbank_viewer')
    // Also broadcast in case mockbank_viewer is already open in another tab
    broadcast({
      type: 'viewer:applyActivityRange',
      payload: { workspaceId: activeWsId, from, to, questionId },
    })
  }

  const openQuestionInEditor = (q: Question) => {
    const url = `${window.location.origin}${window.location.pathname}?window=editor&workspace=${activeWsId}${
      q.projectId ? `&project=${q.projectId}` : ''
    }`
    const w = window.open(url, 'mockbank_editor')
    if (w) {
      setTimeout(() => {
        broadcast({ type: 'navigate:question', payload: { id: q.id } })
      }, 900)
    }
  }

  return (
    <div className="h-screen flex bg-[var(--bg-base)] overflow-hidden">
      {/* ── Left Pane: Workspaces Sidebar ── */}
      <WorkspaceSidebar
        activeWorkspaceId={activeWsId}
        onSelectWorkspace={handleSelectWorkspace}
        onOpenCircularSwitcher={() => setCircularSwitcherOpen(true)}
        currentWindow="activity"
      />

      {/* ── Main Content Area ── */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Top bar */}
        <header className="px-6 py-3 border-b border-[var(--border)] bg-[var(--bg-surface)] flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-[var(--accent-dim)] border border-[var(--accent)]/30 flex items-center justify-center text-[var(--accent)]">
              <CalendarDays size={16} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-display font-bold text-sm text-[var(--text-primary)]">
                  Solution Activity Calendar
                </h1>
                {currentWorkspace && (
                  <span
                    className="px-2 py-0.5 rounded-full text-[10px] font-medium border"
                    style={{
                      color: currentWorkspace.color,
                      borderColor: `${currentWorkspace.color}44`,
                      background: `${currentWorkspace.color}15`,
                    }}
                  >
                    {currentWorkspace.name}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Browse questions where solutions were added or updated by date (max 1 month range)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              icon={<Eye size={13} />}
              disabled={uniqueMatchedCount === 0}
              onClick={() => openSetInViewer()}
              title="Open only the matched questions from this date/range in the Viewer"
            >
              Open Set in Viewer ({uniqueMatchedCount})
            </Button>
          </div>
        </header>

        {/* Body: Calendar (Left) + Matched Questions Feed (Right) */}
        <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
          {/* ── Calendar Column ── */}
          <div className="w-full lg:w-[390px] xl:w-[420px] flex-shrink-0 border-b lg:border-b-0 lg:border-r border-[var(--border)] bg-[var(--bg-surface)]/50 p-5 overflow-y-auto space-y-5">
            {/* Quick Presets */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Quick Range
                </span>
                <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectionMode('day')
                      setPendingAnchor(null)
                      setRangeEnd(rangeStart)
                      setRangeWarning(null)
                    }}
                    className={`px-2 py-0.5 rounded-md transition-colors ${
                      selectionMode === 'day'
                        ? 'bg-[var(--accent)] text-white font-medium'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Single Day
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectionMode('range')
                      setPendingAnchor(null)
                      setRangeWarning(null)
                    }}
                    className={`px-2 py-0.5 rounded-md transition-colors ${
                      selectionMode === 'range'
                        ? 'bg-[var(--accent)] text-white font-medium'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Date Range
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => applyPreset(todayKey, todayKey, 'day')}
                  className="px-2.5 py-1 text-[11px] rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] transition-colors"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset(addDays(todayKey, -6), todayKey, 'range')}
                  className="px-2.5 py-1 text-[11px] rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] transition-colors"
                >
                  Last 7 Days
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset(addDays(todayKey, -13), todayKey, 'range')}
                  className="px-2.5 py-1 text-[11px] rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] transition-colors"
                >
                  Last 14 Days
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset(addDays(todayKey, -29), todayKey, 'range')}
                  className="px-2.5 py-1 text-[11px] rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] transition-colors"
                >
                  Last 30 Days
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const first = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-01`
                    const lastDay = new Date(viewYear, viewMonth + 1, 0).getDate()
                    const last = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
                    applyPreset(first, last, 'range')
                  }}
                  className="px-2.5 py-1 text-[11px] rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] transition-colors"
                >
                  Viewed Month
                </button>
              </div>
            </div>

            {/* Calendar Card */}
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 space-y-3 shadow-sm">
              {/* Month / Year Controls */}
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={goToPrevMonth}
                  className="p-1.5 rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-bright)] transition-colors"
                  title="Previous month"
                >
                  <ChevronLeft size={14} />
                </button>

                <div className="flex items-center gap-1.5">
                  <select
                    value={viewMonth}
                    onChange={e => setViewMonth(Number(e.target.value))}
                    className="px-2 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-xs font-medium text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none cursor-pointer"
                  >
                    {MONTH_NAMES.map((name, idx) => (
                      <option key={name} value={idx}>{name}</option>
                    ))}
                  </select>
                  <select
                    value={viewYear}
                    onChange={e => setViewYear(Number(e.target.value))}
                    className="px-2 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-xs font-mono font-medium text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none cursor-pointer"
                  >
                    {availableYears.map(y => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={goToNextMonth}
                  className="p-1.5 rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-bright)] transition-colors"
                  title="Next month"
                >
                  <ChevronRight size={14} />
                </button>
              </div>

              {/* Weekday Headers */}
              <div className="grid grid-cols-7 gap-1 text-center">
                {WEEKDAYS.map(d => (
                  <div key={d} className="text-[10px] font-mono uppercase text-[var(--text-muted)] py-1">
                    {d}
                  </div>
                ))}
              </div>

              {/* Calendar Day Cells */}
              <div className="grid grid-cols-7 gap-1">
                {calendarCells.map(cell => {
                  const counts = activityByDay.get(cell.dateKey)
                  const isToday = cell.dateKey === todayKey
                  const isEndpoint = cell.dateKey === activeRange.from || cell.dateKey === activeRange.to
                  const isInRange = cell.dateKey >= activeRange.from && cell.dateKey <= activeRange.to
                  const isTooFar =
                    !!pendingAnchor &&
                    daysBetweenInclusive(pendingAnchor, cell.dateKey) > MAX_ACTIVITY_RANGE_DAYS

                  return (
                    <button
                      key={cell.dateKey}
                      type="button"
                      disabled={isTooFar}
                      onClick={e => handleDayClick(cell.dateKey, e.shiftKey)}
                      title={
                        isTooFar
                          ? `Exceeds max ${MAX_ACTIVITY_RANGE_DAYS}-day range`
                          : counts
                          ? `${formatDateLabel(cell.dateKey)}: ${counts.total} question${counts.total !== 1 ? 's' : ''} (${counts.added} added, ${counts.updated} updated)`
                          : formatDateLabel(cell.dateKey)
                      }
                      className={`relative flex flex-col items-center justify-center h-11 rounded-lg text-xs transition-all border ${
                        isEndpoint
                          ? 'bg-[var(--accent)] text-white border-[var(--accent)] font-semibold shadow-sm'
                          : isInRange
                          ? 'bg-[var(--accent-dim)] text-[var(--text-primary)] border-[var(--accent)]/30'
                          : cell.inMonth
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] border-transparent hover:border-[var(--border-bright)] hover:bg-[var(--bg-overlay)]'
                          : 'bg-transparent text-[var(--text-muted)]/45 border-transparent hover:bg-[var(--bg-surface)]/50'
                      } ${isToday && !isEndpoint ? 'ring-1 ring-[var(--accent)]/70' : ''} ${
                        isTooFar ? 'opacity-25 cursor-not-allowed' : 'cursor-pointer'
                      }`}
                    >
                      <span className="leading-none">{cell.day}</span>
                      {counts && (
                        <span
                          className={`mt-1 text-[9px] font-mono px-1 rounded-full leading-tight ${
                            isEndpoint
                              ? 'bg-white/25 text-white'
                              : 'bg-emerald-500/20 text-emerald-400'
                          }`}
                        >
                          {counts.total}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>

              {/* Helper hint / warning */}
              {rangeWarning ? (
                <p className="text-[11px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
                  {rangeWarning}
                </p>
              ) : selectionMode === 'range' ? (
                <p className="text-[11px] text-[var(--text-muted)]">
                  {pendingAnchor
                    ? `Pick an end date within ${MAX_ACTIVITY_RANGE_DAYS} days of ${formatDateLabel(pendingAnchor)}.`
                    : `Click a start date, then an end date (max ${MAX_ACTIVITY_RANGE_DAYS} days).`}
                </p>
              ) : (
                <p className="text-[11px] text-[var(--text-muted)]">
                  Click any day, or <span className="font-mono text-[var(--text-secondary)]">Shift+Click</span> to select a range (max {MAX_ACTIVITY_RANGE_DAYS} days).
                </p>
              )}
            </div>

            {/* Monthly Summary */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
                <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Active Days</div>
                <div className="text-lg font-display font-bold text-[var(--text-primary)] mt-0.5">
                  {monthStats.activeDays}
                </div>
              </div>
              <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
                <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Added</div>
                <div className="text-lg font-display font-bold text-emerald-400 mt-0.5">
                  {monthStats.added}
                </div>
              </div>
              <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
                <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Updated</div>
                <div className="text-lg font-display font-bold text-sky-400 mt-0.5">
                  {monthStats.updated}
                </div>
              </div>
            </div>
          </div>

          {/* ── Right Column: Matched Questions Feed ── */}
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Feed Toolbar */}
            <div className="px-6 py-3.5 border-b border-[var(--border)] bg-[var(--bg-surface)]/40 flex flex-wrap items-center justify-between gap-3 flex-shrink-0">
              <div className="flex items-center gap-2.5">
                <h2 className="font-display font-semibold text-sm text-[var(--text-primary)]">
                  {formatRangeLabel(activeRange.from, activeRange.to)}
                </h2>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-muted)]">
                  {selectedDayCount} day{selectedDayCount !== 1 ? 's' : ''}
                </span>
                <span className="text-xs text-[var(--text-muted)]">
                  · {uniqueMatchedCount} question{uniqueMatchedCount !== 1 ? 's' : ''}
                </span>
              </div>

              <div className="relative w-full sm:w-64">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Filter by tag, source, text…"
                  className="w-full pl-8 pr-7 py-1.5 bg-[var(--bg-elevated)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </div>

            {/* Feed Body */}
            <div className="flex-1 overflow-y-auto p-6">
              {groupedByDate.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center max-w-sm mx-auto py-12">
                  <div className="w-12 h-12 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border)] flex items-center justify-center text-[var(--text-muted)] mb-3">
                    <CalendarDays size={22} />
                  </div>
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    No solution activity recorded
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
                    {search
                      ? `No matching questions found for "${search}" in this date range.`
                      : `No questions in ${currentWorkspace?.name ?? 'this workspace'} had a solution added or updated during ${formatRangeLabel(activeRange.from, activeRange.to)}.`}
                  </p>
                </div>
              ) : (
                <div className="max-w-4xl mx-auto space-y-6">
                  {groupedByDate.map(group => (
                    <section key={group.date} className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-[var(--text-primary)]">
                            {formatDateLabel(group.date)}
                          </span>
                          {group.date === todayKey && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent-dim)] text-[var(--accent)] font-medium">
                              Today
                            </span>
                          )}
                          <span className="text-[11px] text-[var(--text-muted)] font-mono">
                            ({group.entries.length})
                          </span>
                        </div>
                      </div>

                      <div className="border border-[var(--border)] rounded-xl overflow-hidden divide-y divide-[var(--border)] bg-[var(--bg-elevated)]">
                        {group.entries.map(({ question: q, event }) => {
                          const seg = q.questionContent.segments.find(s => s.type === 'markdown' && (s as any).text?.trim())
                          const rawText = seg ? (seg as any).text.trim() : ''
                          const displayTitle = rawText ? rawText.slice(0, 80) : (q.source || `Question #${q.id.slice(0, 6)}`)
                          const hasImages = q.questionContent.segments.some(s => s.type === 'image')
                          const directTags = q.tagIds.map(id => tagMap.get(id)).filter((t): t is Tag => !!t)
                          const project = q.projectId ? projectMap.get(q.projectId) : null

                          return (
                            <div
                              key={`${group.date}-${q.id}`}
                              onClick={() => openSetInViewer(q.id)}
                              className="group flex items-center justify-between gap-4 p-3.5 hover:bg-[var(--bg-overlay)] transition-colors cursor-pointer"
                            >
                              <div className="flex items-start gap-3 min-w-0 flex-1">
                                <span
                                  className={`w-2 h-2 rounded-full flex-shrink-0 mt-1.5 ${
                                    q.status === 'correct' ? 'bg-emerald-400' :
                                    q.status === 'wrong'   ? 'bg-rose-400' :
                                    q.status === 'partial' ? 'bg-amber-400' : 'bg-zinc-500'
                                  }`}
                                  title={`Status: ${q.status}`}
                                />
                                <div className="min-w-0 flex-1 space-y-1.5">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-xs font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors truncate max-w-[420px]">
                                      {displayTitle}
                                    </span>
                                    {hasImages && (
                                      <span className="text-[9px] px-1.5 py-0.5 rounded border border-sky-500/30 text-sky-400 bg-sky-500/10 font-mono flex-shrink-0">
                                        IMG
                                      </span>
                                    )}
                                    {q.questionType && q.questionType !== 'none' && (
                                      <span className="text-[9px] px-1.5 py-0.5 rounded border border-[var(--border-bright)] text-[var(--text-muted)] font-mono uppercase flex-shrink-0">
                                        {q.questionType}
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {/* Activity event badge */}
                                    <span
                                      className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-medium border ${
                                        event.kind === 'added'
                                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                                          : 'border-sky-500/30 bg-sky-500/10 text-sky-400'
                                      }`}
                                    >
                                      {event.kind === 'added' ? <Sparkles size={9} /> : <CheckCircle2 size={9} />}
                                      {event.kind === 'added' ? 'Solution Added' : 'Solution Updated'}
                                    </span>

                                    <span className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] font-mono">
                                      <Clock size={9} />
                                      {new Date(event.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                    </span>

                                    {project && (
                                      <span
                                        className="text-[10px] px-1.5 py-0.5 rounded border font-medium"
                                        style={{
                                          color: project.color,
                                          borderColor: `${project.color}40`,
                                          background: `${project.color}12`,
                                        }}
                                      >
                                        {project.name}
                                      </span>
                                    )}

                                    {directTags.slice(0, 4).map(t => (
                                      <span
                                        key={t.id}
                                        className="text-[10px] px-2 py-0.5 rounded-full border truncate max-w-[120px]"
                                        style={{
                                          color: t.color,
                                          borderColor: `${t.color}35`,
                                          background: `${t.color}15`,
                                        }}
                                      >
                                        {t.name}
                                      </span>
                                    ))}
                                    {directTags.length > 4 && (
                                      <span className="text-[10px] text-[var(--text-muted)]">
                                        +{directTags.length - 4}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Quick Actions */}
                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation()
                                    openSetInViewer(q.id)
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
                                  title="Open this date set in Viewer focused on this question"
                                >
                                  <Eye size={12} />
                                  <span className="hidden sm:inline">View</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation()
                                    openQuestionInEditor(q)
                                  }}
                                  className="p-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--border-bright)] hover:text-[var(--text-primary)] transition-colors"
                                  title="Open in Editor"
                                >
                                  <Edit3 size={12} />
                                </button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Circular Workspace Switcher (Tab HUD) ── */}
      <CircularWorkspaceSwitcher
        open={circularSwitcherOpen}
        onClose={() => setCircularSwitcherOpen(false)}
        activeWorkspaceId={activeWsId}
        onSelectWorkspace={handleSelectWorkspace}
        onOpenNewWorkspaceModal={() => setNewWsModalOpen(true)}
      />

      {/* ── Workspace Create Modal ── */}
      <WorkspaceModal
        open={newWsModalOpen}
        onClose={() => setNewWsModalOpen(false)}
        onSave={ws => handleSelectWorkspace(ws.id)}
      />
    </div>
  )
}
