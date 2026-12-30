const $ = s => document.querySelector(s)
const LABELS = { 'musee-expo': 'Musées et expos', concert: 'Concerts', spectacle: 'Spectacles', jeux: 'Jeux', fete: 'Fêtes', residence: 'Résidences', atelier: 'Ateliers', associatif: 'Associatif', marche: 'Marchés', visite: 'Visites et balades', sport: 'Sport', 'jeune-public': 'Jeune public', conference: 'Conférences et rencontres', gourmand: 'Gourmand', pratique: 'Pratique', autre: 'Autre' }
const PAGE = 50
const f = $('#f')
const cats = new Set()
let month, offset = 0, seq = 0, lastDay

const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k != null)); return n }
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const plus = n => { const d = new Date(); d.setDate(d.getDate() + n); return d }
const fmtDay = s => new Date(`${s.slice(0, 10)}T12:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const short = s => new Date(`${s.slice(0, 10)}T12:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
const time = s => s.slice(11).replace(':', 'h')
const api = async (path, body) => {
  const r = await fetch(path, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const data = await r.json()
  if (!r.ok) throw new Error(data.error)
  return data
}

function params() {
  const p = new URLSearchParams([...new FormData(f)].filter(([, v]) => v))
  for (const c of cats) p.append('category', c)
  return p
}

function card(e, from) {
  const one = e.start.slice(0, 10) === e.end.slice(0, 10)
  const allDay = e.start.endsWith('T00:00') && e.end.endsWith('T23:59')
  const when = !one ? `du ${short(e.start)} au ${short(e.end)}` : e.end > e.start && !allDay ? `${time(e.start)} à ${time(e.end)}` : allDay ? 'horaire à vérifier' : `à partir de ${time(e.start)}`
  const place = [e.venue, e.city, e.distance_km > 3 ? `${Math.round(e.distance_km)} km` : null].filter(Boolean).join(', ')
  const meta = el('p', { className: 'meta' }, [when, place, LABELS[e.category], e.dates > 1 ? `${e.dates} dates` : null].filter(Boolean).join(' · '))
  if (e.is_free === 1) meta.append(' · ', el('span', { className: 'free' }, 'Gratuit'))
  else if (e.price) meta.append(` · ${e.price.slice(0, 80)}`)
  const title = e.url ? el('a', { href: e.url, target: '_blank', rel: 'noopener noreferrer' }, e.title) : e.title
  const d = e.description
  return el('article', {}, el('h3', {}, title), meta, d ? el('p', {}, d.length > 220 ? `${d.slice(0, 220)}…` : d) : null)
}

async function load(more = false) {
  const id = ++seq
  offset = more ? offset + PAGE : 0
  const p = params()
  $('#ics').href = `/calendar.ics?${p}`
  history.replaceState(null, '', `?${p}`)
  p.set('limit', PAGE); p.set('offset', offset)
  const { total, from, events } = await api(`/api/search?${p}`)
  if (id !== seq) return
  if (!more) { $('#list').replaceChildren(); lastDay = null }
  $('#count').textContent = total ? `${total} événement${total > 1 ? 's' : ''}` : 'Aucun événement pour cette recherche. Élargis la période ou retire un filtre.'
  const byDate = p.get('sort') !== 'relevance' || !p.get('q')
  for (const e of events) {
    const day = e.start < from ? 'En ce moment' : fmtDay(e.start)
    if (byDate && day !== lastDay) $('#list').append(el('h2', {}, lastDay = day))
    $('#list').append(card(e, from))
    if (!byDate) $('#list').lastChild.querySelector('.meta').prepend(`${short(e.start)} · `)
  }
  $('#more').hidden = offset + events.length >= total
  if (!more) await grid()
}

async function grid() {
  const id = seq
  const p = params(); p.delete('from'); p.delete('to')
  const counts = await api(`/api/days?month=${iso(month).slice(0, 7)}&${p}`)
  if (id !== seq) return
  $('#mname').textContent = month.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })
  const first = (new Date(month.getFullYear(), month.getMonth(), 1).getDay() + 6) % 7
  const n = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const sel = f.from.value && f.from.value === f.to.value ? f.from.value : null
  $('#grid').replaceChildren(...['L', 'M', 'M', 'J', 'V', 'S', 'D'].map(d => el('span', {}, d)), ...Array.from({ length: first }, () => el('i')),
    ...Array.from({ length: n }, (_, i) => {
      const k = `${iso(month).slice(0, 8)}${String(i + 1).padStart(2, '0')}`
      return el('button', { type: 'button', disabled: !counts[k], className: k === sel ? 'sel' : '', title: `${counts[k] ?? 0} événements`, onclick: () => period(k, k) }, String(i + 1), el('small', {}, String(counts[k] ?? '')))
    }))
}

function period(from, to) { f.from.value = from; f.to.value = to; mark(); load() }
function presets() {
  const today = new Date(), d = today.getDay()
  return { all: ['', ''], today: [iso(today), iso(today)], weekend: [iso(plus(d === 0 ? 0 : d === 6 ? 0 : 6 - d)), iso(plus((7 - d) % 7))], week: [iso(today), iso(plus(6))] }
}
function mark() {
  const p = presets()
  for (const b of $('#when').querySelectorAll('button')) b.setAttribute('aria-pressed', p[b.dataset.w].join() === `${f.from.value},${f.to.value}`)
}

async function sidebar() {
  const { categories, cities, runs } = await api('/api/facets')
  $('#cats').replaceChildren(...categories.map(c => {
    const b = el('button', { type: 'button', onclick: () => { cats.has(c.name) ? cats.delete(c.name) : cats.add(c.name); b.setAttribute('aria-pressed', cats.has(c.name)); load() } }, `${LABELS[c.name] ?? c.name} (${c.n})`)
    b.setAttribute('aria-pressed', cats.has(c.name))
    return b
  }))
  const cur = f.city.value || new URLSearchParams(location.search).get('city')
  f.city.replaceChildren(el('option', { value: '' }, 'Toutes les communes'), ...cities.map(c => el('option', { value: c.name }, `${c.name} (${c.n})`)))
  f.city.value = cur ?? ''
  if (f.city.selectedIndex < 0) f.city.value = ''
  $('#runs').replaceChildren(...runs.map(r => el('div', {}, r.error ? `${r.label} : échec, ${r.error}` : `${r.label} : ${r.count} événements, le ${new Date(`${r.at.replace(' ', 'T')}Z`).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`)))
}

let timer
f.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { mark(); load() }, 200) })
f.addEventListener('submit', e => { e.preventDefault(); load() })
$('#when').addEventListener('click', e => { const w = e.target.dataset.w; if (w) period(...presets()[w]) })
for (const [id, n] of [['#prev', -1], ['#next', 1]]) $(id).onclick = () => { month = new Date(month.getFullYear(), month.getMonth() + n, 1); grid() }
$('#more').onclick = () => load(true)
$('#collect').onclick = async e => {
  const b = e.target; b.disabled = true; b.textContent = 'Actualisation…'
  try { await api('/api/collect', {}); await sidebar(); await load() } finally { b.disabled = false; b.textContent = 'Actualiser les sources' }
}
$('#add').onclick = () => { $('#err').textContent = ''; $('#dlg').showModal() }
$('#cancel').onclick = () => $('#dlg').close()
$('#new').addEventListener('submit', async e => {
  e.preventDefault()
  const data = Object.fromEntries(new FormData(e.target)); data.free = data.free === 'on'
  try { await api('/api/events', data); e.target.reset(); $('#dlg').close(); await sidebar(); await load() } catch (x) { $('#err').textContent = x.message }
})

const init = new URLSearchParams(location.search)
for (const c of init.getAll('category')) cats.add(c)
for (const k of ['q', 'from', 'to', 'maxKm', 'sort']) if (init.get(k)) f[k].value = init.get(k)
f.free.checked = init.get('free') === '1'
month = f.from.value ? new Date(`${f.from.value}T12:00`) : new Date()
mark()
await sidebar()
await load()
