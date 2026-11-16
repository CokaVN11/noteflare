import { useRef, useState } from 'react'
import { useI18n } from '@/i18n'
import type { indexNoteLinks } from '@/lib/noteLinks'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'

interface Props {
  graph: ReturnType<typeof indexNoteLinks>
  mode: { center: string | null } | null
  onMode: (mode: Props['mode']) => void
  onOpenNote: (id: string) => void
}

const nodeWidth = 144
const nodeHeight = 44

function edgePoint(from: { x: number; y: number }, toward: { x: number; y: number }) {
  const dx = toward.x - from.x
  const dy = toward.y - from.y
  const scale = 1 / Math.max(Math.abs(dx) / (nodeWidth / 2 + 3), Math.abs(dy) / (nodeHeight / 2 + 3))
  return { x: from.x + dx * scale, y: from.y + dy * scale }
}
const cellWidth = 172
const cellHeight = 92

export function NoteGraph({ graph, mode, onMode, onOpenNote }: Props) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [label, setLabel] = useState('')
  const [showUnlinked, setShowUnlinked] = useState(false)
  const [selection, setSelection] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const allScroll = useRef({ left: 0, top: 0 })
  if (!mode) return null

  const { live, incoming, outgoing } = graph
  const center = mode.center && live.has(mode.center) ? mode.center : null
  const neighbours = center ? new Set([...(outgoing.get(center) ?? []), ...(incoming.get(center)?.keys() ?? [])]) : null
  const title = (id: string) => live.get(id)?.title || t('card.untitled')
  const labels = center ? [] : [...new Set([...live.values()].flatMap((note) => note.labels))].sort()
  const activeLabel = labels.includes(label) ? label : ''
  const ids = (center && neighbours ? [center, ...neighbours] : [...live.keys()].filter((id) => (
    (showUnlinked || incoming.has(id) || outgoing.has(id)) && (!activeLabel || live.get(id)?.labels.includes(activeLabel))
  )))
  const columns = Math.min(6, Math.max(2, Math.ceil(Math.sqrt(ids.length))))
  const radius = Math.max(108, (ids.length - 1) * 28)
  const width = center ? 2 * radius + cellWidth : columns * cellWidth
  const height = center ? 2 * radius + cellHeight : Math.max(1, Math.ceil(ids.length / columns)) * cellHeight
  const points = new Map(ids.map((id, i) => {
    const angle = (i - 1) * 2 * Math.PI / Math.max(1, ids.length - 1) - Math.PI / 2
    return [id, center
      ? { x: width / 2 + (i ? radius * Math.cos(angle) : 0), y: height / 2 + (i ? radius * Math.sin(angle) : 0) }
      : { x: ((i % columns) + 0.5) * cellWidth, y: (Math.floor(i / columns) + 0.5) * cellHeight }] as const
  }))
  const selected = points.has(selection) ? selection : center
  const switchMode = (next: Props['mode']) => {
    if (!center && scrollRef.current) allScroll.current = { left: scrollRef.current.scrollLeft, top: scrollRef.current.scrollTop }
    setSelection(next?.center ?? '')
    onMode(next)
  }
  const matches = !center && query.trim() ? ids.filter((id) => title(id).toLowerCase().includes(query.trim().toLowerCase())) : []

  return (
    <Dialog open onOpenChange={(open) => { if (!open) switchMode(null) }}>
      <DialogContent className="flex max-h-[90dvh] max-w-5xl flex-col overflow-hidden max-sm:overflow-hidden">
        <DialogTitle>{center ? t('graph.around') : t('graph.all')}</DialogTitle>
        <DialogDescription className="sr-only">{t('graph.selectNote')}</DialogDescription>
        {center ? (
          <div><Button variant="outline" size="sm" onClick={() => switchMode({ center: null })}>{t('graph.all')}</Button></div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Input className="w-full sm:w-56" aria-label={t('graph.search')} placeholder={t('graph.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
              <select className="max-w-full rounded-md border border-border bg-background px-2 py-1 text-sm" aria-label={t('graph.labels')} value={activeLabel} onChange={(e) => setLabel(e.target.value)}>
                <option value="">{t('graph.labels')}</option>
                {labels.map((tag) => <option key={tag}>{tag}</option>)}
              </select>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={showUnlinked} onChange={(e) => setShowUnlinked(e.target.checked)} />
                {t('graph.unlinked')}
              </label>
            </div>
            {!!query.trim() && (
              <div className="flex max-h-28 flex-wrap items-start gap-1 overflow-auto">
                {matches.length ? matches.map((id) => (
                  <Button key={id} variant="outline" size="sm" onClick={() => {
                    setSelection(id)
                    document.getElementById(`graph-node-${id}`)?.focus()
                  }}>{title(id)}</Button>
                )) : <p className="text-sm text-muted-foreground">{t('graph.noMatches')}</p>}
              </div>
            )}
          </>
        )}
        {ids.length ? (
          <div key={center ?? 'all'} ref={(el) => {
            if (el && el.dataset.positioned !== 'true') {
              el.dataset.positioned = 'true'
              el.scrollTo(center ? { left: (width - el.clientWidth) / 2, top: (height - el.clientHeight) / 2 } : allScroll.current)
            }
            scrollRef.current = el
          }} className="min-h-0 overflow-auto rounded-xl border border-border">
            <div className="relative mx-auto" style={{ width, height }}>
              <svg aria-hidden="true" width={width} height={height} className="pointer-events-none absolute inset-0 text-muted-foreground">
                <defs>
                  <marker id="noteflare-graph-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                    <path d="M0 0 L6 3 L0 6Z" fill="currentColor" />
                  </marker>
                </defs>
                {ids.flatMap((id) => [...(outgoing.get(id) ?? [])].map((target) => {
                  const a = points.get(id)!
                  const b = points.get(target)
                  if (!b) return null
                  const start = edgePoint(a, b)
                  const end = edgePoint(b, a)
                  return <line key={`${id}:${target}`} x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke="currentColor" opacity={selected === id || selected === target ? 1 : 0.5} markerEnd="url(#noteflare-graph-arrow)" />
                }))}
              </svg>
              {ids.map((id) => {
                const { x, y } = points.get(id)!
                return (
                  <Button key={id} id={`graph-node-${id}`} variant={selected === id ? 'default' : 'outline'} aria-pressed={selected === id} title={title(id)}
                    className={cn('absolute', center === id && 'font-bold')}
                    style={{ left: x - nodeWidth / 2, top: y - nodeHeight / 2, width: nodeWidth, height: nodeHeight }}
                    onClick={() => setSelection(id)}>
                    <span className="truncate">{title(id)}</span>
                  </Button>
                )
              })}
            </div>
          </div>
        ) : <p className="rounded-lg border border-dashed border-border p-5 text-sm">{t('graph.empty')}</p>}
        {selected && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto max-w-full truncate text-sm font-semibold">{title(selected)}</span>
            <Button size="sm" onClick={() => onOpenNote(selected)}>{t('graph.openNote')}</Button>
            {selected !== center && <Button variant="outline" size="sm" onClick={() => switchMode({ center: selected })}>{t('graph.around')}</Button>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
