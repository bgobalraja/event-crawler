import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage } from 'node:http'
import { collect } from './collect.ts'
import { openDb, transaction, upsert } from './db.ts'
import { toIcs } from './ics.ts'
import { days, facets, search, type Query } from './search.ts'

const db = openDb()
const PORT = Number(process.env.PORT ?? 3030)
const STATIC: Record<string, string> = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' }
const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css' }

const query = (p: URLSearchParams): Query => ({
  q: p.get('q') ?? undefined, from: p.get('from') ?? undefined, to: p.get('to') ?? undefined,
  category: p.getAll('category').filter(Boolean), free: p.get('free') === '1', city: p.get('city') || undefined,
  maxKm: Number(p.get('maxKm')) || undefined, sort: p.get('sort') === 'relevance' ? 'relevance' : 'date',
  limit: Number(p.get('limit')) || undefined, offset: Number(p.get('offset')) || undefined,
})

async function body(req: IncomingMessage): Promise<any> {
  let s = ''
  for await (const c of req) if ((s += c).length > 100_000) throw new Error('Requête trop longue')
  return JSON.parse(s)
}

const DATE = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/
let running: ReturnType<typeof collect> | null = null

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const send = (code: number, data: unknown, type = 'application/json') =>
    res.writeHead(code, { 'content-type': `${type}; charset=utf-8` }).end(type === 'application/json' ? JSON.stringify(data) : data)
  try {
    const route = `${req.method} ${url.pathname}`
    // Refuse les écritures venant d'une autre page web ouverte dans le navigateur.
    if (req.method === 'POST' && req.headers['content-type'] !== 'application/json') return send(415, { error: 'JSON attendu' })
    if (route === 'GET /api/search') return send(200, search(db, query(url.searchParams)))
    if (route === 'GET /api/facets') return send(200, facets(db))
    if (route === 'GET /api/days') {
      const month = url.searchParams.get('month') ?? ''
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return send(400, { error: 'month=YYYY-MM attendu' })
      return send(200, days(db, month, query(url.searchParams)))
    }
    if (route === 'GET /calendar.ics') return send(200, toIcs(db, query(url.searchParams)), 'text/calendar')
    if (route === 'POST /api/collect') return send(200, await (running ??= collect(db).finally(() => { running = null })))
    if (route === 'POST /api/events') {
      const b = await body(req)
      if (typeof b.title !== 'string' || !b.title.trim() || !DATE.test(b.start) || (b.end && !DATE.test(b.end))) return send(400, { error: 'Titre et date de début obligatoires' })
      const text = (k: string) => typeof b[k] === 'string' && b[k].trim() ? b[k].trim() : undefined
      const id = transaction(db, () => upsert(db, {
        source: 'perso', sourceId: randomUUID(), title: b.title, description: text('description'), venue: text('venue'), city: text('city'),
        url: text('url'), price: text('price'), isFree: b.free === true ? true : undefined, occurrences: [{ start: b.start, end: b.end || b.start }],
      }))
      return id ? send(201, { id }) : send(400, { error: 'Événement incomplet' })
    }
    const file = req.method === 'GET' && STATIC[url.pathname]
    if (file) return send(200, await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8'), TYPES[file.split('.').pop()!])
    send(404, { error: 'Introuvable' })
  } catch (e) {
    console.error(e)
    send(e instanceof SyntaxError ? 400 : 500, { error: e instanceof Error ? e.message : 'Erreur' })
  }
})
server.listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}`))
