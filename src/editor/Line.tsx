import { memo, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { groupRange, groupRubyAt, type GroupRuby } from '../model/ruby'
import { isCombined, isHalf } from '../model/text'
import type { Cell } from '../model/types'
import { ptToPx } from './geometry'

interface Props {
  cells: Cell[]
  start: number
  end: number
  cols: number[]
  /** 文字ごとの、使うマスの数とマスの先頭の桁 */
  mags: number[]
  slots: number[]
  vertical: boolean
  /** 行の位置（縦書き: left、横書き: top） */
  offset: number
  pitch: number
  /** この行の行送り。大きい文字の行では2行分以上になる */
  leading: number
  /** 段落の文字の大きさ */
  fontPx: number
}

/** ルビ・送り仮名・返り点。マスに対する絶対配置で、本文の位置に影響しない */
function Notes({ cell, group, groupLength, inGroup, tailNote, vertical, pitch, leading, fontPx }: {
  cell: Cell; group: GroupRuby | null; groupLength: number; inGroup: boolean; tailNote: boolean
} & Pick<Props, 'vertical' | 'pitch' | 'leading' | 'fontPx'>) {
  // 行間に収まる大きさにするが、読めなくなるほどは縮めない（狭い行間では隣の行の余白にはみ出す）
  const base = Math.max(fontPx * 0.42, Math.min(fontPx * 0.5, (leading - fontPx) / 2))
  const fit = (text: string, room: number) => Math.max(base * 0.55, Math.min(base, room / Math.max(1, text.length)))
  // 縦書きではルビと送り仮名が同じ右側に並ぶため、上下に分ける
  const ruby = inGroup ? '' : cell.ruby
  const shared = vertical && !!cell.okurigana && (inGroup || !!ruby)
  const rubySize = fit(ruby, shared ? pitch * 0.6 : pitch * 1.2)
  const okuriSize = fit(cell.okurigana, shared ? pitch * 0.6 : pitch)
  // 長い送り仮名は少し上から始め、次の字の送り仮名とつながって見えないようにする
  const okuriTop = shared ? '62%' : Math.min(pitch * 0.5, pitch * 1.35 - okuriSize * cell.okurigana.length)
  const beside = fit(cell.kaeriten, pitch)
  // 縦書きの返り点は、字間が空いていれば字の下の左寄りに大きく置く。空きが無ければ字の左に小さく置く
  const gap = pitch - fontPx
  const marks = Math.max(1, cell.kaeriten.length)
  const below = Math.min(fontPx * (marks > 1 ? 0.5 : 0.65), (gap * 1.15) / marks)
  const kaeriBelow = vertical && below > beside
  const kaeriSize = kaeriBelow ? below : beside
  const edge = (leading + fontPx) / 2
  // 熟語のルビは、対象の文字全体に均等に広げる。最後の文字に送り仮名があれば、その分だけ手前に収める
  const groupNode = group?.text ? (() => {
    const span = groupLength - (vertical && tailNote ? pitch * 0.4 : 0)
    const n = [...group.text].length
    const size = Math.max(base * 0.55, Math.min(base, span / n))
    const space = Math.max(0, Math.min(size, span / n - size))
    const from = (span - n * (size + space) + space) / 2
    return (
      <span data-group-ruby style={{ ...at(vertical ? { left: edge, top: from } : { bottom: edge, left: from }, size), letterSpacing: space }}>{group.text}</span>
    )
  })() : null
  function at(style: CSSProperties, size: number): CSSProperties {
    return { position: 'absolute', whiteSpace: 'nowrap', lineHeight: 1, fontSize: size, ...style }
  }
  return vertical ? (
    <>
      {groupNode}
      {ruby && (
        <span style={at(shared ? { left: edge, top: 0 } : { left: edge, top: '50%', transform: 'translateY(-50%)' }, rubySize)}>{ruby}</span>
      )}
      {cell.okurigana && <span style={at({ left: edge, top: okuriTop }, okuriSize)}>{cell.okurigana}</span>}
      {cell.kaeriten && (
        <span style={at(kaeriBelow
          ? { left: (leading - fontPx) / 2 - kaeriSize * 0.4, top: (pitch + fontPx + gap - kaeriSize * marks) / 2 }
          : { right: edge, top: '55%' }, kaeriSize)}>{cell.kaeriten}</span>
      )}
    </>
  ) : (
    <>
      {groupNode}
      {ruby && <span style={at({ bottom: edge, left: '50%', transform: 'translateX(-50%)' }, rubySize)}>{ruby}</span>}
      {cell.okurigana && <span style={at({ top: edge, left: '55%' }, okuriSize)}>{cell.okurigana}</span>}
      {cell.kaeriten && <span style={at({ top: edge, right: '55%' }, kaeriSize)}>{cell.kaeriten}</span>}
    </>
  )
}

/** 縦中横で1マスにまとめた文字。字の幅は書体で違うため、実際の幅を測って全角1文字の幅に収める */
function Combined({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const fit = () => {
      const el = ref.current
      // 行の高さは文字サイズと同じなので、高さが全角1文字の幅になる
      if (el) el.style.transform = `scaleX(${Math.min(1, el.offsetHeight / Math.max(1, el.offsetWidth))})`
    }
    fit()
    document.fonts.addEventListener('loadingdone', fit)
    return () => document.fonts.removeEventListener('loadingdone', fit)
  })
  return <span ref={ref} className="combined">{text}</span>
}

export const LineView = memo(function LineView(props: Props) {
  const { cells, start, end, cols, mags, slots, vertical, offset, leading } = props
  const out = []
  /** 枠で途切れずに i 番目の文字とつながっている範囲 */
  const run = (i: number): [number, number] => {
    const cut = (k: number) => slots[k] > slots[k - 1] + mags[k - 1]
    let [a, b] = [i, i + 1]
    while (a > start && !cut(a)) a--
    while (b < end && !cut(b)) b++
    return [a, b]
  }
  for (let i = start; i < end; i++) {
    const cell = cells[i]
    const { char } = cell
    const group = cell.group ? groupRubyAt(cells, i, ...run(i)) : null
    const inGroup = !!cell.group && groupRange(cells, i) !== null
    const notes = cell.ruby || cell.okurigana || cell.kaeriten || group
    if ((char === '' || char === ' ' || char === '　') && !notes) continue
    const half = isHalf(char)
    const slot = slots[i]
    const pitch = props.pitch * mags[i]
    const fontPx = cell.sizePt === undefined ? props.fontPx : ptToPx(cell.sizePt)
    const odd = cols[i] !== slot * 2
    let style: CSSProperties
    if (vertical) {
      // 半角2文字は1マスの中に横に並べる（縦中横）。1文字だけなら中央に置く
      const pair = half && (odd || (i + 1 < end && slots[i + 1] === slot))
      style = { top: slot * props.pitch, height: pitch, left: pair ? leading / 2 - (odd ? 0 : fontPx / 2) : 0, width: pair ? fontPx / 2 : leading }
    } else {
      style = { left: (cols[i] / 2) * props.pitch, width: half ? pitch / 2 : pitch, top: 0, height: leading }
    }
    if (cell.sizePt !== undefined) style.fontSize = fontPx
    out.push(
      <span key={i} className={half ? 'cell cell-half' : 'cell'} style={style}>
        {isCombined(char) ? <Combined text={char} /> : char}
        {notes && <Notes cell={cell} group={group} groupLength={group ? (slots[group.end - 1] + mags[group.end - 1] - slot) * props.pitch : 0} inGroup={inGroup} tailNote={!!group && !!cells[group.end - 1].okurigana} vertical={vertical} pitch={pitch} leading={leading} fontPx={fontPx} />}
      </span>,
    )
  }
  return (
    <div
      className="absolute"
      style={vertical ? { left: offset, top: 0, width: leading, height: '100%', fontSize: props.fontPx } : { top: offset, left: 0, height: leading, width: '100%', fontSize: props.fontPx }}
    >
      {out}
    </div>
  )
})
