import { parseDates } from '../dates.ts'
import { attr, num, pick } from '../html.ts'
import { getText, pool } from '../http.ts'
import type { EventInput, Source } from '../types.ts'

const SITEMAP = 'https://nimes-tourisme.com/apidae-sitemap.xml'
const PARSER = 1

export function parsePage(html: string, url: string, today: string): EventInput | null {
  const title = pick(html, /<h1[^>]*>([\s\S]*?)<\/h1>/)
  const dates = pick(html, /class="ouverture[^"]*"[^>]*>\s*<h3[^>]*>[^<]*<\/h3>([\s\S]*?)<\/div>/)
  if (!title || !dates) return null
  const address = [...(/<address[^>]*>([\s\S]*?)<\/address>/.exec(html)?.[1] ?? '').matchAll(/<span>([\s\S]*?)<\/span>/g)].map(m => pick(m[0], /<span>([\s\S]*?)<\/span>/) ?? '')
  const cp = address.findIndex(s => /^\d{5}$/.test(s))
  const under = [...(/id="under-title">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '').matchAll(/<p>([\s\S]*?)<\/p>/g)].map(m => pick(m[0], /<p>([\s\S]*?)<\/p>/) ?? '')
  return {
    source: 'nimes-tourisme', sourceId: url, url, title,
    description: [pick(html, /class="short-desc">([\s\S]*?)<\/div>/), pick(html, /class="long-desc">([\s\S]*?)<\/div>/)].filter(Boolean).join('\n'),
    keywords: under.length > 1 ? [under[0]] : [],
    price: pick(html, /class="tarif [^"]*"[^>]*>\s*<h3[^>]*>[^<]*<\/h3>([\s\S]*?)<\/div>/),
    address: address.slice(0, cp < 0 ? undefined : cp).join(', ') || undefined,
    postcode: address[cp], city: (cp >= 0 ? address[cp + 1] : undefined) ?? under.at(-1),
    lat: num(attr(html, /data-lat="([^"]*)"/)), lon: num(attr(html, /data-lng="([^"]*)"/)),
    image: attr(html, /class="fiche-gallery-item[^>]*>\s*<img src="([^"]*)"/) ?? attr(html, /<img[^>]*id="image-0"[^>]*src="([^"]*)"/),
    occurrences: parseDates(dates, today),
  }
}

export const nimesTourisme: Source = {
  id: 'nimes-tourisme',
  label: 'Office de tourisme de Nîmes',
  local: true,
  async collect(today, cache) {
    const urls = [...(await getText(SITEMAP)).matchAll(/<loc>([^<]+\/profiter\/agenda\/[^<]+)<\/loc>/g)].map(m => m[1])
    if (!urls.length) throw new Error('Aucune fiche dans le plan du site : sa structure a dû changer')
    const events = (await pool(urls, 4, u => cache.read(u, `${PARSER}:${today}`, h => h === null ? null : parsePage(h, u, today)))).filter(e => e !== null)
    if (!events.some(e => e.occurrences.length)) throw new Error('Aucune date lue : la structure des fiches a dû changer')
    return events
  },
}
