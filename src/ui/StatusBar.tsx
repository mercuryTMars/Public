import { countChars } from '../model/edit'
import { posToVisual } from '../model/layout'
import type { EditorState } from '../state/editor'

export function StatusBar({ s, message, toggleOverwrite }: { s: EditorState; message: string; toggleOverwrite: () => void }) {
  const v = posToVisual(s.doc, s.caret)
  const { linesPerPage, charsPerLine, writingMode, kinsoku } = s.doc.settings
  const box = 'border-l border-stone-400 px-3'
  return (
    <footer className="no-print flex items-center border-t border-stone-400 bg-stone-200 py-0.5 text-xs whitespace-nowrap select-none" data-status>
      <span className="px-3">{Math.floor(v.line / linesPerPage) + 1}ページ　{(v.line % linesPerPage) + 1}行目　{Math.min((v.unit >> 1) + 1, charsPerLine)}文字目</span>
      <span className={box}>総文字数 {countChars(s.doc).toLocaleString()}</span>
      <span className={`${box} ${s.mode === 'border' ? 'bg-amber-200 font-bold' : ''}`}>{s.mode === 'border' ? '罫線描画モード' : '文字入力モード'}</span>
      <button className={`${box} hover:bg-white`} title="Ctrl+I で切替" onMouseDown={(e) => e.preventDefault()} onClick={toggleOverwrite}>{s.overwrite ? '上書き' : '挿入'}</button>
      <span className={box}>{writingMode === 'vertical' ? '縦書き' : '横書き'}</span>
      <span className={box}>{charsPerLine}字×{linesPerPage}行{kinsoku ? '　禁則' : ''}</span>
      <span role="status" className="ml-auto truncate px-3 text-sky-900">{message}</span>
    </footer>
  )
}
