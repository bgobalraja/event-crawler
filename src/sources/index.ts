import type { Source } from '../types.ts'
import { maisonDanse } from './maison-danse.ts'
import { nimesTourisme } from './nimes-tourisme.ts'
import { openagenda } from './openagenda.ts'
import { periscope } from './periscope.ts'
import { romanite } from './romanite.ts'
import { tourismeGard } from './tourisme-gard.ts'

/** Du plus précis au plus général : en cas de doublon, la première source l'emporte. */
export const SOURCES: Source[] = [romanite, periscope, maisonDanse, nimesTourisme, tourismeGard, openagenda]
