import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipProvider } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { useSession } from '@/lib/session'
import { copyNote, emptyNote, isEmptyNote, useNotes, type Note } from '@/lib/notes'
import { themeTransition } from '@/lib/motion'
import { useI18n } from '@/i18n'
import { useTheme } from '@/hooks/useTheme'
import { useLayout } from '@/hooks/useLayout'
import { useInstallPrompt } from '@/lib/pwa'
import { useNavStack, type Nav } from '@/lib/navStack'
import { ALL_NOTES, inView, sameView, type View } from '@/lib/folders'
import { relatedNotes, useSemanticHits } from '@/lib/semanticSearch'
import { noteMatches, searchTerms } from '@/lib/search'
import { bulkLabelChanges, renameLabelChanges, resolveLabel, restoreLabelChanges, undoLabelChanges } from '@/lib/bulkLabels'
import { useReminderAlerts, withReminders } from '@/lib/reminders'
import { usePushSync } from '@/lib/push'
import { scanLibrary } from '@/lib/library'
import { indexNoteLinks } from '@/lib/noteLinks'
import { NoteGraph } from './NoteGraph'
import { NoteEditor } from './NoteEditor'
import { FolderList } from './FolderList'
import { NoteList } from './NoteList'
import { AccountMenu } from './AccountMenu'
import { IntegrationsDialog } from './IntegrationsDialog'
import { ReminderPushDialog } from './ReminderPushDialog'
import { RenameLabelDialog } from './RenameLabelDialog'
import { LibraryPane } from './LibraryPane'
import { ExportDialog } from './ExportDialog'
import { AttachmentsContext, clearAttachments, deleteAttachments, unusedAttachments, uploadAttachment } from '@/lib/attachments'
import { SaveIndicator, useSyncLabel } from './SaveIndicator'
import { AboutDialog, type AboutTab } from './AboutDialog'
import { ShortcutsDialog } from './ShortcutsDialog'
import { InstallHelpDialog } from './InstallHelpDialog'
import { takeNewReleases, useUpdates } from '@/lib/updates'
import { onLaunch, type LaunchAction } from '@/lib/launch'
import { ImportDropzone, type ImportHandle } from './ImportDropzone'

export function Notebook() {
  const { t, lang } = useI18n()
  const { email, signOut, attachments } = useSession()
  const attachmentsState = useMemo(() => ({ enabled: attachments }), [attachments])
  // Image object URLs live only while the notebook is open.
  useEffect(() => clearAttachments, [])
  const { canInstall, install, needsIosHelp } = useInstallPrompt()
  const [iosHelpOpen, setIosHelpOpen] = useState(false)
  const store = useNotes()
  const graph = useMemo(() => indexNoteLinks(store.notes), [store.notes])
  const [graphMode, setGraphMode] = useState<{ center: string | null } | null>(null)
  const { theme, setTheme, background, setBackground } = useTheme()
  const layout = useLayout()
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Note | null>(null)
  const [intOpen, setIntOpen] = useState(false)
  const [pushOpen, setPushOpen] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [aboutTab, setAboutTab] = useState<AboutTab>('updates')
  const [keysOpen, setKeysOpen] = useState(false)
  // The list follows the search box after a short pause, so it doesn't re-sort on every keystroke.
  const [appliedQuery, setAppliedQuery] = useState('')
  const updates = useUpdates()
  const searchRef = useRef<HTMLInputElement>(null)
  /** The note being edited, as last typed: the editor's own copy, which the store may not have (an empty new note). */
  const draftRef = useRef<Note | null>(null)
  /** A new note that is not in the store yet, waiting for the navigation that opens it. */
  const pendingRef = useRef<Note | null>(null)
  /** Notes deleted forever while open, so closing them does not save them again. */
  const goneRef = useRef(new Set<string>())

  useEffect(() => {
    if (query === appliedQuery) return
    const timer = window.setTimeout(() => setAppliedQuery(query), query ? 160 : 0)
    return () => window.clearTimeout(timer)
  }, [query, appliedQuery])

  const openAbout = useCallback((tab: AboutTab) => {
    setAboutTab(tab)
    setAboutOpen(true)
  }, [])

  // After a new version is deployed, offer the release notes once.
  useEffect(() => {
    const fresh = takeNewReleases()
    if (!fresh.length) return
    toast(t('new.toast', { v: fresh[0].version }), {
      duration: 10000,
      action: { label: t('new.action'), onClick: () => openAbout('changelog') },
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Tell the owner about a new release once per version; the menu keeps a badge after that.
  const latest = updates.state.status === 'done' ? updates.state.info.latest : null
  useEffect(() => {
    if (!updates.updateAvailable || !latest) return
    const key = 'noteflare:notifiedUpdate'
    try {
      if (localStorage.getItem(key) === latest.version) return
      localStorage.setItem(key, latest.version)
    } catch {
      return
    }
    toast(t('up.toast', { v: latest.version }), { action: { label: t('up.toastAction'), onClick: () => openAbout('updates') } })
  }, [updates.updateAvailable, latest, openAbout, t])
  const importer = useRef<ImportHandle>(null)

  const labels = useMemo(
    () => [...new Set(store.notes.filter((n) => !n.trashedAt).flatMap((n) => n.labels))].sort((a, b) => a.localeCompare(b)),
    [store.notes],
  )

  const library = useMemo(() => scanLibrary(store.notes), [store.notes])
  const showLibrary = attachments || library.images.length + library.files.length > 0

  const counts = useMemo(() => {
    const live = store.notes.filter((n) => !n.trashedAt)
    const perLabel = new Map<string, number>()
    for (const n of live) for (const l of n.labels) perLabel.set(l, (perLabel.get(l) ?? 0) + 1)
    return {
      notes: live.filter((n) => !n.archived).length,
      archive: live.filter((n) => n.archived).length,
      trash: store.notes.length - live.length,
      reminders: withReminders(store.notes).length,
      images: library.images.length,
      labels: perLabel,
    }
  }, [store.notes, library])

  const { update, upsert, flush, discard, destroy, importMany, status } = store

  /** Done with a note: drop it if it never got any text, otherwise push what is waiting. */
  const finishNote = (id: string) => {
    if (goneRef.current.delete(id)) return
    const n = draftRef.current?.id === id ? draftRef.current : store.byId.get(id)
    if (!n) return
    if (isEmptyNote(n) && n.version === 0) return discard(n.id)
    if (n.trashedAt && !n.archived)
      toast(t('nb.movedToTrash'), { action: { label: t('common.undo'), onClick: () => update(n.id, { trashedAt: null }, { immediate: true }) } })
    flush(n.id)
  }

  /** Runs for every navigation, including the browser's back button: closes the note being left and opens the one being entered. */
  const resolveNav = (prev: Nav<View>, next: Nav<View>): Nav<View> => {
    if (prev.noteId === next.noteId) return next
    if (prev.noteId) finishNote(prev.noteId)
    if (!next.noteId) {
      setEditing(null)
      return next
    }
    const note = pendingRef.current?.id === next.noteId ? pendingRef.current : store.byId.get(next.noteId)
    pendingRef.current = null
    if (!note) {
      setEditing(null)
      return { ...next, noteId: null }
    }
    draftRef.current = note
    setEditing(note)
    return next
  }
  const { nav, go, back } = useNavStack<View>(resolveNav)
  const view = nav.folder ?? ALL_NOTES

  const folderName = (v: View) =>
    v.kind === 'notes' ? t('fold.all') : v.kind === 'label' ? v.label : v.kind === 'archive' ? t('nb.archive') : v.kind === 'reminders' ? t('rem.view') : v.kind === 'images' ? t('nb.images') : t('nb.trash')

  const selectFolder = (v: View) => {
    setQuery('')
    go({ folder: v, noteId: null }, nav.folder ? 'replace' : 'push')
  }
  const openNote = (n: Note) => {
    pendingRef.current = n
    go({ folder: nav.folder, noteId: n.id }, nav.noteId ? 'replace' : 'push')
  }
  const open = (id: string) => {
    const n = store.byId.get(id)
    if (n) openNote(n)
  }
  useReminderAlerts(store.notes, open)
  usePushSync(store.notes, lang)
  /** Close the open note and return to the list. */
  const leaveNote = () => nav.noteId && back()
  /** From the list, one step back to the folders; with a note open beside it, the note closes too. */
  const toFolders = () => (nav.noteId ? go({ folder: null, noteId: null }, 'replace') : back())

  const newNote = () => {
    const n = emptyNote()
    if (view.kind === 'label') n.labels = [view.label]
    if (view.kind === 'archive') n.archived = true
    openNote(n)
  }

  // Matching ignores case and accents, and is local, so it is instant and works offline.
  const visible = useMemo(() => {
    const terms = searchTerms(appliedQuery)
    const notes = store.notes.filter((n) => inView(view, n) && noteMatches(n, terms))
    return view.kind === 'reminders' ? notes.sort((a, b) => a.reminder! - b.reminder!) : notes
  }, [store.notes, view, appliedQuery])

  /** A search that finds nothing here: how many notes match in the other places. */
  const elsewhere = useMemo(() => {
    const terms = searchTerms(appliedQuery)
    if (!terms.length || visible.length || view.kind === 'images') return []
    return PLACES.filter((place) => !sameView(place, view))
      .map((place) => ({ view: place, n: store.notes.filter((n) => inView(place, n) && noteMatches(n, terms)).length }))
      .filter((place) => place.n > 0)
  }, [store.notes, view, appliedQuery, visible.length])

  // Notes whose meaning matches the search, listed after the ones whose text does. Local matching stays instant and works offline.
  const semantic = useSemanticHits(appliedQuery)
  const related = useMemo(
    () => relatedNotes(semantic.hits, visible, store.byId, (n) => inView(view, n)),
    [semantic.hits, visible, store.byId, view],
  )

  // Shortcuts: "/" to search, "c" for a new note, "?" for the list of shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if ((editing && layout === 'narrow') || el.closest('input, textarea, [contenteditable], [role=dialog], [role=menu]')) return
      if (e.key === '/') (e.preventDefault(), searchRef.current?.focus())
      if (e.key === 'c' && !e.metaKey && !e.ctrlKey) (e.preventDefault(), newNote())
      if (e.key === '?') (e.preventDefault(), setKeysOpen(true))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const saveState = !status.online || status.authExpired || status.serverError ? 'local' : status.syncing || status.pending ? 'saving' : 'idle'

  // Launches from outside the app: the "New note" shortcut, something shared to NoteFlare,
  // or .md files opened with the installed app. They wait until the notes have loaded.
  const launchRef = useRef<(a: LaunchAction) => void>(() => {})
  launchRef.current = (a) => {
    if (a.kind === 'new') return newNote()
    if (a.kind === 'files') return importer.current?.importFiles(a.files)
    if (a.kind === 'note') return open(a.id)
    const n = { ...emptyNote(), title: a.title, body: a.text }
    upsert(n) // saved straight away, so nothing shared is lost if the app closes
    openNote(n)
  }
  useEffect(() => {
    if (store.loading) return
    return onLaunch((a) => launchRef.current(a))
  }, [store.loading])

  const handleSignOut = async () => {
    flush()
    if (status.pending && !window.confirm(t('nb.signOutUnsynced', { n: status.pending }))) return
    await signOut()
  }

  const syncLabel = useSyncLabel(status)
  /** Push what is waiting and ask the server for changes from other devices. */
  const syncNow = () => {
    flush()
    void store.sync({ reconcile: true })
  }

  // Navigating home re-runs the Cloudflare Access login; queued changes wait safely in the device cache.
  const signInAgain = () => {
    flush()
    location.assign('/')
  }

  const deleteForever = (id: string) => {
    // Images and files that only this note used go with it, thumbnails included.
    const unused = unusedAttachments(
      [store.byId.get(id)?.body ?? ''],
      store.notes.filter((n) => n.id !== id).map((n) => n.body),
    )
    if (nav.noteId === id) goneRef.current.add(id)
    void destroy(id).then(() => {
      toast(t('nb.deletedForever'))
      deleteAttachments(unused)
    })
    if (nav.noteId === id) leaveNote()
  }

  const duplicate = (note: Note) => {
    upsert(copyNote(note), { immediate: true })
    toast(t('nb.copied'))
  }

  /** Rename a label on every note (trashed ones too). An existing target merges. One toast undoes it. */
  const renameLabel = (from: string, typed: string) => {
    const to = resolveLabel(typed, labels, from)
    const merged = labels.includes(to)
    const changes = renameLabelChanges(store.notes, from, to)
    if (!changes.length) return
    for (const c of changes) update(c.id, { labels: c.labels }, { immediate: true })
    if (view.kind === 'label' && view.label === from) go({ folder: { kind: 'label', label: to }, noteId: nav.noteId }, 'replace')
    toast(merged ? t('labels.merged', { from, to }) : t('labels.renamed', { l: to }), {
      action: {
        label: t('common.undo'),
        onClick: () => {
          restoreLabelChanges(changes, (id) => store.byId.get(id)).forEach((c) => update(c.id, { labels: c.labels }, { immediate: true }))
          if (!merged) go({ folder: { kind: 'label', label: from }, noteId: nav.noteId }, 'replace')
        },
      },
    })
  }

  /** Take a label off every note (the notes stay), after asking. One toast undoes it. */
  const deleteLabel = (label: string) => {
    const changes = bulkLabelChanges(store.notes, label, false)
    if (!changes.length) return
    if (!window.confirm(changes.length === 1 ? t('labels.deleteConfirmOne', { l: label }) : t('labels.deleteConfirm', { l: label, n: changes.length }))) return
    for (const c of changes) update(c.id, { labels: c.labels }, { immediate: true })
    if (view.kind === 'label' && view.label === label) go({ folder: ALL_NOTES, noteId: nav.noteId }, 'replace')
    toast(t('labels.deleted', { l: label }), {
      action: {
        label: t('common.undo'),
        onClick: () => undoLabelChanges(changes, (id) => store.byId.get(id), label, false).forEach((c) => update(c.id, { labels: c.labels }, { immediate: true })),
      },
    })
  }

  /** Delete everything in the trash forever, after asking. Images only those notes used go too. */
  const emptyTrash = async () => {
    const trashed = store.notes.filter((n) => n.trashedAt)
    if (!trashed.length) return
    if (!window.confirm(trashed.length === 1 ? t('nb.emptyTrashConfirmOne') : t('nb.emptyTrashConfirm', { n: trashed.length }))) return
    const gone = new Set(trashed.map((n) => n.id))
    const unused = unusedAttachments(
      trashed.map((n) => n.body),
      store.notes.filter((n) => !gone.has(n.id)).map((n) => n.body),
    )
    if (nav.noteId && gone.has(nav.noteId)) {
      goneRef.current.add(nav.noteId)
      leaveNote()
    }
    for (const n of trashed) await destroy(n.id)
    deleteAttachments(unused)
    toast(t('nb.trashEmptied'))
  }

  // What each layout shows: phones one screen at a time, then the list beside the note, then folders too.
  const showFolders = layout === 'wide' || (!nav.folder && (layout === 'medium' || !nav.noteId))
  const showList = layout === 'wide' || (!!nav.folder && (layout === 'medium' || !nav.noteId))
  const showEditor = layout !== 'narrow' || !!nav.noteId
  const sidebar = layout === 'wide'
  /** Phones slide a screen in from the right going deeper, from the left coming back. The keys on the screens re-run it. */
  const screen = nav.noteId ? 'note' : nav.folder ? 'list' : 'folders'
  const level = { folders: 0, list: 1, note: 2 }[screen]
  const [shown, setShown] = useState<{ level: number; dir?: string }>({ level })
  if (level !== shown.level) setShown({ level, dir: level > shown.level ? 'screen-in' : 'screen-back' })
  const slide = layout === 'narrow' ? shown.dir : undefined

  const themeButton = (
    <Tooltip label={theme === 'dark' ? t('nb.lightTheme') : t('nb.darkTheme')}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('nb.toggleTheme')}
        onClick={(e) => themeTransition(e.currentTarget, () => setTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark'))}
      >
        <Sun className="hidden dark:block" />
        <Moon className="dark:hidden" />
      </Button>
    </Tooltip>
  )

  return (
    <AttachmentsContext.Provider value={attachmentsState}>
      <TooltipProvider delayDuration={400}>
        <div className="fixed inset-x-0 top-[var(--vvt,0px)] flex h-[var(--vvh,100dvh)] overflow-hidden bg-background pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
          {showFolders && (
            <div key={layout === 'narrow' ? screen : 'folders'} className={cn('min-w-0', layout === 'narrow' ? 'w-full' : layout === 'wide' ? 'w-72 shrink-0 border-r' : 'w-80 shrink-0 border-r', slide)}>
              <FolderList
                labels={labels}
                counts={counts}
                showLibrary={showLibrary}
                selected={nav.folder ?? (layout === 'wide' ? ALL_NOTES : null)}
                sidebar={sidebar}
                onSelect={selectFolder}
                onGraph={() => setGraphMode({ center: null })}
                actions={
                  <>
                    <SaveIndicator status={status} onSignIn={signInAgain} onSync={syncNow} />
                    {themeButton}
                    <AccountMenu
                      email={email}
                      syncLabel={syncLabel}
                      updateAvailable={updates.updateAvailable}
                      onInstall={canInstall || needsIosHelp ? () => (canInstall ? void install() : setIosHelpOpen(true)) : undefined}
                      onSync={syncNow}
                      onImportFolder={() => importer.current?.pickFolder()}
                      onImportFiles={() => importer.current?.pickFiles()}
                      onImportKeep={() => {
                        toast(t('imp.keepHint'))
                        importer.current?.pickFolder()
                      }}
                      onImportOther={() => {
                        toast(t('imp.otherHint'))
                        importer.current?.pickFiles()
                      }}
                      onBackup={() => (flush(), setExportOpen(true))}
                      onReminders={() => setPushOpen(true)}
                      background={background}
                      onBackground={setBackground}
                      onIntegrations={() => setIntOpen(true)}
                      onShortcuts={() => setKeysOpen(true)}
                      onAbout={() => openAbout('updates')}
                      onSignOut={() => void handleSignOut()}
                    />
                  </>
                }
              />
            </div>
          )}

          {showList && (
            <div key={layout === 'narrow' ? screen : 'list'} className={cn('min-w-0', layout === 'narrow' ? 'w-full' : layout === 'wide' ? 'w-[22rem] shrink-0 border-r' : 'w-80 shrink-0 border-r', slide)}>
              {view.kind === 'images' ? (
                <LibraryPane
                  library={library}
                  query={query}
                  onQuery={setQuery}
                  back={layout === 'wide' ? undefined : { label: t('fold.title'), onBack: toFolders }}
                  onOpenNote={open}
                />
              ) : (
              <NoteList
                view={view}
                title={folderName(view)}
                notes={visible}
                related={related}
                searching={semantic.pending}
                loading={store.loading}
                query={query}
                onQuery={setQuery}
                searchRef={searchRef}
                selectedId={editing?.id ?? null}
                showFolder={view.kind === 'notes'}
                back={layout === 'wide' ? undefined : { label: t('fold.title'), onBack: toFolders }}
                onOpen={open}
                onNew={newNote}
                onEmptyTrash={() => void emptyTrash()}
                elsewhere={elsewhere}
                onGo={(v) => selectFolder(v)}
                onRenameLabel={setRenaming}
                onDeleteLabel={deleteLabel}
              />
              )}
            </div>
          )}

          {showEditor && (
            <main key={layout === 'narrow' ? screen : 'editor'} className={cn('min-w-0 flex-1', slide)}>
              {editing ? (
                <NoteEditor
                  key={editing.id}
                  note={editing}
                  allLabels={labels}
                  noteLinks={graph.live}
                  backlinks={graph.incoming.get(editing.id)}
                  onFollow={(_, id) => {
                    const target = graph.live.get(id)
                    if (target && target.id !== editing.id) openNote(target)
                  }}
                  onGraph={(draft) => {
                    leaveNote()
                    setGraphMode({ center: draft.id })
                  }}
                  saveState={saveState}
                  onSave={(n) => upsert(n)}
                  onDraft={(n) => (draftRef.current = n)}
                  onClose={leaveNote}
                  onNew={newNote}
                  onDuplicate={duplicate}
                  back={layout === 'narrow' ? { label: nav.folder ? folderName(nav.folder) : t('fold.title'), onBack: back } : undefined}
                  onDeleteForever={deleteForever}
                />
              ) : (
                <div className="grid h-full place-items-center bg-surface text-muted-foreground">{t('nb.noSelection')}</div>
              )}
            </main>
          )}
        </div>

        <ImportDropzone
          ref={importer}
          enabled={!editing && !intOpen && !pushOpen && !renaming && !exportOpen && !aboutOpen && !keysOpen}
          onImport={importMany}
          images={{ enabled: attachments, upload: (file) => uploadAttachment(file) }}
          onDone={() => {
            setQuery('')
            go({ folder: ALL_NOTES, noteId: null }, nav.folder ? 'replace' : 'push')
          }}
        />

        <NoteGraph
          graph={graph}
          mode={graphMode}
          onMode={setGraphMode}
          onOpenNote={(id) => {
            const note = graph.live.get(id)
            if (!note) return
            setGraphMode(null)
            openNote(note)
          }}
        />
        <IntegrationsDialog open={intOpen} onOpenChange={setIntOpen} />
        <ReminderPushDialog open={pushOpen} onOpenChange={setPushOpen} notes={store.notes} />
        <RenameLabelDialog label={renaming} labels={labels} onClose={() => setRenaming(null)} onRename={renameLabel} />
        <ExportDialog open={exportOpen} onOpenChange={setExportOpen} notes={store.notes} />
        <AboutDialog
          open={aboutOpen}
          onOpenChange={setAboutOpen}
          tab={aboutTab}
          onTabChange={setAboutTab}
          updates={updates.state}
          onCheck={() => void updates.check(true)}
        />
        <ShortcutsDialog open={keysOpen} onOpenChange={setKeysOpen} />
        <InstallHelpDialog open={iosHelpOpen} onOpenChange={setIosHelpOpen} />
      </TooltipProvider>
    </AttachmentsContext.Provider>
  )
}

/** Where a search that finds nothing in a folder can look next. */
const PLACES: View[] = [ALL_NOTES, { kind: 'archive' }, { kind: 'trash' }]
