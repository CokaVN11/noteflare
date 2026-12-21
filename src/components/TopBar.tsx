import type { ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'
import { useI18n } from '@/i18n'

/** The bar above a screen. It starts below the notch and keeps its tap targets 44px high on touch screens. */
export function TopBar({ children }: { children: ReactNode }) {
  return (
    <div className="box-content flex h-12 shrink-0 items-center gap-1 px-2 pt-[env(safe-area-inset-top)] [@media(pointer:coarse)]:h-14">
      {children}
    </div>
  )
}

/** iOS-style back: a chevron and the name of the screen it returns to. */
export function BackButton({ label, onBack }: { label: string; onBack: () => void }) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      onClick={onBack}
      aria-label={`${t('nav.back')}: ${label}`}
      className="flex h-11 max-w-[55%] items-center gap-0.5 rounded-[10px] pe-3 ps-0.5 text-link outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <ChevronLeft className="size-7 shrink-0 rtl:-scale-x-100" strokeWidth={2.25} />
      <span className="truncate text-[17px]">{label}</span>
    </button>
  )
}
