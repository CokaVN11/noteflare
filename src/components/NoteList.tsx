import { memo, useEffect, useMemo, useRef, type RefObject } from 'react'
import { Bell, Ellipsis, Folder, Pencil, Plus, SquarePen, Tag, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { dateLocale, useI18n, type MessageKey } from '@/i18n'
import type { View } from '@/lib/folders'
import type { Note } from '@/lib/notes'
import { daysAgo, groupNotes, type SectionKey } from '@/lib/noteGroups'
import { rowText } from '@/lib/noteRow'
import { searchTerms } from '@/lib/search'
import { markMatches } from '@/lib/searchMarks'
import { group, rowLine } from './listStyles'
import { BackButton, TopBar } from './TopBar'
import { SearchBox } from './SearchBox'
import { formatReminder } from './ReminderMenu'

interface Props {
  view: View
  /** The folder's name: the large title. */
  title: string
  /** Notes in this folder that match the search, in any order. */
  notes: Note[]
  /** Notes in this folder that match the search by meaning but not by text, best first. Listed after `notes`. */
  related: Note[]
  /** A search by meaning may still answer; an empty list is not final yet. */
  searching: boolean
  loading: boolean
  query: string
  /** What the search box shows, before the list catches up with it. */
  onQuery: (q: string) => void
  searchRef: RefObject<HTMLInputElement | null>
  selectedId: string | null
  /** Rows name their folder, as in All Notes. */
  showFolder: boolean
  back?: { label: string; onBack: () => void }
  onOpen: (id: string) => void
  onNew: () => void
  onEmptyTrash: () => void
  /** Matches for the search in the other folders, offered when this one has none. */
  elsewhere: { view: View; n: number }[]
  onGo: (view: View) => void
  /** Offered in a label's folder. */
  onRenameLabel: (label: string) => void
  onDeleteLabel: (label: string) => void
}

const FIXED_LABELS: Partial<Record<SectionKey['kind'], MessageKey>> = {
  pinned: 'nb.pinned',
  today: 'grp.today',
  yesterday: 'grp.yesterday',
  prev7: 'grp.prev7',
  prev30: 'grp.prev30',
}

export function NoteList({ view, title, notes, related, searching, loading, query, onQuery, searchRef, selectedId, showFolder, back, onOpen, onNew, onEmptyTrash, elsewhere, onGo, onRenameLabel, onDeleteLabel }: Props) {
  const { t } = useI18n()
  // Recomputed when the notes change, which is often enough for "Today" to stay right.
  const now = useMemo(() => Date.now(), [notes])
  const sections = useMemo(() => groupNotes(notes, now, { pinned: view.kind !== 'trash' }), [notes, now, view.kind])
  const applied = query.trim()
  const total = notes.length + related.length
  const listRef = useRef<HTMLDivElement>(null)

  // Mark where the search matched in the rows, with the same accent-insensitive matching the filter used.
  useEffect(() => {
    const terms = searchTerms(applied)
    if (!terms.length || !listRef.current) return
    return markMatches(listRef.current.querySelectorAll('[data-find]'), terms).clear
  }, [applied, notes, related])

  const sectionLabel = (key: SectionKey) => {
    if (key.kind === 'month') return new Date(Date.UTC(key.year, key.month, 1)).toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric', timeZone: 'UTC' })
    if (key.kind === 'year') return String(key.year)
    return t(FIXED_LABELS[key.kind]!)
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <TopBar>
        {back && <BackButton label={back.label} onBack={back.onBack} />}
        {view.kind === 'trash' && notes.length > 0 && (
          <Button variant="ghost" className="ms-auto text-destructive" onClick={onEmptyTrash}>
            <Trash2 /> {t('nb.emptyTrashButton')}
          </Button>
        )}
        {view.kind === 'label' && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="ms-auto" aria-label={t('labels.edit')}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => onRenameLabel(view.label)}>
                <Pencil /> {t('labels.rename')}
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => onDeleteLabel(view.label)}>
                <Tag /> {t('labels.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </TopBar>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6">
        <h1 className="truncate px-1 pt-1 pb-3 text-[2rem] leading-tight font-bold">{title}</h1>
        <SearchBox value={query} onChange={onQuery} inputRef={searchRef} />

        {view.kind === 'trash' && notes.length > 0 && <p className="mb-4 px-1 text-sm text-muted-foreground">{t('nb.trashNotice')}</p>}
        {applied && total > 0 && (
          <p role="status" className="mb-3 px-1 text-sm text-muted-foreground">
            {total === 1 ? t('nb.resultOne') : t('nb.results', { n: total })}
          </p>
        )}

        {loading ? (
          <Skeleton label={t('nb.loadingNotes')} />
        ) : !total ? (
          searching ? null : <Empty view={view} query={applied} elsewhere={elsewhere} onGo={onGo} onNew={onNew} />
        ) : (
          <>
            {sections.map((s) => (
              <section key={s.id} className="mb-5">
                <h2 className="px-1 pb-1.5 text-xl font-bold">{sectionLabel(s.key)}</h2>
                <ul className={group}>
                  {s.notes.map((n) => (
                    <NoteRow key={n.id} note={n} now={now} selected={n.id === selectedId} showFolder={showFolder} onOpen={onOpen} />
                  ))}
                </ul>
              </section>
            ))}
            {related.length > 0 && (
              <ul className={cn(group, 'mb-5')}>
                {related.map((n) => (
                  <NoteRow key={n.id} note={n} now={now} selected={n.id === selectedId} showFolder={showFolder} onOpen={onOpen} />
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      <div className="relative flex shrink-0 items-center justify-center border-t bg-background px-2 pb-[calc(0.25rem+env(safe-area-inset-bottom))] [html[data-keyboard=open]_&]:pb-1">
        <p className="py-3 text-xs text-muted-foreground" aria-live="polite">
          {total === 1 ? t('nb.noteCountOne') : t('nb.noteCount', { n: total })}
        </p>
        {view.kind !== 'trash' && (
          <Button variant="ghost" size="icon" className="absolute end-2 text-link" aria-label={t('nb.newNote')} aria-keyshortcuts="c" onClick={onNew}>
            <SquarePen className="size-6" />
          </Button>
        )}
      </div>
    </div>
  )
}

/** Today: the time. Yesterday and the past week: a word. Older: the date. */
function rowDate(ts: number, now: number, yesterday: string) {
  const days = daysAgo(ts, now)
  const d = new Date(ts)
  if (days === 0) return d.toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' })
  if (days === 1) return yesterday
  if (days < 7) return d.toLocaleDateString(dateLocale(), { weekday: 'long' })
  return d.toLocaleDateString(dateLocale(), { dateStyle: 'short' })
}

const NoteRow = memo(function NoteRow({ note, now, selected, showFolder, onOpen }: { note: Note; now: number; selected: boolean; showFolder: boolean; onOpen: (id: string) => void }) {
  const { t } = useI18n()
  const { title, snippet } = rowText(note)
  const reminder = note.reminder && !note.trashedAt ? note.reminder : null
  const folder = note.labels.length ? note.labels.join(', ') : t('nb.notes')
  return (
    <li className={rowLine}>
      <button
        type="button"
        onClick={() => onOpen(note.id)}
        aria-current={selected ? 'true' : undefined}
        className={cn(
          'flex min-h-14 w-full flex-col items-start gap-0.5 px-4 py-2.5 text-start outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset',
          selected ? 'bg-primary text-primary-foreground' : 'active:bg-accent',
        )}
      >
        <span dir="auto" data-find className="w-full truncate text-[17px] leading-snug font-semibold">{title || t('card.untitled')}</span>
        <span className="flex w-full min-w-0 gap-2 text-[15px] leading-snug">
          <span className={cn('shrink-0', selected ? 'opacity-80' : 'text-foreground/80')}>{rowDate(note.updatedAt, now, t('grp.yesterday'))}</span>
          <span dir="auto" data-find className={cn('min-w-0 truncate', selected ? 'opacity-70' : 'text-muted-foreground')}>{snippet || (title ? '' : t('card.empty'))}</span>
        </span>
        {reminder && (
          <span className={cn('flex w-full items-center gap-1 text-[13px]', selected ? 'opacity-80' : reminder <= now ? 'text-flare' : 'text-muted-foreground')}>
            <Bell className="size-3.5 shrink-0" />
            <span className="truncate">{formatReminder(reminder)}</span>
          </span>
        )}
        {showFolder && (
          <span className={cn('flex w-full items-center gap-1 text-[13px]', selected ? 'opacity-70' : 'text-muted-foreground')}>
            <Folder className="size-3.5 shrink-0" />
            <span className="truncate">{folder}</span>
          </span>
        )}
      </button>
    </li>
  )
})

/** Placeholder rows while notes load, so the page doesn't jump when they arrive. */
function Skeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div className={cn(group, 'divide-y')} aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="skeleton h-[4.25rem]" style={{ animationDelay: `${i * 90}ms` }} />
        ))}
      </div>
    </div>
  )
}

const PLACE_LABEL: Partial<Record<View['kind'], MessageKey>> = { notes: 'nb.foundInNotes', archive: 'nb.foundInArchive', trash: 'nb.foundInTrash' }

function Empty({ view, query, elsewhere, onGo, onNew }: { view: View; query: string; elsewhere: Props['elsewhere']; onGo: Props['onGo']; onNew: () => void }) {
  const { t } = useI18n()
  const text = query
    ? t('nb.emptySearch', { q: query })
    : view.kind === 'archive'
      ? t('nb.emptyArchive')
      : view.kind === 'trash'
        ? t('nb.emptyTrash')
        : view.kind === 'label'
          ? t('nb.emptyLabel')
          : view.kind === 'reminders'
            ? t('rem.empty')
            : t('nb.emptyNotes')
  return (
    <div className="mt-16 flex flex-col items-center gap-4 text-center">
      <p className="max-w-sm text-muted-foreground">{text}</p>
      {elsewhere.length > 0 && (
        <div className="flex flex-wrap justify-center gap-2">
          {elsewhere.map(({ view: other, n }) => (
            <Button key={other.kind} variant="outline" size="sm" onClick={() => onGo(other)}>
              {t(PLACE_LABEL[other.kind]!, { n })}
            </Button>
          ))}
        </div>
      )}
      {!query && view.kind === 'notes' && (
        <>
          <Button variant="outline" onClick={onNew}>
            <Plus /> {t('nb.writeFirst')}
          </Button>
          <p className="text-sm text-muted-foreground">{t('nb.orDrop')}</p>
        </>
      )}
    </div>
  )
}
