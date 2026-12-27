import {
  DEFAULT_SETTINGS, EMPTY_CELL, hasBorders, LINE_STYLES, makeCell, NO_BORDERS, SIDES,
  type Borders, type Cell, type DocSettings, type JDoc,
} from '../model/types'
import { splitChars } from '../model/text'

/** 保存形式。属性のない文字は文字列だけ、属性があればオブジェクトで書く */
type SavedCell = string | { char: string; ruby?: string; okurigana?: string; kaeriten?: string; borders?: Partial<Borders> }

export class FormatError extends Error {}

function saveCell(c: Cell): SavedCell {
  if (!c.ruby && !c.okurigana && !c.kaeriten && !hasBorders(c)) return c.char
  const out: Exclude<SavedCell, string> = { char: c.char }
  if (c.ruby) out.ruby = c.ruby
  if (c.okurigana) out.okurigana = c.okurigana
  if (c.kaeriten) out.kaeriten = c.kaeriten
  if (hasBorders(c)) out.borders = Object.fromEntries(SIDES.filter((s) => c.borders[s]).map((s) => [s, c.borders[s]]))
  return out
}

export const serialize = (doc: JDoc): string =>
  JSON.stringify({ ...doc, paragraphs: doc.paragraphs.map((p) => ({ cells: p.cells.map(saveCell) })) })

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function fail(what: string): never {
  throw new FormatError(`文書ファイルの内容が正しくありません（${what}）。`)
}

function loadCell(v: unknown): Cell {
  const src = typeof v === 'string' ? { char: v } : v
  if (!isObj(src) || typeof src.char !== 'string') fail('文字')
  const { char } = src
  if (char !== '' && splitChars(char).length !== 1) fail('1マスに複数の文字')
  if (typeof v === 'string') return char ? makeCell(char) : EMPTY_CELL
  const str = (k: 'ruby' | 'okurigana' | 'kaeriten') => {
    const s = src[k] ?? ''
    return typeof s === 'string' ? s : fail(k)
  }
  let borders = NO_BORDERS
  if (src.borders !== undefined) {
    const b = isObj(src.borders) ? src.borders : fail('罫線')
    const next = { ...NO_BORDERS }
    for (const s of SIDES) {
      const style = b[s] ?? null
      if (style !== null && !LINE_STYLES.includes(style as never)) fail('罫線')
      next[s] = style as Borders[typeof s]
    }
    borders = next
  }
  return { char, ruby: str('ruby'), okurigana: str('okurigana'), kaeriten: str('kaeriten'), borders }
}

export const LIMITS = { charsPerLine: [5, 80], linesPerPage: [5, 80], fontSizePt: [5, 72], margin: [0, 80] } as const

function loadSettings(v: unknown): DocSettings {
  if (!isObj(v)) fail('設定')
  const s = { ...DEFAULT_SETTINGS, ...v } as DocSettings
  const num = (n: unknown, [min, max]: readonly [number, number], int: boolean) =>
    typeof n === 'number' && n >= min && n <= max && (!int || Number.isInteger(n))
  if (!num(s.charsPerLine, LIMITS.charsPerLine, true)) fail('文字数')
  if (!num(s.linesPerPage, LIMITS.linesPerPage, true)) fail('行数')
  if (!num(s.fontSizePt, LIMITS.fontSizePt, false)) fail('文字サイズ')
  if (!['horizontal', 'vertical'].includes(s.writingMode)) fail('縦書き・横書き')
  if (typeof s.fontFamily !== 'string' || !/^[^"\\\p{Cc}]{1,200}$/u.test(s.fontFamily)) fail('フォント')
  if (!['A4', 'B5', 'A3', 'B4'].includes(s.paper)) fail('用紙')
  if (!['portrait', 'landscape'].includes(s.orientation)) fail('用紙の向き')
  if (typeof s.kinsoku !== 'boolean') fail('禁則')
  if (!isObj(s.marginMm)) fail('余白')
  const { top, bottom, left, right } = s.marginMm
  if (![top, bottom, left, right].every((m) => num(m, LIMITS.margin, false))) fail('余白')
  return {
    writingMode: s.writingMode, charsPerLine: s.charsPerLine, linesPerPage: s.linesPerPage, kinsoku: s.kinsoku,
    fontFamily: s.fontFamily, fontSizePt: s.fontSizePt, paper: s.paper, orientation: s.orientation,
    marginMm: { top, bottom, left, right },
  }
}

export function deserialize(text: string): JDoc {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new FormatError('文書ファイルとして読み取れませんでした。')
  }
  if (!isObj(raw) || raw.format !== 'jdoc') throw new FormatError('このアプリの文書ファイル（.jdoc）ではありません。')
  if (raw.version !== 1) throw new FormatError(`対応していないファイルの版です（version ${String(raw.version)}）。`)
  if (!Array.isArray(raw.paragraphs) || raw.paragraphs.length === 0) fail('本文')
  return {
    format: 'jdoc',
    version: 1,
    settings: loadSettings(raw.settings),
    paragraphs: raw.paragraphs.map((p: unknown) =>
      isObj(p) && Array.isArray(p.cells) ? { cells: p.cells.map(loadCell) } : fail('段落')),
  }
}
