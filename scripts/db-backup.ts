// Sauvegarde la base dans un dossier daté.
import { createBackup } from '../src/backup.ts'
import { command, currentCommit, summarize } from './lib.ts'

await command(async () => summarize(await createBackup({ commit: currentCommit() })))
