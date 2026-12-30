import { parseDates } from '../dates.ts'
import { attr, pick } from '../html.ts'
import { getText, pool } from '../http.ts'
import type { EventInput, Source } from '../types.ts'

const AGENDA = 'https://museedelaromanite.fr/agenda'
const PARSER = 1

/** L'agenda répète une carte par date : on regroupe ensuite par adresse de fiche. */
export function parseCards(html: string, today: string): EventInput[] {
  return html.split('<div class="event-card ').slice(1).flatMap(card => {
    const url = attr(card, /href="([^"]+)" class="event-card__link"/)
    const date = pick(card, /class="event-card__date">([\s\S]*?<\/span>)/)
    const title = pick(card, /<h3 class="event-card__title">[\s\S]*?-<\/span>([\s\S]*?)<\/h3>/)
    if (!url || !date || !title) return []
    const type = pick(card, /class="event-card__type">([\s\S]*?)<\/p>/)
    return [{
      source: 'romanite', sourceId: url, url, title, keywords: ['musée', ...(type ? [type] : [])],
      description: pick(card, /class="event-card__excerpt">\s*<span[^>]*>[^<]*<\/span>([\s\S]*?)<\/p>/),
      isFree: /class="event-card__free"/.test(card) ? true : null,
      venue: 'Musée de la Romanité', address: '16 boulevard des Arènes', city: 'Nîmes', postcode: '30000', lat: 43.8344, lon: 4.3608,
      image: attr(card, /<img[^>]*src="([^"]+)"/), occurrences: parseDates(date.replace(/\s+/g, ' '), today),
    }]
  })
}

export const romanite: Source = {
  id: 'romanite',
  label: 'Musée de la Romanité',
  local: true,
  async collect(today, cache) {
    const first = await getText(AGENDA)
    const last = Math.max(1, ...[...first.matchAll(/\/agenda\/page\/(\d+)/g)].map(m => Number(m[1])))
    const pages = [first, ...await pool(Array.from({ length: last - 1 }, (_, i) => `${AGENDA}/page/${i + 2}`), 3, getText)]
    const byUrl = new Map<string, EventInput>()
    for (const e of pages.flatMap(h => parseCards(h, today))) {
      const seen = byUrl.get(e.sourceId)
      if (seen) seen.occurrences.push(...e.occurrences)
      else byUrl.set(e.sourceId, e)
    }
    if (!byUrl.size) throw new Error("Aucune carte lue : la structure de l'agenda a dû changer")
    const events = [...byUrl.values()]
    await pool(events, 3, async e => {
      const d = await cache.read(e.sourceId, `${PARSER}:${today}`, h => ({
        text: pick(h ?? '', /class="mrn-event-info__info[^"]*">([\s\S]*?)<\/div>\s*<\/div>/),
        price: pick(h ?? '', /class="mrn-event-info__extra[^"]*">([\s\S]*?)<\/div>/)?.split('\n').filter(l => /€|gratuit|tarif/i.test(l)).join(' '),
      }))
      if (d.text) e.description = d.text
      if (d.price) { e.price = d.price; if (e.isFree === null) e.isFree = undefined }
    })
    return events
  },
}
