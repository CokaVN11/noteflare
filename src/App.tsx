import type { ReactNode } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { SessionProvider, useSession } from '@/lib/session'
import { I18nProvider, useI18n } from '@/i18n'
import { AccessSetupScreen } from '@/components/AccessSetupScreen'
import { Notebook } from '@/components/Notebook'

function Gate() {
  const { t } = useI18n()
  const { status } = useSession()

  if (status === 'loading') return <Centered>{t('common.loading')}</Centered>
  if (status === 'unauthorized')
    return (
      <Centered>
        {t('gate.sessionExpired')}{' '}
        <a className="text-link underline" href="/">
          {t('gate.signInAgain')}
        </a>
      </Centered>
    )
  if (status === 'access-setup') return <AccessSetupScreen />
  if (status === 'access-missing')
    return (
      <Centered>
        {t('gate.accessMissing')}{' '}
        <a className="text-link underline" href={t('gate.accessGuideUrl')} target="_blank" rel="noopener">
          {t('gate.accessGuide')}
        </a>
      </Centered>
    )
  if (status === 'error') return <Centered>{t('gate.serverError')}</Centered>
  if (status === 'offline-empty') return <Centered>{t('gate.offlineEmpty')}</Centered>
  return <Notebook />
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center px-6 text-center text-muted-foreground">
      <p className="max-w-md">{children}</p>
    </main>
  )
}

export default function App() {
  return (
    <I18nProvider>
      <SessionProvider>
        <Gate />
      </SessionProvider>
      <Toaster />
    </I18nProvider>
  )
}
