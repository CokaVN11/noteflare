import { dispatchWorkflow, REPO_RE } from './updates'

export interface NotesSyncEnv {
  /**
   * Optional: tells a GitHub repository that notes changed, so its workflow can pull them.
   * A fine-grained GitHub token (that repository only, Actions: read and write), stored as
   * a Worker secret, and the repository's "owner/name". No note content is sent.
   */
  NOTES_SYNC_TOKEN?: string
  NOTES_SYNC_REPO?: string
}

const NOTES_SYNC_WORKFLOW = 'noteflare.yml'
const CURSOR_KEY = 'notes_sync_until'
/** Notes autosave while someone types, so a note counts only after this long without a change. */
export const NOTES_SYNC_QUIET_MS = 10 * 60 * 1000

/**
 * The 5-minute cron: starts the workflow when a note settled since the last start.
 * The cursor moves only after GitHub accepts, so a failed start is tried again next run.
 */
export async function notifySettledNotes(db: D1Database, env: NotesSyncEnv, now: number, fetcher: typeof fetch = fetch): Promise<boolean> {
  const token = env.NOTES_SYNC_TOKEN?.trim()
  const repo = env.NOTES_SYNC_REPO?.trim() ?? ''
  if (!token || !REPO_RE.test(repo)) return false

  const until = now - NOTES_SYNC_QUIET_MS
  const cursor = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CURSOR_KEY).first<{ value: string }>()
  const settled = await db
    .prepare('SELECT 1 FROM notes WHERE trashed_at IS NULL AND archived = 0 AND updated_at > ? AND updated_at <= ? LIMIT 1')
    .bind(Number(cursor?.value ?? 0), until)
    .first()
  if (!settled) return false

  await dispatchWorkflow(repo, token, NOTES_SYNC_WORKFLOW, fetcher)
  await db
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(CURSOR_KEY, String(until))
    .run()
  return true
}
