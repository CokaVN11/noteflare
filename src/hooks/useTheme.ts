import { useEffect, useState } from 'react'
import { applyBackground, readBackground, saveBackground, type BackgroundId } from '@/lib/background'

type Theme = 'light' | 'dark' | 'system'

function read(): Theme {
  try {
    return (localStorage.getItem('theme') as Theme) || 'system'
  } catch {
    return 'system'
  }
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(read)
  const [background, setBackground] = useState<BackgroundId>(readBackground)

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && mq.matches)
      document.documentElement.classList.toggle('dark', dark)
      applyBackground(background, dark)
    }
    apply()
    saveBackground(background)
    try {
      localStorage.setItem('theme', theme)
    } catch {
      /* ignore */
    }
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme, background])

  return { theme, setTheme, background, setBackground }
}
