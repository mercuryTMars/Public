import {
  DEFAULT_SETTINGS, EMPTY_CELL, hasBorders, LINE_STYLES, makeCell, NO_BORDERS, SIDES,
  type Borders, type Box, type Cell, type DocSettings, type JDoc, type Paragraph,
} from '../model/types'
import { MAX_GROUP } from '../model/ruby'
import { isCombined, splitChars } from '../model/text'

/** 保存形式。属性のない文字は文字列だけ、属性があればオブジェクトで書く */
type SavedCell = string | { char: string; ruby?: string; okurigana?: string; kaeriten?: string; borders?: Partial<Borders>; group?: [number, number]; sizePt?: number }

export class FormatError extends Error {}

function saveCell(c: Cell): SavedCell {
  if (!c.ruby && !c.okurigana && !c.kaeriten && !c.group && c.sizePt === undefined && !hasBorders(c)) return c.char
  const out: Exclude<SavedCell, string> = { char: c.char }
  if (c.ruby) out.ruby = c.ruby
  if (c.okurigana) out.okurigana = c.okurigana
  if (c.kaeriten) out.kaeriten = c.kaeriten
  if (c.group) out.group = [c.group.at, c.group.of]
  if (c.sizePt !== undefined) out.sizePt = c.sizePt
  if (hasBorders(c)) out.borders = Object.fromEntries(SIDES.filter((s) => c.borders[s]).map((s) => [s, c.borders[s]]))
  return out
}

const saveParagraph = (p: Paragraph): object => ({
  cells: p.cells.map(saveCell), ...(p.span && { span: true }), ...(p.sizePt !== undefined && { sizePt: p.sizePt }),
  ...(p.boxes && { boxes: p.boxes.map((b) => ({ ...b, paragraphs: b.paragraphs.map(saveParagraph) })) }),
})

export const serialize = (doc: JDoc): string => JSON.stringify({ ...doc, paragraphs: doc.paragraphs.map(saveParagraph) })

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function fail(what: string): never {
  throw new FormatError(`文書ファイルの内容が正しくありません（${what}）。`)
}

function loadCell(v: unknown): Cell {
  const src = typeof v === 'string' ? { char: v } : v
  if (!isObj(src) || typeof src.char !== 'string') fail('文字')
  const { char } = src
  if (char !== '' && !isCombined(char) && splitChars(char).length !== 1) fail('1マスに複数の文字')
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
  let group: Cell['group']
  if (src.group !== undefined) {
    const [at, of] = Array.isArray(src.group) ? src.group : fail('熟語のルビ')
    if (!Number.isInteger(at) || !Number.isInteger(of) || at < 0 || at >= of || of > MAX_GROUP) fail('熟語のルビ')
    group = { at, of }
  }
  return { ...(group && { group }), ...(src.sizePt !== undefined && { sizePt: loadSize(src.sizePt) }), char, ruby: str('ruby'), okurigana: str('okurigana'), kaeriten: str('kaeriten'), borders }
}

export const LIMITS = { charsPerLine: [5, 80], linesPerPage: [5, 80], fontSizePt: [5, 72], margin: [0, 80], columnGapMm: [0, 30] } as const

function loadSize(v: unknown): number {
  const [min, max] = LIMITS.fontSizePt
  return typeof v === 'number' && v >= min && v <= max ? v : fail('文字サイズ')
}

/** outer: 本文の段落。枠の中の段落には、段抜きと枠を認めない */
function loadParagraph(p: unknown, outer: boolean): Paragraph {
  if (!isObj(p) || !Array.isArray(p.cells)) fail('段落')
  if (!outer && (p.span !== undefined || p.boxes !== undefined)) fail('枠の中の文章')
  return {
    cells: p.cells.map(loadCell), ...(p.span === true && { span: true as const }),
    ...(p.sizePt !== undefined && { sizePt: loadSize(p.sizePt) }), ...(p.boxes !== undefined && { boxes: loadBoxes(p.boxes) }),
  }
}

function loadBoxes(v: unknown): Box[] {
  if (!Array.isArray(v) || !v.length) fail('枠')
  return v.map((b: unknown) => {
    if (!isObj(b)) fail('枠')
    const int = (k: 'line' | 'slot' | 'lines' | 'chars', min: number) => {
      const n = b[k]
      return typeof n === 'number' && Number.isSafeInteger(n) && n >= min ? n : fail('枠')
    }
    const { border } = b
    if (border !== null && !LINE_STYLES.includes(border as never)) fail('枠の線')
    // 枠の中に文字を入れられなかった頃の版6には、中身が無い
    const inside = b.paragraphs ?? [{ cells: [] }]
    if (!Array.isArray(inside) || !inside.length) fail('枠の中の文章')
    const paragraphs = inside.map((p: unknown) => loadParagraph(p, false))
    if (b.pad !== undefined && b.pad !== true) fail('枠の余白')
    return { ...(b.pad && { pad: true as const }), line: int('line', 0), slot: int('slot', 0), lines: int('lines', 1), chars: int('chars', 1), border: border as Box['border'], paragraphs }
  })
}

function loadSettings(v: unknown): DocSettings {
  if (!isObj(v)) fail('設定')
  const s = { ...DEFAULT_SETTINGS, ...v } as DocSettings
  const num = (n: unknown, [min, max]: readonly [number, number], int: boolean) =>
    typeof n === 'number' && n >= min && n <= max && (!int || Number.isInteger(n))
  if (!num(s.charsPerLine, LIMITS.charsPerLine, true)) fail('文字数')
  if (!num(s.linesPerPage, LIMITS.linesPerPage, true)) fail('行数')
  if (s.columns !== 1 && s.columns !== 2) fail('段数')
  if (!num(s.columnGapMm, LIMITS.columnGapMm, false)) fail('段の間隔')
  if (typeof s.columnRule !== 'boolean') fail('段の間の線')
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
    writingMode: s.writingMode, charsPerLine: s.charsPerLine, linesPerPage: s.linesPerPage,
    columns: s.columns, columnGapMm: s.columnGapMm, columnRule: s.columnRule, kinsoku: s.kinsoku,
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
  // 版1には段組の設定が無く、既定値（1段組）で補う。版2には熟語のルビ、版3には縦中横のまとまり、版4には行ごと・文字ごとの文字サイズ、版5には本文を入れる枠が無い
  if (![1, 2, 3, 4, 5, 6].includes(raw.version as number)) throw new FormatError(`対応していないファイルの版です（version ${String(raw.version)}）。`)
  if (!Array.isArray(raw.paragraphs) || raw.paragraphs.length === 0) fail('本文')
  return {
    format: 'jdoc',
    version: 6,
    settings: loadSettings(raw.settings),
    paragraphs: raw.paragraphs.map((p: unknown) => loadParagraph(p, true)),
  }
}
