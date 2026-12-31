// Essaie une version du code sans toucher à la base : npm run app:try [branche] [-- --vide]
//
// L'essai a son propre port et sa propre base, copiée de la dernière sauvegarde. Avec une branche,
// le code est pris dans un dossier voisin : celui-ci ne change pas.
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { listBackups, Stop, verify } from '../src/backup.ts'
import { command, git, install, ROOT, runApp } from './lib.ts'

const PORT = '3031'

/** Le code de la branche, dans un dossier à part. */
function checkout(branch: string): string {
  const dir = resolve(ROOT, '../event-crawler-essai')
  git(['fetch', 'origin', branch])
  const commit = git(['rev-parse', 'FETCH_HEAD'])
  if (existsSync(dir)) {
    if (git(['status', '--porcelain'], dir)) throw new Stop(`Des fichiers sont modifiés dans ${dir}.`)
    git(['switch', '--detach', commit], dir)
  } else {
    git(['worktree', 'prune']) // oublie le dossier d'essai s'il a été supprimé à la main
    git(['worktree', 'add', '--detach', dir, commit])
  }
  install(dir)
  return dir
}

await command(async () => {
  const args = process.argv.slice(2)
  const branch = args.find(a => !a.startsWith('--'))
  const code = branch ? checkout(branch) : ROOT
  const temp = mkdtempSync(join(tmpdir(), 'event-crawler-essai-'))
  try {
    const last = args.includes('--vide') ? undefined : listBackups().at(-1)
    if (last) { verify(last); copyFileSync(join(last, 'base.db'), join(temp, 'events.db')) }
    console.log(last ? `\nBase d'essai remplie avec ${basename(last)}.` : "\nBase d'essai vide.")
    await runApp(code, { PORT, DB_PATH: join(temp, 'events.db') })
  } finally {
    rmSync(temp, { recursive: true, force: true })
    console.log("\nBase d'essai effacée.")
  }
})
