import type { LucideIcon } from 'lucide-react'
import {
  ArrowRightLeft, ClipboardPaste, Copy, Eraser, FilePlus, FolderOpen, Grid3x3, Pencil, Printer, Redo2, Save, Scissors,
  Settings2, SquareDashedMousePointer, Undo2,
} from 'lucide-react'
import type { Dispatch } from 'react'
import { combine, combinedAt } from '../model/combine'
import { sliceRange } from '../model/edit'
import { B4_PRINT_SETTINGS, KANBUN_SETTINGS, type DocSettings, type LineStyle } from '../model/types'
import { focusOf, selectionOf, type Action, type EditorState } from '../state/editor'

export type DialogName = 'settings' | 'ruby' | 'box' | 'boxEdit' | 'count' | 'shortcuts' | 'about'
export type PaletteTab = 'border' | 'kanbun' | 'style'

export interface Command {
  label: string
  /** ツールバー用の短い名前 */
  short?: string
  icon?: LucideIcon
  keys?: string
  enabled?: boolean
  checked?: boolean
  run: () => void
}

export interface CommandContext {
  s: EditorState
  dispatch: Dispatch<Action>
  hasSelection: boolean
  hasTarget: boolean
  showGrid: boolean
  setShowGrid: (v: boolean) => void
  paletteOpen: boolean
  setPaletteOpen: (v: boolean) => void
  setPaletteTab: (t: PaletteTab) => void
  zoom: number
  setZoom: (z: number) => void
  openDialog: (d: DialogName) => void
  notify: (message: string) => void
  print: () => void
  file: { create: () => void; open: () => void; save: () => void; saveAs: () => void }
  clipboard: { cut: () => void; copy: () => void; paste: () => void }
  frameSelection: (kind: 'outline' | 'grid' | 'clear') => void
}

export const STYLE_NAMES: Record<LineStyle, string> = { solid: '実線', dashed: '破線', double: '二重線', thick: '太線' }
export const ZOOMS = [0.75, 1, 1.25, 1.5]

/** メニュー・ツールバー・ショートカットが共有するコマンドの一覧 */
export function buildCommands(c: CommandContext) {
  const { s, dispatch } = c
  const { settings } = s.doc
  const vertical = settings.writingMode === 'vertical'
  const borderMode = s.mode === 'border'
  const useTool = (tool: EditorState['tool']) => () => {
    dispatch({ type: 'ui', patch: { tool, mode: 'border' } })
    c.setPaletteTab('border')
  }
  const styled = (preset: Partial<DocSettings>) =>
    (Object.keys(preset) as (keyof DocSettings)[]).every((k) => JSON.stringify(settings[k]) === JSON.stringify(preset[k]))
  const twoColumns = settings.columns === 2
  /** 編集の対象。枠の中にカーソルがあれば枠の中身 */
  const { doc } = focusOf(s)
  /** 選んでいる枠、または中を編集している枠 */
  const at = s.inside ?? s.box
  const spanned = doc.paragraphs[s.caret.p].span === true
  const [from, to] = selectionOf(s) ?? [s.caret, s.caret]
  const combined = combinedAt(doc, from, to) !== null
  const palette = (tab: PaletteTab) => () => { c.setPaletteOpen(true); c.setPaletteTab(tab) }

  const commands = {
    new: { label: '新規作成', short: '新規', icon: FilePlus, run: c.file.create },
    open: { label: '開く...', short: '開く', icon: FolderOpen, keys: 'Ctrl+O', run: c.file.open },
    save: { label: '上書き保存', short: '保存', icon: Save, keys: 'Ctrl+S', run: c.file.save },
    saveAs: { label: '名前を付けて保存...', run: c.file.saveAs },
    print: { label: '印刷...', short: '印刷', icon: Printer, keys: 'Ctrl+P', run: c.print },

    undo: { label: '元に戻す', short: '戻す', icon: Undo2, keys: 'Ctrl+Z', enabled: s.past.length > 0, run: () => dispatch({ type: 'undo' }) },
    redo: { label: 'やり直し', short: 'やり直し', icon: Redo2, keys: 'Ctrl+Y', enabled: s.future.length > 0, run: () => dispatch({ type: 'redo' }) },
    cut: { label: '切り取り', short: '切取', icon: Scissors, keys: 'Ctrl+X', enabled: c.hasSelection, run: c.clipboard.cut },
    copy: { label: 'コピー', short: 'コピー', icon: Copy, keys: 'Ctrl+C', enabled: c.hasSelection, run: c.clipboard.copy },
    paste: { label: '貼り付け', short: '貼付', icon: ClipboardPaste, keys: 'Ctrl+V', enabled: !borderMode, run: c.clipboard.paste },
    selectAll: { label: 'すべて選択', keys: 'Ctrl+A', run: () => dispatch({ type: 'selectAll' }) },
    overwrite: {
      label: '上書き入力モード', keys: 'Ctrl+I', checked: s.overwrite,
      run: () => dispatch({ type: 'ui', patch: { overwrite: !s.overwrite } }),
    },

    grid: { label: 'グリッド線を表示', short: 'グリッド', icon: Grid3x3, checked: c.showGrid, run: () => c.setShowGrid(!c.showGrid) },
    palette: { label: 'パレットを表示', checked: c.paletteOpen, run: () => c.setPaletteOpen(!c.paletteOpen) },

    ruby: {
      label: 'ふりがな（ルビ）...', keys: 'Ctrl+R',
      run: () => (c.hasTarget ? c.openDialog('ruby') : c.notify('ルビを付ける文字を選択してください。')),
    },
    kanbun: { label: '送り仮名・返り点...', run: palette('kanbun') },

    combine: {
      label: '縦中横（半角を1マスにまとめる）', checked: combined,
      run: () => (combined || combine(doc, from, to) ? dispatch({ type: 'combine' }) : c.notify('1マスにまとめる半角の数字や英字を、2〜4文字選択してください。')),
    },

    textBox: { label: '枠を挿入...', enabled: !borderMode && !s.inside, run: () => c.openDialog('box') },
    textBoxEdit: { label: '枠の設定（大きさ・線）...', enabled: !!at, run: () => c.openDialog('boxEdit') },
    textBoxPad: {
      label: '枠の線と文字の間を空ける', enabled: !!at, checked: !!at && s.doc.paragraphs[at.p].boxes![at.i].pad === true,
      run: () => dispatch({ type: 'editBox', patch: { pad: !s.doc.paragraphs[at!.p].boxes![at!.i].pad } }),
    },
    textBoxRemove: { label: '枠を削除', enabled: !!at, run: () => dispatch({ type: 'removeBox' }) },

    direction: {
      label: vertical ? '横書きにする' : '縦書きにする', short: vertical ? '横書きへ' : '縦書きへ', icon: ArrowRightLeft,
      run: () => dispatch({ type: 'settings', patch: { writingMode: vertical ? 'horizontal' : 'vertical' } }),
    },
    settings: { label: '文字数・行数・用紙の設定...', short: '文字数・行数', icon: Settings2, run: () => c.openDialog('settings') },
    mincho: { label: '明朝体', checked: settings.fontFamily === 'mincho', run: () => dispatch({ type: 'settings', patch: { fontFamily: 'mincho' } }) },
    gothic: { label: 'ゴシック体', checked: settings.fontFamily === 'gothic', run: () => dispatch({ type: 'settings', patch: { fontFamily: 'gothic' } }) },
    kyokasho: { label: '教科書体', checked: settings.fontFamily === 'Klee One', run: () => dispatch({ type: 'settings', patch: { fontFamily: 'Klee One' } }) },
    kanbunStyle: {
      label: '漢文用の書式（縦書き・20字×12行）',
      checked: styled(KANBUN_SETTINGS), run: () => dispatch({ type: 'settings', patch: KANBUN_SETTINGS }),
    },
    b4Style: {
      label: 'B4プリント用の書式（横・二段組・30字×50行）',
      checked: styled(B4_PRINT_SETTINGS), run: () => dispatch({ type: 'settings', patch: B4_PRINT_SETTINGS }),
    },
    columns: {
      label: '二段組', checked: twoColumns,
      run: () => dispatch({ type: 'settings', patch: { columns: twoColumns ? 1 : 2 } }),
    },
    span: {
      label: '段抜き（題名・氏名の行）', enabled: twoColumns && !s.inside, checked: twoColumns && spanned,
      run: () => dispatch({ type: 'span', on: !spanned }),
    },
    charSize: { label: '選択した文字の大きさ...', run: () => (c.hasSelection ? palette('style')() : c.notify('大きさを変える文字を選択してください。')) },
    charSizeReset: {
      label: '選択した文字を行の大きさに戻す',
      enabled: c.hasSelection && sliceRange(doc, from, to).some((cells) => cells.some((x) => x.sizePt !== undefined)),
      run: () => dispatch({ type: 'charSize', sizePt: null }),
    },
    lineSize: { label: '行の文字サイズ...', run: palette('style') },
    lineSizeReset: {
      label: '行の文字サイズを標準に戻す', enabled: doc.paragraphs.slice(from.p, to.p + 1).some((p) => p.sizePt !== undefined),
      run: () => dispatch({ type: 'size', sizePt: null }),
    },
    kinsoku: { label: '禁則処理', checked: settings.kinsoku, run: () => dispatch({ type: 'settings', patch: { kinsoku: !settings.kinsoku } }) },
    docStyle: { label: 'フォント・文書スタイル...', run: palette('style') },

    border: {
      label: '罫線モード', keys: 'Ctrl+K', checked: borderMode,
      run: () => {
        dispatch({ type: 'ui', patch: { mode: borderMode ? 'text' : 'border' } })
        if (!borderMode) c.setPaletteTab('border')
      },
    },
    pen: { label: 'ペンで引く', icon: Pencil, checked: borderMode && s.tool === 'pen', run: useTool('pen') },
    box: { label: 'ドラッグで枠を引く', icon: SquareDashedMousePointer, checked: borderMode && s.tool === 'box', run: useTool('box') },
    eraser: { label: '消しゴム', icon: Eraser, checked: borderMode && s.tool === 'eraser', run: useTool('eraser') },
    frame: { label: '選択範囲を枠で囲む', enabled: c.hasSelection, run: () => c.frameSelection('outline') },
    frameGrid: { label: '選択範囲に格子を引く', enabled: c.hasSelection, run: () => c.frameSelection('grid') },
    frameClear: { label: '選択範囲の罫線を消す', enabled: c.hasSelection, run: () => c.frameSelection('clear') },

    count: { label: '文字数の確認...', run: () => c.openDialog('count') },
    shortcuts: { label: 'キー操作の一覧...', run: () => c.openDialog('shortcuts') },
    about: { label: '文テキについて...', run: () => c.openDialog('about') },
  } satisfies Record<string, Command>

  const zoom = ZOOMS.map((z): Command => ({ label: `表示倍率 ${z * 100}%`, checked: c.zoom === z, run: () => c.setZoom(z) }))
  const styles = (Object.keys(STYLE_NAMES) as LineStyle[]).map((k): Command => ({
    label: STYLE_NAMES[k], checked: s.lineStyle === k, run: () => dispatch({ type: 'ui', patch: { lineStyle: k } }),
  }))
  return { ...commands, zoom, styles }
}

export type Commands = ReturnType<typeof buildCommands>

export interface Menu { title: string; key: string; items: (Command | null)[] }

/** null は区切り線 */
export const buildMenus = (c: Commands): Menu[] => [
  { title: 'ファイル', key: 'F', items: [c.new, c.open, null, c.save, c.saveAs, null, c.print] },
  { title: '編集', key: 'E', items: [c.undo, c.redo, null, c.cut, c.copy, c.paste, c.selectAll, null, c.overwrite] },
  { title: '表示', key: 'V', items: [c.grid, c.palette, null, ...c.zoom] },
  { title: '挿入', key: 'I', items: [c.ruby, c.kanbun, null, c.combine, null, c.textBox, c.textBoxEdit, c.textBoxPad, c.textBoxRemove] },
  { title: '書式', key: 'O', items: [c.direction, c.settings, c.kinsoku, null, c.columns, c.span, null, c.charSize, c.charSizeReset, c.lineSize, c.lineSizeReset, null, c.kanbunStyle, c.b4Style, null, c.mincho, c.gothic, c.kyokasho, null, c.docStyle] },
  { title: '罫線', key: 'K', items: [c.border, null, c.pen, c.box, c.eraser, null, ...c.styles, null, c.frame, c.frameGrid, c.frameClear] },
  { title: 'ツール', key: 'T', items: [c.count, c.shortcuts, null, c.about] },
]

/** 本文を右クリックしたときのメニュー */
export const buildContextMenu = (c: Commands): Menu['items'] => [
  c.cut, c.copy, c.paste, null, c.selectAll, null, c.ruby, c.kanbun, c.combine, c.charSize, null, c.frame, c.frameClear, null, c.textBox, c.textBoxEdit, c.textBoxPad, c.textBoxRemove,
]

/** Ctrl との組み合わせ */
export const shortcutMap = (c: Commands): Record<string, Command> => ({
  s: c.save, o: c.open, p: c.print, z: c.undo, y: c.redo, k: c.border, r: c.ruby, i: c.overwrite, a: c.selectAll,
})
