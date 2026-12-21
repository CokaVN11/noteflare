import { useI18n } from '@/i18n'
import type { Library } from '@/lib/library'
import { ImageLibrary } from './ImageLibrary'
import { SearchBox } from './SearchBox'
import { BackButton, TopBar } from './TopBar'

/** The library folder: every image and file the notes use, in the place where a folder's notes would be. */
export function LibraryPane({
  library,
  query,
  onQuery,
  back,
  onOpenNote,
}: {
  library: Library
  query: string
  onQuery: (q: string) => void
  back?: { label: string; onBack: () => void }
  onOpenNote: (noteId: string) => void
}) {
  const { t } = useI18n()
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <TopBar>{back && <BackButton label={back.label} onBack={back.onBack} />}</TopBar>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <h1 className="truncate px-1 pt-1 pb-3 text-[2rem] leading-tight font-bold">{t('nb.images')}</h1>
        <SearchBox value={query} onChange={onQuery} />
        <ImageLibrary library={library} query={query.trim()} onOpenNote={onOpenNote} />
      </div>
    </div>
  )
}
