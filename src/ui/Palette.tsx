import { useEffect, useRef, useState, type Dispatch } from 'react'
import type { Command, Commands, PaletteTab } from '../commands/commands'
import { fitWarning, geometry } from '../editor/geometry'
import { LIMITS } from '../io/format'
import { sliceRange } from '../model/edit'
import { groupRange } from '../model/ruby'
import { scaleOf } from '../model/scale'
import type { LineStyle } from '../model/types'
import { FontField } from './FontField'
import { annotationTarget, focusOf, selectionOf, type Action, type Annotation, type EditorState } from '../state/editor'

const TABS: [PaletteTab, string][] = [['border', '罫線'], ['kanbun', '漢文・ルビ'], ['style', '文書スタイル']]
const KAERITEN = ['レ', '一', '二', '三', '上', '中', '下', '甲', '乙', '天', '地', '人']
/** レ点と組み合わせて使う返り点（一レ、上レ など） */
const WITH_RE = ['一', '上', '甲', '天']
const PREVIEW: Record<LineStyle, string> = {
  solid: 'border-t border-black', dashed: 'border-t border-dashed border-black', double: 'border-t-[3px] border-double border-black', thick: 'border-t-[3px] border-black',
}

interface Props {
  s: EditorState
  dispatch: Dispatch<Action>
  c: Commands
  tab: PaletteTab
  setTab: (t: PaletteTab) => void
  refocus: () => void
}

// 欄から本文へ戻る Enter は既定動作を止める。止めないと、移った先の本文に改行が入る
const keepFocus = (e: React.MouseEvent) => e.preventDefault()

/** 変換中は確定を待ってから値を伝える入力欄 */
function TextField({ label, value, onCommit, onEnter }: { label: string; value: string; onCommit: (v: string) => void; onEnter: () => void }) {
  const [draft, setDraft] = useState(value)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!busy) setDraft(value) }, [value, busy])
  return (
    <label className="block text-xs">
      {label}
      <input className="field mt-0.5" value={draft} spellCheck={false} autoCorrect="off" autoCapitalize="off" autoComplete="off"
        onChange={(e) => { setDraft(e.target.value); if (!(e.nativeEvent as InputEvent).isComposing) onCommit(e.target.value) }}
        onCompositionStart={() => setBusy(true)}
        onCompositionEnd={(e) => { setBusy(false); onCommit(e.currentTarget.value) }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); onEnter() } }} />
    </label>
  )
}

export function NumberField({ label, value, range, step = 1, onCommit, onEnter }: { label: string; value: number; range: readonly [number, number]; step?: number; onCommit: (v: number) => void; onEnter?: () => void }) {
  const [draft, setDraft] = useState(String(value))
  // Enter で確定した後、欄を離れたときにもう一度確定しない
  const done = useRef(false)
  useEffect(() => setDraft(String(value)), [value])
  const commit = () => {
    if (done.current) return
    done.current = true
    const n = Number(draft)
    const ok = draft.trim() !== '' && n >= range[0] && n <= range[1] && (step !== 1 || Number.isInteger(n))
    if (!ok) setDraft(String(value))
    else if (n !== value) onCommit(n)
  }
  return (
    <label className="block text-xs">
      {label}
      <input type="number" className="field mt-0.5" value={draft} min={range[0]} max={range[1]} step={step}
        onFocus={() => { done.current = false }} onChange={(e) => { done.current = false; setDraft(e.target.value) }} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); onEnter?.() } }} />
    </label>
  )
}

const CommandButton = ({ it }: { it: Command }) => {
  const Icon = it.icon
  return (
    <button className={`btn flex w-full items-center gap-2 text-left ${it.checked ? 'tool-on' : ''}`} aria-pressed={it.checked}
      disabled={it.enabled === false} onMouseDown={keepFocus} onClick={it.run}>
      {Icon && <Icon size={14} />}{it.label}
    </button>
  )
}

function BorderPanel({ s, dispatch, c }: Props) {
  return (
    <div className="space-y-3">
      <CommandButton it={{ ...c.border, label: s.mode === 'border' ? '罫線モード中（Escで終了）' : '罫線モードにする' }} />
      <fieldset>
        <legend className="mb-1 text-xs font-bold">線種</legend>
        <div className="grid grid-cols-2 gap-1">
          {c.styles.map((it, i) => {
            const k = (Object.keys(PREVIEW) as LineStyle[])[i]
            return (
              <button key={k} className={`btn ${it.checked ? 'tool-on' : ''}`} aria-pressed={it.checked} onMouseDown={keepFocus} onClick={it.run}>
                {it.label}<span className={`mt-1.5 mb-0.5 block ${PREVIEW[k]}`} />
              </button>
            )
          })}
        </div>
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="mb-1 text-xs font-bold">道具</legend>
        <CommandButton it={c.pen} /><CommandButton it={c.box} /><CommandButton it={c.eraser} />
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="mb-1 text-xs font-bold">一括枠線（文字を選択して実行）</legend>
        <CommandButton it={c.frame} /><CommandButton it={c.frameGrid} /><CommandButton it={c.frameClear} />
      </fieldset>
      <label className="flex items-start gap-1.5 text-xs">
        <input type="checkbox" checked={s.overwrite} onChange={(e) => dispatch({ type: 'ui', patch: { overwrite: e.target.checked } })} />
        <span>上書き入力モード（Ctrl+I）<br /><span className="text-stone-600">枠内に書き込んでも後ろの文字と罫線が動きません。</span></span>
      </label>
    </div>
  )
}

function KanbunPanel({ s: outer, dispatch, c, refocus }: Props) {
  const s = focusOf(outer)
  const target = annotationTarget(s)
  if (!target) return <p className="text-xs text-stone-600">文字を選択するか、文字の横にカーソルを置いてください。</p>
  const cells = sliceRange(s.doc, target[0], target[1]).flat()
  const first = cells[0]
  const single = cells.length === 1
  const g = geometry(s.doc.settings)
  const key = `${target[0].p}:${target[0].o}`
  const set = (value: Annotation, tag?: string) => dispatch({ type: 'annotate', at: target[0], values: [value], tag })
  // 熟語のルビは先頭の文字が持つため、途中の文字を選んでいても先頭を書き換える
  const line = s.doc.paragraphs[target[0].p].cells
  const group = groupRange(line, target[0].o)
  const head = group ? { p: target[0].p, o: group.start } : target[0]
  const rubyKey = `ruby${head.p}:${head.o}`
  const pressKaeriten = (mark: string) => {
    const now = first.kaeriten
    const next = now === mark ? '' : mark === 'レ' && WITH_RE.includes(now) ? `${now}レ` : mark
    set({ kaeriten: next })
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-xs">
        対象の文字
        <span className="grid size-10 place-items-center border border-stone-400 bg-white text-2xl" data-target>{first.char}</span>
        {!single && <span className="text-stone-600">選択範囲の先頭</span>}
      </div>
      <TextField key={rubyKey} label={group ? `ルビ（「${line.slice(group.start, group.end).map((x) => x.char).join('')}」にまとめて）` : 'ルビ（ふりがな）'} value={line[head.o].ruby}
        onCommit={(ruby) => dispatch({ type: 'annotate', at: head, values: [{ ruby }], tag: rubyKey })} onEnter={refocus} />
      <CommandButton it={{ ...c.ruby, label: '1文字ずつ・熟語にまとめて入力...' }} />
      <TextField key={`o${key}`} label="送り仮名" value={first.okurigana} onCommit={(okurigana) => set({ okurigana }, `okuri${key}`)} onEnter={refocus} />
      <fieldset>
        <legend className="mb-1 text-xs font-bold">返り点{first.kaeriten && `：${first.kaeriten}`}</legend>
        <div className="grid grid-cols-4 gap-1">
          {KAERITEN.map((k) => (
            <button key={k} className={`btn text-base ${first.kaeriten.includes(k) ? 'tool-on' : ''}`} onMouseDown={keepFocus} onClick={() => pressKaeriten(k)}>{k}</button>
          ))}
        </div>
        <p className="mt-1 text-xs text-stone-600">一・上・甲・天のあとにレを押すと「一レ」のように重ねます。</p>
      </fieldset>
      <CommandButton it={{ ...c.combine, label: '縦中横（1マスにまとめる）' }} />
      {g.leading < g.fontPx * 1.8 && (
        <p className="border border-amber-600 bg-amber-50 p-1.5 text-xs text-amber-900">
          行間が狭いため、ルビや訓点が隣の行に近づきます。行数を減らすか、書式メニューの「漢文用の書式」を選ぶと読みやすくなります。
        </p>
      )}
      <button className="btn w-full" onMouseDown={keepFocus}
        onClick={() => dispatch({ type: 'annotate', at: target[0], values: cells.map(() => ({ ruby: '', okurigana: '', kaeriten: '', group: undefined })) })}>
        ルビと訓点をすべて消す
      </button>
    </div>
  )
}

function StylePanel({ s: outer, dispatch, c, refocus }: Props) {
  const { settings } = outer.doc
  const s = focusOf(outer)
  const sel = selectionOf(s)
  const par = s.doc.paragraphs[(sel ?? [s.caret])[0].p]
  const lineSize = par.sizePt ?? settings.fontSizePt
  const picked = sel ? sliceRange(s.doc, sel[0], sel[1]).flat() : []
  const charSize = picked[0]?.sizePt ?? lineSize
  const uses = (sizePt: number) => {
    const { mag, rows } = scaleOf(s.doc.settings, sizePt, s.doc.settings.charsPerLine * (s.doc.settings.columns === 2 && par.span ? 2 : 1))
    return `1文字で${mag}マス・${rows}行分を使います。`
  }
  const warning = fitWarning(settings)
  const per = settings.columns === 2 ? '（1段）' : ''
  return (
    <div className="space-y-3">
      <FontField value={settings.fontFamily} onChange={(fontFamily) => dispatch({ type: 'settings', patch: { fontFamily } })} />
      <NumberField label="本文の文字サイズ（pt）" value={settings.fontSizePt} range={LIMITS.fontSizePt} step={0.5} onCommit={(fontSizePt) => dispatch({ type: 'settings', patch: { fontSizePt } })} />
      <fieldset className="space-y-1">
        <legend className="mb-1 text-xs font-bold">選択した文字だけ</legend>
        {picked.length ? (
          <>
            <NumberField key={`${sel![0].p}:${sel![0].o}-${sel![1].p}:${sel![1].o}`} label={`文字の大きさ（pt）：${picked.length}文字`} value={charSize} range={LIMITS.fontSizePt} step={0.5} onCommit={(sizePt) => dispatch({ type: 'charSize', sizePt })} onEnter={refocus} />
            <p className="text-xs text-stone-600">{uses(charSize)}</p>
            <CommandButton it={c.charSizeReset} />
          </>
        ) : <p className="text-xs text-stone-600">文字を選択すると、その文字だけの大きさを変えられます。</p>}
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="mb-1 text-xs font-bold">カーソルのある行・選択した行</legend>
        <NumberField label="行の文字サイズ（pt）" value={lineSize} range={LIMITS.fontSizePt} step={0.5} onCommit={(sizePt) => dispatch({ type: 'size', sizePt })} onEnter={refocus} />
        <p className="text-xs text-stone-600" data-scale>{uses(lineSize)}</p>
        <CommandButton it={c.lineSizeReset} />
      </fieldset>
      <div className="grid grid-cols-2 gap-2">
        <NumberField label={`1行の文字数${per}`} value={settings.charsPerLine} range={LIMITS.charsPerLine} onCommit={(charsPerLine) => dispatch({ type: 'settings', patch: { charsPerLine } })} />
        <NumberField label={settings.columns === 2 ? '行数（1段）' : '1ページの行数'} value={settings.linesPerPage} range={LIMITS.linesPerPage} onCommit={(linesPerPage) => dispatch({ type: 'settings', patch: { linesPerPage } })} />
      </div>
      <CommandButton it={{ ...c.settings, label: '用紙・余白の設定...' }} />
      <CommandButton it={{ ...c.kanbunStyle, label: '漢文用の書式にする' }} />
      <CommandButton it={{ ...c.b4Style, label: 'B4プリント用の書式にする' }} />
      <CommandButton it={c.columns} />
      <CommandButton it={c.span} />
      <CommandButton it={c.kinsoku} />
      {warning && <p role="alert" className="border border-amber-600 bg-amber-50 p-1.5 text-xs text-amber-900">{warning}</p>}
    </div>
  )
}

export function Palette(props: Props) {
  const { tab, setTab } = props
  const Panel = { border: BorderPanel, kanbun: KanbunPanel, style: StylePanel }[tab]
  return (
    <aside aria-label="パレット" className="no-print flex w-60 shrink-0 flex-col border-l border-stone-400 bg-stone-200">
      <div role="tablist" className="flex">
        {TABS.map(([k, name]) => (
          <button key={k} role="tab" aria-selected={tab === k} onMouseDown={keepFocus} onClick={() => setTab(k)}
            className={`flex-1 border-b py-1.5 text-xs whitespace-nowrap ${tab === k ? 'border-transparent bg-stone-100 font-bold' : 'border-stone-400 bg-stone-300 hover:bg-stone-200'}`}>{name}</button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto bg-stone-100 p-2.5"><Panel {...props} /></div>
    </aside>
  )
}
