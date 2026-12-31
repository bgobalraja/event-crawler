import { getText, pool } from '../http.ts'
import { addDays } from '../dates.ts'
import { decode, stripHtml } from '../normalize.ts'
import type { EventInput, Source } from '../types.ts'

const SITEMAP = 'https://www.theatreleperiscope.fr/ajde_events-sitemap.xml'
const PARSER = 1

/** "2026-10-3T20:00+1:00" → "2026-10-03T20:00". L'heure est celle de Nîmes ; le décalage affiché, lui, ignore l'été. */
const local = (s?: string): string | null => {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})T(\d{1,2}):(\d{2})/.exec(s ?? '')
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}T${m[4].padStart(2, '0')}:${m[5]}` : null
}

export function parsePage(html: string, url: string): EventInput | null {
  const block = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(b => /"@type":\s*"Event"/.test(b))
  if (!block) return null
  let e: Record<string, any>
  try { e = JSON.parse(block.replace(/[\u0000-\u001f]+/g, ' ')) } catch { return null }
  const start = local(e.startDate), end = local(e.endDate) ?? start
  if (!e.name || !start || !end) return null
  const tags = [...new Set([...html.matchAll(/\bevent_type(?:_\d)?-([a-z][a-z-]+)/g)].map(m => m[1]))]
  const residence = tags.includes('residences')
  const text = stripHtml(e.description ?? '')
  const place = [e.location].flat()[0]
  const [, street, postcode, city] = /^(.*?),?\s*(?:(\d{5})\s+(.+))?$/.exec(place?.address?.streetAddress ?? '') ?? []
  const image = [e.image].flat()[0]
  const here = !place && !tags.includes('hors-les-murs')
  return {
    source: 'periscope', sourceId: url, url, title: decode(decode(e.name)),
    description: (residence && end.slice(0, 10) > start.slice(0, 10) ? "Période de travail d'une équipe artistique : demande au théâtre si un temps est ouvert au public.\n" : '') + text,
    keywords: tags.map(t => t.replace(/-/g, ' ')),
    // "arts de la marionnette" ne veut pas dire jeune public : ici, c'est souvent pour adultes.
    category: residence ? 'residence' : tags.includes('spectacles') ? 'spectacle' : undefined,
    // L'en-tête se termine par la durée puis le tarif, collés : "6+│1hGRATUITSpectacle". Plus loin, "gratuit" parle d'un atelier annexe.
    isFree: /(│|\dh\d*|min)\s*gratuit/i.test(text.slice(0, 160)) ? true : null,
    venue: here ? 'Théâtre Le Périscope' : place ? decode(place.name ?? '') : undefined,
    address: here ? '4 rue de la Vierge' : street ? decode(street) : undefined,
    postcode: here ? '30000' : postcode, city: city ? decode(city) : 'Nîmes', image: typeof image === 'string' ? image : undefined,
    // 23:59 est la valeur par défaut du site quand la fin n'est pas saisie.
    occurrences: [{ start, end: end === `${start.slice(0, 10)}T23:59` && !start.endsWith('T00:00') ? start : end }],
  }
}

export const periscope: Source = {
  id: 'periscope',
  label: 'Théâtre Le Périscope',
  local: true,
  async collect(today, cache) {
    // Les fiches des saisons passées restent en ligne : inutile de relire celles qui n'ont pas bougé depuis longtemps.
    const since = addDays(today, -500)
    const pages = [...(await getText(SITEMAP)).matchAll(/<loc>([^<]+\/events\/[^<]+)<\/loc>\s*<lastmod>([^<]+)</g)].map(m => ({ url: m[1], mod: m[2] })).filter(p => p.mod >= since)
    if (!pages.length) throw new Error('Aucune fiche dans le plan du site : sa structure a dû changer')
    const events = await pool(pages, 3, p => cache.read(p.url, `${PARSER}:${p.mod}`, h => h === null ? null : parsePage(h, p.url)))
    if (!events.some(e => e)) throw new Error('Aucun événement lu : la structure des fiches a dû changer')
    return events.filter(e => e !== null)
  },
}
