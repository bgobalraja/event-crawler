import type { DatabaseSync } from 'node:sqlite'
import { isTheme, plain, THEME_NAMES, toParis } from './normalize.ts'
import { SOURCES } from './sources/index.ts'

export interface Query {
  q?: string
  /** jours inclus, YYYY-MM-DD */
  from?: string
  to?: string
  category?: string[]
  free?: boolean
  city?: string
  maxKm?: number
  sort?: 'date' | 'relevance'
  limit?: number
  offset?: number
}

const STOP = new Set('a au aux avec ce ces d dans de des du en et l la le les ou par pour sur un une'.split(' '))

/** "soirées jeux" → soiree* AND (jeu OR jeus OR jeux). Un radical court reste exact, sinon "jeu" trouverait "jeudi". */
export function ftsQuery(q: string): string {
  return (plain(q).match(/[a-z0-9]+/g) ?? []).filter(t => !STOP.has(t)).map(t => {
    const stem = t.length > 3 ? t.replace(/[sx]$/, '') : t
    return stem.length >= 4 ? `"${stem}"*` : `("${stem}" OR "${stem}s" OR "${stem}x")`
  }).join(' AND ')
}

/** Un thème (associatif, résidence) se lit dans les mots-clés, en plus de la catégorie principale. */
const THEMED = `e.id IN (SELECT rowid FROM events_fts WHERE events_fts MATCH ?)`
const inCategory = (c: string): [string, string] => isTheme(c) ? [THEMED, `tags : ${c}`] : ['e.category = ?', c]

const isDay = (s?: string): s is string => !!s && /^\d{4}-\d\d-\d\d$/.test(s)

function where(p: Query): { sql: string; args: (string | number)[]; fts: boolean; from: string; to: string } {
  const now = toParis(new Date())
  const from = isDay(p.from) && p.from !== now.slice(0, 10) ? `${p.from}T00:00` : now
  const to = isDay(p.to) ? `${p.to}T23:59` : '9999'
  const cond = ['e.dup_of IS NULL', 'o.end >= ?', 'o.start <= ?']
  const args: (string | number)[] = [from, to]
  const match = p.q ? ftsQuery(p.q) : ''
  if (match) { cond.push('events_fts MATCH ?'); args.push(match) }
  // Dons du sang, emploi, stages de conduite : seulement si on les demande.
  if (!match && !p.category?.length) cond.push("e.category <> 'pratique'")
  if (p.category?.length) {
    const any = p.category.map(inCategory)
    cond.push(`(${any.map(([sql]) => sql).join(' OR ')})`); args.push(...any.map(([, arg]) => arg))
  }
  if (p.free) cond.push('e.is_free = 1')
  if (p.city) { cond.push('e.city = ? COLLATE NOCASE'); args.push(p.city) }
  if (p.maxKm) { cond.push('e.distance_km <= ?'); args.push(p.maxKm) }
  return { sql: cond.join(' AND '), args, fts: !!match, from, to }
}

const join = (fts: boolean) => `FROM events e JOIN occurrences o ON o.event_id = e.id ${fts ? 'JOIN events_fts ON events_fts.rowid = e.id' : ''}`

/** Un résultat par événement, avec sa prochaine date dans la période demandée. */
export function search(db: DatabaseSync, p: Query) {
  const w = where(p)
  const total = (db.prepare(`SELECT count(DISTINCT e.id) n ${join(w.fts)} WHERE ${w.sql}`).get(...w.args) as { n: number }).n
  // bm25 ne se calcule pas dans un GROUP BY : on passe par le rang d'une sous-requête.
  const rank = w.fts && p.sort === 'relevance'
  const rows = db.prepare(`
    SELECT e.id, e.source, e.title, e.description, e.category, e.is_free, e.price, e.venue, e.address, e.city, e.lat, e.lon,
      e.distance_km, e.url, e.image, min(o.start) start, o.end, count(*) dates
    ${join(w.fts)} WHERE ${w.sql} GROUP BY e.id
    ORDER BY ${rank ? '(SELECT r FROM (SELECT rowid i, bm25(events_fts, 10, 5, 4, 1) r FROM events_fts WHERE events_fts MATCH ?) WHERE i = e.id),' : ''}
      max(min(o.start), ?), o.end, e.id
    LIMIT ? OFFSET ?`).all(...w.args, ...(rank ? [ftsQuery(p.q!)] : []), w.from, Math.min(Math.max(p.limit ?? 50, 1), 1000), Math.max(p.offset ?? 0, 0))
  return { total, from: w.from, events: rows }
}

/** Nombre d'événements par jour d'un mois "YYYY-MM", pour la vue calendrier. */
export function days(db: DatabaseSync, month: string, p: Query): Record<string, number> {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const day = (d: number) => `${month}-${String(d).padStart(2, '0')}`
  const w = where({ ...p, from: day(1), to: day(last) })
  const rows = db.prepare(`SELECT e.id, o.start, o.end ${join(w.fts)} WHERE ${w.sql}`).all(...w.args) as { id: number; start: string; end: string }[]
  const out: Record<string, Set<number>> = {}
  for (let d = 1; d <= last; d++) {
    const k = day(d)
    const ids = rows.filter(r => r.start.slice(0, 10) <= k && r.end >= `${k}T00:00`).map(r => r.id)
    if (ids.length) out[k] = new Set(ids)
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.size]))
}

export function facets(db: DatabaseSync) {
  const now = toParis(new Date())
  const live = 'FROM events e WHERE dup_of IS NULL AND EXISTS (SELECT 1 FROM occurrences o WHERE o.event_id = e.id AND o.end >= ?)'
  const categories = db.prepare(`SELECT category name, count(*) n ${live} GROUP BY category`).all(now) as { name: string; n: number }[]
  for (const name of THEME_NAMES) {
    const { n } = db.prepare(`SELECT count(*) n ${live} AND ${THEMED}`).get(now, `tags : ${name}`) as { n: number }
    const row = categories.find(c => c.name === name)
    if (row) row.n = n
    else if (n) categories.push({ name, n })
  }
  return {
    categories: categories.sort((a, b) => b.n - a.n),
    cities: db.prepare(`SELECT city name, count(*) n ${live} AND city IS NOT NULL GROUP BY city COLLATE NOCASE ORDER BY n DESC, city`).all(now),
    runs: (db.prepare('SELECT * FROM runs ORDER BY source').all() as { source: string }[]).map(r => ({ ...r, label: SOURCES.find(s => s.id === r.source)?.label ?? r.source })),
  }
}
