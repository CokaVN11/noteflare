import { fenced, type Edit } from './editing'

/** What a paste into the note body should do. */
export type PastePlan =
  | { kind: 'native' } // let the browser paste as usual
  | { kind: 'code'; text: string } // insert `text`, then wrap it in a code block (`fencePasted`)
  | { kind: 'attach'; text: string; images: File[] } // insert `text` at the cursor (may be ''), then upload `images`

export interface PasteInput {
  /** clipboardData.files */
  files: File[]
  /** clipboardData.types */
  types: string[]
  /** clipboardData.getData('text/plain') */
  text: string
  /** Attachments are on and the note is not in the trash. */
  canAttach: boolean
  /** The cursor is inside a fenced code block already. */
  inCode?: boolean
}

export function planPaste({ files, types, text: raw, canAttach, inCode }: PasteInput): PastePlan {
  const images = files.filter((f) => f.type.startsWith('image/'))
  const text = raw.replace(/\r\n/g, '\n')
  if (!canAttach || !images.length) {
    return !images.length && !inCode && looksLikeCode(text) ? { kind: 'code', text } : { kind: 'native' }
  }

  const trimmed = text.trim()
  const names = new Set(files.map((f) => f.name))
  const lines = trimmed.split('\n').map((l) => l.trim()).filter(Boolean)
  const noText = !trimmed || lines.every((l) => names.has(l)) || /^https?:\/\/\S+$/.test(trimmed)
  if (noText) return { kind: 'attach', text: '', images }

  // Office puts a picture of the copied text next to the text: paste only the text.
  if (images.length === 1 && (types.includes('text/html') || types.includes('text/rtf'))) return { kind: 'native' }
  return { kind: 'attach', text, images }
}

const MD_LINE = /^(?:[-*+]\s|\d+[.)]\s|>|#{1,6}\s)/
/** Starts that are code whatever follows. */
const CODE_START = /^(?:#include\b|#!\/|\/\/|\/\*|<\?php|<\/?[a-zA-Z][\w-]*(?:\s[^>]*)?\/?>|"[^"]+"\s*:|(?:if|for|while|switch|catch)\s*\(|(?:def|class|if|elif|else|for|while|try|except|with)\b.*:$)/
/** Words that also start ordinary sentences: they count only on a line that has code punctuation too. */
const CODE_WORD = /^(?:function|const|let|var|import|export|class|return|public|private|static|package|using|fn|func)\b/
const CODE_PUNCT = /[=(){}[\];"'<>]/
const CODE_END = /(?:[;{}([]|=>)$/
const ASSIGNMENT = /^[\w.$[\]]+\s*[-+*/]?=\s*\S/
const ONLY_BRACKETS = /^[\])}]+[;,]?$/

/** A statement opener, and what the rest must contain for it to be SQL rather than a sentence. */
const SQL: [RegExp, RegExp][] = [
  [/^select\b[\s\S]*\bfrom\b/i, /[*=;]|\bSELECT\b[\s\S]*\bFROM\b/],
  [/^update\s+\S+\s+set\b/i, /=/],
  [/^insert\s+into\b/i, /\b(?:values|select)\b/i],
  [/^delete\s+from\b/i, /\bwhere\b|;/i],
  [/^create\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+)?(?:table|index|view|function)\b/i, /[(;]/],
  [/^alter\s+table\b/i, /\b(?:add|drop|alter|rename)\b/i],
  [/^with\s+\w+\s+as\s*\(/i, /\bselect\b/i],
]

/**
 * Whether pasted plain text is clearly code. Deliberately conservative: a
 * wrong "no" pastes as before, a wrong "yes" would wrap someone's prose.
 * Several lines, not Markdown, and either an SQL statement or at least half
 * of the lines looking like code.
 */
export function looksLikeCode(text: string): boolean {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lines.length < 2) return false
  if (lines.some((l) => /^(?:`{3,}|~{3,})/.test(l))) return false // fenced already
  if (lines.filter((l) => MD_LINE.test(l)).length * 2 >= lines.length) return false

  const whole = lines.join('\n')
  if (SQL.some(([start, rest]) => start.test(whole) && rest.test(whole))) return true

  const codey = lines.filter(
    (l) => CODE_START.test(l) || (CODE_WORD.test(l) && CODE_PUNCT.test(l)) || CODE_END.test(l) || ASSIGNMENT.test(l) || ONLY_BRACKETS.test(l),
  ).length
  return codey >= Math.max(2, Math.ceil(lines.length / 2))
}

/**
 * The second step of a code paste: `text` was just inserted at `at`; replace it
 * with a fenced block on lines of its own. As a separate edit, one undo gives
 * the plain paste back.
 */
export function fencePasted(value: string, at: number, text: string): Edit {
  const end = at + text.length
  const body = text.replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '')
  const block = (at > 0 && value[at - 1] !== '\n' ? '\n' : '') + fenced(body) + (end < value.length && value[end] !== '\n' ? '\n' : '')
  return { from: at, to: end, text: block, selStart: at + block.length, selEnd: at + block.length }
}
