import type { ReactNode } from 'react'
import { Archive, Bell, ChevronRight, Folder, Images, Network, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { ALL_NOTES, sameView, type View } from '@/lib/folders'
import { group, rowLineIcon } from './listStyles'
import { TopBar } from './TopBar'

interface Props {
  labels: string[]
  /** Notes in each folder. */
  counts: { notes: number; archive: number; trash: number; reminders: number; images: number; labels: ReadonlyMap<string, number> }
  /** The library of images and files is offered when attachments are on or some already exist. */
  showLibrary: boolean
  /** The folder being shown. Highlighted where the list stays on screen beside it. */
  selected: View | null
  /** Where folders sit beside the note list, a row is highlighted instead of showing a chevron. */
  sidebar: boolean
  onSelect: (view: View) => void
  onGraph: () => void
  /** Top-right controls: sync state, theme, account menu. */
  actions: ReactNode
}

export function FolderList({ labels, counts, showLibrary, selected, sidebar, onSelect, onGraph, actions }: Props) {
  const { t } = useI18n()
  const active = (v: View) => sidebar && !!selected && sameView(selected, v)

  return (
    <nav aria-label={t('fold.title')} className="flex h-full min-h-0 flex-col bg-background">
      <TopBar>
        <div className="ms-auto flex items-center gap-0.5">{actions}</div>
      </TopBar>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <h1 className="px-1 pt-1 pb-3 text-[2rem] leading-tight font-bold">{t('fold.title')}</h1>
        <ul className={group}>
          <FolderRow icon={<Folder />} name={t('fold.all')} count={counts.notes} selected={active(ALL_NOTES)} sidebar={sidebar} onClick={() => onSelect(ALL_NOTES)} />
          {labels.map((l) => (
            <FolderRow
              key={l}
              icon={<Folder />}
              name={l}
              count={counts.labels.get(l) ?? 0}
              selected={active({ kind: 'label', label: l })}
              sidebar={sidebar}
              onClick={() => onSelect({ kind: 'label', label: l })}
            />
          ))}
        </ul>
        <ul className={cn(group, 'mt-6')}>
          {(counts.reminders > 0 || selected?.kind === 'reminders') && (
            <FolderRow icon={<Bell />} name={t('rem.view')} count={counts.reminders} selected={active({ kind: 'reminders' })} sidebar={sidebar} onClick={() => onSelect({ kind: 'reminders' })} />
          )}
          {showLibrary && (
            <FolderRow icon={<Images />} name={t('nb.images')} count={counts.images} selected={active({ kind: 'images' })} sidebar={sidebar} onClick={() => onSelect({ kind: 'images' })} />
          )}
          <FolderRow icon={<Network />} name={t('graph.title')} sidebar={sidebar} onClick={onGraph} />
          <FolderRow icon={<Archive />} name={t('nb.archive')} count={counts.archive} selected={active({ kind: 'archive' })} sidebar={sidebar} onClick={() => onSelect({ kind: 'archive' })} />
          <FolderRow icon={<Trash2 />} name={t('nb.trash')} count={counts.trash} selected={active({ kind: 'trash' })} sidebar={sidebar} onClick={() => onSelect({ kind: 'trash' })} />
        </ul>
      </div>
    </nav>
  )
}

function FolderRow({
  icon,
  name,
  count,
  selected,
  sidebar,
  onClick,
}: {
  icon: ReactNode
  name: string
  count?: number
  selected?: boolean
  sidebar: boolean
  onClick: () => void
}) {
  return (
    <li className={rowLineIcon}>
      <button
        type="button"
        onClick={onClick}
        aria-current={selected ? 'page' : undefined}
        className={cn(
          'flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-start text-[17px] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset',
          selected ? 'bg-primary text-primary-foreground' : 'active:bg-accent',
        )}
      >
        <span className={cn('grid size-5 shrink-0 place-items-center [&_svg]:size-5', selected ? '' : 'text-link')}>{icon}</span>
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {count !== undefined && <span className={cn('text-[17px] tabular-nums', selected ? 'opacity-70' : 'text-muted-foreground')}>{count}</span>}
        {!sidebar && <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 rtl:-scale-x-100" />}
      </button>
    </li>
  )
}
