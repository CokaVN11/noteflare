/** An inset group of rows on the grey page, as in iOS grouped lists. */
export const group = 'overflow-hidden rounded-xl bg-surface'

/** Every row but the first gets a hairline above it, inset from the left edge. */
const line = 'relative not-first:before:absolute not-first:before:top-0 not-first:before:end-0 not-first:before:h-px not-first:before:bg-border'
export const rowLine = `${line} not-first:before:start-4`
/** The same, inset past a 28px icon. */
export const rowLineIcon = `${line} not-first:before:start-12`
