import { addDays, expand, occurrences, parseDates, parseHours, weekday } from '../dates.ts'
import { attr, num, pick } from '../html.ts'
import { getText, pool } from '../http.ts'
import { stripHtml } from '../normalize.ts'
import type { EventInput, Occurrence, Source } from '../types.ts'

const SITE = 'https://www.tourismegard.com'
const SITEMAP = `${SITE}/uploads/sitemaps/sitemap-diffusio-fr.xml`
/** À augmenter quand la lecture d'une fiche change, pour relire celles déjà en cache. */
const PARSER = 1
const JOURS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const iso = (s: string) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`

/** Grilles d'horaires de la fiche : par jour de semaine sur une période, ou par date précise. */
function schedule(html: string, today: string): Occurrence[] {
  return html.split(/<div(?= [^>]*class="ouverture-horaires )/).slice(1).flatMap(block => {
    const from = attr(block, /data-start="(\d{8})"/), to = attr(block, /data-end="(\d{8})"/)
    const rows = [...block.matchAll(/class="jour ([^"]*)"[\s\S]*?jour_libelle">([\s\S]*?)<\/div>[\s\S]*?jour_horaire">([\s\S]*?)<\/div>/g)]
      .map(m => ({ day: JOURS.findIndex(j => m[1].includes(`jour_${j}`)), label: stripHtml(m[2]), slots: parseHours(stripHtml(m[3])) }))
    if (from && to) {
      const days = rows.filter(r => r.day >= 0)
      if (!days.length) return expand(iso(from), iso(to), new Set(), rows[0]?.slots ?? [])
      if (days.length >= 5) return expand(iso(from), iso(to), new Set(days.map(r => r.day)), days[0].slots)
      return days.flatMap(r => expand(iso(from), iso(to), new Set([r.day]), r.slots))
    }
    return rows.flatMap(r => parseDates(`${r.label}`, today).flatMap(o => occurrences(o.start.slice(0, 10), r.slots)))
  })
}

export function parsePage(html: string, url: string, today: string): EventInput | null {
  let ld: Record<string, any>[] = []
  for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g))
    try { ld.push(...[JSON.parse(m[1])].flat()) } catch { /* bloc illisible : ignoré */ }
  ld = ld.filter(x => x['@type'] === 'Event')
  if (!ld.length) return null
  const e = ld[0]
  const periods = ld.filter(x => x.startDate).map(x => [x.startDate.slice(0, 10), (x.endDate ?? x.startDate).slice(0, 10)] as [string, string]).filter(([, end]) => end >= today)
  if (!periods.length) return null
  // Un marché liste chaque date passée puis l'année entière : ses dates passées donnent le jour de la semaine.
  const singles = ld.filter(x => x.startDate && x.startDate === x.endDate).map(x => weekday(x.startDate))
  const usual = new Set(singles.length >= 4 && new Set(singles).size <= 2 ? singles : [])
  const top = pick(html, /class="info-date[^>]*>([\s\S]*?)<\/li>/) ?? ''
  const topSlots = parseHours(top)
  const known = schedule(html, today)
  const horizon = addDays(today, 500)
  const covered = (a: string, b: string) => known.some(o => o.start.slice(0, 10) <= b && o.end.slice(0, 10) >= (a > today ? a : today))
  const dates = [...known.filter(o => o.start.slice(0, 10) <= horizon), ...periods.filter(([a, b]) => a <= horizon && !covered(a, b)).flatMap(([a, b]) => expand(a, b < horizon ? b : horizon, usual, topSlots))]
  const address = stripHtml(e.location?.address?.streetAddress ?? '').split('\n').filter(Boolean)
  const cpLine = address.findIndex(l => /^\d{5} /.test(l))
  const street = address.slice(0, cpLine < 0 ? undefined : cpLine)
  const venue = street.length && !/^\d+[ ,]|^(rue|avenue|boulevard|place|chemin|route|impasse)\b/i.test(street[0]) ? street.shift() : undefined
  const type = [...html.matchAll(/class="info-fma[^>]*>([\s\S]*?)<\/li>/g)].map(m => stripHtml(m[1]))[0]
  return {
    source: 'gard-tourisme', sourceId: /TFO(\d+)/.exec(url)?.[1] ?? url, url,
    title: stripHtml(e.name ?? ''), description: stripHtml(e.description ?? ''), keywords: type ? [type] : [],
    price: pick(html, /class="info-tarif[^>]*>([\s\S]*?)<\/li>/)?.replace(/^Tarif non renseigné$/, '') || undefined,
    isFree: type && /marché régulier/i.test(type) ? true : undefined,
    venue, address: street.join(', ') || undefined, city: e.location?.address?.addressLocality, postcode: e.location?.address?.postalCode,
    lat: num(attr(html, /data-lat="([^"]*)"/)), lon: num(attr(html, /data-lng="([^"]*)"/)), image: e.image, occurrences: dates,
  }
}

export const tourismeGard: Source = {
  id: 'gard-tourisme',
  label: 'Gard Tourisme',
  async collect(today, cache) {
    const xml = await getText(SITEMAP)
    const pages = [...xml.matchAll(/<loc>([^<]+\/fiche\/fete-et-manifestation\/[^<]+)<\/loc><lastmod>([^<]+)</g)].map(m => ({ url: m[1], mod: m[2] }))
    if (!pages.length) throw new Error('Aucune fiche dans le plan du site : sa structure a dû changer')
    const events = await pool(pages, 5, p => cache.read(p.url, `${PARSER}:${p.mod}`, h => h === null ? null : parsePage(h, p.url, today)))
    if (!events.some(e => e)) throw new Error('Aucun événement lu : la structure des fiches a dû changer')
    return events.filter(e => e !== null)
  },
}
