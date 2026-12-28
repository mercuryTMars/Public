import { memo, useMemo, type ReactNode } from 'react'
import { collectEdges, mergeEdges, paddedBoxEdges } from '../model/borders'
import { boxDoc, overflowOf, sameBox, type BoxRef } from '../model/box'
import { getLayout, restSlots, type PlacedBox, type VisualLine } from '../model/layout'
import type { JDoc, LineStyle } from '../model/types'
import { fontStack, frameGeometry, geometry, ptToPx, unitRect, type FrameGeometry, type Geometry } from './geometry'
import { LineView } from './Line'

export interface Highlight { frame: number; line: number; rows: number; from: number; to: number; kind: 'selection' | 'composing' }

function BorderLayer({ doc, frame, g }: { doc: JDoc; frame: number; g: FrameGeometry }) {
  const groups = useMemo(() => {
    const paths: Record<LineStyle, string> = { solid: '', dashed: '', double: '', thick: '' }
    for (const { dir, x, y, length, style } of [...mergeEdges(collectEdges(doc, frame)), ...paddedBoxEdges(doc, frame)]) {
      const px = x * g.cw
      const py = y * g.ch
      const offsets = style === 'double' ? [-1.25, 1.25] : [0]
      // 二重線の角が欠けないよう両端を少し延ばす
      const cap = style === 'double' ? 1.6 : 0
      for (const d of offsets) {
        paths[style] += dir === 'h'
          ? `M${px - cap} ${py + d}H${px + length * g.cw + cap}`
          : `M${px + d} ${py - cap}V${py + length * g.ch + cap}`
      }
    }
    return paths
  }, [doc, frame, g])
  const props = { fill: 'none', stroke: '#000' }
  return (
    <svg className="pointer-events-none absolute inset-0 overflow-visible" width={g.areaW} height={g.areaH} data-borders>
      <path d={groups.dashed} {...props} strokeWidth={0.8} strokeDasharray="3 2" />
      <path d={groups.solid} {...props} strokeWidth={0.8} strokeLinecap="square" />
      <path d={groups.double} {...props} strokeWidth={0.7} />
      <path d={groups.thick} {...props} strokeWidth={2.4} strokeLinecap="square" />
    </svg>
  )
}

const GridLayer = memo(function GridLayer({ g }: { g: FrameGeometry }) {
  let d = ''
  for (let x = 0; x <= g.cols; x++) d += `M${x * g.cw} 0V${g.areaH}`
  for (let y = 0; y <= g.rows; y++) d += `M0 ${y * g.ch}H${g.areaW}`
  return (
    <svg className="no-print pointer-events-none absolute inset-0 overflow-visible" width={g.areaW} height={g.areaH}>
      <path d={d} stroke="#9fc5d6" strokeWidth={0.5} fill="none" />
    </svg>
  )
})

/** 大きい文字の行では、文字の真ん中を通る線を隠し、大きいマスの線を引き直す */
function BigGrid({ g, line }: { g: FrameGeometry; line: VisualLine }) {
  const rest = restSlots(line, g.vertical ? g.rows : g.cols)
  const at = new Set([...line.slots.slice(line.start, line.end), ...rest])
  const end = rest.length ? rest[rest.length - 1] + line.mag : line.slots[line.end - 1] + line.mags[line.end - 1]
  const r = unitRect(g, line.local, 0, end * 2, line.rows)
  let d = `M0 0H${r.width}V${r.height}H0Z`
  for (const slot of at) d += g.vertical ? `M0 ${slot * g.pitch}H${r.width}` : `M${slot * g.pitch} 0V${r.height}`
  return (
    <svg className="no-print pointer-events-none absolute overflow-visible" style={{ left: r.left, top: r.top }} width={r.width} height={r.height} data-big-grid>
      <path d={d} stroke="#9fc5d6" strokeWidth={0.5} fill="#fff" />
    </svg>
  )
}

/** 段の中身（グリッド線・選択範囲・文字・罫線） */
function FrameContent({ doc, index, g, showGrid, highlights, children }: {
  doc: JDoc; index: number; g: FrameGeometry; showGrid: boolean; highlights: Highlight[]; children?: ReactNode
}) {
  const { lines, frames } = getLayout(doc)
  const f = frames[index]
  const own = lines.slice(f.first, f.first + f.n)
  return (
    <>
      {showGrid && <GridLayer g={g} />}
      {showGrid && own.map((l, i) => (l.mag > 1 || l.rows > 1 || l.mags.some((m) => m > 1)) && <BigGrid key={`g${i}`} g={g} line={l} />)}
      {highlights.filter((h) => h.frame === index).map((h, i) => {
        const r = unitRect(g, h.line, h.from, h.to, h.rows)
        return h.kind === 'selection'
          ? <div key={i} className="no-print absolute bg-sky-400/35" style={r} data-selection />
          : <div key={i} className="no-print absolute bg-amber-200/50" data-composing
              style={{ ...r, [g.vertical ? 'borderRight' : 'borderBottom']: '1.5px dotted #b45309' }} />
      })}
      {own.map((l, i) => (
        <LineView key={i} cells={doc.paragraphs[l.p].cells} start={l.start} end={l.end} cols={l.cols} mags={l.mags} slots={l.slots} vertical={g.vertical}
          offset={g.vertical ? (f.capacity - l.local - l.rows) * g.cw : l.local * g.ch} pitch={g.pitch} leading={g.leading * l.rows}
          fontPx={ptToPx(doc.paragraphs[l.p].sizePt ?? doc.settings.fontSizePt)} />
      ))}
      {children}
      <BorderLayer doc={doc} frame={index} g={g} />
    </>
  )
}

/** 中を編集している枠。doc は変換中の文字を差し込んだ中身、frame はカーソルのある部分 */
export interface LiveBox { at: BoxRef; doc: JDoc; frame: number; highlights: Highlight[]; node: ReactNode }

const NO_HIGHLIGHTS: Highlight[] = []

/** 大きさを変えるつまみ。枠の始まりの角は動かさないので、終わりの側の2辺と角に置く */
function Handles({ vertical }: { vertical: boolean }) {
  const side = vertical ? 'left' : 'right'
  const corner = vertical ? 'cursor-nesw-resize' : 'cursor-nwse-resize'
  const at = [
    { kind: vertical ? 'chars' : 'lines', cls: 'cursor-ns-resize', style: { bottom: -7, left: 'calc(50% - 6px)' } },
    { kind: vertical ? 'lines' : 'chars', cls: 'cursor-ew-resize', style: { [side]: -7, top: 'calc(50% - 6px)' } },
    { kind: 'both', cls: corner, style: { [side]: -7, bottom: -7 } },
  ]
  return at.map(({ kind, cls, style }) => (
    <div key={kind} data-handle={kind} className={`no-print absolute size-3 touch-none border border-white bg-sky-600 ${cls}`} style={style} />
  ))
}

/** 本文を入れる枠。外枠の線は罫線と同じ SVG に引く。あふれた部分は、そこを編集している間だけ表示する */
function BoxView({ g, box, doc, showGrid, selected, live }: {
  g: FrameGeometry; box: PlacedBox; doc: JDoc; showGrid: boolean; selected: boolean; live: LiveBox | null
}) {
  const inner = live?.doc ?? boxDoc(doc, box)
  const frame = live?.frame ?? 0
  const page = useMemo(() => geometry(inner.settings), [inner.settings])
  const { frames } = getLayout(inner)
  const fg = frameGeometry(page, frames[frame])
  const over = overflowOf(inner)
  const note = frame > 0 ? `続きを表示中 ${frame + 1}/${frames.length}` : over ? `あふれ ${over}字` : ''
  return (
    <div className="absolute cursor-move" style={unitRect(g, box.local, box.slot * 2, (box.slot + box.chars) * 2, box.lines)} data-box={`${box.p}/${box.i}`}>
      <div className={`no-print absolute inset-0 touch-none bg-white ${selected ? 'outline-2 outline-offset-2 outline-sky-600' : live ? 'outline outline-offset-2 outline-sky-400' : showGrid ? '' : 'outline outline-dotted outline-stone-300'}`} data-selected={selected || undefined} />
      <div className="absolute cursor-text" style={{ left: (box.pad / 2) * g.cw, top: (box.pad / 2) * g.ch, width: fg.areaW, height: fg.areaH }} data-box-text={`${box.p}/${box.i}`} data-part={frame}>
        <FrameContent doc={inner} index={frame} g={fg} showGrid={showGrid} highlights={live?.highlights ?? NO_HIGHLIGHTS} />
        {live?.node}
      </div>
      {selected && <Handles vertical={g.vertical} />}
      {note && (
        <div className="no-print pointer-events-none absolute right-0 bg-red-700 px-1 py-0.5 text-[10px] whitespace-nowrap text-white"
          style={{ top: '100%', writingMode: 'horizontal-tb', fontFamily: 'sans-serif' }} data-overflow>{note}</div>
      )}
    </div>
  )
}

/** 目盛りのひと続き。at は本文領域の端からの位置（px）。二段組の文字数は段ごとに1から数える */
interface Segment { at: number; count: number }

/** 用紙の外側に置く目盛り。上端は常に横方向、もう一方は横書きで左、縦書きで右 */
function Ruler({ g, axis, segments, current }: { g: Geometry; axis: 'x' | 'y'; segments: Segment[]; current: { segment: number; n: number } | null }) {
  const size = axis === 'x' ? g.cw : g.ch
  const reversed = axis === 'x' && g.vertical
  const marks = segments.flatMap(({ at, count }, k) => Array.from({ length: count }, (_, i) => {
    const n = reversed ? count - i : i + 1
    const label = n % 5 === 0 || n === 1
    const major = n % 10 === 0
    const pos = at + i * size
    const active = current?.segment === k && current.n === n - 1
    return (
      <g key={`${k}/${n}`}>
        {active && <rect {...(axis === 'x' ? { x: pos, y: 0, width: size, height: 20 } : { x: 0, y: pos, width: 24, height: size })} fill="#f2b84b" />}
        <path d={axis === 'x' ? `M${pos + size} ${major ? 12 : 16}V20` : `M${g.vertical ? 0 : 24} ${pos + size}h${(g.vertical ? 1 : -1) * (major ? 8 : 4)}`} stroke="#6b7280" strokeWidth={0.7} />
        {label && (
          <text fontSize={8} fill="#374151" textAnchor="middle" dominantBaseline="central"
            x={axis === 'x' ? pos + size / 2 : 12} y={axis === 'x' ? 8 : pos + size / 2}>{n}</text>
        )}
      </g>
    )
  }))
  const style = axis === 'x'
    ? { left: g.left, top: -24, width: g.areaW, height: 20 }
    : { top: g.top, [g.vertical ? 'right' : 'left']: -28, width: 24, height: g.areaH }
  return <svg className="no-print absolute bg-stone-100 outline outline-stone-400" style={style} data-ruler={axis}>{marks}</svg>
}

interface Props {
  doc: JDoc
  page: number
  g: Geometry
  active: boolean
  showGrid: boolean
  highlights: Highlight[]
  selectedBox: BoxRef | null
  live: LiveBox | null
  /** カーソルのある枠・行・桁。このページに無ければ null */
  current: { frame: number; line: number; slot: number } | null
  /** カーソルなど、その枠に重ねて表示するもの */
  overlay?: { frame: number; node: ReactNode }[]
}

export const Page = memo(function Page({ doc, page, g, active, showGrid, highlights, selectedBox, live, current, overlay }: Props) {
  const { fontFamily, charsPerLine, columns, columnRule } = doc.settings
  const { frames, boxes } = getLayout(doc)
  const own = frames.map((f, i) => ({ f, i })).filter(({ f }) => f.page === page)
  const at = current && frames[current.frame]
  const charSegments = at?.tier === 'full'
    ? [{ at: 0, count: at.chars }]
    : Array.from({ length: columns }, (_, k) => ({ at: k * g.second, count: charsPerLine }))
  const charMark = current && at ? { segment: at.tier === 1 ? 1 : 0, n: current.slot } : null
  const lineMark = current && at ? { segment: 0, n: at.offset + current.line } : null
  const lineSegments = [{ at: 0, count: g.lines }]
  const second = own.find(({ f }) => f.tier === 1)
  const rule = second && frameGeometry(g, second.f)
  return (
    <div data-paper={page} className="paper relative shrink-0 bg-white shadow-[0_2px_10px_rgba(0,0,0,0.45)]" style={{ width: g.width, height: g.height }}>
      {active && (
        <>
          <Ruler g={g} axis="x" segments={g.vertical ? lineSegments : charSegments} current={g.vertical ? lineMark : charMark} />
          <Ruler g={g} axis="y" segments={g.vertical ? charSegments : lineSegments} current={g.vertical ? charMark : lineMark} />
        </>
      )}
      {active && columnRule && rule && (
        <svg className="pointer-events-none absolute inset-0" width={g.width} height={g.height} data-column-rule>
          <path stroke="#000" strokeWidth={0.8} d={g.vertical
            ? `M${rule.left} ${rule.top - g.gap / 2}h${rule.areaW}`
            : `M${rule.left - g.gap / 2} ${rule.top}v${rule.areaH}`} />
        </svg>
      )}
      {own.map(({ f, i: index }) => {
        const fg = frameGeometry(g, f)
        return (
          <div key={index} data-area={index} data-tier={f.tier} className={`absolute text-black ${g.vertical ? 'tate' : ''}`}
            style={{ left: fg.left, top: fg.top, width: fg.areaW, height: fg.areaH, fontFamily: fontStack(fontFamily), fontSize: g.fontPx, lineHeight: 1 }}>
            {active && (
              <FrameContent doc={doc} index={index} g={fg} showGrid={showGrid} highlights={highlights}>
                {boxes.filter((b) => b.frame === index).map((b) => (
                  <BoxView key={`b${b.p}/${b.i}`} g={fg} box={b} doc={doc} showGrid={showGrid} selected={sameBox(selectedBox, b)} live={live && sameBox(live.at, b) ? live : null} />
                ))}
              </FrameContent>
            )}
            {overlay?.filter((o) => o.frame === index).map((o) => o.node)}
          </div>
        )
      })}
    </div>
  )
})
