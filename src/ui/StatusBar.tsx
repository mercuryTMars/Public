import { countChars } from '../model/edit'
import { caretBlock, getLayout, posToVisual } from '../model/layout'
import { focusOf, type EditorState } from '../state/editor'

export function StatusBar({ s, message, toggleOverwrite }: { s: EditorState; message: string; toggleOverwrite: () => void }) {
  const { doc } = focusOf(s)
  const v = posToVisual(doc, s.caret)
  const { lines, frames } = getLayout(doc)
  const line = lines[v.line]
  const { frame, local } = line
  const { page, tier, offset, chars } = frames[frame]
  const { linesPerPage, charsPerLine, columns, writingMode, kinsoku } = s.doc.settings
  // 大きい文字も1文字と数える。半角2文字のマスは、これまでどおり1文字分
  const at = caretBlock(line, s.caret.o)
  const before = new Set(line.slots.slice(line.start, line.end).filter((n) => n < at.slot)).size
  const nth = Math.max(1, at.slot + at.mag > chars && s.caret.o >= line.end ? before : before + 1)
  const box = 'border-l border-stone-400 px-3'
  return (
    <footer className="no-print flex items-center border-t border-stone-400 bg-stone-200 py-0.5 text-xs whitespace-nowrap select-none" data-status>
      <span className="px-3">{s.inside ? '枠の中　' : `${page + 1}ページ　`}{!s.inside && columns === 2 && `${tier === 'full' ? '段抜き' : (writingMode === 'vertical' ? ['上段', '下段'] : ['左段', '右段'])[tier]}　`}{(s.inside ? page * doc.settings.linesPerPage : 0) + offset + local + 1}行目　{nth}文字目</span>
      <span className={box}>総文字数 {countChars(s.doc).toLocaleString()}</span>
      <span className={`${box} ${s.mode === 'border' ? 'bg-amber-200 font-bold' : ''}`}>{s.mode === 'border' ? '罫線描画モード' : '文字入力モード'}</span>
      <button className={`${box} hover:bg-white`} title="Ctrl+I で切替" onMouseDown={(e) => e.preventDefault()} onClick={toggleOverwrite}>{s.overwrite ? '上書き' : '挿入'}</button>
      <span className={box}>{writingMode === 'vertical' ? '縦書き' : '横書き'}</span>
      <span className={box}>{charsPerLine}字×{linesPerPage}行{columns === 2 ? '×2段' : ''}{kinsoku ? '　禁則' : ''}</span>
      <span role="status" className="ml-auto truncate px-3 text-sky-900">{message}</span>
    </footer>
  )
}
