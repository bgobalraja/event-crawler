// Remplace le contenu de la base par une sauvegarde : npm run db:restore <nom> [-- --oui]
import { existsSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { backupsDir, createBackup, listBackups, restoreBackup, Stop, verify } from '../src/backup.ts'
import { DB_PATH } from '../src/db.ts'
import { command, confirm, currentCommit, summarize } from './lib.ts'

await command(async () => {
  const args = process.argv.slice(2)
  const choice = args.find(a => !a.startsWith('--'))
  if (!choice) {
    const names = listBackups().map(p => `  ${basename(p)}`)
    console.log(names.length ? `Quelle sauvegarde ? npm run db:restore <nom>\n${names.join('\n')}` : `Aucune sauvegarde dans ${backupsDir()}.`)
    return
  }
  const named = join(backupsDir(), choice)
  const dir = existsSync(named) ? named : resolve(choice)
  const { date } = verify(dir)
  if (!args.includes('--oui')) await confirm(`Le contenu actuel de la base sera remplacé par la sauvegarde du ${new Date(date).toLocaleString('fr-FR')}.\nL'état actuel est sauvegardé juste avant.`)

  // Sans base (nouvelle machine, fichier perdu), il n'y a rien à garder.
  let back = ''
  if (existsSync(DB_PATH)) {
    const before = await createBackup({ reason: 'avant-restauration', commit: currentCommit() }).catch(e => {
      throw new Stop(`L'état actuel n'a pas pu être sauvegardé, rien n'a changé : ${e.message}\nSi la base est abîmée, arrête l'application, déplace ${DB_PATH} et ses fichiers -wal et -shm, puis relance.`)
    })
    summarize(before)
    back = `Pour revenir à l'état d'avant : npm run db:restore ${basename(before.dir)}`
  }
  try { await restoreBackup(dir) } catch (e) {
    if (back) console.error(`\nLa restauration s'est arrêtée. ${back}`)
    throw e
  }
  console.log(`\nRestauration terminée et vérifiée. Recharge la page.\n${back}`)
})
