import { parseDates } from '../dates.ts'
import { attr, pick } from '../html.ts'
import { getText } from '../http.ts'
import { stripHtml } from '../normalize.ts'
import type { EventInput, Occurrence, Source } from '../types.ts'

const SITE = 'https://www.lamaison-cdcn.fr'
const PARSER = 1

const AUTUMN = /\b(août|septembre|octobre|novembre|décembre)\b/i
/** Les dates n'ont pas d'année : celle de la saison, lue dans l'adresse "/saison-2026-2027/", la donne. */
export function withYear(text: string, url: string): string {
  const [, y1, y2] = /\/saison-(\d{4})-(\d{4})\//.exec(url) ?? []
  if (!y1 || /\b\d{4}\b/.test(text)) return text
  return text.replace(/(\d{1,2}(?:er)?) (janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)/gi, (m, _d, month) => `${m} ${AUTUMN.test(month) ? y1 : y2}`)
}

export function parsePage(html: string, url: string, today: string): EventInput | null {
  const title = pick(html, /<h1[^>]*>([\s\S]*?)<\/h1>/)
  const infos = html.split('class="art-infos"')[1]?.split('<!-- Footer')[0] ?? ''
  const flat = (t?: string) => stripHtml(t ?? '').replace(/\s+/g, ' ')
  const read = (t: string) => parseDates(withYear(t, url), today)
  // Les séances ont leur horaire dans la colonne de droite ; la période sous le titre sert si elle va plus loin.
  const sessions = [...infos.matchAll(/<li class="bold">([\s\S]*?)<\/li>/g)].flatMap(m => read(flat(m[1])))
  const period = read(flat(/<\/h1>(?:(?!<\/div>)[\s\S])*?<h3>([\s\S]*?)<\/h3>/.exec(html)?.[1]))
  const last = (o: Occurrence[]) => o.map(x => x.end.slice(0, 10)).sort().at(-1) ?? ''
  const occurrences = last(sessions) >= last(period) ? sessions : period
  if (!title || !occurrences.length) return null
  const map = stripHtml(attr(html, /href="https:\/\/www\.google\.fr\/maps\/dir\/\/([^"]*)"/) ?? '')
  const [, address, postcode, city] = /^(.*?),?\s*(\d{5})\s+(.+)$/.exec(map) ?? []
  const image = attr(html, /class="art-img">\s*<img src="([^"]+)"/)
  return {
    source: 'maison-danse', sourceId: url, url, title,
    description: pick(html, /class="art-content">([\s\S]*?)<div class="art-infos">/), keywords: ['danse'],
    price: pick(infos, /(Tarif[^<]*|Gratuit[^<]*|Entrée libre[^<]*)/),
    venue: pick(infos, /<li class="bold">[\s\S]*?<\/li>\s*<li>([\s\S]*?)<\/li>/),
    address: address || undefined, postcode, city: city ?? 'Uzès', image: image && new URL(image, SITE).href, occurrences,
  }
}

export const maisonDanse: Source = {
  id: 'maison-danse',
  label: 'La Maison danse, Uzès',
  local: true,
  async collect(today, cache) {
    const urls = [...(await getText(`${SITE}/sitemap.xml`)).matchAll(/<loc>([^<]+\/saison-[^<]*\/article\/[^<]+)<\/loc>/g)].map(m => m[1])
    if (!urls.length) throw new Error('Aucune page de saison dans le plan du site : sa structure a dû changer')
    const events: EventInput[] = []
    for (const u of urls) {
      // Une requête par seconde, comme le demande le robots.txt du site.
      await new Promise(r => setTimeout(r, 1000))
      const e = await cache.read(u, `${PARSER}:${today}`, h => h === null ? null : parsePage(h, u, today))
      if (e) events.push(e)
    }
    return events
  },
}
