import { stripHtml } from './normalize.ts'

/** Premier groupe capturé, nettoyé de ses balises. Suffisant ici : on lit quelques blocs connus, pas du HTML quelconque. */
export const pick = (html: string, re: RegExp): string | undefined => {
  const m = re.exec(html)
  return m ? stripHtml(m[1]) || undefined : undefined
}
export const attr = (html: string, re: RegExp): string | undefined => re.exec(html)?.[1] || undefined
export const num = (s?: string): number | null => s && Number.isFinite(Number(s)) ? Number(s) : null
