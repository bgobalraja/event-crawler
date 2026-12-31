// Sauvegarde et restauration de la base.
//
// Un dossier de sauvegarde contient :
//   base.db           toute la base, dans un seul fichier SQLite
//   sauvegarde.json   version du code, nombre de lignes, empreinte du fichier
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { DB_PATH, openDb } from './db.ts'

const FORMAT = 1
const ROOT = resolve(import.meta.dirname, '..')

/** Une erreur prévue : son message suffit, sans la pile d'appels. */
export class Stop extends Error {}

export interface Manifest { format: number; date: string; commit: string | null; rows: Record<string, number>; sha256: string }
export type Copy = { state: 'aucune' } | { state: 'faite'; dir: string } | { state: 'échec'; detail: string }
export interface Backup { dir: string; manifest: Manifest; copy: Copy }

export const backupsDir = () => resolve(ROOT, process.env.SAUVEGARDES_DOSSIER || '../event-crawler-sauvegardes')

/** Les sauvegardes terminées, de la plus ancienne à la plus récente. */
export function listBackups(): string[] {
  const dir = backupsDir()
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter(n => !n.endsWith('.partiel')).map(n => join(dir, n))
    .filter(p => existsSync(join(p, 'sauvegarde.json'))).sort()
}

function stamp(): string {
  const d = new Date()
  const n = (v: number) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${n(d.getMonth() + 1)}-${n(d.getDate())}_${n(d.getHours())}${n(d.getMinutes())}${n(d.getSeconds())}`
}

const hash = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

/** Nombre de lignes par table, sans les tables internes de la recherche plein texte. */
function countRows(db: DatabaseSync): Record<string, number> {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_fts%' ORDER BY name").all() as { name: string }[]
  return Object.fromEntries(tables.map(({ name }) => [name, (db.prepare(`SELECT count(*) AS n FROM "${name}"`).get() as { n: number }).n]))
}

/** Relit une sauvegarde et vérifie qu'elle est intacte. */
export function verify(dir: string): Manifest {
  const file = join(dir, 'sauvegarde.json')
  if (!existsSync(file)) throw new Stop(`Ce n'est pas une sauvegarde : ${dir}`)
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as Manifest
  if (manifest.format !== FORMAT) throw new Stop(`Format de sauvegarde inconnu : ${manifest.format}`)
  const base = join(dir, 'base.db')
  if (!existsSync(base) || hash(base) !== manifest.sha256) throw new Stop(`Sauvegarde abîmée, fichier manquant ou modifié : ${base}`)
  return manifest
}

/** Sauvegarde la base dans un dossier daté, puis la relit. L'application peut rester ouverte. */
export async function createBackup({ reason, commit = null, dbPath = DB_PATH }: { reason?: string; commit?: string | null; dbPath?: string } = {}): Promise<Backup> {
  if (!existsSync(dbPath)) throw new Stop(`Aucune base à sauvegarder : ${dbPath}`)
  const final = join(backupsDir(), stamp() + (reason ? `-${reason}` : ''))
  const dir = `${final}.partiel`
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    const base = join(dir, 'base.db')
    // Pas de simple copie du fichier : les dernières écritures peuvent être encore dans events.db-wal.
    const source = new DatabaseSync(dbPath, { readOnly: true })
    try { await backup(source, base) } finally { source.close() }
    const copied = new DatabaseSync(base)
    let rows: Record<string, number>
    try {
      copied.exec('PRAGMA journal_mode = DELETE') // un seul fichier, sans -wal ni -shm à côté
      const { integrity_check } = copied.prepare('PRAGMA integrity_check').get() as { integrity_check: string }
      if (integrity_check !== 'ok') throw new Stop(`La base est abîmée : ${integrity_check}`)
      rows = countRows(copied)
    } finally { copied.close() }
    const manifest: Manifest = { format: FORMAT, date: new Date().toISOString(), commit, rows, sha256: hash(base) }
    writeFileSync(join(dir, 'sauvegarde.json'), JSON.stringify(manifest, null, 2))
    verify(dir)
    renameSync(dir, final)
    return { dir: final, manifest, copy: copyElsewhere(final) }
  } catch (e) {
    rmSync(dir, { recursive: true, force: true })
    throw e
  }
}

/** Copie la sauvegarde hors du Mac si SAUVEGARDES_COPIE est réglé. Un échec n'annule rien. */
function copyElsewhere(dir: string): Copy {
  const target = process.env.SAUVEGARDES_COPIE
  if (!target) return { state: 'aucune' }
  // Le dossier doit déjà exister : sinon un disque débranché serait remplacé par un dossier local.
  if (!existsSync(target)) return { state: 'échec', detail: `${target} est introuvable` }
  const final = join(target, basename(dir))
  try {
    cpSync(dir, `${final}.partiel`, { recursive: true })
    verify(`${final}.partiel`)
    renameSync(`${final}.partiel`, final)
    return { state: 'faite', dir: final }
  } catch (e) {
    rmSync(`${final}.partiel`, { recursive: true, force: true })
    return { state: 'échec', detail: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * Remplace le contenu de la base par la sauvegarde. L'appelant a sauvegardé et demandé confirmation.
 * SQLite écrit dans la base existante : une application ouverte voit aussitôt le nouveau contenu.
 */
export async function restoreBackup(dir: string, dbPath = DB_PATH): Promise<void> {
  const manifest = verify(dir)
  mkdirSync(dirname(dbPath), { recursive: true })
  const source = new DatabaseSync(join(dir, 'base.db'), { readOnly: true })
  try { await backup(source, dbPath) } catch (e) {
    throw new Stop(`La base n'a pas été remplacée, sans doute parce qu'une collecte est en cours. Réessaie dans un instant. (${(e as Error).message})`)
  } finally { source.close() }
  const db = openDb(dbPath) // crée aussi les tables ajoutées depuis la sauvegarde
  try {
    const rows = countRows(db)
    const gaps = Object.entries(manifest.rows).filter(([t, n]) => rows[t] !== n)
    if (gaps.length) throw new Stop(`Restauration incomplète : ${gaps.map(([t, n]) => `${t} ${rows[t]} au lieu de ${n}`).join(', ')}`)
  } finally { db.close() }
}
