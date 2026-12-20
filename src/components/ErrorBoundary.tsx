import { Component, type ReactNode } from 'react'
import { t } from '../i18n'

interface Props {
  children: ReactNode
}

/**
 * Catches a crash while rendering and shows a way out instead of a blank page.
 * It stands outside every provider and uses nothing but plain markup, so it
 * still works when the rest of the app doesn't. The error stays in the
 * browser's console: nothing is sent anywhere.
 */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main role="alert" className="grid min-h-dvh place-items-center px-6 text-center">
        <div className="max-w-md">
          <h1 className="text-lg font-semibold text-foreground">{t('crash.title')}</h1>
          <p className="mt-2 text-muted-foreground">{t('crash.body')}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 h-10 rounded-full bg-foreground px-5 text-sm font-medium text-background outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {t('crash.reload')}
          </button>
        </div>
      </main>
    )
  }
}
