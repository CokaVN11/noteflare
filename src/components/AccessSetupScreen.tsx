import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { ExternalLink, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, ApiError, type SetupInfo } from '@/lib/api'
import { useI18n } from '@/i18n'
import type { MessageKey } from '@/i18n/en'

function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="relative grid min-h-dvh place-items-center px-4 py-10">
      <div className="relative w-full max-w-md animate-in fade-in-0 slide-in-from-bottom-2 duration-500">
        <div className="mb-8 flex items-center gap-2.5">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="size-8" />
          <span className="text-lg font-semibold tracking-tight">NoteFlare</span>
        </div>
        {children}
      </div>
    </main>
  )
}

function Field({ label, hint, ...props }: { label: string; hint?: string } & React.ComponentProps<typeof Input>) {
  const id = useId()
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input id={id} aria-describedby={hint ? `${id}-hint` : undefined} className="h-12 bg-surface text-base" {...props} />
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  )
}

function Heading({ children }: { children: ReactNode }) {
  return <h1 className="text-[1.75rem] font-semibold leading-tight tracking-tight">{children}</h1>
}

function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  )
}

/** A new deployment without a Cloudflare login yet: create it from here with an API token. */
export function AccessSetupScreen() {
  const { t } = useI18n()
  const [info, setInfo] = useState<SetupInfo | null>(null)
  const [token, setToken] = useState('')
  const [emails, setEmails] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    api
      .setupInfo()
      .then((i) => {
        setInfo(i)
        setEmails(i.emails ?? '')
      })
      .catch(() => setError(t('access.failed')))
  }, [t])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.setup(token, emails)
      setToken('')
      setDone(true)
    } catch (err) {
      const body = err instanceof ApiError ? (err.body as { error?: string; detail?: string } | null) : null
      const known = ['bad_request', 'invalid_token', 'not_owner', 'zero_trust', 'cloudflare', 'no_database', 'already_set_up']
      const message = body?.error && known.includes(body.error) ? t(`access.err.${body.error}` as MessageKey) : t('access.failed')
      setError(body?.detail ? `${message} (${body.detail})` : message)
    } finally {
      setBusy(false)
    }
  }

  if (done)
    return (
      <Frame>
        <ShieldCheck className="mb-4 size-10 text-flare" aria-hidden />
        <Heading>{t('access.doneTitle')}</Heading>
        <p className="mt-3 text-muted-foreground">{t('access.doneBody')}</p>
        <Button size="lg" className="mt-8 w-full" onClick={() => location.reload()}>
          {t('access.signIn')}
        </Button>
      </Frame>
    )

  return (
    <Frame>
      <Heading>{t('access.title')}</Heading>
      <p className="mt-3 text-muted-foreground">{t('access.body')}</p>
      <form onSubmit={submit} className="mt-8 grid gap-5">
        <div className="grid gap-2">
          <p className="text-sm font-medium">{t('access.step1')}</p>
          <Button asChild variant="outline" size="lg" disabled={!info?.tokenUrl}>
            <a href={info?.tokenUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink /> {t('access.createToken')}
            </a>
          </Button>
          <p className="text-sm text-muted-foreground">{t('access.step1Hint')}</p>
        </div>
        <Field
          label={t('access.step2')}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={t('access.token')}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          required
        />
        <Field
          label={t('access.emails')}
          type="text"
          inputMode="email"
          autoComplete="email"
          hint={t('access.emailsHint')}
          value={emails}
          onChange={(e) => setEmails(e.target.value)}
          required
        />
        {error && <ErrorText>{error}</ErrorText>}
        <Button size="lg" type="submit" disabled={busy || !info?.needed}>
          <ShieldCheck />
          {busy ? t('access.working') : t('access.submit')}
        </Button>
      </form>
      <p className="mt-6 text-sm text-muted-foreground">
        <a className="text-link underline" href={t('gate.accessGuideUrl')} target="_blank" rel="noopener">
          {t('access.manual')}
        </a>
      </p>
    </Frame>
  )
}
