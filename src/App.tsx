import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { buildCommands, buildContextMenu, buildMenus, shortcutMap, type DialogName, type PaletteTab } from './commands/commands'
import { Editor, type EditorHandle } from './editor/Editor'
import { paperMm } from './model/scale'
import { claimBackup, clearBackup, listBackups, writeBackup } from './io/backup'
import { loadFontFor } from './io/bundledFonts'
import { openFile, saveFile } from './io/files'
import { deserialize, FormatError, serialize } from './io/format'
import { countOverflowing } from './model/box'
import { gridSize, slotToGrid } from './model/borders'
import { cellsToText, sliceRange, textToCells } from './model/edit'
import { getLayout, posToVisual } from './model/layout'
import { allParagraphs, newDoc, type Cell } from './model/types'
import { annotationTarget, focusOf, initialState, reducer, selectionOf, type Move } from './state/editor'
import { AboutDialog, BoxDialog, BoxEditDialog, CountDialog, RubyDialog, SettingsDialog, ShortcutsDialog } from './ui/Dialogs'
import { ContextMenu } from './ui/ContextMenu'
import { MenuBar } from './ui/MenuBar'
import { Palette } from './ui/Palette'
import { StatusBar } from './ui/StatusBar'
import { Toolbar } from './ui/Toolbar'

const APP_NAME = '文テキ'
const UNTITLED = '無題.jdoc'
const MENU_KEYS = ['KeyF', 'KeyE', 'KeyV', 'KeyI', 'KeyO', 'KeyK', 'KeyT']
const DIALOGS = { ruby: RubyDialog, box: BoxDialog, boxEdit: BoxEditDialog, settings: SettingsDialog, count: CountDialog, shortcuts: ShortcutsDialog, about: AboutDialog }

const MOVES: Record<'horizontal' | 'vertical', Record<string, Move>> = {
  horizontal: { ArrowRight: 'nextChar', ArrowLeft: 'prevChar', ArrowDown: 'nextLine', ArrowUp: 'prevLine' },
  vertical: { ArrowDown: 'nextChar', ArrowUp: 'prevChar', ArrowLeft: 'nextLine', ArrowRight: 'prevLine' },
}
const COMMON_MOVES: Record<string, Move> = { Home: 'lineStart', End: 'lineEnd', PageDown: 'nextPage', PageUp: 'prevPage' }

/** 文字を入力する欄（ルビなど）とダイアログ。ここでは本文のコピーや全選択を行わない */
const isOtherField = (el: HTMLElement) =>
  !!el.closest?.('dialog') || (el instanceof HTMLInputElement && el.type !== 'checkbox')

export function App() {
  const [s, dispatch] = useReducer(reducer, undefined, () => initialState())
  const [name, setName] = useState(UNTITLED)
  const [showGrid, setShowGrid] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [paletteOpen, setPaletteOpen] = useState(true)
  const [paletteTab, setPaletteTab] = useState<PaletteTab>('border')
  const [menu, setMenu] = useState<number | null>(null)
  const [context, setContext] = useState<{ x: number; y: number } | null>(null)
  const [dialog, setDialog] = useState<DialogName | null>(null)
  const [message, setMessage] = useState('')
  const [composing, setComposing] = useState('')
  const [ready, setReady] = useState(false)
  const handle = useRef<FileSystemFileHandle | null>(null)
  const copied = useRef<{ text: string; parts: Cell[][] } | null>(null)
  const busy = useRef(false)
  const editor = useRef<EditorHandle>(null)
  const dirty = s.doc !== s.savedDoc
  const latestDirty = useRef(dirty)
  useEffect(() => { latestDirty.current = dirty })
  const sel = selectionOf(s)

  const notify = useCallback((text: string) => setMessage(text), [])
  const refocus = useCallback(() => editor.current?.focus(), [])
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => setMessage(''), 6000)
    return () => clearTimeout(t)
  }, [message])

  // ---- ファイル ----
  const confirmDiscard = () => !dirty || window.confirm('保存していない変更があります。破棄してよろしいですか？')
  /** ダイアログの二重表示を防ぐ */
  const exclusive = async (fn: () => Promise<void>) => {
    if (busy.current) return
    busy.current = true
    try {
      await fn()
    } catch (e) {
      window.alert(e instanceof FormatError ? e.message : `処理に失敗しました：${String(e)}`)
    } finally {
      busy.current = false
      refocus()
    }
  }
  const create = () => {
    if (!confirmDiscard()) return
    handle.current = null
    setName(UNTITLED)
    dispatch({ type: 'load', doc: newDoc() })
    refocus()
  }
  const open = () => exclusive(async () => {
    if (!confirmDiscard()) return
    const file = await openFile()
    if (!file) return
    const doc = deserialize(file.text)
    handle.current = file.handle
    setName(file.name)
    dispatch({ type: 'load', doc })
    notify(`${file.name} を開きました。`)
  })
  const save = (as: boolean) => exclusive(async () => {
    const { doc } = s
    let target = name
    // 保存ダイアログの無い環境では、別名をここで尋ねる
    if (as && !('showSaveFilePicker' in window)) {
      const answer = window.prompt('ファイル名', name)?.trim()
      if (!answer) return
      target = answer.endsWith('.jdoc') ? answer : `${answer}.jdoc`
    }
    const r = await saveFile(target, serialize(doc), as ? null : handle.current)
    if (!r) return
    handle.current = r.handle
    setName(r.name)
    dispatch({ type: 'saved', doc })
    notify(r.downloaded ? `${r.name} をダウンロードに保存しました。` : `${r.name} に保存しました。`)
  })

  // ---- 復旧 ----
  useEffect(() => {
    let live = true
    const restore = async () => {
      for (const b of await listBackups()) {
        // 開いている他のタブが編集中の文書には触れない
        if (!(await claimBackup(b.key))) continue
        if (!live) return
        // 待っている間に書き始めた文書は置き換えない。退避は次の起動まで残る
        if (latestDirty.current) break
        const when = new Date(b.time).toLocaleString('ja-JP')
        const yes = window.confirm(`前回保存されなかった文書「${b.name}」（${when}）が残っています。復元しますか？\n「キャンセル」を選ぶと、この文書は破棄されます。`)
        if (yes) {
          try {
            dispatch({ type: 'load', doc: deserialize(b.text), dirty: true })
            setName(b.name)
            // このタブの退避として書き終えてから、元のデータを消す
            await writeBackup({ name: b.name, text: b.text, time: b.time })
            await clearBackup(b.key)
            break
          } catch {
            window.alert('復旧用のデータを読み取れませんでした。')
          }
        }
        await clearBackup(b.key)
      }
      if (!live) return
      setReady(true)
      refocus()
    }
    void restore()
    return () => { live = false }
  }, [refocus])
  useEffect(() => {
    if (!ready) return
    if (!dirty) { void clearBackup(); return }
    const t = setTimeout(() => void writeBackup({ name, text: serialize(s.doc), time: Date.now() }), 1000)
    return () => clearTimeout(t)
  }, [ready, dirty, s.doc, name])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  useEffect(() => { document.title = `${dirty ? '*' : ''}${name.replace(/\.jdoc$/, '')} - ${APP_NAME}` }, [name, dirty])
  const { w, h } = paperMm(s.doc.settings)

  // ---- 印刷用のフォント ----
  const loadFonts = () => loadFontFor(s.doc.settings.fontFamily, cellsToText(allParagraphs(s.doc).map((p) => p.cells.flatMap((c) =>
    [c, ...[c.ruby, c.okurigana, c.kaeriten].filter(Boolean).map((char) => ({ ...c, char }))]))))
  // ブラウザのメニューからの印刷では読み込みを待てないため、編集が落ち着くたびに済ませておく
  useEffect(() => {
    const t = setTimeout(() => void loadFonts(), 700)
    return () => clearTimeout(t)
  }, [s.doc])
  const print = async () => {
    const over = countOverflowing(s.doc)
    if (over && !window.confirm(`文字のあふれている枠が${over}個あります。あふれた文字は印刷されません。このまま印刷しますか？`)) return refocus()
    await loadFonts()
    window.print()
  }

  // ---- クリップボード ----
  const insertCopied = (text: string) => {
    const own = copied.current
    // 自分でコピーした内容ならルビ・訓点・罫線ごと、外部のものは文字だけを貼り付ける
    const parts = own && own.text === text.replace(/\r\n/g, '\n') ? own.parts : textToCells(text)
    if (text) dispatch({ type: 'insert', parts })
  }
  const paste = async () => {
    try {
      insertCopied(await navigator.clipboard.readText())
    } catch {
      notify('ブラウザが貼り付けを許可していません。Ctrl+V をお使いください。')
    }
    refocus()
  }
  const copySelection = () => {
    if (!sel) return null
    const parts = sliceRange(focusOf(s).doc, sel[0], sel[1])
    copied.current = { parts, text: cellsToText(parts) }
    return copied.current.text
  }
  const copyButton = async (cut: boolean) => {
    const text = copySelection()
    if (text === null) return
    try {
      await navigator.clipboard.writeText(text)
      if (cut) dispatch({ type: 'deleteSelection' })
    } catch {
      notify(`ブラウザがコピーを許可していません。Ctrl+${cut ? 'X' : 'C'} をお使いください。`)
    }
  }

  // ---- 一括枠線 ----
  const frameSelection = (kind: 'outline' | 'grid' | 'clear') => {
    if (!sel) return
    const { doc } = focusOf(s)
    const a = posToVisual(doc, sel[0])
    const b = posToVisual(doc, { ...sel[1], eol: true })
    const { lines } = getLayout(doc)
    const { frame, local } = lines[a.line]
    if (frame !== lines[b.line].frame) return notify('複数の段やページにまたがる範囲には、一度に罫線を引けません。')
    // 選択の始点と終点を対角とする長方形
    const s1 = a.unit >> 1
    const lastLine = lines[b.line]
    const last = Math.min(sel[1].o, lastLine.end) - 1
    const s2 = last >= lastLine.start ? lastLine.slots[last] + lastLine.mags[last] - 1 : 0
    const p = slotToGrid(doc, frame, local, s1)
    const q = slotToGrid(doc, frame, lines[b.line].local + lines[b.line].rows - 1, s2)
    const { cols, rows } = gridSize(doc, frame)
    const rect = {
      x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y),
      x1: Math.min(cols, Math.max(p.x, q.x) + 1), y1: Math.min(rows, Math.max(p.y, q.y) + 1),
    }
    dispatch({ type: 'rect', frame, rect, style: kind === 'clear' ? null : s.lineStyle, inner: kind !== 'outline' })
  }

  const commands = buildCommands({
    s, dispatch, hasSelection: !!sel, hasTarget: !!annotationTarget(focusOf(s)), showGrid, setShowGrid, paletteOpen, setPaletteOpen, setPaletteTab,
    zoom, setZoom, openDialog: setDialog, notify, print,
    file: { create, open, save: () => save(false), saveAs: () => save(true) },
    clipboard: { cut: () => copyButton(true), copy: () => copyButton(false), paste },
    frameSelection,
  })
  const menus = buildMenus(commands)

  // ---- キー操作 ----
  const closedByEnter = useRef(false)
  const onKeyDown = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement
    if (e.isComposing || e.keyCode === 229) {
      // 変換中は実行しないが、再読み込みなどブラウザの既定動作は止める
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && shortcutMap(commands)[e.key.toLowerCase()]) e.preventDefault()
      return
    }
    const inBody = el.tagName === 'TEXTAREA'

    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      const key = e.key.toLowerCase()
      if (key === 'a' && isOtherField(el)) return
      const command = shortcutMap(commands)[key]
      if (!command) return
      // 実行できない場面でも既定動作（再読み込みなど）は必ず止める
      e.preventDefault()
      if (!dialog && !e.repeat || key === 'z' || key === 'y') {
        if (!dialog && command.enabled !== false) { setMenu(null); setContext(null); command.run() }
      }
      return
    }
    if (dialog) return
    // ダイアログやパレットの欄を閉じた Enter を押し続けても、本文に改行を入れない
    if (e.key === 'Enter' && !inBody) closedByEnter.current = true
    else if (e.key !== 'Enter' || !e.repeat) closedByEnter.current = false
    else if (closedByEnter.current) { e.preventDefault(); return }
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const i = MENU_KEYS.indexOf(e.code)
      if (i >= 0) { e.preventDefault(); setContext(null); setMenu(i) }
      return
    }
    if (menu !== null || context) return
    if (e.key === 'Escape') {
      e.preventDefault()
      if (s.mode === 'border') dispatch({ type: 'ui', patch: { mode: 'text' } })
      else if (inBody && sel) dispatch({ type: 'caret', pos: s.caret, extend: false })
      // 枠の中 → 枠を選んだ状態 → 本文、の順に戻る
      else if (inBody && s.inside) dispatch({ type: 'selectBox', at: s.inside })
      else if (inBody && s.box) dispatch({ type: 'caret', pos: s.caret, extend: false })
      refocus()
      return
    }
    if (e.key === 'Insert' && !e.shiftKey && !e.ctrlKey) { e.preventDefault(); commands.overwrite.run(); return }
    if (!inBody || e.ctrlKey || e.metaKey) return
    const move = MOVES[s.doc.settings.writingMode][e.key] ?? COMMON_MOVES[e.key]
    if (move) {
      e.preventDefault()
      // 枠を選んでいるときは、矢印で枠を動かし、Shift+矢印で大きさを変える
      if (s.mode === 'text' && s.box && e.key.startsWith('Arrow')) return dispatch({ type: 'nudgeBox', move, resize: e.shiftKey })
      if (s.mode === 'text') dispatch({ type: 'move', move, extend: e.shiftKey })
      return
    }
    const edit = ({ Enter: 'enter', Backspace: 'backspace', Delete: 'delete' } as const)[e.key]
    if (edit) {
      e.preventDefault()
      if (s.mode === 'text') dispatch({ type: edit })
    }
  }
  const onCopy = (e: ClipboardEvent) => {
    if (isOtherField(e.target as HTMLElement)) return
    const text = copySelection()
    if (text === null) return
    e.preventDefault()
    e.clipboardData?.setData('text/plain', text)
    if (e.type === 'cut') dispatch({ type: 'deleteSelection' })
  }
  const onPaste = (e: ClipboardEvent) => {
    if (isOtherField(e.target as HTMLElement)) return
    e.preventDefault()
    if (s.mode === 'text') insertCopied(e.clipboardData?.getData('text/plain') ?? '')
  }
  // 毎回の描画で最新の状態を参照させる
  const latest = useRef({ onKeyDown, onCopy, onPaste })
  useEffect(() => { latest.current = { onKeyDown, onCopy, onPaste } })
  useEffect(() => {
    const key = (e: KeyboardEvent) => latest.current.onKeyDown(e)
    const copy = (e: ClipboardEvent) => latest.current.onCopy(e)
    const pasted = (e: ClipboardEvent) => latest.current.onPaste(e)
    window.addEventListener('keydown', key)
    document.addEventListener('copy', copy)
    document.addEventListener('cut', copy)
    document.addEventListener('paste', pasted)
    return () => {
      window.removeEventListener('keydown', key)
      document.removeEventListener('copy', copy)
      document.removeEventListener('cut', copy)
      document.removeEventListener('paste', pasted)
    }
  }, [])

  // モーダルが開いている間は本文へフォーカスを移せないため、閉じ終わってから戻す
  const hadDialog = useRef(false)
  useEffect(() => {
    if (!dialog && hadDialog.current) { closedByEnter.current = true; refocus() }
    hadDialog.current = dialog !== null
  }, [dialog, refocus])

  const Dialog = dialog && DIALOGS[dialog]
  return (
    <div className="print-root flex h-full flex-col bg-stone-200 text-stone-900">
      <style>{`@page { size: ${w}mm ${h}mm; margin: 0 }`}</style>
      <MenuBar menus={menus} open={menu} setOpen={setMenu} onClose={refocus} title={`${name}${dirty ? '（未保存）' : ''}`} />
      <Toolbar c={commands} />
      <div className="print-root flex min-h-0 flex-1">
        <Editor ref={editor} s={s} dispatch={dispatch} showGrid={showGrid} zoom={zoom} composing={composing} setComposing={setComposing} onContextMenu={(x, y) => setContext({ x, y })} />
        {paletteOpen && <Palette s={s} dispatch={dispatch} c={commands} tab={paletteTab} setTab={setPaletteTab} refocus={refocus} />}
      </div>
      <StatusBar s={s} message={message} toggleOverwrite={commands.overwrite.run} />
      {context && <ContextMenu {...context} items={buildContextMenu(commands)} onClose={() => { setContext(null); refocus() }} />}
      {Dialog && <Dialog s={s} dispatch={dispatch} onClose={() => setDialog(null)} />}
    </div>
  )
}
