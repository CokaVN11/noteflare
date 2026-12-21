import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Link2, ListChecks, Paperclip, SquareCode, SquarePen } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Segmented } from '@/components/ui/segmented'
import { Tooltip } from '@/components/ui/tooltip'
import { continueList, inCodeBlock, indentLines, toggleChecklist, toggleCodeBlock, type Edit } from '@/lib/editing'
import { fencePasted, planPaste } from '@/lib/paste'
import { isEmptyNote, toggleTask, type Note, type NotePatch } from '@/lib/notes'
import { contentChanged } from '@/lib/noteModel'
import { noteDates } from '../../shared/types'
import { dateLocale, useI18n } from '@/i18n'
import { noteLinkText } from '@/lib/noteLinks'
import { NoteMarkdown } from './NoteMarkdown'
import { NoteMenu, PinButton } from './NoteActions'
import { LabelMenu } from './LabelMenu'
import { ReminderMenu } from './ReminderMenu'
import { ImagePlaceholder } from './ImagePlaceholder'
import { BackButton, TopBar } from './TopBar'
import { AttachmentError, uploadAttachment, useAttachments } from '@/lib/attachments'

interface Props {
  note: Note | null
  allLabels: string[]
  noteLinks: ReadonlyMap<string, Note>
  backlinks?: ReadonlyMap<string, string>
  onFollow: (draft: Note, id: string) => void
  onGraph: (draft: Note) => void
  /** 'saving' while a change is being pushed; 'local' when offline and saved only on this device. */
  saveState: 'saving' | 'local' | 'idle'
  onSave: (note: Note) => void
  /** Every edit, including the ones onSave skips (a new note that is still empty), so the owner closes the latest copy. */
  onDraft: (note: Note) => void
  /** This note is done: it was trashed, archived or restored, or Ctrl+Enter was pressed. */
  onClose: () => void
  onNew: () => void
  /** Set where the editor fills the screen: the way back to the list. */
  back?: { label: string; onBack: () => void }
  onDeleteForever: (id: string) => void
  onDuplicate: (note: Note) => void
}

/** Existing notes with text open in reading mode; new and empty ones open for typing. */
const opensInPreview = (note: Note | null) => !!note?.body && note.version > 0

export function NoteEditor({ note, allLabels, noteLinks, backlinks, onFollow, onGraph, saveState, onSave, onDraft, onClose, onNew, back, onDeleteForever, onDuplicate }: Props) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<Note | null>(note)
  const [preview, setPreview] = useState(() => opensInPreview(note))
  // Take the opened note during render, not in an effect, so the first paint already shows it.
  const [linkSearch, setLinkSearch] = useState<{ from: number; to: number; query: string } | null>(null)
  const [draftId, setDraftId] = useState(note?.id)
  if (note?.id !== draftId) {
    setDraftId(note?.id)
    setDraft(note)
    setLinkSearch(null)
    setPreview(opensInPreview(note))
  }
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const attachments = useAttachments()
  const [uploads, setUploads] = useState<{ key: string; name: string; preview?: string; progress: number; controller: AbortController }[]>([])
  const running = useRef(new Set<AbortController>())
  // Closing the note (or switching to another) cancels what is still uploading.
  useEffect(
    () => () => {
      for (const c of running.current) c.abort()
    },
    [draftId],
  )
  // The newest draft, for work that finishes after an await (uploads).
  const draftRef = useRef<Note | null>(note)
  draftRef.current = draft

  const focusBody = (atEnd = true) =>
    requestAnimationFrame(() => {
      const el = bodyRef.current
      if (!el) return
      el.focus()
      if (atEnd) el.setSelectionRange(el.value.length, el.value.length)
    })

  const edit = (mode: 'edit' | 'preview') => {
    setLinkSearch(null)
    setPreview(mode === 'preview')
    if (mode === 'edit') focusBody()
  }

  /** A toolbar button that edits the body; from the preview it switches to editing and works on a new last line. */
  const toolbarEdit = (edit: (value: string, start: number, end: number) => Edit) => {
    const el = bodyRef.current
    if (preview || !el) {
      setPreview(false)
      requestAnimationFrame(() => {
        const t = bodyRef.current
        if (!t) return
        t.focus()
        t.setSelectionRange(t.value.length, t.value.length)
        // Start a new checklist item or code block below existing text rather than converting the last line.
        const v = t.value
        if (v && !v.endsWith('\n')) applyTo(t, { from: v.length, to: v.length, text: '\n', selStart: v.length + 1, selEnd: v.length + 1 })
        applyTo(t, edit(t.value, t.selectionStart, t.selectionEnd))
      })
      return
    }
    applyTo(el, edit(el.value, el.selectionStart, el.selectionEnd))
  }
  const checklist = () => toolbarEdit(toggleChecklist)
  const codeBlock = () => toolbarEdit(toggleCodeBlock)

  const onBodyKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget
    if (e.nativeEvent.isComposing) return
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key === 'Enter') {
      e.preventDefault()
      if (draft) onClose()
      return
    }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'l') {
      e.preventDefault()
      return applyTo(el, toggleChecklist(el.value, el.selectionStart, el.selectionEnd))
    }
    if (e.key === 'Enter' && !e.shiftKey && !mod && !e.altKey) {
      const ed = continueList(el.value, el.selectionStart, el.selectionEnd)
      if (ed) (e.preventDefault(), applyTo(el, ed))
      return
    }
    if (e.key === 'Tab' && !mod && !e.altKey) {
      // Indent only inside lists or multi-line selections, so Tab still moves focus elsewhere.
      const { value, selectionStart: a, selectionEnd: b } = el
      const multi = value.slice(a, b).includes('\n')
      const ls = value.lastIndexOf('\n', a - 1) + 1
      const inList = /^\s*([-*+]|\d+[.)])\s/.test(value.slice(ls))
      if (multi || inList) (e.preventDefault(), applyTo(el, indentLines(value, a, b, e.shiftKey)))
    }
  }

  if (!draft) return null
  const isNew = draft.version === 0

  const change = (patch: NotePatch, closeAfter = false) => {
    const prev = draftRef.current ?? draft
    const next = { ...prev, ...patch, updatedAt: Date.now() }
    // An edit makes the imported modification date stale.
    if (contentChanged(prev, next)) delete next.importedUpdatedAt
    draftRef.current = next
    setDraft(next)
    onDraft(next)
    if (!isNew || !isEmptyNote(next)) onSave(next)
    if (closeAfter) onClose()
  }

  const linkOptions = linkSearch ? [...noteLinks.values()]
    .filter((note) => note.id !== draft.id && (note.title || t('card.untitled')).toLowerCase().includes(linkSearch.query.toLowerCase()))
    .slice(0, 8) : []

  const insertLink = (target: Note) => {
    const el = bodyRef.current
    if (!el || !linkSearch) return
    const { from, to } = linkSearch
    const text = noteLinkText(target.id, target.title || t('card.untitled'))
    applyTo(el, { from, to, text, selStart: from + text.length, selEnd: from + text.length })
    setLinkSearch(null)
  }

  const canAttach = !!attachments?.enabled && !draft.trashedAt

  /** Upload files, then put their Markdown at the cursor (or at the end, in reading mode). */
  const addFiles = async (files: File[]) => {
    if (!attachments || !files.length) return
    const entries = files.map((file) => ({
      file,
      key: crypto.randomUUID(),
      name: file.name,
      preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
      progress: 0,
      controller: new AbortController(),
    }))
    for (const e of entries) running.current.add(e.controller)
    setUploads((list) => [...list, ...entries.map(({ file: _file, ...tile }) => tile)])
    for (const { file, key, preview, controller } of entries) {
      try {
        if (controller.signal.aborted) continue
        const markdown = await uploadAttachment(file, {
          signal: controller.signal,
          onProgress: (progress) => setUploads((list) => list.map((u) => (u.key === key ? { ...u, progress } : u))),
        })
        const el = bodyRef.current
        if (el) {
          const at = el.selectionStart
          const before = at > 0 && el.value[at - 1] !== '\n' ? '\n' : ''
          const text = `${before}${markdown}\n`
          applyTo(el, { from: at, to: el.selectionEnd, text, selStart: at + text.length, selEnd: at + text.length })
        } else {
          const body = draftRef.current?.body ?? ''
          change({ body: body.trim() ? `${body.replace(/\s+$/, '')}\n\n${markdown}\n` : `${markdown}\n` })
        }
        toast.success(t('att.added'))
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') continue
        toast.error(err instanceof AttachmentError ? t('att.tooLarge') : t('att.failed'))
      } finally {
        running.current.delete(controller)
        setUploads((list) => list.filter((u) => u.key !== key))
        if (preview) URL.revokeObjectURL(preview)
      }
    }
  }

  const edited = new Date(noteDates(draft).updatedAt).toLocaleString(dateLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    day: 'numeric',
    month: 'short',
  })

  const status =
    saveState === 'local' ? t('ed.savedLocally') : saveState === 'saving' ? t('ed.saving') : isNew ? '' : t('ed.edited', { time: edited })

  return (
    <section
      aria-label={draft.title || t('ed.srTitle')}
      className="flex h-full min-h-0 flex-col bg-surface"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && linkSearch) {
          e.preventDefault()
          setLinkSearch(null)
        }
      }}
    >
      <TopBar>
        {back && <BackButton label={back.label} onBack={back.onBack} />}
        <div className="ms-auto flex items-center gap-0.5">
          <Segmented
            className="me-1 shrink-0"
            label={t('ed.mode')}
            value={preview ? 'preview' : 'edit'}
            onChange={edit}
            options={[
              { value: 'edit', label: t('ed.edit') },
              { value: 'preview', label: t('ed.preview') },
            ]}
          />
          <PinButton note={draft} onChange={(p) => change(p)} />
          <NoteMenu
            note={draft}
            onChange={(p) => change(p, 'trashedAt' in p || 'archived' in p)}
            onDeleteForever={() => onDeleteForever(draft.id)}
            onGraph={!draft.trashedAt && noteLinks.has(draft.id) ? () => onGraph(draft) : undefined}
            onDuplicate={() => onDuplicate(draft)}
          />
        </div>
      </TopBar>

      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onDragOver={(e) => {
          if (canAttach && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault()
        }}
        onDrop={(e) => {
          // A dropped folder has no type and no bytes to read.
          const files = Array.from(e.dataTransfer.files).filter((f) => f.type || f.size)
          if (!canAttach || !files.length) return
          e.preventDefault()
          void addFiles(files)
        }}
      >
        <div className="mx-auto max-w-2xl px-5 pb-6 sm:px-8">
          <p className="h-5 text-center text-xs text-muted-foreground" aria-live="polite">
            {status}
          </p>
          <input
            dir="auto"
            value={draft.title}
            onChange={(e) => change({ title: e.target.value })}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              e.preventDefault()
              if (e.metaKey || e.ctrlKey) onClose()
              else edit('edit')
            }}
            placeholder={t('ed.title')}
            maxLength={300}
            enterKeyHint="next"
            autoFocus={isNew}
            aria-label={t('ed.title')}
            className="mt-1 mb-2 w-full min-w-0 bg-transparent py-1 text-[1.625rem] leading-tight font-bold outline-none placeholder:text-muted-foreground/60"
          />

          {preview ? (
            <div
              key="preview"
              className="min-h-36 cursor-text animate-in fade-in-0 duration-200"
              onDoubleClick={() => edit('edit')}
              onClick={(e) => {
                // Phones have no double-click: a tap on the text (not a link or checkbox) starts editing.
                if (matchMedia('(pointer: coarse)').matches && !(e.target as HTMLElement).closest('a, input, button, label')) edit('edit')
              }}
              title={t('ed.doubleClick')}
            >
              {draft.body ? (
                <NoteMarkdown source={draft.body} noteTitle={(id) => noteLinks.get(id)?.title} openNote={(id) => onFollow(draft, id)} onToggleTask={(i) => change({ body: toggleTask(draft.body, i) })} />
              ) : (
                <p className="text-muted-foreground">{t('ed.noContent')}</p>
              )}
            </div>
          ) : (
            <textarea
              key="edit"
              dir="auto"
              ref={bodyRef}
              onKeyDown={(e) => {
                if (linkSearch && linkOptions[0] && e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  insertLink(linkOptions[0])
                  return
                }
                if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') setLinkSearch(null)
                onBodyKey(e)
              }}
              onPaste={(e) => {
                const cd = e.clipboardData
                const area = e.currentTarget
                const plan = planPaste({
                  files: Array.from(cd.files),
                  types: Array.from(cd.types),
                  text: cd.getData('text/plain'),
                  canAttach,
                  inCode: inCodeBlock(area.value, area.selectionStart, area.selectionEnd),
                })
                if (plan.kind === 'native') return
                e.preventDefault()
                if (plan.kind === 'code') {
                  // Two edits: the paste as it is, then the code block around it, so one undo gives the plain paste back.
                  const at = area.selectionStart
                  applyTo(area, { from: at, to: area.selectionEnd, text: plan.text, selStart: at + plan.text.length, selEnd: at + plan.text.length })
                  applyTo(area, fencePasted(area.value, at, plan.text))
                  return
                }
                if (plan.text) {
                  const at = area.selectionStart
                  applyTo(area, { from: at, to: area.selectionEnd, text: plan.text, selStart: at + plan.text.length, selEnd: at + plan.text.length })
                }
                void addFiles(plan.images)
              }}
              aria-keyshortcuts="Control+Enter Meta+Enter Control+Shift+L Meta+Shift+L"
              value={draft.body}
              onChange={(e) => {
                const { value, selectionStart: to } = e.currentTarget
                change({ body: value })
                const match = !draft.trashedAt && /\[\[([^\[\]\n]*)$/.exec(value.slice(0, to))
                setLinkSearch(match ? { from: match.index, to, query: match[1] } : null)
              }}
              onClick={() => setLinkSearch(null)}
              placeholder={t('ed.body')}
              spellCheck
              className="field-sizing-content min-h-36 w-full resize-none bg-transparent leading-relaxed outline-none placeholder:text-muted-foreground/60 animate-in fade-in-0 duration-200"
            />
          )}
          {!preview && linkSearch && (
            <div className="rounded-[10px] border border-border p-2">
              <p className="px-2 py-1 text-xs text-muted-foreground">{t('graph.linkNote')}</p>
              {linkOptions.length ? linkOptions.map((note) => (
                <Button key={note.id} variant="ghost" size="sm" className="flex w-full justify-start" onClick={() => insertLink(note)}>
                  <span className="truncate">{note.title || t('card.untitled')}</span>
                </Button>
              )) : <p className="px-2 py-1 text-sm">{t('graph.noMatches')}</p>}
            </div>
          )}
          {preview && !!backlinks?.size && (
            <section className="mt-4 border-t border-foreground/15 pt-3">
              <h3 className="mb-1 text-sm font-semibold">{t('graph.backlinks')}</h3>
              {[...backlinks].map(([id, excerpt]) => (
                <div key={id} className="mb-2">
                  <Button variant="ghost" size="sm" className="max-w-full" onClick={() => onFollow(draft, id)}>
                    <span className="truncate">{noteLinks.get(id)?.title || t('card.untitled')}</span>
                  </Button>
                  {excerpt && <p className="px-2 text-xs text-muted-foreground">{excerpt}</p>}
                </div>
              ))}
            </section>
          )}
          {draft.reminder && !draft.trashedAt && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              <ReminderMenu note={draft} onChange={change} variant="chip" />
            </div>
          )}
          {uploads.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2">
              {uploads.map((u) => (
                <ImagePlaceholder key={u.key} state="uploading" alt={u.name} preview={u.preview} progress={u.progress} onCancel={() => u.controller.abort()} />
              ))}
            </div>
          )}
          {draft.labels.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-1.5">
              {draft.labels.map((l) => (
                <li key={l} className="max-w-full">
                  <button
                    type="button"
                    className="block max-w-full truncate rounded-full bg-foreground/[0.07] px-2.5 py-1 text-xs"
                    title={t('ed.removeLabel', { l })}
                    aria-label={t('ed.removeLabel', { l })}
                    onClick={() => change({ labels: draft.labels.filter((x) => x !== l) })}
                  >
                    {l}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-0.5 border-t px-2 pt-1 pb-[calc(0.25rem+env(safe-area-inset-bottom))] [html[data-keyboard=open]_&]:pb-1">
        {!draft.trashedAt && (
          <>
            <Tooltip label={t('ed.checklist')}>
              <Button variant="ghost" size="icon" aria-label={t('ed.checklist')} aria-keyshortcuts="Control+Shift+L" onClick={checklist}>
                <ListChecks />
              </Button>
            </Tooltip>
            <LabelMenu value={draft.labels} allLabels={allLabels} onChange={(labels) => change({ labels })} />
            <ReminderMenu note={draft} onChange={change} variant="icon" />
            <Tooltip label={t('ed.codeBlock')}>
              <Button variant="ghost" size="icon" aria-label={t('ed.codeBlock')} onClick={codeBlock}>
                <SquareCode />
              </Button>
            </Tooltip>
            <Tooltip label={t('graph.linkNote')}>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('graph.linkNote')}
                onClick={() => {
                  const insert = (el: HTMLTextAreaElement) => {
                    const from = el.selectionStart
                    applyTo(el, { from, to: el.selectionEnd, text: '[[', selStart: from + 2, selEnd: from + 2 })
                  }
                  if (bodyRef.current) insert(bodyRef.current)
                  else {
                    edit('edit')
                    requestAnimationFrame(() => {
                      if (bodyRef.current) insert(bodyRef.current)
                    })
                  }
                }}
              >
                <Link2 />
              </Button>
            </Tooltip>
          </>
        )}
        {canAttach && (
          <>
            <Tooltip label={t('ed.attach')}>
              <Button variant="ghost" size="icon" aria-label={t('ed.attach')} onClick={() => fileInput.current?.click()}>
                <Paperclip />
              </Button>
            </Tooltip>
            <input
              ref={fileInput}
              type="file"
              hidden
              multiple
              onChange={(e) => {
                const files = Array.from(e.target.files ?? [])
                e.target.value = ''
                void addFiles(files)
              }}
            />
          </>
        )}
        <Tooltip label={t('nb.newNote')}>
          <Button variant="ghost" size="icon" className="ms-auto text-link" aria-label={t('nb.newNote')} onClick={onNew}>
            <SquarePen />
          </Button>
        </Tooltip>
      </div>
    </section>
  )
}

/** Applies an edit as one native change, so Ctrl+Z undoes it like typing. */
function applyTo(el: HTMLTextAreaElement, e: Edit) {
  el.focus()
  el.setSelectionRange(e.from, e.to)
  const native = e.text ? document.execCommand('insertText', false, e.text) : e.from === e.to || document.execCommand('delete')
  if (!native) {
    el.setRangeText(e.text, e.from, e.to, 'end')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  el.setSelectionRange(e.selStart, e.selEnd)
}
