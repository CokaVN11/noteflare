import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { Direction } from 'radix-ui'
import { en, type MessageKey } from './en'
import { vi } from './vi'
import { es } from './es'
import { fr } from './fr'
import { de } from './de'
import { pt } from './pt'
import { zh } from './zh'
import { ja } from './ja'
import { ar } from './ar'

export type { MessageKey }
export type Lang = 'en' | 'vi' | 'es' | 'fr' | 'de' | 'pt' | 'zh' | 'ja' | 'ar'
export const LANGS: { code: Lang; name: string }[] = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'pt', name: 'Português (Brasil)' },
  { code: 'vi', name: 'Tiếng Việt' },
  { code: 'zh', name: '简体中文' },
  { code: 'ja', name: '日本語' },
  { code: 'ar', name: 'العربية' },
]

const dicts: Record<Lang, Record<MessageKey, string>> = { en, vi, es, fr, de, pt, zh, ja, ar }

/**
 * Pick the first browser language we speak, by prefix ('es-419' → 'es',
 * 'pt-PT' → 'pt'). First match wins, English otherwise.
 */
export function detectLang(prefs: readonly string[]): Lang {
  for (const pref of prefs) {
    const p = pref.toLowerCase()
    if (p.startsWith('es')) return 'es'
    if (p.startsWith('fr')) return 'fr'
    if (p.startsWith('de')) return 'de'
    if (p.startsWith('pt')) return 'pt'
    if (p.startsWith('vi')) return 'vi'
    if (p.startsWith('zh')) return 'zh'
    if (p.startsWith('ja')) return 'ja'
    if (p.startsWith('ar')) return 'ar'
    if (p.startsWith('en')) return 'en'
  }
  return 'en'
}

function readLang(): Lang {
  try {
    const saved = localStorage.getItem('lang')
    if (saved && LANGS.some((l) => l.code === saved)) return saved as Lang
  } catch {
    /* ignore */
  }
  try {
    return detectLang(navigator.languages ?? [navigator.language])
  } catch {
    /* ignore */
  }
  return 'en'
}

/** Languages written right to left. */
const RTL: ReadonlySet<Lang> = new Set(['ar'])
export const dirOf = (lang: Lang): 'ltr' | 'rtl' => (RTL.has(lang) ? 'rtl' : 'ltr')

/** Tell the page its language and direction (`<html lang dir>`); the layout and `rtl:` styles follow. */
function applyLang(lang: Lang) {
  if (typeof document === 'undefined') return
  document.documentElement.lang = lang
  document.documentElement.dir = dirOf(lang)
}

let current: Lang = readLang()
// Before the first render, so nothing is ever painted in the wrong direction.
applyLang(current)

/** True when the current language is written right to left. */
export const isRtl = () => dirOf(current) === 'rtl'

/**
 * Translate a key. Usable outside React too (toasts from the note store),
 * where it reads the language last set by <I18nProvider>.
 */
export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  let s = dicts[current][key] ?? en[key]
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v))
  return s
}

const DATE_LOCALES: Record<Lang, string> = {
  en: 'en-US',
  vi: 'vi-VN',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  pt: 'pt-BR',
  zh: 'zh-CN',
  ja: 'ja-JP',
  ar: 'ar',
}

export const dateLocale = () => DATE_LOCALES[current]

interface I18nState {
  lang: Lang
  setLang: (l: Lang) => void
  t: typeof t
}

const I18nContext = createContext<I18nState>({ lang: current, setLang: () => {}, t })

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(current)

  const setLang = useCallback((l: Lang) => {
    current = l
    applyLang(l)
    try {
      localStorage.setItem('lang', l)
    } catch {
      /* ignore */
    }
    setLangState(l)
  }, [])

  // A new `t` per language so memoized components re-render too.
  const tr = useCallback<typeof t>((key, vars) => t(key, vars), [lang]) // eslint-disable-line react-hooks/exhaustive-deps

  // Radix menus and dialogs take their direction from here, not from the page.
  return (
    <Direction.Provider dir={dirOf(lang)}>
      <I18nContext.Provider value={{ lang, setLang, t: tr }}>{children}</I18nContext.Provider>
    </Direction.Provider>
  )
}

export const useI18n = () => useContext(I18nContext)
