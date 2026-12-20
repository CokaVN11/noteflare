import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ErrorBoundary } from '../src/components/ErrorBoundary'
import { en } from '../src/i18n/en'

// No DOM in this suite, so the boundary is driven the way React drives it:
// getDerivedStateFromError gives the state after a child threw, render shows it.
describe('ErrorBoundary', () => {
  it('renders its children while nothing failed', () => {
    expect(renderToStaticMarkup(<ErrorBoundary><p>notes</p></ErrorBoundary>)).toBe('<p>notes</p>')
  })

  it('shows the fallback with a Reload button after a child threw', () => {
    const boundary = new ErrorBoundary({ children: <p>notes</p> })
    boundary.state = ErrorBoundary.getDerivedStateFromError()
    const html = renderToStaticMarkup(boundary.render())
    expect(html).not.toContain('notes</p>')
    expect(html).toContain('role="alert"')
    expect(html).toMatch(new RegExp(`<button[^>]*>${en['crash.reload']}</button>`))
  })
})
