import type { DatabaseSync } from 'node:sqlite'
import { openDb, remove, transaction, upsert } from './db.ts'
import { PageCache } from './http.ts'
import { cityKey, distanceKm, NIMES, RADIUS_KM, toParis } from './normalize.ts'
import { SOURCES } from './sources/index.ts'
import { markDuplicates, unifyCities } from './tidy.ts'
import type { EventInput, Source } from './types.ts'

/** Complète les positions manquantes par celle d'un autre événement de la commune, puis écarte ce qui est trop loin. */
function nearby(db: DatabaseSync, source: Source, events: EventInput[]): EventInput[] {
  const places = new Map<string, { lat: number; lon: number }>([['nimes', NIMES]])
  const known = db.prepare('SELECT city, lat, lon FROM events WHERE lat IS NOT NULL AND city IS NOT NULL').all() as { city: string; lat: number; lon: number }[]
  for (const e of [...known, ...events])
    if (e.lat != null && e.lon != null && e.city && !places.has(cityKey(e.city))) places.set(cityKey(e.city), { lat: e.lat, lon: e.lon })
  return events.flatMap(e => {
    const at = e.lat != null && e.lon != null ? { lat: e.lat, lon: e.lon } : places.get(cityKey(e.city))
    const km = distanceKm(at?.lat, at?.lon)
    return km === null ? (source.local ? [e] : []) : km <= RADIUS_KM ? [{ ...e, ...at }] : []
  })
}

export async function collect(db: DatabaseSync, sources: Source[] = SOURCES) {
  const today = toParis(new Date()).slice(0, 10)
  const cache = new PageCache(db)
  const save = db.prepare('INSERT OR REPLACE INTO runs VALUES (?, CURRENT_TIMESTAMP, ?, ?)')
  // Les sources sont lues en parallèle, puis enregistrées l'une après l'autre.
  const results = await Promise.allSettled(sources.map(s => s.collect(today, cache)))
  const report: { source: string; count: number; error?: string }[] = []
  results.forEach((r, i) => {
    const s = sources[i]
    if (r.status === 'rejected') {
      const error = r.reason instanceof Error ? [r.reason.message, (r.reason.cause as Error)?.message].filter(Boolean).join(' : ') : String(r.reason)
      save.run(s.id, 0, error)
      report.push({ source: s.id, count: 0, error })
      return
    }
    const count = transaction(db, () => {
      const kept = new Set(nearby(db, s, r.value).map(e => upsert(db, e)).filter(id => id !== null))
      // Disparu de la source = annulé ou passé.
      for (const { id } of db.prepare('SELECT id FROM events WHERE source = ?').all(s.id) as { id: number }[])
        if (!kept.has(id)) remove(db, id)
      return kept.size
    })
    save.run(s.id, count, null)
    report.push({ source: s.id, count })
  })
  transaction(db, () => { unifyCities(db); markDuplicates(db, SOURCES.map(s => s.id).concat(sources.map(s => s.id))) })
  return report
}

if (process.argv[1]?.endsWith('collect.ts')) {
  console.log('Lecture des sources. La première fois, compte une dizaine de minutes ; ensuite, seules les fiches modifiées sont relues.')
  const report = await collect(openDb())
  console.table(report)
  if (report.every(r => r.error)) process.exitCode = 1
}
