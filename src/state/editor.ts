import { setEdge, setRect, setWritingMode, type Edge, type Rect } from '../model/borders'
import { boxDoc, editBox, moveBox, placedBox, putBox, sameBox, type BoxPatch, type BoxPlace, type BoxRef } from '../model/box'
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

interface Snapshot { doc: JDoc; caret: Pos; inside: BoxRef | null }

export interface EditorState {
  doc: JDoc
  savedDoc: JDoc
  caret: Pos
  anchor: Pos | null
  /** 選択中の、本文を入れる枠 */
  box: BoxRef | null
  /** 中を編集している枠。このとき caret と anchor は、枠の中の文章の位置を表す */
  inside: BoxRef | null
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
  | { type: 'caret'; pos: Pos; extend: boolean; at?: BoxRef | null }
  | { type: 'move'; move: Move; extend: boolean }
  | { type: 'settings'; patch: Partial<DocSettings> }
  | { type: 'annotate'; at: Pos; values: Annotation[]; tag?: string }
  | { type: 'addBox'; box: Omit<Box, 'line' | 'paragraphs'> }
  | { type: 'selectBox'; at: BoxRef }
  | { type: 'removeBox' }
  | { type: 'editBox'; patch: BoxPatch }
  | { type: 'moveBox'; to: BoxPlace }
  | { type: 'nudgeBox'; move: Move; resize: boolean }
  | { type: 'strokeStart' | 'strokeEnd' }
  | { type: 'span'; on: boolean }
  | { type: 'size' | 'charSize'; sizePt: number | null }
  | { type: 'edge'; frame: number; edge: Edge; style: LineStyle | null }
  | { type: 'rect'; frame: number; rect: Rect; style: LineStyle | null; inner: boolean }
  | { type: 'ui'; patch: Partial<Pick<EditorState, 'mode' | 'overwrite' | 'tool' | 'lineStyle'>> }

const HISTORY = 300

export const initialState = (doc: JDoc = newDoc()): EditorState => ({
  doc, savedDoc: doc, caret: { p: 0, o: 0 }, anchor: null, box: null, inside: null, goal: null, past: [], future: [], tag: null,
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
    past: merge ? s.past : [...s.past.slice(1 - HISTORY), { doc: s.doc, caret: s.caret, inside: s.inside }],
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

/** 編集の対象。枠の中を編集しているときは、枠の中身を文書とみなした状態を返す */
export function focusOf(s: EditorState): EditorState {
  const placed = s.inside && placedBox(s.doc, s.inside)
  return placed ? { ...s, doc: boxDoc(s.doc, placed), box: null, inside: null } : s
}

/** 枠の中の文章の最後へカーソルを入れる */
export function enterBox(s: EditorState, at: BoxRef): EditorState {
  const { paragraphs } = s.doc.paragraphs[at.p].boxes![at.i]
  const p = paragraphs.length - 1
  return { ...s, inside: at, box: null, caret: { p, o: paragraphs[p].cells.length }, anchor: null, goal: null, tag: null }
}

/** 枠の始まりから段の終わりまでの行数。段抜きの段は、ページの終わりまで広がる */
export function roomBelow(doc: JDoc, b: { frame: number; local: number }): number {
  const f = getLayout(doc).frames[b.frame]
  return (f.tier === 'full' ? doc.settings.linesPerPage : f.capacity) - b.local
}

/** 選んでいる枠（中を編集しているときはその枠）の大きさ・線・余白を変える */
function changeBox(s: EditorState, patch: BoxPatch, tag: string | null = null): EditorState {
  const at = s.inside ?? s.box
  if (!at) return s
  const now = s.doc.paragraphs[at.p].boxes![at.i]
  if ((Object.keys(patch) as (keyof BoxPatch)[]).every((k) => (k === 'pad' ? !!now.pad === !!patch.pad : now[k] === patch[k]))) return s
  return { ...commit(s, { doc: editBox(s.doc, at, patch), pos: s.caret }, tag, s.anchor), box: s.box }
}

/** 選んでいる枠を移し、選んだままにする */
function shiftBox(s: EditorState, to: BoxPlace, tag: string | null = null): EditorState {
  const b = s.box && placedBox(s.doc, s.box)
  if (!b || (b.frame === to.frame && b.local === to.local && b.slot === to.slot)) return s
  const r = moveBox(s.doc, b, to)
  const next = commit(s, { doc: r.doc, pos: { p: 0, o: 0 } }, tag)
  return { ...reduce(next, { type: 'selectBox', at: r.at }), tag: next.tag }
}

/** 枠の中にカーソルがあるとき、枠の中身に対して行う操作 */
const INNER = new Set<Action['type']>([
  'insert', 'enter', 'backspace', 'delete', 'deleteSelection', 'selectAll', 'combine', 'move', 'annotate', 'size', 'charSize', 'rect',
])

export function reducer(s: EditorState, a: Action): EditorState {
  // 枠を選んだまま文字を打つと、枠の中に入る
  if (s.box && a.type === 'enter') return enterBox(s, s.box)
  if (s.box && a.type === 'insert') return reducer(enterBox(s, s.box), a)
  if (!s.inside || !INNER.has(a.type)) return reduce(s, a)
  const inner = { ...focusOf(s), past: [], future: [] }
  const r = reduce(inner, a)
  const same = r.doc === inner.doc
  return {
    ...s, caret: r.caret, anchor: r.anchor, goal: r.goal, tag: r.tag,
    doc: same ? s.doc : putBox(s.doc, s.inside, r.doc.paragraphs),
    past: r.past.length ? [...s.past.slice(1 - HISTORY), { doc: s.doc, caret: s.caret, inside: s.inside }] : s.past,
    future: same ? s.future : [],
  }
}

function reduce(s: EditorState, a: Action): EditorState {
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
        past: s.past.slice(0, -1), future: [{ doc: s.doc, caret: s.caret, inside: s.inside }, ...s.future],
      }
    }
    case 'redo': {
      const [next, ...future] = s.future
      if (!next || s.strokeBase) return s
      return { ...s, ...next, anchor: null, box: null, goal: null, tag: null, past: [...s.past, { doc: s.doc, caret: s.caret, inside: s.inside }], future }
    }
    case 'selectAll': {
      const p = s.doc.paragraphs.length - 1
      return { ...s, box: null, anchor: { p: 0, o: 0 }, caret: { p, o: s.doc.paragraphs[p].cells.length }, goal: null, tag: null }
    }
    case 'caret':
      // 本文と枠の中を行き来するときは、範囲選択をつなげない
      if (a.at !== undefined && !sameBox(a.at, s.inside)) return { ...s, inside: a.at, caret: a.pos, anchor: null, box: null, goal: null, tag: null }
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
      const box = { ...a.box, line: lineOf(s.doc, s.caret), paragraphs: [{ cells: [] }] }
      return enterBox(commit(s, { doc: addBox(s.doc, p, box), pos: s.caret }), { p, i })
    }
    case 'selectBox': {
      // カーソルも枠の付いた行へ移し、続けて文字を打っても離れた場所に入らないようにする
      const { p } = a.at
      const { lines, firstLine } = getLayout(s.doc)
      const box = s.doc.paragraphs[p].boxes?.[a.at.i]
      if (!box) return s
      let l = firstLine[p]
      for (let n = 0; n < box.line && !lines[l].isLast; n++) l++
      return { ...s, caret: { p, o: lines[l].start }, anchor: null, box: a.at, inside: null, goal: null, tag: null }
    }
    case 'editBox':
      return changeBox(s, a.patch)
    case 'moveBox':
      return shiftBox(s, a.to)
    case 'nudgeBox': {
      const b = s.box && placedBox(s.doc, s.box)
      if (!b) return s
      const across = { nextLine: 1, prevLine: -1 }[a.move as string] ?? 0
      const along = { nextChar: 1, prevChar: -1 }[a.move as string] ?? 0
      const { chars } = getLayout(s.doc).frames[b.frame]
      const room = roomBelow(s.doc, b)
      if (!a.resize) {
        const to = { frame: b.frame, local: b.local + across, slot: b.slot + along }
        if (to.local < 0 || to.slot < 0 || to.slot + b.chars > chars || (across > 0 && b.lines >= room)) return s
        return shiftBox(s, to, 'nudgeBox')
      }
      const [lines, wide] = [b.lines + across, b.chars + along]
      if (lines <= b.pad || wide <= b.pad || (across > 0 && lines > room) || b.slot + wide > chars) return s
      return changeBox(s, { slot: b.slot, lines: lines - b.pad, chars: wide - b.pad }, 'sizeBox')
    }
    case 'removeBox':
      if (s.inside) return reduce(reduce(s, { type: 'selectBox', at: s.inside }), a)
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
      // 罫線は本文の方眼に引くので、枠の外へ出る
      if (a.patch.mode === 'border' && s.inside) return { ...reduce(s, { type: 'selectBox', at: s.inside }), ...a.patch, box: null }
      return { ...s, ...a.patch }
  }
}
