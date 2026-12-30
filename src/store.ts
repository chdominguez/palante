import { DatabaseSync } from 'node:sqlite'
import type { Card } from './cards.ts'

/** Cards as JSON documents in SQLite, plus a small key-value table. */
export class Store {
  #db: DatabaseSync
  constructor(path: string) {
    this.#db = new DatabaseSync(path, { timeout: 3000 })
    this.#db.exec(`PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS cards (id TEXT PRIMARY KEY, live INTEGER NOT NULL, updated INTEGER NOT NULL, doc TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS cards_live ON cards (live, updated);
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);`)
  }
  get(id: string): Card | undefined {
    const row = this.#db.prepare('SELECT doc FROM cards WHERE id = ?').get(id)
    return row && JSON.parse(row.doc as string)
  }
  save(card: Card): Card {
    card.updatedAt = Date.now()
    const live = card.state === 'answered' || card.state === 'gone' ? 0 : 1
    this.#db.prepare('INSERT OR REPLACE INTO cards VALUES (?, ?, ?, ?)').run(card.id, live, card.updatedAt, JSON.stringify(card))
    return card
  }
  live(): Card[] {
    return this.#db.prepare('SELECT doc FROM cards WHERE live = 1').all().map(r => JSON.parse(r.doc as string))
  }
  answeredSince(time: number): Card[] {
    return this.#db.prepare('SELECT doc FROM cards WHERE live = 0 AND updated >= ? ORDER BY updated DESC').all(time)
      .map(r => JSON.parse(r.doc as string) as Card).filter(c => c.state === 'answered')
  }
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
    this.#db.prepare('INSERT OR REPLACE INTO kv VALUES (?, ?)').run(key, JSON.stringify(value))
  }
  forget(key: string) { this.#db.prepare('DELETE FROM kv WHERE key = ?').run(key) }
  close() { this.#db.close() }
}
