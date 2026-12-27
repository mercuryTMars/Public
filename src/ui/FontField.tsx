import { useEffect, useState } from 'react'
import { BUNDLED_FONTS, isBundled } from '../io/bundledFonts'
import { findInstalled, listLocalFonts, localFontsSupported } from '../io/fonts'

interface Props { value: string; onChange: (family: string) => void }

/** 一度調べた結果は、パレットを開き直しても使い回す */
let known: string[] = []

export function FontField({ value, onChange }: Props) {
  const [fonts, setFonts] = useState(known)
  const [missing, setMissing] = useState(false)
  const [note, setNote] = useState('')
  const generic = value === 'mincho' || value === 'gothic' || isBundled(value)

  const add = (names: string[]) => {
    known = [...new Set([...known, ...names])].filter((f) => !isBundled(f)).sort((a, b) => a.localeCompare(b, 'ja'))
    setFonts(known)
  }
  useEffect(() => { void findInstalled().then(add) }, [])
  useEffect(() => {
    let live = true
    setMissing(false)
    if (!generic) void findInstalled([value]).then((r) => { if (live) setMissing(!r.length && !known.includes(value)) })
    return () => { live = false }
  }, [value, generic])

  const load = async () => {
    try {
      const names = await listLocalFonts()
      add(names)
      setNote(names.length ? `${names.length}種類のフォントが見つかりました。` : 'フォントの一覧を取得できませんでした。ブラウザの許可を確認してください。')
    } catch {
      setNote('フォントの一覧を取得できませんでした。ブラウザの許可を確認してください。')
    }
  }
  const options = generic || fonts.includes(value) ? fonts : [value, ...fonts]
  return (
    <div className="space-y-1">
      <label className="block text-xs font-bold">フォント
        <select className="field mt-1 font-normal" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="mincho">明朝体（標準）</option>
          <option value="gothic">ゴシック体（標準）</option>
          <optgroup label="アプリに同梱">{BUNDLED_FONTS.map((f) => <option key={f.family} value={f.family} style={{ fontFamily: `"${f.family}"` }}>{f.label}</option>)}</optgroup>
          {options.length > 0 && (
            <optgroup label="この端末のフォント">{options.map((f) => <option key={f} value={f} style={{ fontFamily: `"${f}"` }}>{f}</option>)}</optgroup>
          )}
        </select>
      </label>
      {localFontsSupported() && <button className="btn w-full" onClick={load}>端末のフォントをすべて表示</button>}
      {note && <p role="status" className="text-xs text-stone-600">{note}</p>}
      {missing && <p role="alert" className="border border-amber-600 bg-amber-50 p-1.5 text-xs text-amber-900">「{value}」はこの端末にないため、明朝体で代わりに表示しています。</p>}
    </div>
  )
}
