import type { ReactNode } from 'react'
import { Bell, Check, Coffee, Download, FileInput, FileUp, FolderUp, HardDriveDownload, Info, Keyboard, Languages, LogOut, Palette, Plug, RefreshCw, StickyNote } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { LANGS, useI18n } from '@/i18n'
import { DONATE_URL } from '@/lib/updates'
import { BACKGROUNDS, type BackgroundId } from '@/lib/background'

interface Props {
  email: string | null | undefined
  /** The sync state in words: on a phone the indicator only has room for its icon. */
  syncLabel: string
  updateAvailable: boolean
  /** Shown only where the app can be installed (or needs the iOS how-to). */
  onInstall?: () => void
  onSync: () => void
  onImportFolder: () => void
  onImportFiles: () => void
  onImportKeep: () => void
  onImportOther: () => void
  onBackup: () => void
  /** Reminder notifications on this device. */
  onReminders: () => void
  background: BackgroundId
  onBackground: (id: BackgroundId) => void
  onIntegrations: () => void
  onShortcuts: () => void
  onAbout: () => void
  onSignOut: () => void
}

/** Everything that is about the account rather than a note. */
export function AccountMenu(p: Props): ReactNode {
  const { t, lang, setLang } = useI18n()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={p.updateAvailable ? `${t('nb.account')} · ${t('nb.updateReady')}` : t('nb.account')} className="relative rounded-full">
          <span className="grid size-8 place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{p.email?.[0]?.toUpperCase()}</span>
          {p.updateAvailable && <span aria-hidden className="absolute top-0.5 end-0.5 size-2.5 rounded-full bg-link ring-2 ring-background" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="truncate">{p.email}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={p.onSync} className="text-xs text-muted-foreground">
          <RefreshCw /> <span className="truncate">{p.syncLabel}</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={p.onImportFolder}>
          <FolderUp /> {t('nb.importFolder')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={p.onImportFiles}>
          <FileUp /> {t('nb.importFiles')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={p.onImportKeep}>
          <StickyNote /> {t('nb.importKeep')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={p.onImportOther}>
          <FileInput /> {t('nb.importOther')}
        </DropdownMenuItem>
        {p.onInstall && (
          <DropdownMenuItem onSelect={p.onInstall}>
            <Download /> {t('nb.install')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={p.onBackup}>
          <HardDriveDownload /> {t('nb.backup')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={p.onReminders}>
          <Bell /> {t('push.menu')}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Palette /> <span className="flex-1">{t('nb.background')}</span>
            <span className="text-xs text-muted-foreground">{t(`bg.${p.background}`)}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {BACKGROUNDS.map((b) => (
              <DropdownMenuItem key={b.id} onSelect={() => p.onBackground(b.id)}>
                <span className="grid size-4 place-items-center">{p.background === b.id && <Check />}</span>
                <span className="size-4 rounded-full border border-border" style={{ background: `linear-gradient(135deg, ${b.light} 50%, ${b.dark} 50%)` }} />
                {t(`bg.${b.id}`)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="flex items-center gap-2">
          <Languages className="size-3.5" /> {t('nb.language')}
        </DropdownMenuLabel>
        {LANGS.map((l) => (
          <DropdownMenuItem key={l.code} onSelect={() => setLang(l.code)} lang={l.code}>
            <span className="grid size-4 place-items-center">{lang === l.code && <Check />}</span>
            {l.name}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={p.onIntegrations}>
          <Plug /> {t('nb.integrations')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={p.onShortcuts} className="max-md:hidden">
          <Keyboard /> {t('nb.shortcuts')}
          <kbd className="ms-auto font-mono text-xs text-muted-foreground">?</kbd>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={p.onAbout}>
          <Info /> {t('nb.about')}
          {p.updateAvailable && <span className="ms-auto rounded-full bg-primary/15 px-1.5 py-0.5 text-[11px] font-medium text-link">{t('nb.updateReady')}</span>}
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={DONATE_URL} target="_blank" rel="noopener noreferrer">
            <Coffee /> {t('nb.support')}
          </a>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={p.onSignOut}>
          <LogOut /> {t('nb.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
