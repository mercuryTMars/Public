import {
  useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type Dispatch, type MouseEvent, type PointerEvent, type ReactNode, type Ref,
} from 'react'
import { flushSync } from 'react-dom'
import { boxDoc, placedBox, sameBox, type BoxRef } from '../model/box'
import { textToCells } from '../model/edit'
import { caretBlock, frameToPos, getLayout, lineEndUnit, posToVisual } from '../model/layout'
import { comparePos, type JDoc, type Pos } from '../model/types'
import { applyInsert, enterBox, focusOf, selectionOf, type Action, type EditorState } from '../state/editor'
import { frameGeometry, geometry, ptToPx, unitRect } from './geometry'
import { Page, type Highlight, type LiveBox } from './Page'
import { useBorderDrag } from './useBorderDrag'
import { useBoxDrag, type BoxHandle } from './useBoxDrag'

const NONE: Highlight[] = []

/** 範囲を行ごとの帯に分け、ページ番号ごとにまとめる */
function highlightsFor(doc: JDoc, a: Pos, b: Pos, kind: Highlight['kind']) {
  const out = new Map<number, Highlight[]>()
  const { lines, frames } = getLayout(doc)
  const from = posToVisual(doc, a)
  const to = posToVisual(doc, b)
  for (let i = from.line; i <= to.line; i++) {
    // 空行を含む選択が見えるよう、改行の分として半マス足す
    const end = i === to.line ? to.unit : Math.max(lineEndUnit(doc, lines[i]), (lines[i].home ?? 0) * 2 + lines[i].mag)
    const { frame, local, rows } = lines[i]
    const { page, chars } = frames[frame]
    // 本文を入れる枠の上には帯をかけない
    for (const [a0, b0] of lines[i].segs ?? [[0, chars + 1]]) {
      const h = { frame, line: local, rows, from: Math.max(a0 * 2, i === from.line ? from.unit : 0), to: Math.min(b0 * 2, end), kind }
      if (h.to > h.from) out.set(page, [...(out.get(page) ?? []), h])
    }
  }
  return out
}

/** 余白の無い枠で、外側から何 px までを、枠そのものを選ぶ場所とするか */
const EDGE = 4

/** 押した場所にある、本文を入れる枠。edge は枠の縁を押したとき */
function boxFrom(e: MouseEvent): { at: BoxRef; el: HTMLElement; edge: boolean } | null {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-box]')
  if (!el) return null
  const [p, i] = el.dataset.box!.split('/').map(Number)
  const r = el.getBoundingClientRect()
  const edge = Math.min(e.clientX - r.left, r.right - e.clientX, e.clientY - r.top, r.bottom - e.clientY) < EDGE || !(e.target as HTMLElement).closest('[data-box-text]')
  return { at: { p, i }, el, edge }
}

/** 用紙の余白や段の間を押したときに、最も近い段を選ぶ */
function nearestArea(paper: HTMLElement, e: MouseEvent): HTMLElement {
  const far = (el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    return Math.hypot(Math.max(r.top - e.clientY, e.clientY - r.bottom, 0), Math.max(r.left - e.clientX, e.clientX - r.right, 0))
  }
  return [...paper.querySelectorAll<HTMLElement>('[data-area]')].reduce((a, b) => (far(b) < far(a) ? b : a))
}

export interface EditorHandle { focus: () => void }

interface Props {
  s: EditorState
  dispatch: Dispatch<Action>
  showGrid: boolean
  zoom: number
  composing: string
  setComposing: (text: string) => void
  onContextMenu: (x: number, y: number) => void
  ref: Ref<EditorHandle>
}

export function Editor({ s, dispatch, showGrid, zoom, composing, setComposing, onContextMenu, ref }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const caretEl = useRef<HTMLDivElement>(null)
  const selecting = useRef(false)
  const [visible, setVisible] = useState<ReadonlySet<number>>(new Set([0]))
  const [printing, setPrinting] = useState(false)
  const [focused, setFocused] = useState(false)

  const focus = () => input.current?.focus({ preventScroll: true })
  useImperativeHandle(ref, () => ({
    focus: () => {
      focus()
      // Esc でダイアログを閉じると、フォーカスだけが戻って入力位置が無く、文字を打っても入らないことがある
      const el = input.current
      el?.setSelectionRange(el.value.length, el.value.length)
    },
  }), [])
  useEffect(focus, [])

  const { settings } = s.doc
  const g = useMemo(() => geometry(settings), [settings])
  const border = useBorderDrag(s, dispatch, g)
  const boxDrag = useBoxDrag(s, dispatch)

  // 変換中の文字列は表示用の文書にだけ差し込む。s.doc は確定するまで変えない
  // 枠を選んだまま変換を始めたら、確定したときと同じく枠の中に表示する
  const target = composing && s.box ? enterBox(s, s.box) : s
  const { inside } = target
  const { doc, caret, anchor, overwrite } = focusOf(target)
  const view = useMemo(() => {
    if (!composing) return { doc, caret, from: null }
    const r = applyInsert({ doc, caret, anchor, overwrite }, textToCells(composing))
    return { doc: r.doc, caret: r.pos as Pos, from: r.from as Pos | null }
  }, [doc, caret, anchor, overwrite, composing])

  const highlights = useMemo(() => {
    if (view.from) return highlightsFor(view.doc, view.from, view.caret, 'composing')
    const sel = selectionOf({ caret, anchor })
    return sel ? highlightsFor(view.doc, sel[0], sel[1], 'selection') : new Map<number, Highlight[]>()
  }, [view, caret, anchor])

  const { lines, frames } = getLayout(view.doc)
  const vis = posToVisual(view.doc, view.caret)
  const { frame: caretFrame, local: caretLine, rows, p: caretPar } = lines[vis.line]
  const { chars } = frames[caretFrame]
  // 枠の中では、枠の中身を1つの文書とみなした寸法を使う
  const inner = useMemo(() => (inside ? geometry(view.doc.settings) : g), [inside, view.doc.settings, g])
  const fg = frameGeometry(inner, frames[caretFrame])
  const placed = inside ? placedBox(s.doc, inside) : undefined
  const body = inside ? s.doc : view.doc
  const bodyLayout = getLayout(body)
  const bodyFrame = placed?.frame ?? caretFrame
  const caretPage = bodyLayout.frames[bodyFrame].page
  const { pageCount } = bodyLayout
  const caretSlot = Math.min(vis.unit >> 1, chars - 1)
  const [curLine, curSlot] = [caretLine + (placed?.local ?? 0), caretSlot + (placed?.slot ?? 0)]
  const current = useMemo(() => ({ frame: bodyFrame, line: curLine, slot: curSlot }), [bodyFrame, curLine, curSlot])

  // 画面の近くにあるページだけを描画する
  useEffect(() => {
    const io = new IntersectionObserver((entries) => {
      setVisible((old) => {
        const next = new Set(old)
        for (const e of entries) {
          const n = Number((e.target as HTMLElement).dataset.paper)
          if (e.isIntersecting) next.add(n)
          else next.delete(n)
        }
        return next
      })
    }, { root: scroller.current, rootMargin: '600px' })
    scroller.current!.querySelectorAll('[data-paper]').forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [pageCount])

  // 印刷では全ページを描画する。ブラウザのメニューからの印刷でも働く
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true))
    const after = () => setPrinting(false)
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => {
      window.removeEventListener('beforeprint', before)
      window.removeEventListener('afterprint', after)
    }
  }, [])

  useLayoutEffect(() => {
    caretEl.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [vis.line, vis.unit, settings, inside?.p, inside?.i])

  /** 最も近い段 */
  const areaNear = (e: MouseEvent) => {
    let best = { frame: 0, dist: Infinity, rect: new DOMRect() }
    scroller.current!.querySelectorAll<HTMLElement>('[data-area]').forEach((el) => {
      const rect = el.getBoundingClientRect()
      const dist = Math.hypot(Math.max(rect.top - e.clientY, e.clientY - rect.bottom, 0), Math.max(rect.left - e.clientX, e.clientX - rect.right, 0))
      if (dist < best.dist) best = { frame: Number(el.dataset.area), dist, rect }
    })
    return best
  }

  /** 段の外を指していても、最も近い段の位置に直す */
  const posAt = (e: MouseEvent, box: BoxRef | null): Pos => {
    const el = box && scroller.current!.querySelector<HTMLElement>(`[data-box-text="${box.p}/${box.i}"]`)
    const at = box && placedBox(s.doc, box)
    if (el && at) return pointIn(boxDoc(s.doc, at), Number(el.dataset.part), el.getBoundingClientRect(), e)
    const best = areaNear(e)
    return pointIn(s.doc, best.frame, best.rect, e)
  }
  /** 段の中の、押した場所の文字位置 */
  const pointIn = (doc: JDoc, frame: number, rect: DOMRect, e: MouseEvent): Pos => {
    const target = getLayout(doc).frames[frame]
    const [cols, rows] = g.vertical ? [target.capacity, target.chars] : [target.chars, target.capacity]
    const x = ((e.clientX - rect.left) / rect.width) * cols
    const y = ((e.clientY - rect.top) / rect.height) * rows
    const line = Math.floor(g.vertical ? cols - x : y)
    const along = (g.vertical ? y : x) * 2
    return frameToPos(doc, frame, Math.max(0, Math.min(target.capacity - 1, line)), Math.max(0, along))
  }

  const onPointerDown = (e: PointerEvent) => {
    const paper = (e.target as HTMLElement).closest<HTMLElement>('[data-paper]')
    if (e.button !== 0 || !paper) return
    e.preventDefault()
    if (composing) return
    focus()
    e.currentTarget.setPointerCapture(e.pointerId)
    if (s.mode === 'border') {
      const area = (e.target as HTMLElement).closest<HTMLElement>('[data-area]') ?? nearestArea(paper, e)
      return border.down(e, Number(area.dataset.area))
    }
    const box = boxFrom(e)
    if (box?.edge) {
      const kind = (e.target as HTMLElement).dataset.handle as BoxHandle | undefined
      dispatch({ type: 'selectBox', at: box.at })
      return boxDrag.down(e, box.at, kind ?? 'move')
    }
    const at = box?.at ?? null
    selecting.current = true
    dispatch({ type: 'caret', pos: posAt(e, at), extend: e.shiftKey, at })
  }
  const onPointerMove = (e: PointerEvent) => {
    if (border.active()) border.move(e)
    else if (boxDrag.active()) boxDrag.move(e, areaNear(e).frame)
    else if (selecting.current) dispatch({ type: 'caret', pos: posAt(e, s.inside), extend: true })
  }
  const onPointerUp = (e: PointerEvent) => {
    selecting.current = false
    if (border.active()) border.up(e)
    if (boxDrag.active()) boxDrag.up(e)
  }

  const onMenu = (e: MouseEvent) => {
    const inPaper = (e.target as HTMLElement).closest('[data-paper]')
    if (!inPaper && e.target !== input.current) return
    e.preventDefault()
    if (composing) return
    selecting.current = false
    // 選択範囲の中なら選択を保ち、外ならその位置へカーソルを移す
    const box = boxFrom(e)
    if (box?.edge && s.mode === 'text') dispatch({ type: 'selectBox', at: box.at })
    else if (inPaper && s.mode === 'text') {
      const at = box?.at ?? null
      const pos = posAt(e, at)
      const sel = sameBox(at, s.inside) ? selectionOf(s) : null
      if (!sel || comparePos(pos, sel[0]) < 0 || comparePos(pos, sel[1]) > 0) dispatch({ type: 'caret', pos, extend: false, at })
    }
    onContextMenu(e.clientX, e.clientY)
  }

  /** 確定した文字列を1回だけ取り込む。取り込み後は空になるので二重には入らない */
  const take = () => {
    const el = input.current!
    const text = el.value
    el.value = ''
    if (text) dispatch({ type: 'insert', parts: textToCells(text) })
  }

  // 大きい文字の行では、その行のマスの寸法に合わせる
  const block = caretBlock(lines[vis.line], view.caret.o)
  const pitch = g.pitch * block.mag
  const leading = g.leading * rows
  const par = view.doc.paragraphs[caretPar]
  const nextCell = view.caret.o < lines[vis.line].end ? par.cells[view.caret.o] : undefined
  const fontPx = ptToPx(nextCell?.sizePt ?? par.sizePt ?? settings.fontSizePt)
  const caretLeft = g.vertical ? (fg.cols - caretLine - rows) * g.cw : (vis.unit / 2) * g.pitch
  const caretTop = g.vertical ? block.slot * g.pitch : caretLine * g.ch
  const inset = Math.max(0, (leading - fontPx * 1.3) / 2)
  const len = leading - inset * 2
  const midSlot = g.vertical && block.mid

  // 候補ウィンドウは入力欄の文字のすぐ下に出る。変換中の文字に重ならないよう、
  // 横書きでは行の下端に合わせ、縦書きでは行の横に離して置く。
  // 縦書きの位置は変換の始まりで決め、文字が増えても動かさない（候補ウィンドウの追従の遅れで重なるため）
  const start = view.from ? posToVisual(view.doc, view.from) : vis
  const startLine = lines[start.line]
  const startsHere = startLine.frame === caretFrame
  const startBlock = caretBlock(startLine, (view.from ?? view.caret).o)
  // 行間の余白を除いた、文字の右端までの空き
  const side = Math.max(0, (g.leading * startLine.rows - ptToPx(par.sizePt ?? settings.fontSizePt)) / 2 - 4)
  const inputPos = {
    area: inside ? `[data-box-text="${inside.p}/${inside.i}"]` : `[data-area="${caretFrame}"]`,
    left: g.vertical ? caretLeft : start.line === vis.line ? (start.unit / 2) * g.pitch : 0,
    bottom: g.vertical ? (startsHere ? startBlock.slot + startBlock.mag : 1) * g.pitch : caretTop + leading,
    // 行をまたぐ変換では、始まりの行の右側まで避ける
    column: g.vertical
      ? { left: caretLeft + side, right: (startsHere ? (fg.cols - startLine.local) * g.cw - side : fg.areaW) }
      : null,
  }

  const overlay: { frame: number; node: ReactNode }[] = []
  let live: LiveBox | null = null
  if (s.mode === 'text') {
    const node = (
      <div key="caret" ref={caretEl} data-caret
        className={`no-print pointer-events-none absolute ${focused ? 'caret' : 'opacity-40'} ${overwrite ? 'bg-red-600' : 'bg-blue-700'}`}
        style={{
          scrollMargin: 60,
          ...(!g.vertical ? { left: caretLeft - 1, top: caretTop + inset, width: 2, height: len }
            : midSlot ? { left: caretLeft + leading / 2 - 1, top: caretTop, width: 2, height: pitch }
              : { left: caretLeft + inset, top: caretTop - 1, width: len, height: 2 }),
        }} />
    )
    if (inside) live = { at: inside, doc: view.doc, frame: caretFrame, highlights: highlights.get(caretFrame) ?? NONE, node }
    else overlay.push({ frame: caretFrame, node })
  }
  if (border.preview) {
    const { frame, rect } = border.preview
    overlay.push({ frame, node: (
      <div key="box" className="no-print pointer-events-none absolute border-2 border-red-500" style={{
        left: rect.x0 * g.cw, top: rect.y0 * g.ch, width: (rect.x1 - rect.x0) * g.cw, height: (rect.y1 - rect.y0) * g.ch,
      }} />
    ) })
  }

  if (boxDrag.preview) {
    const { frame, local, slot, lines: n, chars: wide } = boxDrag.preview
    overlay.push({ frame, node: (
      <div key="box-drag" className="no-print pointer-events-none absolute border-2 border-dashed border-sky-600 bg-sky-400/15" data-box-preview
        style={unitRect(frameGeometry(g, bodyLayout.frames[frame]), local, slot * 2, (slot + wide) * 2, n)} />
    ) })
  }

  return (
    <div ref={scroller} className="print-root min-h-0 min-w-0 flex-1 overflow-auto bg-stone-500 px-12 py-10"
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      onContextMenu={onMenu} onMouseDown={(e) => { if (e.button === 2) e.preventDefault() }}>
      <div className="print-root mx-auto flex w-fit flex-col gap-12" style={{ zoom: printing ? 1 : zoom, cursor: s.mode === 'border' ? 'crosshair' : 'text', touchAction: s.mode === 'border' ? 'none' : undefined }} data-pages>
        {Array.from({ length: pageCount }, (_, i) => (
          <Page key={i} doc={body} page={i} g={g} active={printing || visible.has(i) || i === caretPage} showGrid={showGrid} selectedBox={inside ? null : s.box} live={!printing && i === caretPage ? live : null}
            highlights={(!inside && highlights.get(i)) || NONE} current={i === caretPage ? current : null}
            overlay={i === caretPage || bodyLayout.frames[(border.preview ?? boxDrag.preview)?.frame ?? -1]?.page === i ? overlay : undefined} />
        ))}
      </div>
      {/* 縦書きでは文字を最小にして、文節を移っても候補ウィンドウが横へ動かないようにする */}
      <InputBox inputRef={input} pos={inputPos} fontPx={g.vertical ? 1 : fontPx * zoom} readOnly={s.mode === 'border'}
        onFocusChange={setFocused} take={take} setComposing={setComposing} />
    </div>
  )
}

interface InputProps {
  inputRef: Ref<HTMLTextAreaElement> & { current: HTMLTextAreaElement | null }
  pos: { area: string; left: number; bottom: number; column: { left: number; right: number } | null }
  fontPx: number
  readOnly: boolean
  onFocusChange: (f: boolean) => void
  take: () => void
  setComposing: (text: string) => void
}

/** 本文と候補ウィンドウの間隔（px） */
const GAP = 6
/** 候補ウィンドウのために見込む幅（px）。実際の寸法はブラウザから取得できない。大きすぎると行の左に出たときに文字から遠くなる */
const CANDIDATES_WIDTH = 240
/** 縦書きで行と入力欄の間に空ける幅（px）。候補ウィンドウは番号欄の分だけ入力欄より左へはみ出す */
const SIDE_GAP = 56
/** 行の左に置くときに空ける幅（px）。こちら側へは番号欄がはみ出さない */
const LEFT_GAP = 8

/** 全文字入力を受ける透明な入力欄。ページが作り直されてもフォーカスを失わないよう用紙の外に1つだけ置く */
function InputBox({ inputRef, pos, fontPx, readOnly, onFocusChange, take, setComposing }: InputProps) {
  useLayoutEffect(() => {
    const place = () => {
      const area = document.querySelector(pos.area)
      const el = inputRef.current
      if (!area || !el) return
      const r = area.getBoundingClientRect()
      const k = r.width / (area as HTMLElement).offsetWidth || 1
      const bottom = r.top + pos.bottom * k + GAP
      let left = r.left + pos.left * k
      // 縦書きでは行の右（右が狭ければ左）に置く。候補ウィンドウが上下どちらに出ても文字に重ならない
      if (pos.column) {
        const right = r.left + pos.column.right * k + SIDE_GAP
        left = innerWidth - right >= CANDIDATES_WIDTH ? right : r.left + pos.column.left * k - LEFT_GAP - CANDIDATES_WIDTH
      }
      el.style.left = `${Math.max(0, Math.min(innerWidth - 40, left))}px`
      el.style.top = `${Math.max(0, Math.min(innerHeight - 40, bottom - fontPx))}px`
    }
    place()
    const scroller = inputRef.current?.parentElement
    scroller?.addEventListener('scroll', place)
    return () => scroller?.removeEventListener('scroll', place)
  })
  return (
    <textarea ref={inputRef} aria-label="本文入力" rows={1} readOnly={readOnly}
      spellCheck={false} autoCorrect="off" autoCapitalize="off" autoComplete="off"
      className="no-print pointer-events-none fixed resize-none overflow-hidden border-0 p-0 opacity-0 outline-none"
      wrap="off" style={{ width: 600, height: fontPx, fontSize: fontPx, lineHeight: 1 }}
      onFocus={() => onFocusChange(true)} onBlur={() => onFocusChange(false)}
      onInput={(e) => { if (!(e.nativeEvent as InputEvent).isComposing) take() }}
      onCompositionUpdate={(e) => setComposing(e.data)}
      onCompositionEnd={() => { setComposing(''); take() }} />
  )
}
