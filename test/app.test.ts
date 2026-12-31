import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collect } from '../src/collect.ts'
import { openDb, upsert } from '../src/db.ts'
import { toIcs } from '../src/ics.ts'
import { classify, parseFree, themes, toParis } from '../src/normalize.ts'
import { days, facets, search } from '../src/search.ts'
import { parseDates } from '../src/dates.ts'
import { parsePage as maisonDanse, withYear } from '../src/sources/maison-danse.ts'
import { mapRecord } from '../src/sources/openagenda.ts'
import { parsePage as periscope } from '../src/sources/periscope.ts'
import type { EventInput } from '../src/types.ts'

const ev = (id: string, title: string, day: string, x: Partial<EventInput> = {}): EventInput =>
  ({ source: 'test', sourceId: id, title, city: 'Nîmes', occurrences: [{ start: `${day}T20:00`, end: `${day}T22:00` }], ...x })
const titles = (r: { events: any[] }) => r.events.map(e => e.title)

test('la recherche ignore accents et pluriels, sans confondre jeu et jeudi', () => {
  const db = openDb(':memory:')
  upsert(db, ev('1', 'Soirée jeux de société', '2090-01-05'))
  upsert(db, ev('2', 'Les jeudis de Nîmes', '2090-01-06'))
  assert.deepEqual(titles(search(db, { q: 'soirees jeu' })), ['Soirée jeux de société'])
  assert.deepEqual(titles(search(db, { q: 'jeux' })), ['Soirée jeux de société'])
  assert.equal(search(db, { q: 'nimes' }).total, 2)
  assert.equal(search(db, { q: '"* OR (' }).total, 0 + search(db, { q: 'or' }).total)
  assert.equal(search(db, { q: 'jeux', sort: 'relevance' }).total, 1)
})

test('période, gratuité et prochaine date', () => {
  const db = openDb(':memory:')
  upsert(db, ev('1', 'Expo', '2090-01-01', { price: 'Entrée libre', occurrences: [{ start: '2090-01-01T10:00', end: '2090-01-31T18:00' }] }))
  upsert(db, ev('2', 'Marché de Noël', '2090-01-10', { price: '5 €', occurrences: [{ start: '2090-01-03T10:00', end: '2090-01-03T12:00' }, { start: '2090-01-10T10:00', end: '2090-01-10T12:00' }] }))
  const r = search(db, { from: '2090-01-08', to: '2090-01-12' })
  assert.deepEqual(r.events.map((e: any) => [e.title, e.start, e.dates]), [['Expo', '2090-01-01T10:00', 1], ['Marché de Noël', '2090-01-10T10:00', 1]])
  assert.deepEqual(titles(search(db, { free: true })), ['Expo'])
  assert.deepEqual([days(db, '2090-01', {})['2090-01-03'], days(db, '2090-01', {})['2090-01-04']], [2, 1])
})

test('collecte : doublons entre sources, disparitions, panne sans perte', async () => {
  const db = openDb(':memory:')
  const src = (id: string, f: () => EventInput[]) => ({ id, label: id, collect: async () => f() })
  const a = ev('1', 'Concert', '2090-01-05', { source: 'a' })
  await collect(db, [src('a', () => [a]), src('b', () => [{ ...a, source: 'b', title: 'Concert à NÎMES', city: 'NIMES' }])])
  assert.equal(search(db, {}).total, 1)
  const [r] = await collect(db, [src('a', () => { throw new Error('panne') })])
  assert.equal(r.error, 'panne')
  assert.equal(search(db, {}).total, 1)
  await collect(db, [src('a', () => []), src('b', () => [])])
  assert.equal(search(db, {}).total, 0)
})

test('normalisation', () => {
  assert.equal(toParis('2027-01-05T19:00:00Z'), '2027-01-05T20:00')
  assert.equal(toParis('2027-07-05T00:00:00+02:00'), '2027-07-05T00:00')
  assert.deepEqual(['Entrée libre', 'Gratuit pour les moins de 12 ans', '10 €, gratuit -12 ans', 'Gratuit', undefined].map(parseFree), [true, null, false, true, null])
  assert.equal(classify('Sortie de résidence : cie X', '', ''), 'residence')
  assert.equal(classify('Un soir', '', 'jeux de société pour tous'), 'jeux')
})

test('OpenAgenda et iCalendar', () => {
  const e = mapRecord({ uid: 9, title_fr: 'Été, fête', description_fr: 'a', longdescription_fr: '<p>b &amp; c</p>', timings: '[{"begin":"2090-07-01T18:00:00+02:00","end":"2090-07-01T20:00:00+02:00"}]', location_coordinates: { lat: 43.8367, lon: 4.3601 }, canonicalurl: 'javascript:alert(1)' })!
  assert.equal(e.description, 'a\nb & c')
  const db = openDb(':memory:')
  upsert(db, e)
  assert.equal((search(db, { maxKm: 5 }).events[0] as any).url, null)
  const ics = toIcs(db, {})
  assert.match(ics, /DTSTART;TZID=Europe\/Paris:20900701T180000/)
  assert.match(ics, /SUMMARY:Été\\, fête/)
})

test('dates écrites en français', () => {
  const p = (t: string) => parseDates(t, '2026-12-30').map(o => `${o.start}>${o.end}`)
  assert.deepEqual(p('Mardi 19 janvier 2027, de 10h à 13h et de 14h à 15h30.'), ['2027-01-19T10:00>2027-01-19T13:00', '2027-01-19T14:00>2027-01-19T15:30'])
  assert.deepEqual(p('Samedi 1er mai 2027 à partir de 20h45.'), ['2027-05-01T20:45>2027-05-01T20:45'])
  assert.deepEqual(p('Du 09/02 au 16/02/2027, le mardi de 14h30 à 16h30.'), ['2027-02-09T14:30>2027-02-09T16:30', '2027-02-16T14:30>2027-02-16T16:30'])
  assert.deepEqual(p('Du 07/11/2026 au 14/03/2027 tous les jours de 10h à 18h.'), ['2026-11-07T10:00>2027-03-14T18:00'])
  assert.deepEqual(p('Du samedi 9 au dimanche 10 janvier 2027, à partir de 15h.\nsauf le 1er mai'), ['2027-01-09T15:00>2027-01-09T15:00', '2027-01-10T15:00>2027-01-10T15:00'])
  assert.deepEqual(p('Du 20 décembre au 3 janvier'), ['2026-12-20T00:00>2027-01-03T23:59'])
  assert.deepEqual(p('Vendredi 5 mars 2027 de 22h à 2h'), ['2027-03-05T22:00>2027-03-06T02:00'])
})

test('un loto du comité des fêtes compte aussi comme associatif', () => {
  const db = openDb(':memory:')
  upsert(db, ev('1', 'Super loto', '2090-01-05', { description: 'Organisé par le comité des fêtes.' }))
  upsert(db, ev('2', 'Concert', '2090-01-05', { description: 'En association avec Paloma.' }))
  upsert(db, ev('3', 'Atelier danse', '2090-01-05', { description: 'Autour de leur résidence croisée à Nîmes.' }))
  assert.deepEqual(titles(search(db, { category: ['associatif'] })), ['Super loto'])
  assert.deepEqual(titles(search(db, { category: ['residence', 'concert'] })), ['Concert', 'Atelier danse'])
  assert.deepEqual(themes('Théâtre', 'Une résidence de création'), ['residence'])
  assert.deepEqual(titles(search(db, { category: ['jeux'], q: 'loto' })), ['Super loto'])
  assert.deepEqual(facets(db).categories.filter(c => c.name === 'associatif' || c.name === 'residence').map(c => c.n), [1, 1])
})

test('Périscope : résidence, lieu et heure de fin par défaut', () => {
  const page = (ld: object, cls: string) => `<div class="${cls}"></div><script type="application/ld+json">${JSON.stringify({ '@type': 'Event', ...ld })}</script>`
  const r = periscope(page({ name: 'Résidence - Cie X', startDate: '2027-2-15T10:00+1:00', endDate: '2027-2-20T19:00+1:00', description: 'Théâtre' }, 'event_type-residences event_type_2-au-periscope'), 'https://x/1')!
  assert.deepEqual([r.category, r.venue, r.occurrences], ['residence', 'Théâtre Le Périscope', [{ start: '2027-02-15T10:00', end: '2027-02-20T19:00' }]])
  assert.match(r.description!, /demande au théâtre/)
  const s = periscope(page({ name: 'FANTÔME', startDate: '2026-10-3T20:00+1:00', endDate: '2026-10-3T23:59+1:00', description: '1hGRATUITSpectacle', location: [{ name: 'Mont Duplan', address: { streetAddress: '2 Allée de la Corderie, 30000 Nîmes' } }] }, 'event_type_2-hors-les-murs'), 'https://x/2')!
  assert.deepEqual([s.venue, s.address, s.postcode, s.city, s.isFree, s.occurrences[0].end], ['Mont Duplan', '2 Allée de la Corderie', '30000', 'Nîmes', true, '2026-10-03T20:00'])
  assert.equal(periscope('<script type="application/ld+json">{"@type":"Event","name":"a\\d"}</script>', 'https://x/3'), null)
})

test('Maison danse : année de la saison et période qui dépasse la première séance', () => {
  const url = 'https://www.lamaison-cdcn.fr/saison-2026-2027/article/la-machine'
  assert.equal(withYear('Du 29 octobre au 4 janvier', url), 'Du 29 octobre 2026 au 4 janvier 2027')
  const page = (h3: string, ...uls: string[]) => `<h1>LA MACHINE</h1><h2>V. G.</h2><h3>${h3}</h3><div class="art-infos">${uls.join('')}`
  const ul = (day: string, venue: string, city: string) => `<ul><li class="bold">${day}</li><li>${venue}</li><li><a href="https://www.google.fr/maps/dir//Médiathèque, 1 rue X, 30700 ${city}"></a></li></ul>`
  const read = (html: string) => maisonDanse(html, url, '2026-12-31').map(e => [e.sourceId.slice(url.length), e.venue, e.city, ...e.occurrences.map(o => `${o.start}>${o.end}`)])
  assert.deepEqual(read(page('Du \n29&nbsp;octobre&nbsp;au 4&nbsp;janvier', ul('jeudi 29 octobre à 16h00', 'A', 'Uzès'), ul('vendredi 27 novembre à 14h30', 'B', 'Saint-Siffret'))),
    [['', 'A', 'Uzès', '2026-10-29T16:00>2026-10-29T16:00'], ['#2', 'B', 'Saint-Siffret', '2026-11-27T00:00>2027-01-04T23:59']])
  assert.deepEqual(read(page('Le 10 janvier', ul('dimanche 10 janvier à 14h30', 'A', 'Uzès'))), [['', 'A', 'Uzès', '2027-01-10T14:30>2027-01-10T14:30']])
})
