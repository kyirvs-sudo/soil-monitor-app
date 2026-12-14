// Design tokens from src/index.css (@theme), read at runtime for places that need literal colours (Recharts props).
// SVG we draw ourselves uses `style={{ fill: 'var(--color-…)' }}` instead and needs none of this.

export type Token = 'forest' | 'deep' | 'forest-100' | 'card' | 'muted' | 'line' | 'ink2' | 'lavender'

let cache: Record<Token, string> | null = null

export function tokens(): Record<Token, string> {
  if (cache) return cache
  const css = getComputedStyle(document.documentElement)
  const names: Token[] = ['forest', 'deep', 'forest-100', 'card', 'muted', 'line', 'ink2', 'lavender']
  cache = Object.fromEntries(names.map((n) => [n, css.getPropertyValue(`--color-${n}`).trim()])) as Record<Token, string>
  return cache
}
