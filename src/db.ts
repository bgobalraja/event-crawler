import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { classify, distanceKm, parseFree, plain, safeUrl, themes } from './normalize.ts'
import type { EventInput } from './types.ts'

export const DB_PATH = process.env.DB_PATH ?? fileURLToPath(new URL('../data/events.db', import.meta.url))

export function openDb(path = DB_PATH): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY, source TEXT NOT NULL, source_id TEXT NOT NULL,
      title TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL, is_free INTEGER, price TEXT,
      venue TEXT, address TEXT, city TEXT, postcode TEXT, lat REAL, lon REAL, distance_km REAL,
      url TEXT, image TEXT, dup_of INTEGER, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (source, source_id));
    CREATE TABLE IF NOT EXISTS occurrences (
      event_id INTEGER NOT NULL REFERENCES events ON DELETE CASCADE, start TEXT NOT NULL, end TEXT NOT NULL,
      PRIMARY KEY (event_id, start)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS occ_end ON occurrences (end, start);
    CREATE VIRTUAL TABLE IF NOT EXISTS events_fts USING fts5 (title, tags, place, description, tokenize = 'unicode61 remove_diacritics 2');
    CREATE TABLE IF NOT EXISTS pages (url TEXT PRIMARY KEY, version TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runs (source TEXT PRIMARY KEY, at TEXT NOT NULL, count INTEGER, error TEXT);
  `)
  return db
}

export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try { const r = fn(); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e }
}

/** Ajoute ou met à jour. Retourne null si l'événement n'a ni titre ni date. */
export function upsert(db: DatabaseSync, e: EventInput): number | null {
  if (!e.title.trim() || !e.occurrences.length) return null
  const description = e.description ?? ''
  const keywords = (e.keywords ?? []).join(' ')
  const category = e.category ?? classify(e.title, keywords, description, e.venue)
  const free = e.isFree !== undefined ? e.isFree : parseFree(e.price)
  const { id } = db.prepare(`
    INSERT INTO events (source, source_id, title, description, category, is_free, price, venue, address, city, postcode, lat, lon, distance_km, url, image)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (source, source_id) DO UPDATE SET title=excluded.title, description=excluded.description,
      category=excluded.category, is_free=excluded.is_free, price=excluded.price, venue=excluded.venue, address=excluded.address,
      city=excluded.city, postcode=excluded.postcode, lat=excluded.lat, lon=excluded.lon, distance_km=excluded.distance_km,
      url=excluded.url, image=excluded.image, updated_at=CURRENT_TIMESTAMP
    RETURNING id`).get(
    e.source, e.sourceId, e.title.trim(), description, category, free == null ? null : Number(free), e.price ?? null,
    e.venue ?? null, e.address ?? null, e.city ?? null, e.postcode ?? null, e.lat ?? null, e.lon ?? null,
    distanceKm(e.lat, e.lon), safeUrl(e.url), safeUrl(e.image)) as { id: number }
  db.prepare('DELETE FROM occurrences WHERE event_id = ?').run(id)
  const occ = db.prepare('INSERT OR REPLACE INTO occurrences VALUES (?,?,?)')
  for (const o of e.occurrences) occ.run(id, o.start, o.end < o.start ? o.start : o.end)
  db.prepare('DELETE FROM events_fts WHERE rowid = ?').run(id)
  db.prepare('INSERT INTO events_fts (rowid, title, tags, place, description) VALUES (?,?,?,?,?)').run(
    id, plain(e.title), plain([keywords, category.replace('-', ' '), ...(category === 'pratique' ? [] : themes(e.title, description))].join(' ')), plain([e.venue, e.address, e.city].filter(Boolean).join(' ')), plain(description))
  return id
}

export function remove(db: DatabaseSync, id: number): void {
  db.prepare('DELETE FROM events_fts WHERE rowid = ?').run(id)
  db.prepare('DELETE FROM events WHERE id = ?').run(id)
}
