import type { PageCache } from './http.ts'
export type Category = 'musee-expo' | 'concert' | 'spectacle' | 'jeux' | 'fete' | 'residence' | 'atelier' | 'associatif' | 'marche' | 'visite' | 'sport' | 'jeune-public' | 'conference' | 'gourmand' | 'pratique' | 'autre'

/** Dates en heure de Paris, "YYYY-MM-DDTHH:MM". Le tri alphabétique est donc chronologique. */
export interface Occurrence { start: string; end: string }

export interface EventInput {
  source: string
  sourceId: string
  title: string
  description?: string
  keywords?: string[]
  category?: Category
  /** null = l'organisateur ne le dit pas */
  isFree?: boolean | null
  price?: string
  venue?: string
  address?: string
  city?: string
  postcode?: string
  lat?: number | null
  lon?: number | null
  url?: string
  image?: string
  occurrences: Occurrence[]
}

export interface Source {
  id: string
  label: string
  /** Source limitée à l'agglomération : ses événements sans position restent affichés. */
  local?: boolean
  /** Doit lever une erreur si la collecte est incomplète : les événements déjà en base sont alors gardés. */
  collect(today: string, cache: PageCache): Promise<EventInput[]>
}
