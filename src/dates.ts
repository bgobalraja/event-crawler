import type { Occurrence } from './types.ts'
import { plain } from './normalize.ts'

const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre']
const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
const DAY = `(?:(?:${DAYS.join('|')}) )?`
const DATE = `(\\d{1,2})(?:er)?(?:(?: (${MONTHS.join('|')})|/(\\d{1,2}))(?:[ /](\\d{4}))?)?`
const RANGE = new RegExp(`\\bdu ${DAY}${DATE} au ${DAY}${DATE}`)
const SINGLE = new RegExp(`(\\d{1,2})(?:er)? (${MONTHS.join('|')})(?: (\\d{4}))?|(\\d{1,2})/(\\d{1,2})/(\\d{4})`)
const HOUR = '(\\d{1,2}) ?h ?(\\d{2})?'

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const hhmm = (h: string, m = '00') => `${h.padStart(2, '0')}:${m}`
export const addDays = (day: string, n: number): string => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
export const weekday = (day: string): number => new Date(`${day}T12:00:00Z`).getUTCDay()

/** "de 10h à 13h et de 14h à 15h30" → deux créneaux ; "à partir de 20h" → un début sans fin connue. */
export function parseHours(text: string): [string, string][] {
  const t = plain(text)
  const slots = [...t.matchAll(new RegExp(`${HOUR} (?:a|-) ${HOUR}`, 'g'))].map(m => [hhmm(m[1], m[2]), hhmm(m[3], m[4])] as [string, string])
  if (slots.length) return slots
  return [...t.matchAll(new RegExp(`\\ba (?:partir de )?${HOUR}`, 'g'))].map(m => [hhmm(m[1], m[2]), hhmm(m[1], m[2])])
}

/** Sans horaire connu, l'événement couvre la journée. Une fin avant le début passe au lendemain. */
export function occurrences(day: string, slots: [string, string][]): Occurrence[] {
  if (!slots.length) return [{ start: `${day}T00:00`, end: `${day}T23:59` }]
  return slots.map(([a, b]) => ({ start: `${day}T${a}`, end: `${b < a ? addDays(day, 1) : day}T${b}` }))
}

/** Une période devient une occurrence par jour concerné, ou un seul bloc si c'est ouvert presque tous les jours. */
export function expand(from: string, to: string, days: Set<number>, slots: [string, string][]): Occurrence[] {
  const daily = days.size === 0 || days.size >= 5
  const long = addDays(from, 6) < to
  if (daily && long) return [{ start: `${from}T${slots[0]?.[0] ?? '00:00'}`, end: `${to}T${slots.at(-1)?.[1] ?? '23:59'}` }]
  const out: Occurrence[] = []
  for (let d = from, i = 0; d <= to && i < 1200; d = addDays(d, 1), i++)
    if (!days.size || days.has(weekday(d))) out.push(...occurrences(d, slots))
  return out
}

/** Lit les phrases de dates des sites touristiques, une ligne par période. `today` sert à deviner une année absente. */
export function parseDates(text: string, today: string): Occurrence[] {
  const guess = (m: number, d: number) => {
    const y = Number(today.slice(0, 4))
    return iso(y, m, d) < addDays(today, -60) ? y + 1 : y
  }
  return text.split('\n').flatMap(line => {
    const t = plain(line).replace(/\s+/g, ' ').trim()
    if (/^\(?(sauf|ferme)/.test(t)) return []
    const slots = parseHours(t)
    const r = RANGE.exec(t)
    if (r) {
      const m2 = r[6] ? MONTHS.indexOf(r[6]) + 1 : Number(r[7]), d2 = Number(r[5])
      const m1 = r[2] ? MONTHS.indexOf(r[2]) + 1 : r[3] ? Number(r[3]) : m2, d1 = Number(r[1])
      if (!m2) return []
      const y2 = r[8] ? Number(r[8]) : guess(m2, d2)
      const y1 = r[4] ? Number(r[4]) : iso(y2, m1, d1) > iso(y2, m2, d2) ? y2 - 1 : y2
      // "sauf les mardis" ne doit pas compter comme "le mardi".
      const rest = t.slice(r.index + r[0].length).replace(/\(?sauf.*/, '')
      const days = new Set(DAYS.flatMap((d, i) => new RegExp(`\\b${d}s?\\b`).test(rest) ? [i] : []))
      if (/week-?ends?/.test(rest)) { days.add(6); days.add(0) }
      return expand(iso(y1, m1, d1), iso(y2, m2, d2), days, slots)
    }
    const s = SINGLE.exec(t)
    if (!s) return []
    const m = s[2] ? MONTHS.indexOf(s[2]) + 1 : Number(s[5]), d = Number(s[1] ?? s[4])
    return occurrences(iso(s[3] || s[6] ? Number(s[3] ?? s[6]) : guess(m, d), m, d), slots)
  })
}
