import { useState, useRef, useEffect } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Plus, Settings2 } from 'lucide-react'
import { db } from '../../db/schema'
import { createTag } from '../../db/tags'
import type { Tag, UUID } from '../../types'
import { TagChip } from '../UI'
import { ResolvableTagChip } from './ResolvableTagChip'

interface Props {
  selectedIds: UUID[]
  onChange: (ids: UUID[]) => void
  projectTagIds?: UUID[] // inherited from project — shown but not removable
  onOpenManager?: () => void
  workspaceId?: string
}

export function TagInput({ selectedIds, onChange, projectTagIds = [], onOpenManager, workspaceId }: Props) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1)
  const containerRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const allTags = useLiveQuery(
    () => (workspaceId ? db.tags.where('workspaceId').equals(workspaceId).toArray() : db.tags.toArray()),
    [workspaceId]
  ) ?? []
  const tagMap = new Map<string, Tag>(allTags.map(t => [t.id, t]))

  const selectedTags = selectedIds.map(id => tagMap.get(id)).filter((t): t is Tag => !!t)
  const projectTags = projectTagIds.map(id => tagMap.get(id)).filter((t): t is Tag => !!t)
  const projectTagIdSet = new Set(projectTagIds)

  const filtered = allTags.filter(t =>
    !selectedIds.includes(t.id) &&
    !projectTagIdSet.has(t.id) &&
    t.name.toLowerCase().includes(query.toLowerCase())
  )

  const exactMatch = allTags.some(t => t.name.toLowerCase() === query.toLowerCase())
  const canCreate = query.trim().length > 0 && !exactMatch
  const totalItems = filtered.length + (canCreate ? 1 : 0)

  // Reset or adjust highlighted index when query or open state changes
  useEffect(() => {
    setHighlightedIndex(-1)
  }, [query, open])

  // Scroll active item into view
  useEffect(() => {
    if (highlightedIndex >= 0 && listRef.current) {
      const activeEl = listRef.current.querySelector(`[data-index="${highlightedIndex}"]`) as HTMLElement | null
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' })
      }
    }
  }, [highlightedIndex])

  const select = (id: UUID) => {
    onChange([...selectedIds, id])
    setQuery('')
    setOpen(false)
    setHighlightedIndex(-1)
  }

  const remove = (id: UUID) => onChange(selectedIds.filter(i => i !== id))

  const handleCreate = async () => {
    const tag = await createTag(query.trim(), undefined, undefined, workspaceId)
    onChange([...selectedIds, tag.id])
    setQuery('')
    setOpen(false)
    setHighlightedIndex(-1)
  }

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false)
        setHighlightedIndex(-1)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  return (
    <div ref={containerRef} className="flex flex-col gap-2">
      {/* Current chips */}
      <div className="flex flex-wrap gap-1.5 min-h-[28px]">
        {/* Project-inherited tags */}
        {projectTags.map(t => (
          <TagChip key={t.id} name={t.name} color={t.color} dimmed size="sm"
            title="Inherited from project — edit the project to change" />
        ))}
        {/* Direct tags */}
        {selectedTags.map(t => (
          <ResolvableTagChip
            key={t.id}
            tag={t}
            tagMap={tagMap}
            selectedIds={selectedIds}
            onRemove={() => remove(t.id)}
            onAddParents={parentIds => {
              const toAdd = parentIds.filter(id => !selectedIds.includes(id))
              if (toAdd.length > 0) {
                onChange([...selectedIds, ...toAdd])
              }
            }}
            size="sm"
          />
        ))}
      </div>

      {/* Input row */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <input
            className="w-full px-3 py-1.5 bg-[var(--bg-elevated)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] text-sm placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none transition-colors"
            placeholder="Add tag…"
            value={query}
            onChange={e => { setQuery(e.target.value); setOpen(true) }}
            onFocus={() => setOpen(true)}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                if (!open) {
                  setOpen(true)
                  if (totalItems > 0) setHighlightedIndex(0)
                } else if (totalItems > 0) {
                  setHighlightedIndex(prev => (prev < totalItems - 1 ? prev + 1 : 0))
                }
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                if (!open) {
                  setOpen(true)
                  if (totalItems > 0) setHighlightedIndex(totalItems - 1)
                } else if (totalItems > 0) {
                  setHighlightedIndex(prev => (prev > 0 ? prev - 1 : totalItems - 1))
                }
              } else if (e.key === 'Enter') {
                if (open && totalItems > 0) {
                  if (highlightedIndex >= 0 && highlightedIndex < filtered.length) {
                    e.preventDefault()
                    select(filtered[highlightedIndex].id)
                    return
                  }
                  if (highlightedIndex === filtered.length && canCreate) {
                    e.preventDefault()
                    handleCreate()
                    return
                  }
                  // If no item explicitly highlighted via arrow keys:
                  const exactTag = filtered.find(t => t.name.toLowerCase() === query.trim().toLowerCase())
                  if (exactTag) {
                    e.preventDefault()
                    select(exactTag.id)
                    return
                  }
                  if (canCreate) {
                    e.preventDefault()
                    handleCreate()
                    return
                  }
                  if (filtered.length > 0) {
                    e.preventDefault()
                    select(filtered[0].id)
                    return
                  }
                } else if (canCreate) {
                  e.preventDefault()
                  handleCreate()
                }
              } else if (e.key === 'Escape') {
                e.preventDefault()
                setOpen(false)
                setHighlightedIndex(-1)
              }
            }}
          />

          {/* Dropdown */}
          {open && (filtered.length > 0 || canCreate) && (
            <div
              ref={listRef}
              className="absolute z-30 top-full left-0 right-0 mt-1 bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl shadow-2xl overflow-y-auto max-h-60 animate-fade-in"
            >
              {filtered.map((t, idx) => {
                const isHighlighted = highlightedIndex === idx
                return (
                  <button
                    key={t.id}
                    data-index={idx}
                    type="button"
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onMouseDown={e => { e.preventDefault(); select(t.id) }}
                    className={`flex items-center justify-between gap-2 w-full px-3 py-2 text-sm text-left transition-colors ${
                      isHighlighted
                        ? 'bg-[var(--accent-dim)] text-[var(--text-primary)] font-medium'
                        : 'hover:bg-[var(--bg-overlay)] text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: t.color }} />
                      <span className="truncate">{t.name}</span>
                    </div>
                    {isHighlighted && (
                      <span className="text-[10px] text-[var(--accent)] font-mono flex-shrink-0">
                        ↵ select
                      </span>
                    )}
                  </button>
                )
              })}
              {canCreate && (
                <button
                  data-index={filtered.length}
                  type="button"
                  onMouseEnter={() => setHighlightedIndex(filtered.length)}
                  onMouseDown={e => { e.preventDefault(); handleCreate() }}
                  className={`flex items-center justify-between gap-2 w-full px-3 py-2 text-sm text-left transition-colors border-t border-[var(--border)] ${
                    highlightedIndex === filtered.length
                      ? 'bg-[var(--accent-dim)] text-[var(--accent)] font-medium'
                      : 'hover:bg-[var(--accent-dim)] text-[var(--accent)]'
                  }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <Plus size={13} className="text-[var(--accent)] flex-shrink-0" />
                    <span className="truncate">Create tag <strong>"{query}"</strong></span>
                  </div>
                  {highlightedIndex === filtered.length && (
                    <span className="text-[10px] text-[var(--accent)] font-mono flex-shrink-0">
                      ↵ create
                    </span>
                  )}
                </button>
              )}
            </div>
          )}
        </div>

        {onOpenManager && (
          <button
            onClick={onOpenManager}
            className="px-2.5 py-1.5 rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
            title="Manage all tags"
          >
            <Settings2 size={14} />
          </button>
        )}
      </div>
    </div>
  )
}
