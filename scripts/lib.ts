// Petites fonctions communes aux commandes.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { Stop, type Backup } from '../src/backup.ts'

export const ROOT = resolve(import.meta.dirname, '..')

/** Lance git et renvoie sa sortie. */
export function git(args: string[], cwd = ROOT): string {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (e) {
    throw new Stop(`« git ${args[0]} » a échoué : ${String((e as { stderr?: string }).stderr ?? '').trim() || (e as Error).message}`)
  }
}

export function currentCommit(): string | null {
  try { return git(['rev-parse', 'HEAD']) } catch { return null }
}

/** Installe les dépendances, si le projet en a. */
export function install(cwd = ROOT): void {
  if (!existsSync(join(cwd, 'package-lock.json'))) return
  if (spawnSync('npm', ['ci'], { cwd, stdio: 'inherit' }).status !== 0) throw new Stop('« npm ci » a échoué.')
}

export async function confirm(question: string): Promise<void> {
  if (!process.stdin.isTTY) throw new Stop('Confirmation impossible sans terminal : ajoute --oui pour continuer.')
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await prompt.question(`${question} Tape « oui » pour continuer : `)
  prompt.close()
  if (answer.trim().toLowerCase() !== 'oui') throw new Stop("Annulé, rien n'a changé.")
}

export function summarize({ dir, manifest, copy }: Backup): void {
  console.log(`\nSauvegarde vérifiée : ${dir}`)
  console.log(`  ${manifest.rows.events ?? 0} événements, ${manifest.rows.occurrences ?? 0} dates`)
  if (copy.state === 'faite') console.log(`Copie : ${copy.dir}`)
  if (copy.state === 'échec') console.warn(`Attention, copie non faite : ${copy.detail}`)
}

// Sans locale UTF-8, lsof écrit les accents des chemins sous la forme \xc3\xa9.
const decode = (path?: string) => path?.replace(/(?:\\x[0-9a-f]{2})+/g, s => Buffer.from(s.replaceAll('\\x', ''), 'hex').toString())
const lsof = (...args: string[]) => spawnSync('lsof', args, { encoding: 'utf8' }).stdout ?? ''

/** Arrête l'application si elle tourne depuis ce dossier. Un autre programme n'est jamais touché. */
export async function stopApp(port: number): Promise<void> {
  const listening = () => lsof('-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t').trim().split('\n').filter(Boolean)
  for (const pid of listening()) {
    const dir = decode(lsof('-a', '-p', pid, '-d', 'cwd', '-Fn').match(/^n(.+)$/m)?.[1])
    if (dir !== ROOT) throw new Stop(`Le port ${port} est pris par un autre programme (${pid}, ${dir}).`)
    process.kill(Number(pid), 'SIGTERM')
  }
  for (let i = 0; listening().length; i++) {
    if (i === 50) throw new Stop(`L'application en cours sur le port ${port} ne s'arrête pas.`)
    await wait(100)
  }
}

/** Lance l'application et attend qu'on l'arrête avec Ctrl+C. */
export async function runApp(cwd = ROOT, env: Record<string, string> = {}): Promise<void> {
  const app = spawn('npm', ['start'], { cwd, stdio: 'inherit', env: { ...process.env, ...env } })
  // Ctrl+C atteint aussi l'application : on attend sa fin pour ranger derrière elle.
  let stopped = false
  process.on('SIGINT', () => { stopped = true })
  for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.on(signal, () => { stopped = true; app.kill('SIGTERM') })
  const code = await new Promise<number | null>(done => app.on('exit', done))
  // 143 : arrêtée normalement par un « app:update » lancé dans un autre terminal.
  if (code && code !== 143 && !stopped) throw new Stop("L'application s'est arrêtée sur une erreur.")
}

/** Exécute une commande et affiche les erreurs prévues sans la pile d'appels. */
export async function command(action: () => Promise<void>): Promise<void> {
  const settings = join(ROOT, '.env.local') // réglages personnels facultatifs, comme SAUVEGARDES_COPIE
  if (existsSync(settings)) process.loadEnvFile(settings)
  try { await action() } catch (e) {
    console.error(e instanceof Stop ? `\n${e.message}` : e)
    process.exitCode = 1
  }
}
