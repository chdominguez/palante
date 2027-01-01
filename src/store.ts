import { DatabaseSync } from 'node:sqlite'
import type { Card } from './cards.ts'
import type { Post } from './feed.ts'
import { DECISIONS, type Act } from './record.ts'

/** Cards as JSON documents in SQLite, a small key-value table, and the record of what the owner decided, which only grows. */
export class Store {
  #db: DatabaseSync
  /** Goes up with each change, so that who waits for one does not read it all again. */
  version = 0
  constructor(path: string) {
    this.#db = new DatabaseSync(path, { timeout: 3000 })
    this.#db.exec(`PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS cards (id TEXT PRIMARY KEY, live INTEGER NOT NULL, updated INTEGER NOT NULL, doc TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS cards_live ON cards (live, updated);
      CREATE TABLE IF NOT EXISTS posts (id TEXT PRIMARY KEY, session TEXT NOT NULL, at INTEGER NOT NULL, doc TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS posts_session ON posts (session, at);
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS decisions (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, doc TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS decisions_at ON decisions (at);`)
  }
  get(id: string): Card | undefined {
    const row = this.#db.prepare('SELECT doc FROM cards WHERE id = ?').get(id)
    return row && JSON.parse(row.doc as string)
  }
  save(card: Card): Card {
    card.updatedAt = Date.now()
    this.version++
    const live = card.state === 'answered' || card.state === 'gone' ? 0 : 1
    this.#db.prepare('INSERT OR REPLACE INTO cards VALUES (?, ?, ?, ?)').run(card.id, live, card.updatedAt, JSON.stringify(card))
    return card
  }
  cards(): Card[] { return this.#db.prepare('SELECT doc FROM cards').all().map(r => JSON.parse(r.doc as string)) }
  /** All of it or nothing. */
  together(work: () => void) {
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      work()
      this.#db.exec('COMMIT')
    } catch (error) {
      this.#db.exec('ROLLBACK')
      throw error
    }
  }
  record(act: Act) { this.#db.prepare('INSERT INTO decisions (at, kind, doc) VALUES (?, ?, ?)').run(act.at, act.kind, JSON.stringify(act)) }
  acts(from: number, to: number): Act[] {
    return this.#db.prepare('SELECT doc FROM decisions WHERE at >= ? AND at < ? ORDER BY at').all(from, to).map(r => JSON.parse(r.doc as string))
  }
  /** The years with a decision, newest first, by the clock of this machine. */
  years(): string[] {
    return this.#db.prepare(`SELECT DISTINCT strftime('%Y', at / 1000, 'unixepoch', 'localtime') AS year FROM decisions WHERE kind IN (${DECISIONS.map(() => '?').join()}) ORDER BY year DESC`)
      .all(...DECISIONS).map(r => r.year as string)
  }
  live(): Card[] {
    return this.#db.prepare('SELECT doc FROM cards WHERE live = 1').all().map(r => JSON.parse(r.doc as string))
  }
  answeredSince(time: number): Card[] {
    return this.#db.prepare('SELECT doc FROM cards WHERE live = 0 AND updated >= ? ORDER BY updated DESC').all(time)
      .map(r => JSON.parse(r.doc as string) as Card).filter(c => c.state === 'answered')
  }
  getPost(id: string): Post | undefined {
    const row = this.#db.prepare('SELECT doc FROM posts WHERE id = ?').get(id)
    return row && JSON.parse(row.doc as string)
  }
  /** Those of an agent, or all, oldest first. */
  posts(session?: string): Post[] {
    const rows = session === undefined ? this.#db.prepare('SELECT doc FROM posts ORDER BY at').all() : this.#db.prepare('SELECT doc FROM posts WHERE session = ? ORDER BY at').all(session)
    return rows.map(r => JSON.parse(r.doc as string) as Post).sort((a, b) => a.at - b.at || a.n - b.n)
  }
  post(post: Post) {
    this.version++
    this.#db.prepare('INSERT OR REPLACE INTO posts VALUES (?, ?, ?, ?)').run(post.id, post.session, post.at, JSON.stringify(post))
  }
  drop(id: string) {
    this.version++
    this.#db.prepare('DELETE FROM posts WHERE id = ?').run(id)
  }
  /** Seen since then counts as new. */
  dropBefore(time: number) { this.#db.prepare("DELETE FROM posts WHERE max(at, json_extract(doc, '$.seenAt')) < ?").run(time) }
  read<T>(key: string): T | undefined {
    const row = this.#db.prepare('SELECT value FROM kv WHERE key = ?').get(key)
    return row && JSON.parse(row.value as string)
  }
  /** Everything under a prefix, with its key. */
  all<T>(prefix: string): [string, T][] {
    return this.#db.prepare('SELECT key, value FROM kv WHERE substr(key, 1, ?) = ?').all(prefix.length, prefix)
      .map(r => [r.key as string, JSON.parse(r.value as string)])
  }
  write(key: string, value: unknown) {
    this.version++
    this.#db.prepare('INSERT OR REPLACE INTO kv VALUES (?, ?)').run(key, JSON.stringify(value))
  }
  forget(key: string) {
    this.version++
    this.#db.prepare('DELETE FROM kv WHERE key = ?').run(key)
  }
  close() { this.#db.close() }
}
