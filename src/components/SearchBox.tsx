import type { RefObject } from 'react'
import { Search, X } from 'lucide-react'
import { useI18n } from '@/i18n'

/** The search field at the top of a list. */
export function SearchBox({ value, onChange, inputRef }: { value: string; onChange: (q: string) => void; inputRef?: RefObject<HTMLInputElement | null> }) {
  const { t } = useI18n()
  return (
    <label className="relative mb-4 flex items-center">
      <span className="sr-only">{t('nb.searchLabel')}</span>
      <Search className="pointer-events-none absolute start-3 size-4 text-muted-foreground" />
      <input
        ref={inputRef}
        type="search"
        enterKeyHint="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && (onChange(''), e.currentTarget.blur())}
        placeholder={t('nb.searchPlaceholder')}
        className="h-9 w-full rounded-[10px] bg-foreground/[0.07] pe-9 ps-9 text-[17px] outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button type="button" aria-label={t('nb.clearSearch')} className="absolute end-0 grid size-9 place-items-center text-muted-foreground" onClick={() => onChange('')}>
          <X className="size-4" />
        </button>
      )}
    </label>
  )
}
