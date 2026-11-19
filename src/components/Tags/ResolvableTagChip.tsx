import React, { useState, useRef, useMemo, useEffect, useLayoutEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { GitBranch, CornerLeftUp, Check, Plus, ChevronRight, ChevronDown, Search, X } from 'lucide-react'
import type { Tag, UUID } from '../../types'

export interface ResolvableTagChipProps {
  tag: Tag
  tagMap: Map<string, Tag>
  selectedIds: UUID[]
  onRemove?: () => void
  onAddTags?: (tagIds: UUID[]) => void
  /** @deprecated Use onAddTags */
  onAddParents?: (parentIds: UUID[]) => void
  showChildren?: boolean
  dimmed?: boolean
  size?: 'sm' | 'md'
  title?: string
}

export function ResolvableTagChip({
  tag,
  tagMap,
  selectedIds,
  onRemove,
  onAddTags,
  onAddParents,
  showChildren = true,
  dimmed,
  size = 'md',
  title,
}: ResolvableTagChipProps) {
  const handleAdd = onAddTags ?? onAddParents

  const [popoverOpen, setPopoverOpen] = useState(false)
  const [childQuery, setChildQuery] = useState('')
  const [searchFocused, setSearchFocused] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number; ready: boolean }>({
    top: 0,
    left: 0,
    ready: false,
  })

  const chipRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const leaveTimerRef = useRef<number | null>(null)

  // Compute all ancestors from immediate parent up to root
  const ancestors = useMemo(() => {
    const list: Tag[] = []
    const visited = new Set<string>([tag.id])
    let curr = tag.parentId ? tagMap.get(tag.parentId) : null
    while (curr && !visited.has(curr.id)) {
      visited.add(curr.id)
      list.push(curr)
      curr = curr.parentId ? tagMap.get(curr.parentId) : null
    }
    return list // [immediateParent, ..., root]
  }, [tag, tagMap])

  // Immediate children of this tag (excluding project-level tags)
  const directChildren = useMemo(() => {
    const list: Tag[] = []
    for (const candidate of tagMap.values()) {
      if (candidate.parentId === tag.id && !candidate.isProjectTag && !candidate.projectId) {
        list.push(candidate)
      }
    }
    return list.sort((a, b) => a.name.localeCompare(b.name))
  }, [tag.id, tagMap])

  const filteredChildren = useMemo(() => {
    const q = childQuery.trim().toLowerCase()
    if (!q) return directChildren
    return directChildren.filter(c => c.name.toLowerCase().includes(q))
  }, [directChildren, childQuery])

  // Hierarchy path from root down to this tag
  const hierarchyPath = useMemo(() => {
    return [...ancestors.slice().reverse(), tag]
  }, [ancestors, tag])

  // Ancestors that are not yet attached to the question
  const missingAncestors = useMemo(() => {
    return ancestors.filter(a => !selectedIds.includes(a.id))
  }, [ancestors, selectedIds])

  const hasAncestors = ancestors.length > 0
  const hasChildren = showChildren && directChildren.length > 0
  const hasHierarchy = hasAncestors || hasChildren

  const clearLeaveTimer = () => {
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current)
      leaveTimerRef.current = null
    }
  }

  const closePopover = useCallback(() => {
    clearLeaveTimer()
    setPopoverOpen(false)
    setSearchFocused(false)
    setChildQuery('')
  }, [])

  const handleMouseEnter = () => {
    clearLeaveTimer()
    if (hasHierarchy) {
      setPopoverOpen(true)
    }
  }

  const handleMouseLeave = () => {
    if (searchFocused) return
    clearLeaveTimer()
    leaveTimerRef.current = window.setTimeout(() => {
      closePopover()
    }, 220)
  }

  // Viewport-aware positioning: flips upward when space below is tight
  const updatePosition = useCallback(() => {
    if (!chipRef.current || !popoverRef.current) return
    const chipRect = chipRef.current.getBoundingClientRect()
    const popRect = popoverRef.current.getBoundingClientRect()
    const margin = 8
    const gap = 6

    const spaceBelow = window.innerHeight - chipRect.bottom - margin
    const spaceAbove = chipRect.top - margin
    const openAbove = spaceBelow < popRect.height + gap && spaceAbove > spaceBelow

    const top = openAbove
      ? Math.max(margin, chipRect.top - popRect.height - gap)
      : Math.min(window.innerHeight - popRect.height - margin, chipRect.bottom + gap)

    const left = Math.max(
      margin,
      Math.min(chipRect.left, window.innerWidth - popRect.width - margin)
    )

    setPos({ top, left, ready: true })
  }, [])

  useLayoutEffect(() => {
    if (!popoverOpen) {
      setPos(p => (p.ready ? { ...p, ready: false } : p))
      return
    }
    updatePosition()
  }, [popoverOpen, updatePosition, filteredChildren.length, missingAncestors.length])

  // Reposition on outer scroll / resize; close on Escape
  useEffect(() => {
    if (!popoverOpen) return
    const handleScroll = (e: Event) => {
      if (popoverRef.current?.contains(e.target as Node)) return
      updatePosition()
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePopover()
    }
    window.addEventListener('scroll', handleScroll, true)
    window.addEventListener('resize', updatePosition)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [popoverOpen, updatePosition, closePopover])

  useEffect(() => () => clearLeaveTimer(), [])

  const bg = `${tag.color}22`
  const border = `${tag.color}55`
  const text = tag.color
  const showChildSearch = directChildren.length > 6

  return (
    <div
      ref={chipRef}
      className="relative inline-block"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <span
        title={hasHierarchy ? undefined : (title || 'Top-level category')}
        className={`inline-flex items-center gap-1.5 rounded-full border font-medium transition-all ${
          size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs'
        } ${dimmed ? 'opacity-50' : ''}`}
        style={{ background: bg, borderColor: border, color: text }}
      >
        {/* Hierarchy indicator */}
        {hasAncestors ? (
          <span
            className="flex items-center cursor-help"
            title={`${ancestors.length} parent categor${ancestors.length === 1 ? 'y' : 'ies'}`}
          >
            {missingAncestors.length > 0 ? (
              <GitBranch size={10} className="text-amber-400 opacity-90" />
            ) : (
              <Check size={10} className="text-emerald-400 opacity-80" />
            )}
          </span>
        ) : hasChildren ? (
          <span
            className="flex items-center cursor-help opacity-75"
            title={`${directChildren.length} subtag${directChildren.length === 1 ? '' : 's'}`}
          >
            <ChevronDown size={11} />
          </span>
        ) : null}

        <span>{tag.name}</span>

        {onRemove && (
          <button
            type="button"
            onClick={e => {
              e.stopPropagation()
              onRemove()
            }}
            className="hover:opacity-70 transition-opacity ml-0.5 rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
            title="Remove tag"
          >
            <X size={10} strokeWidth={2.5} />
          </button>
        )}
      </span>

      {/* ── Smart Portal Popover (Parents + Immediate Children) ── */}
      {popoverOpen && hasHierarchy && createPortal(
        <div
          ref={popoverRef}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          onClick={e => e.stopPropagation()}
          style={{
            position: 'fixed',
            top: pos.top,
            left: pos.left,
            visibility: pos.ready ? 'visible' : 'hidden',
          }}
          className="z-[9999] w-80 p-3 bg-[var(--bg-surface)] border border-[var(--border-bright)] rounded-xl shadow-2xl text-xs text-[var(--text-primary)] space-y-2.5"
        >
          {/* ── Section 1: Parent Hierarchy ── */}
          {hasAncestors && (
            <div className="space-y-2">
              <div className="text-[10px] uppercase font-mono tracking-wider text-[var(--text-muted)]">
                Tag Hierarchy
              </div>
              <div className="flex items-center gap-1 flex-wrap p-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border)]">
                {hierarchyPath.map((item, idx) => {
                  const isThisTag = item.id === tag.id
                  const isAttached = selectedIds.includes(item.id)
                  return (
                    <React.Fragment key={item.id}>
                      {idx > 0 && (
                        <ChevronRight size={10} className="text-[var(--text-muted)] flex-shrink-0" />
                      )}
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] ${
                          isThisTag
                            ? 'font-bold'
                            : isAttached
                            ? 'font-medium'
                            : 'opacity-70 italic'
                        }`}
                        style={{
                          color: item.color,
                          background: isThisTag ? `${item.color}20` : 'transparent',
                        }}
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                          style={{ background: item.color }}
                        />
                        <span className="truncate max-w-[95px]">{item.name}</span>
                      </span>
                    </React.Fragment>
                  )
                })}
              </div>

              {missingAncestors.length > 0 ? (
                <div className="space-y-1.5 pt-0.5">
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Unresolved parent tags ({missingAncestors.length}):
                  </div>
                  <div className="space-y-1 max-h-28 overflow-y-auto">
                    {missingAncestors.map(parent => (
                      <div
                        key={parent.id}
                        className="flex items-center justify-between p-1 rounded hover:bg-[var(--bg-elevated)] transition-colors"
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <span
                            className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                            style={{ background: parent.color }}
                          />
                          <span className="truncate text-[11px] text-[var(--text-secondary)]">
                            {parent.name}
                          </span>
                        </span>

                        {handleAdd && (
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation()
                              handleAdd([parent.id])
                            }}
                            className="px-1.5 py-0.5 rounded text-[10px] border border-[var(--border)] hover:border-[var(--accent)] hover:text-[var(--accent)] hover:bg-[var(--accent-glow)] transition-colors flex items-center gap-0.5 flex-shrink-0 ml-2"
                            title={`Add ${parent.name}`}
                          >
                            <Plus size={9} /> Add
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  {handleAdd && (
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation()
                        handleAdd(missingAncestors.map(a => a.id))
                      }}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium hover:opacity-90 transition-opacity shadow-sm"
                    >
                      <CornerLeftUp size={12} />
                      Add All Parents (+{missingAncestors.length})
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-[11px] text-emerald-400">
                  <Check size={12} /> All parent tags already added
                </div>
              )}
            </div>
          )}

          {/* ── Section 2: Immediate Subtags / Children ── */}
          {hasChildren && (
            <div className={hasAncestors ? 'border-t border-[var(--border)] pt-2.5 space-y-2' : 'space-y-2'}>
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase font-mono tracking-wider text-[var(--text-muted)]">
                  Subtags ({directChildren.length})
                </span>
                {handleAdd && directChildren.some(c => !selectedIds.includes(c.id)) && (
                  <span className="text-[10px] text-[var(--text-muted)]">Click to add</span>
                )}
              </div>

              {showChildSearch && (
                <div className="relative">
                  <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={childQuery}
                    onChange={e => setChildQuery(e.target.value)}
                    onFocus={() => {
                      clearLeaveTimer()
                      setSearchFocused(true)
                    }}
                    onBlur={() => setSearchFocused(false)}
                    placeholder="Filter subtags…"
                    className="w-full pl-6 pr-6 py-1 bg-[var(--bg-elevated)] border border-[var(--border)] rounded-lg text-[11px] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  {childQuery && (
                    <button
                      type="button"
                      onClick={() => setChildQuery('')}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X size={10} />
                    </button>
                  )}
                </div>
              )}

              {filteredChildren.length === 0 ? (
                <div className="py-2 text-center text-[11px] text-[var(--text-muted)]">
                  No subtags matching "{childQuery}"
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto pr-0.5">
                  {filteredChildren.map(child => {
                    const isAttached = selectedIds.includes(child.id)
                    return (
                      <button
                        key={child.id}
                        type="button"
                        disabled={isAttached || !handleAdd}
                        onClick={e => {
                          e.stopPropagation()
                          if (!isAttached && handleAdd) {
                            handleAdd([child.id])
                          }
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium transition-all ${
                          isAttached
                            ? 'opacity-55 cursor-default'
                            : handleAdd
                            ? 'hover:brightness-125 cursor-pointer active:scale-95'
                            : 'cursor-default'
                        }`}
                        style={{
                          color: child.color,
                          background: `${child.color}1c`,
                          borderColor: `${child.color}55`,
                        }}
                        title={
                          isAttached
                            ? `${child.name} (already added)`
                            : handleAdd
                            ? `Add ${child.name}`
                            : child.name
                        }
                      >
                        {isAttached ? (
                          <Check size={9} strokeWidth={2.5} />
                        ) : (
                          <Plus size={9} strokeWidth={2.5} />
                        )}
                        <span className="truncate max-w-[140px]">{child.name}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  )
}
