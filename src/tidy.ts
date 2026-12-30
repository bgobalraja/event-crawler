import type { DatabaseSync } from 'node:sqlite'
import { cityKey, plain, toParis } from './normalize.ts'

/** Une seule écriture par commune, de préférence celle qui n'est pas en capitales et porte ses accents. */
export function unifyCities(db: DatabaseSync): void {
  const rows = db.prepare('SELECT city, count(*) n FROM events WHERE city IS NOT NULL GROUP BY city').all() as { city: string; n: number }[]
  const score = (r: { city: string; n: number }) =>
    (r.city !== r.city.toUpperCase() ? 4e6 : 0) + (plain(r.city) !== r.city.toLowerCase() ? 2e6 : 0) + (/-/.test(r.city) ? 1e6 : 0) + r.n
  const best = new Map<string, { city: string; n: number }>()
  for (const r of rows) {
    const cur = best.get(cityKey(r.city))
    if (!cur || score(r) > score(cur)) best.set(cityKey(r.city), r)
  }
  const set = db.prepare('UPDATE events SET city = ? WHERE city = ?')
  for (const r of rows) {
    let name = best.get(cityKey(r.city))!.city
    if (name === name.toUpperCase()) name = name.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())
    if (name !== r.city) set.run(name, r.city)
  }
}

const NOISE = new Set('a au aux avec d de des du en et l la le les par pour sur un une nimes tournee visite guidee atelier concert exposition spectacle theatre musique'.split(' '))
export function titleWords(title: string, city?: string | null): Set<string> {
  const drop = new Set(cityKey(city).split(' '))
  const all = plain(title).match(/[a-z0-9]+/g) ?? []
  const kept = all.filter(w => !NOISE.has(w) && !drop.has(w))
  return new Set(kept.length ? kept : all.filter(w => w.length > 2 && !drop.has(w)))
}
const similar = (a: Set<string>, b: Set<string>) => {
  let common = 0
  for (const w of a) if (b.has(w)) common++
  // Un titre d'un seul mot doit être identique, sinon "Carmen" absorberait "Carmen et ses amis".
  return common > 0 && common / (a.size + b.size - common) >= 0.6
}

const contains = (a: Set<string>, b: Set<string>) => [...a].every(w => b.has(w)) || [...b].every(w => a.has(w))

/** Marque les événements déjà connus d'une source mieux placée : même commune, titre proche, même jour de début. */
export function markDuplicates(db: DatabaseSync, priority: string[]): void {
  db.exec('UPDATE events SET dup_of = NULL')
  const today = toParis(new Date()).slice(0, 10)
  const events = (db.prepare(`SELECT id, source, title, city, (SELECT min(start) FROM occurrences WHERE event_id = events.id) first FROM events`).all() as { id: number; source: string; title: string; city: string | null; first: string }[])
    .map(e => ({ ...e, words: titleWords(e.title, e.city), rank: e.source === 'perso' ? -1 : priority.indexOf(e.source) }))
    .sort((a, b) => a.rank - b.rank || a.id - b.id)
  const days = new Map<number, Set<string>>()
  for (const o of db.prepare('SELECT event_id, start, end FROM occurrences WHERE end >= ?').all(today) as { event_id: number; start: string; end: string }[]) {
    if (!days.has(o.event_id)) days.set(o.event_id, new Set())
    // Une période en cours compte à partir d'aujourd'hui, pour rapprocher deux débuts notés différemment.
    days.get(o.event_id)!.add(o.start.slice(0, 10) > today ? o.start.slice(0, 10) : today)
  }
  const byDay = new Map<string, typeof events>()
  const mark = db.prepare('UPDATE events SET dup_of = ? WHERE id = ?')
  for (const e of events) {
    const keys = [...days.get(e.id) ?? []].map(d => `${cityKey(e.city)}|${d}`)
    const twin = keys.flatMap(k => byDay.get(k) ?? []).find(o => o.source !== e.source || e.source === 'openagenda'
      // OpenAgenda reçoit la même date de plusieurs billetteries : "EVA" et "Eva - Summergirl Tour", à la même heure.
      ? similar(o.words, e.words) || (e.source === 'openagenda' && o.first === e.first && contains(o.words, e.words)) : false)
    if (twin) mark.run(twin.id, e.id)
    else for (const k of keys) byDay.has(k) ? byDay.get(k)!.push(e) : byDay.set(k, [e])
  }
}
