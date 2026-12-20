/** Page background presets (per device). Only --background changes; cards, text and note colors keep their theme values. */
export const BACKGROUNDS = [
  { id: 'default', light: '#f7f6f4', dark: '#18181a' }, // = index.css
  { id: 'warm', light: '#f6f0e6', dark: '#1c1915' },
  { id: 'gray', light: '#f1f2f3', dark: '#161718' },
  { id: 'blue', light: '#edf2f8', dark: '#141922' },
  { id: 'green', light: '#eef4ee', dark: '#141a16' },
  { id: 'rose', light: '#f8eeef', dark: '#1d1618' },
] as const
export type BackgroundId = (typeof BACKGROUNDS)[number]['id']
const KEY = 'background'

export function readBackground(): BackgroundId {
  try {
    const v = localStorage.getItem(KEY)
    return BACKGROUNDS.find((b) => b.id === v)?.id ?? 'default'
  } catch {
    return 'default'
  }
}

export function saveBackground(id: BackgroundId): void {
  try {
    localStorage.setItem(KEY, id)
  } catch {
    /* ignore */
  }
}

export function backgroundColor(id: BackgroundId, dark: boolean): string {
  const b = BACKGROUNDS.find((x) => x.id === id) ?? BACKGROUNDS[0]
  return dark ? b.dark : b.light
}

/** Sets or clears the --background override on <html> and the theme-color meta. */
export function applyBackground(id: BackgroundId, dark: boolean): void {
  const color = backgroundColor(id, dark)
  const style = document.documentElement.style
  if (id === 'default') style.removeProperty('--background')
  else style.setProperty('--background', color)
  // Match the phone's status bar / browser chrome to the app background.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color)
}
