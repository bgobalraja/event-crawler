import type { Category } from './types.ts'

export const NIMES = { lat: 43.8367, lon: 4.3601 }
export const RADIUS_KM = Number(process.env.RADIUS_KM ?? 30)

const paris = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

/** Instant ISO (avec décalage) → heure murale de Paris "YYYY-MM-DDTHH:MM". */
export const toParis = (d: string | Date): string => paris.format(new Date(d)).replace(' ', 'T')

export const plain = (s: string): string =>
  s.normalize('NFD').replace(/\p{M}/gu, '').replace(/œ/g, 'oe').replace(/Œ/g, 'OE').toLowerCase()

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', ecirc: 'ê', rsquo: '’', laquo: '«', raquo: '»', hellip: '…' }
export const decode = (s: string): string =>
  s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (m, hex, dec, name) => {
    const code = hex ? parseInt(hex, 16) : dec ? Number(dec) : 0
    if (code) return code <= 0x10ffff ? String.fromCodePoint(code) : m
    return ENTITIES[name] ?? m
  })

export const stripHtml = (s: string): string =>
  decode(s.replace(/<(br|\/p|\/li|\/div)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim()

/** Première règle qui correspond, le titre passant avant le reste. */
const RULES: [Category, RegExp][] = [
  ['pratique', /don (du|de) sang|stage de sensibilisation|securite routiere|offres? d.emploi|metiers? d|forum (de l.)?emploi|recrutement|job dating|permis a points|reunion d.information/],
  ['residence', /\bresidences? (d.)?(artist|artiste|creation|territoire)|sortie de residence|artistes? en residence/],
  ['jeux', /\bjeux? de (societe|role|plateau|cartes|piste)|\bludotheque|soirees? jeux|apres.midi jeux|\bescape game|\bloto\b|\bbelote|\btarot\b|\bechecs\b|jeux? video|ludimes|game art/],
  ['marche', /\bmarches? (de|du|aux|des|nocturne|paysan|artisanal|hebdo|provencal|traditionnel)|\bbrocante|vide.grenier|\bbraderie|\bfoires?\b|\bmarches?$|\bpuces\b/],
  ['concert', /\bconcerts?\b|\brecital|\bjazz\b|\bchorale|\borchestre|\bdj set\b|\bdj\b|\brock\b|flamenco|\btour\b|\bpaloma\b|karaoke|blind test|scene ouverte|\bfanfare/],
  ['fete', /\bfete (de|du|votive|foraine|nationale|locale|patronale)|\bfetes\b|\bferias?\b|\bcarnaval|feu d.artifice|\babrivado|\bbandido|\bbal\b|reveillon|soiree dansante|nouvel an|camarguaise|\bmanade|medievale/],
  ['visite', /\bvisites? (guidee|commentee|libre|flash|theatralisee|decouverte)|\bbalade|\brandonnee|\bvisites?\b/],
  ['atelier', /\bateliers?\b|\bstages?\b|\binitiation\b|\bcours\b/],
  ['jeune-public', /jeune public|\bmarionnette|\bcontes?\b|\benfants\b|tout.petits/],
  ['spectacle', /\bspectacle|\btheatre\b|\bdanse\b|\bcirque\b|\bhumour|\bcomedie\b|\bcomedy\b|\bopera\b|\bimpro\b|one.(wo)?man.show|\bcinema\b|\bprojection\b|\btournee\b/],
  ['conference', /\bconference|\bdebat\b|\brencontres?\b|\bdedicace|\blecture\b|\bdictee|cafe philo/],
  ['musee-expo', /\bexpositions?\b|\bexpo\b|photograph|camera obscura|\bmusees?\b|\bvernissage|\bgalerie/],
  ['gourmand', /degustation|\btruffes?\b|vigneron|gourmand|\bvins?\b|\brepas\b|\bdejeuner|\bdiner\b|\bolives?\b/],
  ['associatif', /\bassociati(on|f|ve)|\bbenevol|\bcollecte\b|\bsolidaire|repair cafe|cafe associatif/],
  ['sport', /\bcourse\b|\btournoi\b|\bmatch\b|\btrail\b|\byoga\b|\bsport/],
]
export function classify(title: string, keywords: string, description: string, venue = ''): Category {
  // Une longue description cite trop de choses pour dire ce qu'est l'événement.
  for (const text of [plain(title), plain(keywords), plain(description.slice(0, 200)), plain(venue)]) {
    const hit = RULES.find(([, re]) => re.test(text))
    if (hit) return hit[0]
  }
  return 'autre'
}

/** Thèmes qui s'ajoutent à la catégorie : un loto du comité des fêtes est à la fois un jeu et un rendez-vous associatif. */
const THEMES: [Category, RegExp][] = [
  ['associatif', /(?<!\ben |\bmaison des )\bassociations?\b(?! (d.(idees|images)|avec|de (mots|couleurs|malfaiteurs)))|\bassociati(f|ve)s?\b|\bcomites? des fetes\b|\bbenevoles?\b|\bfoyer rural\b/],
  ['residence', /\bresidences? (d.|de )?(artist|creation|recherche|territoire|ecriture|choregraph|theatral|musical|croisee)|\b(sortie|restitution|fin) de (leur |la )?residence|\bartistes? en residence|\b(accueillie?s?|compagnies?|collectif) en residence/],
]
export const THEME_NAMES = THEMES.map(([t]) => t)
export const isTheme = (c: string): boolean => (THEME_NAMES as string[]).includes(c)
/** Seul le début du texte compte : la fin cite souvent partenaires et parcours des artistes. */
export const themes = (title: string, description: string): Category[] => {
  const text = plain(`${title}\n${description.slice(0, 500)}`)
  return THEMES.filter(([, re]) => re.test(text)).map(([t]) => t)
}

/** true / false seulement si le texte tarifaire est clair, sinon null. */
export function parseFree(text?: string): boolean | null {
  if (!text) return null
  const t = plain(text)
  if (/\d\s*(€|euros?)|€\s*\d|payant|entree musee/.test(t)) return false
  if (/gratuit\w*\s+(pour|aux?|jusqu|sous|-|<|moins)/.test(t) && !/gratuit\w*\s+(pour|a) tous/.test(t)) return null
  if (/non gratuit|pas gratuit/.test(t)) return false
  return /gratuit|entree libre|acces libre|participation libre|prix libre/.test(t) ? true : null
}

export function distanceKm(lat?: number | null, lon?: number | null): number | null {
  if (lat == null || lon == null) return null
  const r = Math.PI / 180
  const a = Math.sin(((lat - NIMES.lat) * r) / 2) ** 2 +
    Math.cos(lat * r) * Math.cos(NIMES.lat * r) * Math.sin(((lon - NIMES.lon) * r) / 2) ** 2
  return Math.round(12742 * Math.asin(Math.sqrt(a)) * 10) / 10
}

/** Clé de commune : "NÎMES", "Nimes" et "Nîmes" se valent, "St" aussi avec "Saint". */
export const cityKey = (c?: string | null): string =>
  plain(c ?? '').replace(/\bcedex.*/, '').replace(/[^a-z]+/g, ' ').replace(/\bst\b/g, 'saint').replace(/\bste\b/g, 'sainte').trim()

export const safeUrl = (u?: string | null): string | null => {
  try { return u && /^https?:$/.test(new URL(u).protocol) ? u : null } catch { return null }
}
