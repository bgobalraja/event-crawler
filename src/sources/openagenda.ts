import { NIMES, RADIUS_KM, stripHtml, toParis } from '../normalize.ts'
import type { EventInput, Source } from '../types.ts'

const BASE = 'https://public.opendatasoft.com/api/explore/v2.1/catalog/datasets/evenements-publics-openagenda/records'
const PAGE = 100

/** Un enregistrement du jeu de données public OpenAgenda (Opendatasoft) → notre format. */
export function mapRecord(r: Record<string, any>): EventInput | null {
  let timings: { begin: string; end?: string }[] = []
  try { timings = typeof r.timings === 'string' ? JSON.parse(r.timings) : (r.timings ?? []) } catch { /* repli ci-dessous */ }
  if (!timings.length && r.firstdate_begin) timings = [{ begin: r.firstdate_begin, end: r.lastdate_end ?? r.firstdate_end }]
  if (!r.title_fr || !timings.length) return null
  return {
    source: 'openagenda',
    sourceId: String(r.uid),
    title: r.title_fr,
    description: stripHtml([r.description_fr, r.longdescription_fr].filter(Boolean).join('\n')),
    keywords: Array.isArray(r.keywords_fr) ? r.keywords_fr : r.keywords_fr ? [r.keywords_fr] : [],
    price: r.conditions_fr ?? undefined,
    venue: r.location_name ?? undefined,
    address: r.location_address ?? undefined,
    city: r.location_city ?? undefined,
    postcode: r.location_postalcode ?? undefined,
    lat: r.location_coordinates?.lat ?? null,
    lon: r.location_coordinates?.lon ?? null,
    url: r.canonicalurl ?? undefined,
    image: r.thumbnail ?? r.image ?? undefined,
    occurrences: timings.map(t => ({ start: toParis(t.begin), end: toParis(t.end ?? t.begin) })),
  }
}

export const openagenda: Source = {
  id: 'openagenda',
  label: 'OpenAgenda',
  async collect(today) {
    const where = `within_distance(location_coordinates, geom'POINT(${NIMES.lon} ${NIMES.lat})', ${RADIUS_KM}km) AND lastdate_end >= date'${today}'`
    const out: EventInput[] = []
    for (let offset = 0; ; offset += PAGE) {
      const res = await fetch(`${BASE}?${new URLSearchParams({ where, order_by: 'uid', limit: String(PAGE), offset: String(offset) })}`, { signal: AbortSignal.timeout(30_000) })
      if (!res.ok) throw new Error(`OpenAgenda HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
      const { total_count, results } = await res.json() as { total_count: number; results: Record<string, any>[] }
      out.push(...results.map(mapRecord).filter(e => e !== null))
      if (offset + PAGE >= total_count || !results.length) return out
    }
  },
}
