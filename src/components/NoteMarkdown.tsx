import { Children, memo, useEffect, useMemo, useRef, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import { Markdown, type MarkdownComponents } from '@tanstack/markdown/react'
import { cn } from '@/lib/utils'
import { noteLinkId } from '@/lib/noteLinks'
import { useI18n } from '@/i18n'
import { fenceLanguages, highlightCode, loadedKey, loadLanguages, onLanguageLoaded } from '@/lib/highlight'
import { inView } from '@/lib/inView'
import { keepIndent, splitIndent } from '@/lib/indent'
import { AttachmentFile, AttachmentImage, attachmentIdOf, attachmentSize } from '@/lib/attachments'

interface Props {
  source: string
  /** When set, checkboxes are clickable and report their index. */
  onToggleTask?: (index: number) => void
  className?: string
  /**
   * False for text that comes from outside the user's own notes (release notes from GitHub):
   * images are shown as their alt text, so rendering never contacts a third-party server,
   * and links to attachments stay plain links.
   */
  images?: boolean
  openNote?: (id: string) => void
  noteTitle?: (id: string) => string | undefined
}

/**
 * Renders Markdown with TanStack Markdown. The library escapes raw HTML and drops
 * executable URLs (javascript:…) by default, so no extra sanitizing step is needed.
 */
export const NoteMarkdown = memo(function NoteMarkdown({ source, onToggleTask, className, images = true, openNote, noteTitle }: Props) {
  const { t } = useI18n()
  const shown = useMemo(() => keepIndent(source), [source])
  const highlighter = useHighlighter(source)
  let taskIndex = 0 // render order matches source order

  const components: MarkdownComponents = {
    p: ({ children, ...props }: ComponentProps<'p'>) => <p {...props}>{withIndent(children)}</p>,
    li: ({ children, ...props }: ComponentProps<'li'>) => <li {...props}>{withIndent(children)}</li>,
    a: (props: ComponentProps<'a'>) => {
      const id = noteLinkId(props.href)
      if (id) {
        const title = noteTitle?.(id)
        if (!openNote || title === undefined) return <span>{props.children}</span>
        return (
          <a href={props.href} onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            openNote(id)
          }}>{title || props.children}</a>
        )
      }
      if (images && attachmentIdOf(props.href)) return <AttachmentFile id={attachmentIdOf(props.href)!}>{props.children}</AttachmentFile>
      return <a {...props} target="_blank" rel="noopener noreferrer nofollow" onClick={(e) => e.stopPropagation()} />
    },
    input: (props: ComponentProps<'input'>) => {
      if (props.type !== 'checkbox') return <input {...props} />
      const index = taskIndex++
      return (
        <input
          type="checkbox"
          checked={!!props.checked}
          disabled={!onToggleTask}
          aria-label={props.checked ? t('card.markUndone') : t('card.markDone')}
          onClick={(e) => e.stopPropagation()}
          onChange={() => onToggleTask?.(index)}
        />
      )
    },
    img: (props: ComponentProps<'img'>) =>
      images && attachmentIdOf(props.src) ? (
        <AttachmentImage id={attachmentIdOf(props.src)!} alt={props.alt} width={attachmentSize(props.src)?.w} height={attachmentSize(props.src)?.h} />
      ) : images ? (
        <img {...props} loading="lazy" referrerPolicy="no-referrer" draggable={false} />
      ) : props.alt ? (
        <span className="text-muted-foreground">[{props.alt}]</span>
      ) : null,
  }

  return (
    <div ref={highlighter.ref} dir="auto" className={cn('md', className)}>
      <Markdown components={components} highlighter={highlighter.highlight}>
        {shown}
      </Markdown>
    </div>
  )
})

/**
 * The highlighter for a note, and the ref of its element. The grammars of its code blocks are
 * fetched once the note comes near the screen; the note renders again when one arrives (a new
 * `highlight` function), and notes without code never do.
 */
function useHighlighter(source: string) {
  const ref = useRef<HTMLDivElement>(null)
  const languages = useMemo(() => fenceLanguages(source), [source])
  const ready = useSyncExternalStore(onLanguageLoaded, () => loadedKey(languages), () => loadedKey(languages))
  const missing = ready !== languages.map((name) => `${name} `).join('')
  useEffect(() => {
    if (!missing || !ref.current) return
    return inView.watch(ref.current, () => void loadLanguages(languages))
  }, [missing, languages])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `ready` is the reason for a new function
  const highlight = useMemo<typeof highlightCode>(() => (...args) => highlightCode(...args), [ready])
  return { ref, highlight }
}

/** Shows the indentation of plain lines as typed (see `keepIndent`). */
function withIndent(children: ReactNode): ReactNode {
  return Children.toArray(children).flatMap<ReactNode>((child, i) =>
    typeof child === 'string'
      ? splitIndent(child).map((part, j) =>
          typeof part === 'string' ? part : <span key={`indent-${i}-${j}`} className="indent">{part.indent}</span>,
        )
      : [child],
  )
}
