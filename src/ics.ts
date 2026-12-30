import type { DatabaseSync } from 'node:sqlite'
import { search, type Query } from './search.ts'

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, m => `\\${m}`)
/** RFC 5545 : 75 octets maximum par ligne. */
function fold(line: string): string {
  const out: string[] = []
  let cur = '', size = 0
  for (const c of line) {
    const n = Buffer.byteLength(c)
    if (size + n > 73) { out.push(cur); cur = ' '; size = 1 }
    cur += c; size += n
  }
  return [...out, cur].join('\r\n')
}
const dt = (s: string) => `${s.replace(/[-:]/g, '')}00`

const ZONE = `BEGIN:VTIMEZONE
TZID:Europe/Paris
BEGIN:DAYLIGHT
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
TZNAME:CEST
DTSTART:19700329T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
TZNAME:CET
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
END:VTIMEZONE`.split('\n')

/** Flux iCalendar d'une recherche : chaque date de chaque événement trouvé. */
export function toIcs(db: DatabaseSync, q: Query): string {
  const { events, from } = search(db, { ...q, limit: 1000 })
  const occ = db.prepare('SELECT start, end FROM occurrences WHERE event_id = ? AND end >= ? AND start <= ? ORDER BY start')
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '')
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//event-crawler//FR', 'X-WR-CALNAME:Événements Nîmes', ...ZONE]
  for (const e of events as Record<string, any>[])
    for (const o of occ.all(e.id, from, q.to ? `${q.to}T23:59` : '9999') as { start: string; end: string }[])
      lines.push('BEGIN:VEVENT', `UID:${e.id}-${dt(o.start)}@event-crawler`, `DTSTAMP:${stamp}`,
        `DTSTART;TZID=Europe/Paris:${dt(o.start)}`, `DTEND;TZID=Europe/Paris:${dt(o.end)}`, `SUMMARY:${esc(e.title)}`,
        `LOCATION:${esc([e.venue, e.address, e.city].filter(Boolean).join(', '))}`,
        `DESCRIPTION:${esc([e.price, e.description.slice(0, 800), e.url].filter(Boolean).join('\n'))}`,
        ...(e.url ? [`URL:${e.url}`] : []), 'END:VEVENT')
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n')
}
