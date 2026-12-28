import { setEdge, setRect, setWritingMode, type Edge, type Rect } from '../model/borders'
import { combine, combinedAt, separate } from '../model/combine'
import {
  addBox, backspace, deleteForward, deleteRange, enter, insertCells, lineOf, mapRange, order, removeBox, setCharSize, setSize, setSpan, type EditResult,
} from '../model/edit'
import { getLayout, posToVisual, visualToPos } from '../model/layout'
import {
  comparePos, newDoc, type Box, type Cell, type DocSettings, type JDoc, type LineStyle, type Pos,
} from '../model/types'

export type BorderTool = 'pen' | 'box' | 'eraser'
export type Move = 'nextChar' | 'prevChar' | 'nextLine' | 'prevLine' | 'lineStart' | 'lineEnd' | 'nextPage' | 'prevPage'

/** 段落 p に付いた i 番目の枠 */
export interface BoxRef { p: number; i: number }

interface Snapshot { doc: JDoc; caret: Pos }

export interface EditorState {
  doc: JDoc
  savedDoc: JDoc
  caret: Pos
  anchor: Pos | null
  /** 選択中の、本文を入れる枠 */
  box: BoxRef | null
  /** 行をまたぐ移動で保つ桁位置 */
  goal: number | null
  past: Snapshot[]
  future: Snapshot[]
  /** 連続する同種の変更を1回の「元に戻す」にまとめるための目印 */
  tag: string | null
  /** 罫線ドラッグ開始時の文書 */
  strokeBase: JDoc | null
  mode: 'text' | 'border'
  overwrite: boolean
  tool: BorderTool
  lineStyle: LineStyle
}

export type Annotation = Partial<Pick<Cell, 'ruby' | 'okurigana' | 'kaeriten' | 'group'>>

export type Action =
  | { type: 'load'; doc: JDoc; dirty?: boolean }
  | { type: 'saved'; doc: JDoc }
  | { type: 'insert'; parts: Cell[][] }
  | { type: 'enter' | 'backspace' | 'delete' | 'deleteSelection' | 'undo' | 'redo' | 'selectAll' | 'combine' }
  | { type: 'caret'; pos: Pos; extend: boolean }
  | { type: 'move'; move: Move; extend: boolean }
  | { type: 'settings'; patch: Partial<DocSettings> }
  | { type: 'annotate'; at: Pos; values: Annotation[]; tag?: string }
  | { type: 'addBox'; box: Omit<Box, 'line'> }
  | { type: 'selectBox'; at: BoxRef }
  | { type: 'removeBox' }
  | { type: 'strokeStart' | 'strokeEnd' }
  | { type: 'span'; on: boolean }
  | { type: 'size' | 'charSize'; sizePt: number | null }
  | { type: 'edge'; frame: number; edge: Edge; style: LineStyle | null }
  | { type: 'rect'; frame: number; rect: Rect; style: LineStyle | null; inner: boolean }
  | { type: 'ui'; patch: Partial<Pick<EditorState, 'mode' | 'overwrite' | 'tool' | 'lineStyle'>> }

const HISTORY = 300

export const initialState = (doc: JDoc = newDoc()): EditorState => ({
  doc, savedDoc: doc, caret: { p: 0, o: 0 }, anchor: null, box: null, goal: null, past: [], future: [], tag: null,
  strokeBase: null, mode: 'text', overwrite: false, tool: 'pen', lineStyle: 'solid',
})

export const selectionOf = (s: Pick<EditorState, 'caret' | 'anchor'>): [Pos, Pos] | null =>
  s.anchor && comparePos(s.anchor, s.caret) !== 0 ? order(s.anchor, s.caret) : null

/** 訓点の対象。選択範囲、なければカーソル直後の文字、それもなければ直前の文字 */
export function annotationTarget(s: Pick<EditorState, 'doc' | 'caret' | 'anchor'>): [Pos, Pos] | null {
  const sel = selectionOf(s)
  if (sel) {
    // 段落の末尾から選択を始めると先頭に文字が無いので、範囲内で次に文字のある位置から始める
    let [from] = sel
    const to = sel[1]
    while (from.p < to.p && from.o >= s.doc.paragraphs[from.p].cells.length) from = { p: from.p + 1, o: 0 }
    return comparePos(from, to) < 0 ? [from, to] : null
  }
  const { p, o } = s.caret
  const { cells } = s.doc.paragraphs[p]
  const i = cells[o]?.char ? o : cells[o - 1]?.char ? o - 1 : -1
  return i < 0 ? null : [{ p, o: i }, { p, o: i + 1 }]
}

const clampPos = (doc: JDoc, pos: Pos): Pos => {
  const p = Math.min(pos.p, doc.paragraphs.length - 1)
  return { p, o: Math.min(pos.o, doc.paragraphs[p].cells.length) }
}

function commit(s: EditorState, r: EditResult, tag: string | null = null, anchor: Pos | null = null): EditorState {
  const base = { ...s, caret: r.pos, anchor, box: null, goal: null }
  if (r.doc === s.doc) return base
  const merge = tag !== null && tag === s.tag
  return {
    ...base,
    doc: r.doc,
    past: merge ? s.past : [...s.past.slice(1 - HISTORY), { doc: s.doc, caret: s.caret }],
    future: [],
    tag,
  }
}

/** 選択範囲があれば削除してから編集する */
export function applyInsert(s: Pick<EditorState, 'doc' | 'caret' | 'anchor' | 'overwrite'>, parts: Cell[][]): EditResult & { from: Pos } {
  const sel = selectionOf(s)
  const base = sel ? deleteRange(s.doc, sel[0], sel[1], s.overwrite) : { doc: s.doc, pos: s.caret }
  return { ...insertCells(base.doc, base.pos, parts, s.overwrite), from: base.pos }
}

function moveCaret(s: EditorState, move: Move, extend: boolean): EditorState {
  const { doc, caret } = s
  const sel = selectionOf(s)
  const anchor = extend ? (s.anchor ?? caret) : null
  const { lines } = getLayout(doc)
  const vis = posToVisual(doc, caret)
  let goal: number | null = null
  let pos: Pos = caret
  switch (move) {
    case 'nextChar':
      if (sel && !extend) pos = sel[1]
      else if (caret.o < doc.paragraphs[caret.p].cells.length) pos = { p: caret.p, o: caret.o + 1 }
      else if (caret.p < doc.paragraphs.length - 1) pos = { p: caret.p + 1, o: 0 }
      break
    case 'prevChar':
      if (sel && !extend) pos = sel[0]
      else if (caret.o > 0) pos = { p: caret.p, o: caret.o - 1 }
      else if (caret.p > 0) pos = { p: caret.p - 1, o: doc.paragraphs[caret.p - 1].cells.length }
      break
    case 'lineStart':
      pos = { p: caret.p, o: lines[vis.line].start }
      break
    case 'lineEnd': {
      const l = lines[vis.line]
      pos = l.isLast ? { p: l.p, o: l.end } : { p: l.p, o: l.end, eol: true }
      break
    }
    default: {
      const perPage = doc.settings.linesPerPage * doc.settings.columns
      const step = { nextLine: 1, prevLine: -1, nextPage: perPage, prevPage: -perPage }[move]
      goal = s.goal ?? vis.unit
      const line = Math.max(0, Math.min(lines.length - 1, vis.line + step))
      if (line !== vis.line) pos = visualToPos(doc, line, goal)
    }
  }
  return { ...s, caret: pos, anchor, box: null, goal, tag: null }
}

export function reducer(s: EditorState, a: Action): EditorState {
  switch (a.type) {
    case 'load': {
      const fresh = initialState(a.doc)
      return { ...fresh, savedDoc: a.dirty ? newDoc() : a.doc, overwrite: s.overwrite, lineStyle: s.lineStyle }
    }
    case 'saved':
      return { ...s, savedDoc: a.doc, tag: null }
    case 'insert': {
      const r = applyInsert(s, a.parts)
      return commit(s, r)
    }
    case 'enter': {
      const sel = selectionOf(s)
      const base = sel ? deleteRange(s.doc, sel[0], sel[1], s.overwrite) : { doc: s.doc, pos: s.caret }
      return commit(s, enter(base.doc, base.pos, s.overwrite))
    }
    case 'backspace':
    case 'delete': {
      if (s.box) return reducer(s, { type: 'removeBox' })
      const sel = selectionOf(s)
      if (sel) return commit(s, deleteRange(s.doc, sel[0], sel[1], s.overwrite))
      return commit(s, (a.type === 'backspace' ? backspace : deleteForward)(s.doc, s.caret, s.overwrite))
    }
    case 'deleteSelection': {
      const sel = selectionOf(s)
      return sel ? commit(s, deleteRange(s.doc, sel[0], sel[1], s.overwrite)) : s
    }
    case 'undo': {
      const prev = s.past.at(-1)
      if (!prev || s.strokeBase) return s
      return {
        ...s, ...prev, anchor: null, box: null, goal: null, tag: null,
        past: s.past.slice(0, -1), future: [{ doc: s.doc, caret: s.caret }, ...s.future],
      }
    }
    case 'redo': {
      const [next, ...future] = s.future
      if (!next || s.strokeBase) return s
      return { ...s, ...next, anchor: null, box: null, goal: null, tag: null, past: [...s.past, { doc: s.doc, caret: s.caret }], future }
    }
    case 'selectAll': {
      const p = s.doc.paragraphs.length - 1
      return { ...s, box: null, anchor: { p: 0, o: 0 }, caret: { p, o: s.doc.paragraphs[p].cells.length }, goal: null, tag: null }
    }
    case 'caret':
      return { ...s, caret: a.pos, anchor: a.extend ? (s.anchor ?? s.caret) : null, box: null, goal: null, tag: null }
    case 'move':
      return moveCaret(s, a.move, a.extend)
    case 'settings': {
      const { writingMode, ...rest } = a.patch
      let doc = s.doc
      if (writingMode) doc = setWritingMode(doc, writingMode)
      const keys = Object.keys(rest) as (keyof typeof rest)[]
      if (keys.some((k) => rest[k] !== doc.settings[k])) doc = { ...doc, settings: { ...doc.settings, ...rest } }
      return commit(s, { doc, pos: s.caret }, null, s.anchor)
    }
    case 'annotate': {
      let i = 0
      const end = { p: a.at.p, o: a.at.o }
      let left = a.values.length
      // 値の個数だけ、段落をまたいで順に割り当てる
      while (left > 0) {
        const room = s.doc.paragraphs[end.p].cells.length - end.o
        if (left <= room) { end.o += left; break }
        if (end.p === s.doc.paragraphs.length - 1) { end.o += room; break }
        left -= room
        end.p++
        end.o = 0
      }
      const doc = mapRange(s.doc, a.at, end, (c) => {
        const value = a.values[i++]
        // 熟語の2文字目以降に別のルビを付けたら、その文字を熟語から外す
        const leaves = value.ruby !== undefined && !('group' in value) && !!c.group?.at
        const { group, ...next } = { ...c, ...value }
        return group && !leaves ? { ...next, group } : next
      })
      return commit(s, { doc, pos: s.caret }, a.tag ?? null, s.anchor)
    }
    case 'addBox': {
      const { p } = s.caret
      const i = s.doc.paragraphs[p].boxes?.length ?? 0
      return { ...commit(s, { doc: addBox(s.doc, p, { ...a.box, line: lineOf(s.doc, s.caret) }), pos: s.caret }), box: { p, i } }
    }
    case 'selectBox': {
      // カーソルも枠の付いた行へ移し、続けて文字を打っても離れた場所に入らないようにする
      const { p } = a.at
      const { lines, firstLine } = getLayout(s.doc)
      const box = s.doc.paragraphs[p].boxes?.[a.at.i]
      if (!box) return s
      let l = firstLine[p]
      for (let n = 0; n < box.line && !lines[l].isLast; n++) l++
      return { ...s, caret: { p, o: lines[l].start }, anchor: null, box: a.at, goal: null, tag: null }
    }
    case 'removeBox':
      return s.box ? commit(s, { doc: removeBox(s.doc, s.box.p, s.box.i), pos: s.caret }) : s
    case 'strokeStart':
      return { ...s, strokeBase: s.doc, anchor: null, box: null }
    case 'strokeEnd': {
      if (!s.strokeBase) return s
      const base = s.strokeBase
      const done = { ...s, strokeBase: null }
      return base === s.doc ? done : commit({ ...done, doc: base }, { doc: s.doc, pos: clampPos(s.doc, s.caret) })
    }
    case 'combine': {
      const [a0, b0] = selectionOf(s) ?? [s.caret, s.caret]
      const at = combinedAt(s.doc, a0, b0)
      const r = at ? separate(s.doc, at) : combine(s.doc, a0, b0)
      return r ? commit(s, r) : s
    }
    case 'span': {
      const [a0, b0] = selectionOf(s) ?? [s.caret, s.caret]
      return commit(s, { doc: setSpan(s.doc, a0, b0, a.on), pos: s.caret }, null, s.anchor)
    }
    case 'size': {
      const [a0, b0] = selectionOf(s) ?? [s.caret, s.caret]
      // 選択を残すと、続けて押した Enter や文字で本文が置き換わって消える
      const pos = b0.o === 0 && b0.p > a0.p ? { p: b0.p - 1, o: s.doc.paragraphs[b0.p - 1].cells.length } : b0
      return commit(s, { doc: setSize(s.doc, a0, b0, a.sizePt), pos })
    }
    case 'charSize': {
      const sel = selectionOf(s)
      return sel ? commit(s, { doc: setCharSize(s.doc, sel[0], sel[1], a.sizePt), pos: sel[1] }) : s
    }
    case 'edge': {
      const doc = setEdge(s.doc, a.frame, a.edge, a.style)
      return s.strokeBase ? { ...s, doc } : commit(s, { doc, pos: s.caret })
    }
    case 'rect': {
      const doc = setRect(s.doc, a.frame, a.rect, a.style, a.inner)
      return commit(s, { doc, pos: s.caret }, null, s.anchor)
    }
    case 'ui':
      return { ...s, ...a.patch }
  }
}
