import { Archive, ArchiveRestore, Copy, CopyPlus, Ellipsis, Network, Pin, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useI18n } from '@/i18n'
import { noteText, type Note, type NotePatch } from '@/lib/notes'

interface Props {
  note: Note
  onChange: (patch: NotePatch) => void
}

export function PinButton({ note, onChange }: Props) {
  const { t } = useI18n()
  if (note.trashedAt) return null
  const label = note.pinned ? t('act.unpin') : t('act.pin')
  return (
    <Button variant="ghost" size="icon" aria-label={label} title={label} onClick={() => onChange({ pinned: !note.pinned })}>
      <Pin className={note.pinned ? 'fill-current' : undefined} />
    </Button>
  )
}

/** Archive, trash and restore, which the list no longer offers inline. */
export function NoteMenu({ note, onChange, onDeleteForever, onGraph, onDuplicate }: Props & { onDeleteForever: () => void; onGraph?: () => void; onDuplicate: () => void }) {
  const { t } = useI18n()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t('ed.more')}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {note.trashedAt ? (
          <>
            <DropdownMenuItem onSelect={() => onChange({ trashedAt: null })}>
              <RotateCcw /> {t('act.restore')}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={onDeleteForever}>
              <Trash2 /> {t('act.deleteForever')}
            </DropdownMenuItem>
          </>
        ) : (
          <>
            {onGraph && (
              <DropdownMenuItem onSelect={onGraph}>
                <Network /> {t('graph.around')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={() =>
                navigator.clipboard.writeText(noteText(note)).then(
                  () => toast(t('nb.textCopied')),
                  () => toast.error(t('nb.copyFailed')),
                )
              }
            >
              <Copy /> {t('act.copyText')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onDuplicate}>
              <CopyPlus /> {t('act.copy')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onChange({ archived: !note.archived, pinned: false })}>
              {note.archived ? <ArchiveRestore /> : <Archive />} {note.archived ? t('act.unarchive') : t('act.archive')}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => onChange({ trashedAt: Date.now(), pinned: false })}>
              <Trash2 /> {t('act.trash')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
