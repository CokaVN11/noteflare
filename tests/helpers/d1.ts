import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { join } from 'node:path'

const MIGRATIONS = join(import.meta.dirname, '../../migrations')

/** Migration files in the order Wrangler applies them. */
export const migrationFiles = () => readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
export const readMigration = (file: string) => readFileSync(join(MIGRATIONS, file), 'utf8')

class Statement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly params: SQLInputValue[] = [],
  ) {}
  bind(...params: (SQLInputValue | ArrayBuffer)[]) {
    // D1 stores an ArrayBuffer as a BLOB; node:sqlite wants a view of the bytes. D1 reads a BLOB back as number[], node:sqlite as Uint8Array.
    return new Statement(this.db, this.sql, params.map((p) => (p instanceof ArrayBuffer ? new Uint8Array(p) : p)))
  }
  async run() {
    const r = this.db.prepare(this.sql).run(...this.params)
    return { success: true, meta: { changes: Number(r.changes) } }
  }
  async first<T>() {
    return (this.db.prepare(this.sql).get(...this.params) as T | undefined) ?? null
  }
  async all<T>() {
    return { success: true, results: this.db.prepare(this.sql).all(...this.params) as T[] }
  }
}

/** A real SQLite database with the repo's migrations applied, behind the slice of the D1 API the Worker uses. */
export function createD1(upTo?: string) {
  const sqlite = new DatabaseSync(':memory:')
  for (const file of migrationFiles()) {
    if (upTo && file > upTo) break
    sqlite.exec(readMigration(file))
  }
  return {
    sqlite,
    prepare: (sql: string) => new Statement(sqlite, sql),
    async batch(statements: Statement[]) {
      sqlite.exec('BEGIN')
      try {
        const out = []
        for (const s of statements) out.push(await s.run())
        sqlite.exec('COMMIT')
        return out
      } catch (err) {
        sqlite.exec('ROLLBACK')
        throw err
      }
    },
  }
}
