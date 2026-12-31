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

/** Un événement par lieu : la colonne de droite a une liste par lieu, avec ses séances. */
export function parsePage(html: string, url: string, today: string): EventInput[] {
  const title = pick(html, /<h1[^>]*>([\s\S]*?)<\/h1>/)
  if (!title) return []
  const flat = (t?: string) => stripHtml(t ?? '').replace(/\s+/g, ' ')
  const read = (t: string) => parseDates(t, today)
  const infos = html.split('class="art-infos"')[1]?.split('<!-- Footer')[0] ?? ''
  const blocks = infos.split('<ul').slice(1).filter(b => b.includes('<li class="bold">')).map(b => ({
    html: b,
    occurrences: [...b.matchAll(/<li class="bold">([\s\S]*?)<\/li>/g)].flatMap(m => read(withYear(flat(m[1]), url))),
  }))
  if (!blocks.length) blocks.push({ html: '', occurrences: [] })
  const period = read(withYear(flat(/<\/h1>(?:(?!<\/div>)[\s\S])*?<h3>([\s\S]*?)<\/h3>/.exec(html)?.[1]), url))
  const last = (o: Occurrence[]) => o.map(x => x.end).sort().at(-1) ?? ''
  const first = (o: Occurrence[]) => o.map(x => x.start).sort()[0] ?? ''
  // La période sous le titre va parfois plus loin que les séances (une installation) : le dernier lieu la prolonge.
  const latest = blocks.reduce((a, b) => first(b.occurrences) > first(a.occurrences) ? b : a)
  const end = last(period)
  if (end.slice(0, 10) > last(latest.occurrences).slice(0, 10)) {
    const from = first(latest.occurrences).slice(0, 10)
    latest.occurrences = !from ? period : [{ start: `${from}T00:00`, end }]
  }
  const image = attr(html, /class="art-img">\s*<img src="([^"]+)"/)
  return blocks.flatMap(({ html: b, occurrences }, i) => {
    if (!occurrences.length) return []
    const map = stripHtml(attr(b, /href="https:\/\/www\.google\.fr\/maps\/dir\/\/([^"]*)"/) ?? '')
    const [, address, postcode, city] = /^(.*?),?\s*(\d{5})\s+(.+)$/.exec(map) ?? []
    return [{
      source: 'maison-danse', sourceId: i ? `${url}#${i + 1}` : url, url, title,
      description: pick(html, /class="art-content">([\s\S]*?)<div class="art-infos">/), keywords: ['danse'],
      price: pick(b, /(Tarif[^<]*|Gratuit[^<]*|Entrée libre[^<]*)/),
      venue: pick(b, /<li class="bold">[\s\S]*?<\/li>\s*<li>([\s\S]*?)<\/li>/),
      address: address || undefined, postcode, city: city ?? 'Uzès', image: image && new URL(image, SITE).href, occurrences,
    }]
  })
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
      const e = await cache.read(u, `${PARSER}:${today}`, h => h === null ? [] : parsePage(h, u, today))
      events.push(...e)
    }
    if (!events.length) throw new Error('Aucune date lue : la structure des pages a dû changer')
    return events
  },
}
