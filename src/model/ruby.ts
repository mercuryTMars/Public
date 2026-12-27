import { splitChars } from './text'
import type { Cell } from './types'

/** まとめてルビを付けられる最大の文字数 */
export const MAX_GROUP = 20

/**
 * o 番目の文字を含む熟語ルビの範囲。無ければ null。
 * 間に文字が入ったり先頭が消えたりしたときは、先頭から続いている分だけを熟語とみなす。
 */
export function groupRange(cells: Cell[], o: number): { start: number; end: number } | null {
  const g = cells[o]?.group
  if (!g) return null
  const start = o - g.at
  if (start < 0) return null
  const linked = (i: number) => cells[i]?.group?.at === i - start && cells[i].group?.of === g.of
  let end = start
  while (end < start + g.of && linked(end)) end++
  return end > o && end - start > 1 ? { start, end } : null
}

export interface GroupRuby { text: string; start: number; end: number }

/** 行の中の i 番目から表示する熟語ルビ。行をまたぐときは、文字数に応じて前後の行に分ける */
export function groupRubyAt(cells: Cell[], i: number, lineStart: number, lineEnd: number): GroupRuby | null {
  const r = groupRange(cells, i)
  if (!r) return null
  const start = Math.max(r.start, lineStart)
  const end = Math.min(r.end, lineEnd)
  if (i !== start) return null
  const ruby = splitChars(cells[r.start].ruby)
  const cut = (o: number) => Math.round((ruby.length * (o - r.start)) / (r.end - r.start))
  return { text: ruby.slice(cut(start), cut(end)).join(''), start, end }
}
