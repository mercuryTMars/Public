import { memo, useMemo, type ReactNode } from 'react'
import { collectEdges, mergeEdges } from '../model/borders'
import { getLayout } from '../model/layout'
import type { JDoc, LineStyle } from '../model/types'
import { fontStack, unitRect, type Geometry } from './geometry'
import { LineView } from './Line'

export interface Highlight { line: number; from: number; to: number; kind: 'selection' | 'composing' }

function BorderLayer({ doc, page, g }: { doc: JDoc; page: number; g: Geometry }) {
  const groups = useMemo(() => {
    const paths: Record<LineStyle, string> = { solid: '', dashed: '', double: '', thick: '' }
    for (const { dir, x, y, length, style } of mergeEdges(collectEdges(doc, page))) {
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
  }, [doc, page, g])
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

const GridLayer = memo(function GridLayer({ g }: { g: Geometry }) {
  let d = ''
  for (let x = 0; x <= g.cols; x++) d += `M${x * g.cw} 0V${g.areaH}`
  for (let y = 0; y <= g.rows; y++) d += `M0 ${y * g.ch}H${g.areaW}`
  return (
    <svg className="no-print pointer-events-none absolute inset-0 overflow-visible" width={g.areaW} height={g.areaH}>
      <path d={d} stroke="#9fc5d6" strokeWidth={0.5} fill="none" />
    </svg>
  )
})

/** 用紙の外側に置く目盛り。上端は常に横方向、もう一方は横書きで左、縦書きで右 */
const Ruler = memo(function Ruler({ g, axis, current }: { g: Geometry; axis: 'x' | 'y'; current: number | null }) {
  const count = axis === 'x' ? g.cols : g.rows
  const size = axis === 'x' ? g.cw : g.ch
  const reversed = axis === 'x' && g.vertical
  const marks = []
  for (let i = 0; i < count; i++) {
    const n = reversed ? count - i : i + 1
    const label = n % 5 === 0 || n === 1
    const major = n % 10 === 0
    const pos = i * size
    const active = current === n - 1
    marks.push(
      <g key={n}>
        {active && <rect {...(axis === 'x' ? { x: pos, y: 0, width: size, height: 20 } : { x: 0, y: pos, width: 24, height: size })} fill="#f2b84b" />}
        <path d={axis === 'x' ? `M${pos + size} ${major ? 12 : 16}V20` : `M${g.vertical ? 0 : 24} ${pos + size}h${(g.vertical ? 1 : -1) * (major ? 8 : 4)}`} stroke="#6b7280" strokeWidth={0.7} />
        {label && (
          <text fontSize={8} fill="#374151" textAnchor="middle" dominantBaseline="central"
            x={axis === 'x' ? pos + size / 2 : 12} y={axis === 'x' ? 8 : pos + size / 2}>{n}</text>
        )}
      </g>,
    )
  }
  const style = axis === 'x'
    ? { left: g.left, top: -24, width: g.areaW, height: 20 }
    : { top: g.top, [g.vertical ? 'right' : 'left']: -28, width: 24, height: g.areaH }
  return <svg className="no-print absolute bg-stone-100 outline outline-stone-400" style={style} data-ruler={axis}>{marks}</svg>
})

interface Props {
  doc: JDoc
  page: number
  g: Geometry
  active: boolean
  showGrid: boolean
  highlights: Highlight[]
  /** ページ内のカーソル位置（行、桁）。このページに無ければ null */
  currentLine: number | null
  currentSlot: number | null
  children?: ReactNode
}

export const Page = memo(function Page({ doc, page, g, active, showGrid, highlights, currentLine, currentSlot, children }: Props) {
  const { linesPerPage, fontFamily } = doc.settings
  const lines = active ? getLayout(doc).lines.slice(page * linesPerPage, (page + 1) * linesPerPage) : []
  return (
    <div data-paper={page} className="paper relative shrink-0 bg-white shadow-[0_2px_10px_rgba(0,0,0,0.45)]" style={{ width: g.width, height: g.height }}>
      {active && (
        <>
          <Ruler g={g} axis="x" current={g.vertical ? currentLine : currentSlot} />
          <Ruler g={g} axis="y" current={g.vertical ? currentSlot : currentLine} />
        </>
      )}
      <div data-area={page} className={`absolute text-black ${g.vertical ? 'tate' : ''}`}
        style={{ left: g.left, top: g.top, width: g.areaW, height: g.areaH, fontFamily: fontStack(fontFamily), fontSize: g.fontPx, lineHeight: 1 }}>
        {active && showGrid && <GridLayer g={g} />}
        {highlights.map((h, i) => {
          const r = unitRect(g, doc, h.line, h.from, h.to)
          return h.kind === 'selection'
            ? <div key={i} className="no-print absolute bg-sky-400/35" style={r} data-selection />
            : <div key={i} className="no-print absolute bg-amber-200/50" data-composing
                style={{ ...r, [g.vertical ? 'borderRight' : 'borderBottom']: '1.5px dotted #b45309' }} />
        })}
        {lines.map((l, i) => (
          <LineView key={i} cells={doc.paragraphs[l.p].cells} start={l.start} end={l.end} cols={l.cols} vertical={g.vertical}
            offset={g.vertical ? (linesPerPage - 1 - i) * g.cw : i * g.ch} pitch={g.pitch} leading={g.leading} fontPx={g.fontPx} />
        ))}
        {active && <BorderLayer doc={doc} page={page} g={g} />}
        {children}
      </div>
    </div>
  )
})
