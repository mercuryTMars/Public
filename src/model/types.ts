export type LineStyle = 'solid' | 'dashed' | 'double' | 'thick'
export type Side = 'top' | 'bottom' | 'left' | 'right'
export type Borders = Record<Side, LineStyle | null>

/** 本文1文字。全角は1マス、半角は半マスを占める。空マスは char: ''（全角幅）。縦中横では半角2〜4文字を1マスにまとめて持つ */
export interface Cell {
  char: string
  ruby: string
  okurigana: string
  kaeriten: string
  borders: Borders
  /** 熟語にまとめて付けたルビの何文字目か（at）と文字数（of）。ルビの文字列は先頭（at: 0）のマスが持つ */
  group?: { at: number; of: number }
  /** この文字の大きさ（pt）。無ければ段落の大きさ */
  sizePt?: number
}

/**
 * 本文を入れる枠。段落に付いて動き、本文は枠をよけて流れる。
 * 位置と大きさは文字の進む方向で持つので、縦書き・横書きを切り替えても変わらない。
 */
export interface Box {
  /** 段落の何行目から始まるか（0から）。段落がそれより短ければ最後の行 */
  line: number
  /** 行の何マス目から始まるか（0から）。段に入りきらなければ手前へ寄せる */
  slot: number
  /** 中に入る行数と、1行のマス数。余白は含まない */
  lines: number
  chars: number
  /** 外枠の線。null は線なし */
  border: LineStyle | null
  /** 線と文字の間を空ける。四方に半マスずつ取るので、本文の方眼では縦横とも1マス多く使う */
  pad?: true
  /** 枠の中の文章。必ず1つ以上。枠の中に枠は入れない */
  paragraphs: Paragraph[]
}

/** 段落。Enter で区切られる単位。行への分割は layout.ts が計算する */
export interface Paragraph {
  cells: Cell[]
  /** 段抜き。二段組のとき、ページの先頭で両方の段を通して組む（題名や氏名の行）。1段組では働かない */
  span?: true
  /** この段落の文字の大きさ（pt）。無ければ文書の文字サイズ */
  sizePt?: number
  /** この段落に付いた枠。無ければ持たない */
  boxes?: Box[]
}

export type WritingMode = 'horizontal' | 'vertical'
export type Paper = 'A4' | 'B5' | 'A3' | 'B4'

export interface DocSettings {
  writingMode: WritingMode
  /** 二段組では、どちらも1段あたりの数 */
  charsPerLine: number
  linesPerPage: number
  columns: 1 | 2
  columnGapMm: number
  /** 段の間に線を引く */
  columnRule: boolean
  kinsoku: boolean
  /** 'mincho'・'gothic'（標準の書体）、または端末のフォント名 */
  fontFamily: string
  fontSizePt: number
  paper: Paper
  orientation: 'portrait' | 'landscape'
  marginMm: { top: number; bottom: number; left: number; right: number }
}

export interface JDoc {
  format: 'jdoc'
  version: 6
  settings: DocSettings
  paragraphs: Paragraph[]
}

/** p: 段落番号、o: 段落内の文字位置。eol: 折り返し位置を前の行の行末として扱う */
export interface Pos {
  p: number
  o: number
  eol?: boolean
}

export const NO_BORDERS: Borders = Object.freeze({ top: null, bottom: null, left: null, right: null })
export const SIDES: Side[] = ['top', 'bottom', 'left', 'right']
export const LINE_STYLES: LineStyle[] = ['solid', 'dashed', 'double', 'thick']

export const makeCell = (char: string): Cell => ({
  char,
  ruby: '',
  okurigana: '',
  kaeriten: '',
  borders: NO_BORDERS,
})
export const EMPTY_CELL: Cell = Object.freeze(makeCell(''))

export const DEFAULT_SETTINGS: DocSettings = {
  writingMode: 'horizontal',
  charsPerLine: 40,
  linesPerPage: 30,
  columns: 1,
  columnGapMm: 8,
  columnRule: false,
  kinsoku: true,
  fontFamily: 'mincho',
  fontSizePt: 10.5,
  paper: 'A4',
  orientation: 'portrait',
  marginMm: { top: 30, bottom: 30, left: 30, right: 30 },
}

/** 漢文用の書式。行間を広げ、ルビ・送り仮名・返り点を読める大きさで置く。用紙・余白・フォントは変えない */
export const KANBUN_SETTINGS = {
  writingMode: 'vertical', charsPerLine: 20, linesPerPage: 12, columns: 1, fontSizePt: 18,
} as const satisfies Partial<DocSettings>

/** B4のプリント用の書式。横置き・縦書き・上下二段組 */
export const B4_PRINT_SETTINGS = {
  writingMode: 'vertical', charsPerLine: 30, linesPerPage: 50, columns: 2, columnGapMm: 8, fontSizePt: 10.5,
  paper: 'B4', orientation: 'landscape', marginMm: { top: 11, bottom: 11, left: 15, right: 15 },
} as const satisfies Partial<DocSettings>

export const newDoc = (settings: DocSettings = DEFAULT_SETTINGS): JDoc => ({
  format: 'jdoc',
  version: 6,
  settings,
  paragraphs: [{ cells: [] }],
})

/** 本文の段落と、枠の中の段落 */
export const allParagraphs = (doc: JDoc): Paragraph[] =>
  doc.paragraphs.flatMap((p) => (p.boxes ? [p, ...p.boxes.flatMap((b) => b.paragraphs)] : [p]))

export const hasBorders = (c: Cell) => SIDES.some((s) => c.borders[s] !== null)
export const comparePos = (a: Pos, b: Pos) => a.p - b.p || a.o - b.o
