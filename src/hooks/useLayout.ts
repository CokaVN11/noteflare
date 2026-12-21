import { useSyncExternalStore } from 'react'

/**
 * narrow: one screen at a time, up to 768px (the phone stack)
 * medium: the folder/list column beside the note, 769-1023px
 * wide:   folders, list and note side by side, 1024px and up
 */
export type Layout = 'narrow' | 'medium' | 'wide'

const WIDE = '(min-width: 1024px)'
const MEDIUM = '(min-width: 769px)'

function subscribe(onChange: () => void) {
  const lists = [matchMedia(WIDE), matchMedia(MEDIUM)]
  for (const l of lists) l.addEventListener('change', onChange)
  return () => lists.forEach((l) => l.removeEventListener('change', onChange))
}

const snapshot = (): Layout => (matchMedia(WIDE).matches ? 'wide' : matchMedia(MEDIUM).matches ? 'medium' : 'narrow')

/** Behaviour only (which screens are mounted); styling stays in CSS. */
export const useLayout = () => useSyncExternalStore(subscribe, snapshot, () => 'narrow')
