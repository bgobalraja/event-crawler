// Met l'application à jour : sauvegarde, nouveau code, puis relance.
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { createBackup, Stop } from '../src/backup.ts'
import { DB_PATH } from '../src/db.ts'
import { command, currentCommit, git, install, runApp, stopApp, summarize } from './lib.ts'

await command(async () => {
  if (git(['status', '--porcelain', '--untracked-files=no'])) throw new Stop("Des fichiers du code sont modifiés ici. Enregistre-les dans git d'abord.")
  const branch = git(['branch', '--show-current'])
  if (!branch) throw new Stop('Aucune branche active : git switch main')
  git(['fetch', 'origin', branch])
  const before = git(['rev-parse', 'HEAD'])
  const after = git(['rev-parse', 'FETCH_HEAD'])

  let restore = ''
  if (existsSync(DB_PATH)) {
    const saved = await createBackup({ reason: 'avant-mise-a-jour', commit: currentCommit() })
    summarize(saved)
    restore = `\n  npm run db:restore ${basename(saved.dir)}`
  }
  // Affiché avant de changer le code : la relance peut aussi échouer.
  console.log(`\nPour revenir à la version d'avant, avec ses données :${restore}\n  git reset --hard ${before.slice(0, 12)}\n`)
  if (before === after) console.log(`Le code de ${branch} est déjà à jour.`)
  else { git(['merge', '--ff-only', after]); install(); console.log('Mise à jour terminée.') }
  if (process.argv.includes('--sans-relance')) return
  await stopApp(Number(process.env.PORT ?? 3030))
  await runApp()
})
