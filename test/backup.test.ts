import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createBackup, listBackups, restoreBackup, verify } from '../src/backup.ts'
import { openDb, upsert } from '../src/db.ts'
import { search } from '../src/search.ts'

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sauvegarde-'))
  process.env.SAUVEGARDES_DOSSIER = join(dir, 'sauvegardes')
  delete process.env.SAUVEGARDES_COPIE
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'events.db')
  const add = (db: ReturnType<typeof openDb>, id: string, title: string) =>
    upsert(db, { source: 'perso', sourceId: id, title, occurrences: [{ start: '2090-01-05T20:00', end: '2090-01-05T22:00' }] })
  return { dir, dbPath, add }
}
const titles = (db: ReturnType<typeof openDb>, q?: string) => search(db, { q }).events.map((e: any) => e.title)

test('sauvegarde puis restauration, application ouverte', async t => {
  const { dbPath, add } = setup(t)
  const db = openDb(dbPath)
  t.after(() => db.close())
  add(db, '1', 'Soirée jeux')
  const saved = await createBackup({ dbPath })
  assert.equal(saved.manifest.rows.events, 1)
  assert.deepEqual(readdirSync(saved.dir).sort(), ['base.db', 'sauvegarde.json'])
  assert.deepEqual(listBackups(), [saved.dir])

  db.exec('DELETE FROM events; DELETE FROM events_fts')
  add(db, '2', 'Concert')
  await restoreBackup(saved.dir, dbPath)
  assert.deepEqual(titles(db), ['Soirée jeux'])
  assert.deepEqual(titles(db, 'jeux'), ['Soirée jeux'])
  add(db, '3', 'Marché') // la connexion ouverte peut encore écrire
  assert.equal(titles(db).length, 2)
})

test('restauration quand la base a disparu', async t => {
  const { dir, dbPath, add } = setup(t)
  const db = openDb(dbPath)
  add(db, '1', 'Soirée jeux')
  db.close()
  const saved = await createBackup({ dbPath })
  const other = join(dir, 'neuf', 'events.db')
  await restoreBackup(saved.dir, other)
  const restored = openDb(other)
  assert.deepEqual(titles(restored), ['Soirée jeux'])
  restored.close()
})

test('une sauvegarde abîmée est refusée sans toucher à la base', async t => {
  const { dbPath, add } = setup(t)
  const db = openDb(dbPath)
  t.after(() => db.close())
  add(db, '1', 'Soirée jeux')
  const saved = await createBackup({ dbPath })
  add(db, '2', 'Concert')
  appendFileSync(join(saved.dir, 'base.db'), 'x')
  assert.throws(() => verify(saved.dir), /abîmée/)
  await assert.rejects(restoreBackup(saved.dir, dbPath), /abîmée/)
  assert.equal(titles(db).length, 2)
})

test('restauration refusée pendant une écriture, sans rien changer', async t => {
  const { dbPath, add } = setup(t)
  const db = openDb(dbPath)
  t.after(() => db.close())
  add(db, '1', 'Soirée jeux')
  const saved = await createBackup({ dbPath })
  add(db, '2', 'Concert')
  db.exec('BEGIN IMMEDIATE')
  await assert.rejects(restoreBackup(saved.dir, dbPath), /n'a pas été remplacée/)
  db.exec('ROLLBACK')
  assert.equal(titles(db).length, 2)
})

test('copie sur un autre disque, et disque débranché', async t => {
  const { dir, dbPath, add } = setup(t)
  const db = openDb(dbPath)
  t.after(() => db.close())
  add(db, '1', 'Soirée jeux')
  const disk = join(dir, 'disque')
  process.env.SAUVEGARDES_COPIE = disk
  const alone = await createBackup({ reason: 'seule', dbPath })
  assert.equal(alone.copy.state, 'échec')
  assert.ok(existsSync(alone.dir) && !existsSync(disk))
  mkdirSync(disk)
  const both = await createBackup({ reason: 'double', dbPath })
  assert.equal(both.copy.state, 'faite')
  verify(join(disk, basename(both.dir)))
  delete process.env.SAUVEGARDES_COPIE
})
