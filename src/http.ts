import type { DatabaseSync } from 'node:sqlite'

const AGENT = 'event-crawler/0.1 (agenda personnel)'

export async function getText(url: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(30_000) })
      if (res.ok) return await res.text()
      const err = new Error(`HTTP ${res.status} sur ${url}`)
      if (res.status < 500 && res.status !== 429) throw Object.assign(err, { fatal: true })
      throw err
    } catch (e) {
      if (attempt === 3 || (e as { fatal?: boolean }).fatal) throw e
      await new Promise(r => setTimeout(r, attempt * 1500))
    }
  }
}

export async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  let next = 0
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]) }
  }))
  return out
}

/** Garde le résultat d'une page tant que sa version ne change pas : seules les fiches modifiées sont relues. */
export class PageCache {
  #get; #set; #old
  constructor(db: DatabaseSync) {
    this.#get = db.prepare('SELECT data FROM pages WHERE url = ? AND version = ?')
    this.#old = db.prepare('SELECT data FROM pages WHERE url = ?')
    this.#set = db.prepare('INSERT OR REPLACE INTO pages VALUES (?, ?, ?)')
  }
  /** `parse` reçoit null si la page n'existe plus. */
  async read<T>(url: string, version: string, parse: (html: string | null) => T): Promise<T> {
    const hit = this.#get.get(url, version) as { data: string } | undefined
    if (hit) return JSON.parse(hit.data)
    // Les plans de site citent aussi des fiches retirées (404 ou 410) : on s'en souvient pour ne pas les redemander.
    let html: string | null
    try { html = await getText(url) } catch (e) {
      const gone = /^HTTP (404|410) |redirect count/.test((e as Error).message) || /redirect count/.test(String((e as Error).cause))
      if (!gone) {
        // Panne passagère : mieux vaut l'ancienne version de la fiche que rien.
        const old = this.#old.get(url) as { data: string } | undefined
        if (old) return JSON.parse(old.data)
        throw e
      }
      html = null
    }
    const data = parse(html)
    this.#set.run(url, version, JSON.stringify(data))
    return data
  }
}
