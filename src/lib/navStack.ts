import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Where the user is in the notebook: nothing open (folder list), a folder, or a note.
 * Narrow screens show the deepest level; wide screens show all of them side by side.
 */
export interface Nav<F> {
  folder: F | null
  noteId: string | null
}

interface Entry<F> {
  nav: Nav<F>
  /** How many history entries sit above the first one, so "back" knows whether the browser can go there. */
  depth: number
}

const KEY = 'noteflare:nav'

/**
 * Navigation that works with the browser's back button and the phone's swipe-back.
 * Going deeper pushes a history entry; changing what is shown at the same depth replaces it.
 * The URL never changes: entries carry only history state.
 *
 * `resolve` runs for every change, including back/forward, and returns the navigation to
 * show. It is where the caller closes the note being left.
 */
export function useNavStack<F>(resolve: (prev: Nav<F>, next: Nav<F>) => Nav<F>) {
  const [entry, setEntry] = useState<Entry<F>>({ nav: { folder: null, noteId: null }, depth: 0 })
  const current = useRef(entry)
  const resolver = useRef(resolve)
  resolver.current = resolve

  const apply = useCallback((next: Entry<F>) => {
    current.current = { nav: resolver.current(current.current.nav, next.nav), depth: next.depth }
    setEntry(current.current)
    return current.current
  }, [])

  useEffect(() => {
    history.replaceState({ [KEY]: current.current }, '', location.href)
    const onPop = (e: PopStateEvent) => {
      const popped = e.state?.[KEY] as Entry<F> | undefined
      if (popped) apply(popped)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [apply])

  const go = useCallback(
    (nav: Nav<F>, mode: 'push' | 'replace') => {
      const resolved = apply({ nav, depth: current.current.depth + (mode === 'push' ? 1 : 0) })
      if (mode === 'push') history.pushState({ [KEY]: resolved }, '', location.href)
      else history.replaceState({ [KEY]: resolved }, '', location.href)
    },
    [apply],
  )

  /** One level up: the note closes, or the folder list shows. */
  const back = useCallback(() => {
    const { nav, depth } = current.current
    if (depth > 0) history.back()
    else go({ folder: nav.noteId ? nav.folder : null, noteId: null }, 'replace')
  }, [go])

  return { nav: entry.nav, go, back }
}
