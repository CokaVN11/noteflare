import { Toaster as Sonner, type ToasterProps } from 'sonner'
import { dirOf, useI18n } from '@/i18n'

export function Toaster(props: ToasterProps) {
  const { lang } = useI18n()
  const dir = dirOf(lang)
  return (
    <Sonner
      // The start side, away from the New note button.
      position={dir === 'rtl' ? 'bottom-right' : 'bottom-left'}
      dir={dir}
      // Phones: sit above the New note button rather than on top of it.
      mobileOffset={{ bottom: 'calc(6rem + env(safe-area-inset-bottom))' }}
      toastOptions={{
        classNames: {
          toast: '!bg-foreground !text-background !border-0 !rounded-lg !font-sans',
          actionButton: '!bg-transparent !text-inverse-accent !font-semibold',
        },
      }}
      {...props}
    />
  )
}
