import { useEffect, useRef, useState, type Dispatch, type FormEvent, type ReactNode } from 'react'
import { fitWarning, geometry } from '../editor/geometry'
import { LIMITS } from '../io/format'
import { countChars, sliceRange } from '../model/edit'
import { STYLE_NAMES } from '../commands/commands'
import { placedBox } from '../model/box'
import { getLayout, posToVisual } from '../model/layout'
import { groupRange, MAX_GROUP } from '../model/ruby'
import { isHalf } from '../model/text'
import type { DocSettings, LineStyle, Pos } from '../model/types'
import { annotationTarget, focusOf, type Action, type EditorState } from '../state/editor'

function Modal({ title, onClose, onSubmit, submitLabel = 'OK', disabled, children }: {
  title: string; onClose: () => void; onSubmit?: () => void; submitLabel?: string; disabled?: boolean; children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (disabled) return
    onSubmit?.()
    onClose()
  }
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title}
      className="no-print m-auto max-h-[85vh] min-w-80 border border-stone-500 bg-stone-100 p-0 text-sm shadow-xl backdrop:bg-black/30">
      <form onSubmit={submit}>
        <h2 className="bg-sky-800 px-3 py-1.5 font-bold text-white">{title}</h2>
        <div className="p-4">{children}</div>
        <div className="flex justify-end gap-2 px-4 pb-4">
          {onSubmit && <button type="button" className="btn px-4" onClick={onClose}>キャンセル</button>}
          <button className="btn px-4 font-bold" disabled={disabled}>{onSubmit ? submitLabel : '閉じる'}</button>
        </div>
      </form>
    </dialog>
  )
}

interface Props { s: EditorState; dispatch: Dispatch<Action>; onClose: () => void }

export function RubyDialog({ s: outer, dispatch, onClose }: Props) {
  const s = focusOf(outer)
  const [target] = useState((): [Pos, Pos] => {
    const [a, b] = annotationTarget(s)!
    // 熟語のルビの中にカーソルがあれば、熟語全体を対象にする
    const r = a.p === b.p ? groupRange(s.doc.paragraphs[a.p].cells, a.o) : null
    return r && b.o <= r.end ? [{ p: a.p, o: r.start }, { p: a.p, o: r.end }] : [a, b]
  })
  const [cells] = useState(() => sliceRange(s.doc, target[0], target[1]).flat())
  const [values, setValues] = useState(() => cells.map((c) => c.ruby))
  const usable = (char: string) => char.trim() !== ''
  const canGroup = target[0].p === target[1].p && cells.length > 1 && cells.length <= MAX_GROUP && cells.every((c) => usable(c.char) && !isHalf(c.char))
  const [grouped, setGrouped] = useState(() => {
    const r = groupRange(cells, 0)
    return canGroup && r?.end === cells.length
  })
  const [whole, setWhole] = useState(() => (grouped ? cells[0].ruby : cells.map((c) => c.ruby).join('')))
  const submit = () => {
    dispatch({
      type: 'annotate', at: target[0],
      values: grouped && whole
        ? cells.map((_, at) => ({ ruby: at ? '' : whole, group: { at, of: cells.length } }))
        : cells.map((_, i) => ({ ruby: grouped ? '' : values[i], group: undefined })),
    })
    // 選択を残すと、続けて押した Enter や文字で本文が置き換わって消える
    dispatch({ type: 'caret', pos: target[1], extend: false })
  }
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    // 変換を確定する Enter では次へ進まない
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    const inputs = [...e.currentTarget.form!.querySelectorAll<HTMLInputElement>('input:not([type=radio])')]
    const next = inputs[inputs.indexOf(e.currentTarget) + 1]
    if (next) { e.preventDefault(); next.focus() }
  }
  return (
    <Modal title="ふりがな（ルビ）" onClose={onClose}
      onSubmit={submit}>
      {canGroup && (
        <div className="mb-3 flex gap-4 text-xs">
          <label className="flex items-center gap-1"><input type="radio" name="ruby-mode" checked={!grouped} onChange={() => setGrouped(false)} />1文字ずつ付ける</label>
          <label className="flex items-center gap-1"><input type="radio" name="ruby-mode" checked={grouped} onChange={() => setGrouped(true)} />熟語にまとめて付ける</label>
        </div>
      )}
      {grouped ? (
        <label className="block text-center text-xl">
          <input className="field text-center" value={whole} aria-label="熟語のルビ" autoFocus spellCheck={false} autoCorrect="off" autoCapitalize="off" autoComplete="off"
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault() }}
            onChange={(e) => setWhole(e.target.value)} />
          {cells.map((c) => c.char).join('')}
        </label>
      ) : <>
      <p className="mb-3 text-xs text-stone-600">1文字ずつ入力します。Enterで次の文字へ進みます。</p>
      <div className="flex max-w-xl flex-wrap gap-2">
        {cells.map((c, i) => usable(c.char) && (
          <label key={i} className="w-20 text-center text-xl">
            <input className="field text-center" value={values[i]} spellCheck={false} autoCorrect="off" autoCapitalize="off" autoComplete="off" onKeyDown={onKeyDown}
              onChange={(e) => setValues(values.map((v, j) => (j === i ? e.target.value : v)))} />
            {c.char}
          </label>
        ))}
      </div>
      </>}
    </Modal>
  )
}

export function SettingsDialog({ s, dispatch, onClose }: Props) {
  const [d, setD] = useState<DocSettings>(s.doc.settings)
  const set = (patch: Partial<DocSettings>) => setD({ ...d, ...patch })
  const g = geometry(d)
  const per = d.columns === 2 ? '（1段）' : ''
  const inRange = (n: number, [a, b]: readonly [number, number], int = false) => n >= a && n <= b && (!int || Number.isInteger(n))
  const valid = inRange(d.charsPerLine, LIMITS.charsPerLine, true) && inRange(d.linesPerPage, LIMITS.linesPerPage, true) &&
    inRange(d.fontSizePt, LIMITS.fontSizePt) && Object.values(d.marginMm).every((m) => inRange(m, LIMITS.margin)) &&
    inRange(d.columnGapMm, LIMITS.columnGapMm) && g.areaW > 20 && g.areaH > 20 && g.pitch > 1
  const warning = valid ? fitWarning(d) : '入力できる範囲を超えています。'
  const num = (label: string, value: number, range: readonly [number, number], on: (n: number) => void, step = 1) => (
    <label className="text-xs">{label}
      <input type="number" className="field mt-0.5" value={Number.isNaN(value) ? '' : value} min={range[0]} max={range[1]} step={step}
        onChange={(e) => on(e.target.valueAsNumber)} />
    </label>
  )
  const margin = (k: keyof DocSettings['marginMm']) => (n: number) => set({ marginMm: { ...d.marginMm, [k]: n } })
  return (
    <Modal title="文字数・行数・用紙の設定" onClose={onClose} disabled={!valid} onSubmit={() => dispatch({ type: 'settings', patch: d })}>
      <div className="grid w-96 grid-cols-2 gap-3">
        {num(`1行の文字数${per}`, d.charsPerLine, LIMITS.charsPerLine, (charsPerLine) => set({ charsPerLine }))}
        {num(d.columns === 2 ? '行数（1段）' : '1ページの行数', d.linesPerPage, LIMITS.linesPerPage, (linesPerPage) => set({ linesPerPage }))}
        <label className="text-xs">段組
          <select className="field mt-0.5" value={d.columns} onChange={(e) => set({ columns: e.target.value === '2' ? 2 : 1 })}>
            <option value={1}>1段</option><option value={2}>{d.writingMode === 'vertical' ? '上下2段' : '左右2段'}</option>
          </select>
        </label>
        {num('段の間隔（mm）', d.columnGapMm, LIMITS.columnGapMm, (columnGapMm) => set({ columnGapMm }))}
        <label className="text-xs">用紙
          <select className="field mt-0.5" value={d.paper} onChange={(e) => set({ paper: e.target.value as DocSettings['paper'] })}>
            {['A4', 'B5', 'A3', 'B4'].map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <label className="text-xs">用紙の向き
          <select className="field mt-0.5" value={d.orientation} onChange={(e) => set({ orientation: e.target.value as DocSettings['orientation'] })}>
            <option value="portrait">縦</option><option value="landscape">横</option>
          </select>
        </label>
        {num('文字サイズ（pt）', d.fontSizePt, LIMITS.fontSizePt, (fontSizePt) => set({ fontSizePt }), 0.5)}
        <label className="flex items-end gap-1.5 pb-1.5 text-xs">
          <input type="checkbox" checked={d.kinsoku} onChange={(e) => set({ kinsoku: e.target.checked })} />禁則処理を行う
        </label>
        <label className="col-span-2 flex items-center gap-1.5 text-xs">
          <input type="checkbox" checked={d.columnRule} disabled={d.columns === 1} onChange={(e) => set({ columnRule: e.target.checked })} />段の間に線を引く
        </label>
        {num('余白 上（mm）', d.marginMm.top, LIMITS.margin, margin('top'))}
        {num('余白 下（mm）', d.marginMm.bottom, LIMITS.margin, margin('bottom'))}
        {num('余白 左（mm）', d.marginMm.left, LIMITS.margin, margin('left'))}
        {num('余白 右（mm）', d.marginMm.right, LIMITS.margin, margin('right'))}
      </div>
      <p className="mt-3 text-xs text-stone-600">
        {valid && `文字送り ${(g.pitch * 0.75).toFixed(1)}pt ／ 行送り ${(g.leading * 0.75).toFixed(1)}pt`}
      </p>
      {warning && <p role="alert" className="mt-1 w-96 border border-amber-600 bg-amber-50 p-1.5 text-xs text-amber-900">{warning}</p>}
    </Modal>
  )
}

interface BoxForm { lines: number; chars: number; border: LineStyle | null; pad: boolean }

/** 枠の大きさ・線・余白の入力欄。space は、枠を置ける行数と文字数 */
function BoxFields({ v, set, space, children }: { v: BoxForm; set: (patch: Partial<BoxForm>) => void; space: { lines: number; chars: number }; children?: ReactNode }) {
  const extra = v.pad ? 1 : 0
  const num = (label: string, k: 'lines' | 'chars') => (
    <label className="text-xs">{label}（1〜{space[k] - extra}）
      <input type="number" className="field mt-0.5" value={Number.isNaN(v[k]) ? '' : v[k]} min={1} max={space[k] - extra} autoFocus={k === 'chars'}
        onChange={(e) => set({ [k]: e.target.valueAsNumber })} />
    </label>
  )
  return (
    <div className="grid w-80 grid-cols-2 gap-3">
      {num('1行の文字数', 'chars')}
      {num('行数', 'lines')}
      {children}
      <label className="text-xs">外枠の線
        <select className="field mt-0.5" value={v.border ?? ''} onChange={(e) => set({ border: (e.target.value || null) as LineStyle | null })}>
          <option value="">なし</option>
          {(Object.keys(STYLE_NAMES) as LineStyle[]).map((k) => <option key={k} value={k}>{STYLE_NAMES[k]}</option>)}
        </select>
      </label>
      <label className="col-span-2 flex items-center gap-1.5 text-xs">
        <input type="checkbox" checked={v.pad} onChange={(e) => set({ pad: e.target.checked })} />線と文字の間を空ける（四方に半マス）
      </label>
    </div>
  )
}

const boxFits = (v: BoxForm, space: { lines: number; chars: number }) =>
  (['lines', 'chars'] as const).every((k) => Number.isInteger(v[k]) && v[k] >= 1 && v[k] <= space[k] - (v.pad ? 1 : 0))

export function BoxDialog({ s, dispatch, onClose }: Props) {
  const { lines, frames } = getLayout(s.doc)
  const vis = posToVisual(s.doc, s.caret)
  const space = { lines: s.doc.settings.linesPerPage, chars: frames[lines[vis.line].frame].chars }
  const [v, setV] = useState<BoxForm>({ lines: Math.min(5, space.lines - 1), chars: Math.min(10, space.chars - 1), border: 'solid', pad: true })
  const [place, setPlace] = useState('end')
  const submit = () => {
    const { pad, ...rest } = v
    const room = space.chars - v.chars - (pad ? 1 : 0)
    const slot = { start: 0, middle: room >> 1, end: room, caret: Math.min(room, vis.unit >> 1) }[place]!
    dispatch({ type: 'addBox', box: { ...rest, slot, ...(pad && { pad }) } })
  }
  return (
    <Modal title="枠を挿入" onClose={onClose} disabled={!boxFits(v, space)} onSubmit={submit}>
      <BoxFields v={v} set={(patch) => setV({ ...v, ...patch })} space={space}>
        <label className="text-xs">行の中の位置
          <select className="field mt-0.5" value={place} onChange={(e) => setPlace(e.target.value)}>
            <option value="start">行の先頭</option><option value="middle">行の中央</option><option value="end">行の末尾</option><option value="caret">カーソルの位置</option>
          </select>
        </label>
      </BoxFields>
      <p className="mt-3 w-80 text-xs text-stone-600">カーソルのある行から始まり、その段落と一緒に動きます。本文は枠をよけて流れます。段の残りに入らないときは、次の段へ送ります。</p>
    </Modal>
  )
}

export function BoxEditDialog({ s, dispatch, onClose }: Props) {
  const at = (s.inside ?? s.box)!
  const { lines, chars, border, pad } = s.doc.paragraphs[at.p].boxes![at.i]
  const placed = placedBox(s.doc, at)!
  const space = { lines: s.doc.settings.linesPerPage, chars: getLayout(s.doc).frames[placed.frame].chars }
  const [v, setV] = useState<BoxForm>({ lines: Math.min(lines, placed.lines - placed.pad), chars: Math.min(chars, placed.chars - placed.pad), border, pad: !!pad })
  return (
    <Modal title="枠の設定" onClose={onClose} disabled={!boxFits(v, space)} onSubmit={() => dispatch({ type: 'editBox', patch: v })}>
      <BoxFields v={v} set={(patch) => setV({ ...v, ...patch })} space={space} />
      <p className="mt-3 w-80 text-xs text-stone-600">小さくしても中の文字は消えません。入りきらない文字は「あふれ」と表示します。</p>
    </Modal>
  )
}

export function CountDialog({ s, onClose }: Props) {
  const l = getLayout(s.doc)
  const rows: [string, number][] = [
    ['総文字数', countChars(s.doc)], ['段落数', s.doc.paragraphs.length], ['行数', l.lines.length], ['ページ数', l.pageCount],
  ]
  return (
    <Modal title="文字数の確認" onClose={onClose}>
      <table className="w-full"><tbody>
        {rows.map(([k, v]) => <tr key={k}><th className="py-1 text-left font-normal">{k}</th><td className="text-right tabular-nums">{v.toLocaleString()}</td></tr>)}
      </tbody></table>
      <p className="mt-2 text-xs text-stone-600">総文字数は枠の中の文字と空白文字を含み、ルビ・訓点は含みません。</p>
    </Modal>
  )
}

const KEYS: [string, string][] = [
  ['Ctrl+S', '上書き保存'], ['Ctrl+O', '開く'], ['Ctrl+P', '印刷'], ['Ctrl+Z / Ctrl+Y', '元に戻す / やり直し'],
  ['Ctrl+X / C / V', '切り取り / コピー / 貼り付け'], ['Ctrl+A', 'すべて選択'], ['Ctrl+K', '罫線モードの切替'],
  ['Ctrl+R', 'ルビの入力'], ['Ctrl+I / Insert', '上書き入力モードの切替'], ['Esc', '罫線モードの解除・本文へ戻る'],
  ['矢印（縦書き）', '↓ 次の文字　↑ 前の文字　← 次の行　→ 前の行'], ['Shift+矢印', '範囲選択'], ['枠を選んで矢印', '枠の移動（Shift+矢印で大きさの変更）'], ['Home / End', '行頭 / 行末'], ['Alt+F など', 'メニューを開く'],
]

export function ShortcutsDialog({ onClose }: Props) {
  return (
    <Modal title="キー操作の一覧" onClose={onClose}>
      <table><tbody>
        {KEYS.map(([k, v]) => <tr key={k}><th className="py-0.5 pr-6 text-left font-normal whitespace-nowrap">{k}</th><td>{v}</td></tr>)}
      </tbody></table>
    </Modal>
  )
}

export function AboutDialog({ onClose }: Props) {
  return (
    <Modal title="文テキについて" onClose={onClose}>
      <p className="text-base font-bold">文テキ　ver.{__APP_VERSION__}</p>
      <p className="mt-2 max-w-80 text-xs text-stone-600">新しい版は、アプリの画面をすべて閉じて開き直すと使えるようになります。</p>
    </Modal>
  )
}
