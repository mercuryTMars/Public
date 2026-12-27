import { describe, expect, it } from 'vitest'
import { deserialize, serialize } from '../io/format'
import { annotationTarget, initialState, reducer } from '../state/editor'
import { collectEdges, mergeEdges, setEdge, setRect, setWritingMode } from './borders'
import { backspace, cellsToText, countChars, deleteForward, deleteRange, enter, insertText, mapRange, setSpan, textToCells } from './edit'
import { frameToPos, getLayout, posToVisual, visualToPos } from './layout'
import { combine, combinedAt, separate } from './combine'
import { groupRange, groupRubyAt } from './ruby'
import { splitChars } from './text'
import { DEFAULT_SETTINGS, KANBUN_SETTINGS, newDoc, type JDoc } from './types'

const make = (text: string, over: Partial<JDoc['settings']> = {}) =>
  insertText(newDoc({ ...DEFAULT_SETTINGS, charsPerLine: 5, linesPerPage: 5, ...over }), { p: 0, o: 0 }, text, false).doc
const rows = (d: JDoc) => getLayout(d).lines.map((l) =>
  d.paragraphs[l.p].cells.slice(l.start, l.end).map((c) => c.char || '□').join(''))
const text = (d: JDoc) => cellsToText(d.paragraphs.map((p) => p.cells))
const edges = (d: JDoc, page = 0) => collectEdges(d, page).map(({ edge: e }) => `${e.dir}${e.x},${e.y}`).sort()

describe('文字の単位', () => {
  it('サロゲートペア・異体字・結合濁点を分割しない', () => {
    expect(splitChars('𠮷葛󠄀か\u3099')).toHaveLength(3)
  })
  it('半角2文字で1マス、全角はマス境界に揃う', () => {
    const d = make('12あ3い')
    expect(getLayout(d).lines[0].cols).toEqual([0, 1, 2, 4, 6])
    expect(rows(make('1234567890あ'))).toEqual(['1234567890', 'あ'])
  })
})

describe('行分割と禁則', () => {
  it('行頭の句点を前の文字ごと送る', () => {
    expect(rows(make('あいうえお。か'))).toEqual(['あいうえ', 'お。か'])
  })
  it('行末の始め括弧を送る', () => {
    expect(rows(make('あいうえ「お」'))).toEqual(['あいうえ', '「お」'])
  })
  it('オフなら厳密に折り返す', () => {
    expect(rows(make('あいうえお。か', { kinsoku: false }))).toEqual(['あいうえお', '。か'])
  })
  it('禁則文字だけの行でも止まらない', () => {
    expect(rows(make('。'.repeat(12)))).toEqual(['。'.repeat(5), '。'.repeat(5), '。。'])
  })
  it('行末と次行頭を区別し、位置が往復する', () => {
    const d = make('あいうえおかき')
    expect(posToVisual(d, { p: 0, o: 5 })).toEqual({ line: 1, unit: 0 })
    expect(posToVisual(d, visualToPos(d, 0, 10))).toEqual({ line: 0, unit: 10 })
  })
})

describe('編集', () => {
  it('挿入・改行・結合', () => {
    let r = insertText(make('あう'), { p: 0, o: 1 }, 'い', false)
    expect(text(r.doc)).toBe('あいう')
    r = enter(r.doc, r.pos, false)
    expect(text(r.doc)).toBe('あい\nう')
    r = backspace(r.doc, r.pos, false)
    expect(text(r.doc)).toBe('あいう')
    expect(r.pos).toEqual({ p: 0, o: 2 })
  })
  it('複数行の貼り付け', () => {
    const r = insertText(make('あう'), { p: 0, o: 1 }, 'x\ny\nz', false)
    expect(text(r.doc)).toBe('あx\ny\nzう')
    expect(r.pos).toEqual({ p: 2, o: 1 })
  })
  it('範囲削除', () => {
    expect(text(deleteRange(make('あい\nうえ'), { p: 1, o: 1 }, { p: 0, o: 1 }, false).doc)).toBe('あえ')
  })
  it('上書きは後ろの文字を動かさない', () => {
    const ow = (base: string, o: number, s: string) => insertText(make(base), { p: 0, o }, s, true).doc
    const colOfLast = (d: JDoc) => getLayout(d).lines[0].cols.at(-1)
    expect(text(ow('あいう', 1, 'か'))).toBe('あかう')
    for (const s of ['1', '12']) {
      const d = ow('あいう', 0, s)
      expect(text(d)).toBe(`${s}いう`)
      expect(colOfLast(d)).toBe(4)
    }
    expect(text(ow('あ34', 0, '1'))).toBe('1 34')
    expect(text(ow('あ34', 0, '12'))).toBe('1234')
    expect(text(ow('12う', 0, 'あ'))).toBe('あう')
  })
  it('上書きモードの削除は空白に置き換える', () => {
    const d = make('あいう')
    expect(text(backspace(d, { p: 0, o: 2 }, true).doc)).toBe('あ　う')
    expect(text(deleteForward(d, { p: 0, o: 0 }, true).doc)).toBe('　いう')
  })
  it('文字数に空マスを含めない', () => {
    const d = setEdge(make('あ 1'), 0, { dir: 'h', x: 4, y: 0 }, 'solid')
    expect(d.paragraphs[0].cells.length).toBeGreaterThan(3)
    expect(countChars(d)).toBe(3)
  })
})

describe('罫線', () => {
  const box = { x0: 1, y0: 1, x1: 3, y1: 2 }
  it('白紙に枠を引いて消せる', () => {
    let d = setRect(make(''), 0, box, 'solid', false)
    expect(edges(d)).toEqual(['h1,1', 'h1,2', 'h2,1', 'h2,2', 'v1,1', 'v3,1'])
    d = setRect(d, 0, box, null, false)
    expect(edges(d)).toEqual([])
  })
  it('続いた辺を線種ごとに1本にまとめる', () => {
    let d = setRect(make(''), 0, box, 'solid', false)
    expect(mergeEdges(collectEdges(d, 0)).map((m) => m.length).sort()).toEqual([1, 1, 2, 2])
    d = setEdge(d, 0, { dir: 'h', x: 1, y: 1 }, 'thick')
    expect(mergeEdges(collectEdges(d, 0))).toHaveLength(5)
  })
  it('用紙の外周にも引ける', () => {
    const d = setRect(make('', { charsPerLine: 5 }), 0, { x0: 0, y0: 0, x1: 5, y1: 5 }, 'thick', false)
    expect(edges(d)).toHaveLength(20)
    expect(getLayout(d).lines).toHaveLength(5)
  })
  it('空の枠への入力では枠が動かず、消すと元に戻る', () => {
    const d = setRect(make(''), 0, box, 'solid', false)
    const r = insertText(d, { p: 1, o: 1 }, 'あ', false)
    expect(edges(r.doc)).toEqual(edges(d))
    expect(edges(insertText(d, { p: 1, o: 1 }, '1234', false).doc)).toEqual(edges(d))
    const back = backspace(r.doc, r.pos, false)
    expect(serialize(back.doc)).toBe(serialize(d))
  })
  it('文字を挿入すると罫線は文字と一緒に動き、二重にならない', () => {
    const d = setEdge(make('あい'), 0, { dir: 'v', x: 1, y: 0 }, 'solid')
    expect(edges(insertText(d, { p: 0, o: 1 }, 'ん', false).doc)).toEqual(['v2,0'])
  })
  it('上書きでは罫線が動かない', () => {
    const d = setRect(make('あいう'), 0, { x0: 0, y0: 0, x1: 3, y1: 1 }, 'solid', true)
    for (const s of ['か', '1', '12']) expect(edges(insertText(d, { p: 0, o: 1 }, s, true).doc)).toEqual(edges(d))
  })
  it('禁則でできた行末の空きにも引け、後ろの文字は動かない', () => {
    const d = setEdge(make('あいうえお。か'), 0, { dir: 'v', x: 5, y: 0 }, 'solid')
    expect(rows(d)).toEqual(['あいうえ□', 'お。か'])
    expect(edges(d)).toEqual(['v5,0'])
  })
  it('半角2文字のマスの線を1回で消せる', () => {
    let d = setEdge(make('12'), 0, { dir: 'h', x: 0, y: 0 }, 'solid')
    d = setEdge(insertText(d, { p: 0, o: 0 }, '0', false).doc, 0, { dir: 'h', x: 0, y: 0 }, null)
    expect(edges(d)).toEqual([])
  })
  it('縦横の切替は文字との関係を保ち、往復で元に戻る', () => {
    const d = setEdge(make('あい'), 0, { dir: 'v', x: 1, y: 0 }, 'double')
    const v = setWritingMode(d, 'vertical')
    expect(edges(v)).toEqual(['h4,1'])
    expect(serialize(setWritingMode(v, 'horizontal'))).toBe(serialize(d))
    expect(edges(setEdge(v, 0, { dir: 'h', x: 4, y: 1 }, null))).toEqual([])
  })
})

describe('保存形式', () => {
  it('全データが往復する', () => {
    let d = setRect(make('春眠不覚暁\n12 葛󠄀'), 0, { x0: 0, y0: 0, x1: 2, y1: 3 }, 'dashed', true)
    d = mapRange(d, { p: 0, o: 2 }, { p: 0, o: 3 }, (c) => ({ ...c, ruby: 'ず', okurigana: 'エ', kaeriten: '一レ' }))
    expect(deserialize(serialize(d))).toEqual(d)
  })
  it('不正なファイルを拒否する', () => {
    const base = JSON.parse(serialize(make('あ')))
    for (const bad of ['x', '{}', { ...base, version: 5 }, { ...base, paragraphs: [] },
      { ...base, paragraphs: [{ cells: ['あい'] }] }, { ...base, paragraphs: [{ cells: [{ char: 'あ', borders: { top: 'x' } }] }] },
      { ...base, settings: { ...base.settings, charsPerLine: 0 } }])
      expect(() => deserialize(typeof bad === 'string' ? bad : JSON.stringify(bad))).toThrow()
  })
  it('フォント名を保存でき、CSS を壊す名前は拒否する', () => {
    const d = (fontFamily: string) => serialize(make('あ', { fontFamily }))
    expect(deserialize(d('Klee One')).settings.fontFamily).toBe('Klee One')
    for (const bad of ['', 'a"b', 'a\nb']) expect(() => deserialize(d(bad))).toThrow()
  })
  it('文字数を変えても内容は失われない', () => {
    const d = make('あいうえおかきくけこ')
    expect(text({ ...d, settings: { ...d.settings, charsPerLine: 7 } })).toBe(text(d))
  })
})

describe('漢文用の書式', () => {
  it('内容と用紙を保ち、1回で元に戻せる', () => {
    const typed = reducer(initialState(), { type: 'insert', parts: textToCells('学而時習之') })
    const s = reducer(typed, { type: 'settings', patch: KANBUN_SETTINGS })
    expect(s.doc.settings).toEqual({ ...typed.doc.settings, ...KANBUN_SETTINGS })
    expect(s.doc.paragraphs).toEqual(typed.doc.paragraphs)
    expect(reducer(s, { type: 'undo' }).doc).toBe(typed.doc)
  })
})

describe('二段組', () => {
  const two = (text: string, spans: number[] = []) => {
    const d = make(text, { columns: 2, linesPerPage: 3, writingMode: 'vertical' })
    return spans.reduce((x, p) => setSpan(x, { p, o: 0 }, { p, o: 0 }, true), d)
  }
  const place = (d: JDoc) => {
    const { lines, frames } = getLayout(d)
    return lines.map((l) => `${frames[l.frame].page}${frames[l.frame].tier}${frames[l.frame].offset + l.local}`)
  }
  it('上段・下段・次のページの順に続く', () => {
    const d = two('一\n二\n三\n四\n五\n六\n七')
    expect(place(d)).toEqual(['000', '001', '002', '010', '011', '012', '100'])
    expect(getLayout(d).pageCount).toBe(2)
  })
  it('段抜きは両方の段を通し、残りの行を二段に分ける', () => {
    const d = two('あいうえおかきくけこ\n一\n二\n三', [0])
    expect(place(d)).toEqual(['0full0', '001', '002', '011'])
    expect(rows(d)[0]).toBe('あいうえおかきくけこ')
  })
  it('文書の途中の段抜きは次のページの先頭に置く', () => {
    expect(place(two('題\n一\n題\n二', [0, 2]))).toEqual(['0full0', '001', '1full0', '101'])
  })
  it('段抜きだけの文書や、ページを超える段抜きでも崩れない', () => {
    expect(getLayout(two('題', [0])).frames.map((f) => f.capacity)).toEqual([1, 2, 2])
    expect(place(two('一\n二\n三\n四\n本', [0, 1, 2, 3]))).toEqual(['0full0', '0full1', '0full2', '1full0', '101'])
  })
  it('題名の行末の改行は本文に、途中の改行は段抜きのままになる', () => {
    const d = two('題名', [0])
    expect(enter(d, { p: 0, o: 2 }, false).doc.paragraphs.map((p) => !!p.span)).toEqual([true, false])
    expect(enter(d, { p: 0, o: 0 }, false).doc.paragraphs.map((p) => !!p.span)).toEqual([true, true])
    expect(insertText(d, { p: 0, o: 1 }, 'あ', false).doc.paragraphs[0].span).toBe(true)
    expect(deleteRange(d, { p: 0, o: 0 }, { p: 0, o: 1 }, false).doc.paragraphs[0].span).toBe(true)
  })
  it('空いている下段に罫線を引いても、本文と次の題名は動かない', () => {
    const d = two('題\n一\n題\n二', [0, 2])
    const r = setEdge(d, 2, { dir: 'h', x: 0, y: 2 }, 'solid')
    expect(collectEdges(r, 2)).toEqual([{ edge: { dir: 'h', x: 0, y: 2 }, style: 'solid' }])
    expect(collectEdges(r, 1)).toEqual([])
    const at = (x: JDoc, ch: string) => place(x)[rows(x).findIndex((v) => v.startsWith(ch))]
    expect([at(r, '一'), at(r, '二')]).toEqual(['001', '101'])
  })
  it('文字のない行を指すと、その段より前の最後の行末になる', () => {
    const d = two('題\n一二\n題', [0, 2])
    expect(frameToPos(d, 2, 1, 4)).toEqual({ p: 1, o: 2 })
  })
  it('1段と2段を往復しても内容と段抜きの指定が残り、保存でも残る', () => {
    const base = two('題\n一', [0])
    const d = { ...base, settings: { ...base.settings, linesPerPage: 5 } }
    const one = { ...d, settings: { ...d.settings, columns: 1 as const } }
    expect(place(one)).toEqual(['000', '001'])
    expect(deserialize(serialize(one))).toEqual(one)
    expect(deserialize(serialize(d))).toEqual(d)
  })
  it('版1の文書は1段組として開く', () => {
    const { columns: _c, columnGapMm: _g, columnRule: _r, ...settings } = DEFAULT_SETTINGS
    const d = deserialize(JSON.stringify({ format: 'jdoc', version: 1, settings, paragraphs: [{ cells: ['あ'] }] }))
    expect([d.version, d.settings.columns, getLayout(d).pageCount]).toEqual([4, 1, 1])
  })
})

describe('熟語のルビ', () => {
  const grouped = (text: string, o: number, of: number, ruby: string) =>
    reducer({ ...initialState(make(text)) }, {
      type: 'annotate', at: { p: 0, o }, values: Array.from({ length: of }, (_, at) => ({ ruby: at ? '' : ruby, group: { at, of } })),
    }).doc
  const cells = (d: JDoc) => d.paragraphs[0].cells
  it('範囲を求め、前に文字を入れても付いて動く', () => {
    const d = grouped('あ気色ば', 1, 2, 'けしき')
    expect([0, 1, 2, 3].map((i) => groupRange(cells(d), i))).toEqual([null, { start: 1, end: 3 }, { start: 1, end: 3 }, null])
    const moved = insertText(d, { p: 0, o: 0 }, 'ん', false).doc
    expect(groupRange(cells(moved), 2)).toEqual({ start: 2, end: 4 })
  })
  it('途中に文字が入る、先頭が消える、別の熟語が隣に来るときに、他の文字へ広がらない', () => {
    const d = grouped('気色', 0, 2, 'けしき')
    expect(groupRange(cells(insertText(d, { p: 0, o: 1 }, 'ん', false).doc), 0)).toBeNull()
    const lost = deleteRange(grouped('人気色', 1, 2, 'けしき'), { p: 0, o: 1 }, { p: 0, o: 2 }, false).doc
    expect([0, 1].map((i) => groupRange(cells(lost), i))).toEqual([null, null])
  })
  it('行をまたぐときは前後の行に分ける', () => {
    const c = cells(grouped('あいうえ揉烏帽子', 4, 4, 'もみえぼし'))
    expect(groupRubyAt(c, 4, 0, 5)?.text).toBe('も')
    expect(groupRubyAt(c, 5, 5, 8)).toEqual({ text: 'みえぼし', start: 5, end: 8 })
    expect(groupRubyAt(c, 6, 5, 8)).toBeNull()
  })
  it('保存で往復し、不正な値は拒否する', () => {
    const d = grouped('気色', 0, 2, 'けしき')
    const saved = { ...d, settings: DEFAULT_SETTINGS }
    expect(deserialize(serialize(saved))).toEqual(saved)
    expect(() => deserialize(JSON.stringify({ ...newDoc(), paragraphs: [{ cells: [{ char: 'あ', group: [2, 2] }] }] }))).toThrow()
  })
  it('2文字目に別のルビを付けると熟語から外れる', () => {
    const s = reducer(initialState(grouped('気色', 0, 2, 'けしき')), { type: 'annotate', at: { p: 0, o: 1 }, values: [{ ruby: 'いろ' }] })
    expect(cells(s.doc)[1]).toMatchObject({ char: '色', ruby: 'いろ' })
    expect(groupRange(cells(s.doc), 0)).toBeNull()
  })
})

describe('縦中横', () => {
  const at = (o: number) => ({ p: 0, o })
  it('半角3文字が1マスに収まり、文字数は3のまま、解除で元に戻る', () => {
    const d = make('ｐ258頁')
    const r = combine(d, at(1), at(4))!
    expect(r.pos).toEqual(at(2))
    expect(getLayout(r.doc).lines[0].cols).toEqual([0, 2, 4])
    expect([countChars(r.doc), text(r.doc)]).toEqual([5, 'ｐ258頁'])
    expect(combinedAt(r.doc, at(2), at(2))).toEqual(at(1))
    expect(separate(r.doc, at(1)).doc).toEqual(d)
  })
  it('全角、空白、1文字、5文字以上はまとめない', () => {
    expect([combine(make('２５８'), at(0), at(3)), combine(make('2 8'), at(0), at(3)), combine(make('2'), at(0), at(1)),
      combine(make('12345'), at(0), at(5))]).toEqual([null, null, null, null])
  })
  it('1回で消え、保存で往復する', () => {
    const { doc } = combine(insertText(newDoc(), at(0), '258', false).doc, at(0), at(3))!
    expect(deserialize(serialize(doc))).toEqual(doc)
    expect(backspace(doc, at(1), false).doc.paragraphs[0].cells).toEqual([])
  })
})

describe('訓点の対象', () => {
  const target = (a: [number, number], c: [number, number]) =>
    annotationTarget({ doc: make('ab\n\n258'), anchor: { p: a[0], o: a[1] }, caret: { p: c[0], o: c[1] } })
  it('段落の末尾から選択しても、必ず文字のある位置から始まる', () => {
    expect(target([0, 2], [2, 3])).toEqual([{ p: 2, o: 0 }, { p: 2, o: 3 }])
    expect(target([2, 1], [0, 2])).toEqual([{ p: 2, o: 0 }, { p: 2, o: 1 }])
    expect(target([0, 1], [2, 1])).toEqual([{ p: 0, o: 1 }, { p: 2, o: 1 }])
  })
  it('改行だけの選択では対象なし', () => {
    expect(target([0, 2], [1, 0])).toBeNull()
    expect(target([0, 2], [2, 0])).toBeNull()
  })
})
