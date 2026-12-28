import { describe, expect, it } from 'vitest'
import { deserialize, serialize } from '../io/format'
import { annotationTarget, focusOf, initialState, reducer, type Action } from '../state/editor'
import { countOverflowing, moveBox } from './box'
import { collectEdges, mergeEdges, paddedBoxEdges, setEdge, setRect, setWritingMode } from './borders'
import { addBox, backspace, cellsToText, countChars, deleteForward, deleteRange, enter, insertText, mapRange, setCharSize, setSize, setSpan, textToCells } from './edit'
import { frameToPos, getLayout, posToVisual, visualToPos } from './layout'
import { combine, combinedAt, separate } from './combine'
import { groupRange, groupRubyAt } from './ruby'
import { gridPt, scaleOf } from './scale'
import { splitChars } from './text'
import { B4_PRINT_SETTINGS, DEFAULT_SETTINGS, KANBUN_SETTINGS, newDoc, type Box, type JDoc } from './types'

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
    for (const bad of ['x', '{}', { ...base, version: 7 }, { ...base, paragraphs: [] },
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
    expect([d.version, d.settings.columns, getLayout(d).pageCount]).toEqual([6, 1, 1])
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

describe('行ごとの文字サイズ', () => {
  const at = (p: number, o = 0) => ({ p, o })
  const b4 = (text: string) => insertText(newDoc({ ...DEFAULT_SETTINGS, ...B4_PRINT_SETTINGS }), at(0), text, false).doc
  /** A4横書き40字×30行（1マス10.6pt×22.4pt）の横書き */
  const h = (text: string) => insertText(newDoc(), at(0), text, false).doc
  const local = (d: JDoc) => getLayout(d).lines.map((l) => [l.frame, l.local, l.rows])

  it('大きさに応じてマスと行を使い、指定が無ければ必ず1マス', () => {
    const s = b4('').settings
    expect([8, 10.5, 14, 18, 21, 24].map((sizePt) => Object.values(scaleOf(s, sizePt)))).toEqual([[1, 1], [1, 1], [2, 1], [2, 1], [2, 2], [3, 2]])
    expect(scaleOf({ ...s, fontSizePt: 40 }, undefined)).toEqual({ mag: 1, rows: 1 })
  })
  it('1行に入る文字数が減り、次の行は使った行数だけ後ろへずれる', () => {
    const d = setSize(b4('あ'.repeat(16) + '12い\nう'), at(0), at(0), 21)
    expect(rows(d)).toEqual(['あ'.repeat(15), 'あ12い', 'う'])
    expect(getLayout(d).lines[1].cols.slice(15, 19)).toEqual([0, 4, 6, 8])
    expect(local(d)).toEqual([[0, 0, 2], [0, 2, 2], [0, 4, 1]])
  })
  it('段の残りに入りきらない行は次の段へ送り、位置が往復する', () => {
    const d = setSize(b4('\n'.repeat(49) + '題\n本'), at(49), at(49), 21)
    expect(local(d).slice(-2)).toEqual([[1, 0, 2], [1, 2, 1]])
    const v = posToVisual(d, at(49, 1))
    expect(visualToPos(d, v.line, v.unit)).toEqual(at(49, 1))
    expect(frameToPos(d, 1, 1, 0)).toEqual(at(49, 0))
    expect(frameToPos(d, 1, 2, 0)).toEqual(at(50, 0))
  })
  it('段抜きの行でも使える', () => {
    const d = setSize(setSpan(b4('題名\n本文'), at(0), at(0), true), at(0), at(0), 24)
    expect(getLayout(d).frames.map((f) => [f.tier, f.offset, f.capacity])).toEqual([['full', 0, 2], [0, 2, 48], [1, 2, 48]])
    expect(setSpan(d, at(0), at(0), false).paragraphs[0].sizePt).toBe(24)
  })
  it('行末の Enter は標準に戻り、行の途中なら両方が引き継ぐ', () => {
    const d = setSize(b4('題名'), at(0), at(0), 18)
    expect(enter(d, at(0, 2), false).doc.paragraphs.map((p) => p.sizePt)).toEqual([18, undefined])
    expect(enter(d, at(0, 1), false).doc.paragraphs.map((p) => p.sizePt)).toEqual([18, 18])
    const below = enter(d, at(0, 0), false).doc
    expect(insertText(d, at(0, 2), 'あ', false).doc.paragraphs[0].sizePt).toBe(18)
    expect(below.paragraphs).toHaveLength(2)
    // 題名の上の空行を消しても、題名の大きさが残る
    const spaced = setSize(b4('\n題名'), at(1), at(1), 18)
    expect(backspace(spaced, at(1), false).doc.paragraphs.map((p) => p.sizePt)).toEqual([18])
  })
  it('改行まで選んでも次の行へ広がらず、標準に戻せる', () => {
    const d = setSize(b4('題\n本'), at(0), at(1), 18)
    expect(d.paragraphs.map((p) => p.sizePt)).toEqual([18, undefined])
    expect('sizePt' in setSize(d, at(0), at(0), null).paragraphs[0]).toBe(false)
  })
  it('罫線は大きい文字の外側だけに引き、縦横の切替で往復する', () => {
    const d = setSize(h('大字\n本文'), at(0), at(0), 24)
    expect(Object.values(scaleOf(d.settings, d.paragraphs[0].sizePt))).toEqual([3, 2])
    expect(setEdge(d, 0, { dir: 'v', x: 1, y: 0 }, 'solid')).toBe(d)
    expect(setEdge(d, 0, { dir: 'h', x: 0, y: 1 }, 'solid')).toBe(d)
    const side = setEdge(d, 0, { dir: 'v', x: 3, y: 1 }, 'solid')
    expect(edges(side)).toEqual(['v3,0', 'v3,1'])
    const box = setRect(d, 0, { x0: 0, y0: 0, x1: 6, y1: 2 }, 'solid', false)
    expect(edges(box)).toHaveLength(16)
    expect(edges(setRect(box, 0, { x0: 0, y0: 0, x1: 6, y1: 2 }, null, true))).toEqual([])
    expect(setWritingMode(setWritingMode(box, 'vertical'), 'horizontal')).toEqual(box)
    // 境目の線の一部を小さい文字の側から引き直しても、残りが消えない
    expect(edges(setEdge(box, 0, { dir: 'h', x: 1, y: 2 }, 'solid'))).toEqual(edges(box))
  })
  it('大きいマスが入らない行の端や、次の段へ続く行の後ろでも止まらない', () => {
    const d = setSize(h('大'), at(0), at(0), 24)
    expect(setEdge(d, 0, { dir: 'v', x: 40, y: 0 }, 'solid')).toBe(d)
    const long = setSize(h('\n'.repeat(27) + '大'.repeat(20)), at(27), at(27), 24)
    expect(local(long).slice(-2)).toEqual([[0, 27, 2], [1, 0, 2]])
    expect(setEdge(long, 0, { dir: 'v', x: 5, y: 29 }, 'solid')).toBe(long)
  })
  it('保存で往復し、不正な大きさは拒否する', () => {
    const d = setSize(b4('題\n本'), at(0), at(0), 18)
    expect(deserialize(serialize(d))).toEqual(d)
    expect(() => deserialize(JSON.stringify({ ...newDoc(), paragraphs: [{ cells: [], sizePt: 500 }] }))).toThrow()
  })
})

describe('文字ごとの大きさ', () => {
  const at = (o: number, p = 0) => ({ p, o })
  const b4 = (text: string) => insertText(newDoc({ ...DEFAULT_SETTINGS, ...B4_PRINT_SETTINGS }), at(0), text, false).doc
  const line = (d: JDoc, i = 0) => getLayout(d).lines[i]
  const sizes = (d: JDoc) => d.paragraphs[0].cells.map((c) => c.sizePt)

  it('選んだ文字だけが複数のマスを使い、半角は同じ大きさの2文字で1つのマスに入る', () => {
    const d = setCharSize(b4('あい12うえ'), at(1), at(4), 21)
    expect(sizes(d)).toEqual([undefined, 21, 21, 21, undefined, undefined])
    expect(line(d)).toMatchObject({ cols: [0, 2, 6, 8, 10, 12], slots: [0, 1, 3, 3, 5, 6], mags: [1, 2, 2, 2, 1, 1], rows: 2 })
    const mixed = setCharSize(b4('12あ'), at(1), at(2), 24)
    expect(line(mixed)).toMatchObject({ cols: [0, 2, 8], slots: [0, 1, 4], mags: [1, 3, 1] })
    for (let o = 0; o < 6; o++) { const v = posToVisual(d, at(o)); expect(visualToPos(d, v.line, v.unit)).toEqual(at(o)) }
  })
  it('大きい文字のある行だけが2行分になり、入りきらない文字は次の行へ送る', () => {
    const d = setCharSize(b4('あ'.repeat(29) + '大' + 'い'.repeat(5)), at(29), at(30), 21)
    expect(getLayout(d).lines.map((l) => [l.end - l.start, l.rows, l.local])).toEqual([[29, 1, 0], [6, 2, 1]])
  })
  it('挟まれた位置に打つと同じ大きさ、端に打つと行の大きさになる', () => {
    const d = setCharSize(b4('あ大字い'), at(1), at(3), 21)
    expect(sizes(insertText(d, at(2), 'ん', false).doc)).toEqual([undefined, 21, 21, 21, undefined])
    expect(sizes(insertText(d, at(3), 'ん', false).doc)).toEqual([undefined, 21, 21, undefined, undefined])
    expect(sizes(insertText(d, at(1), 'ん', false).doc)).toEqual([undefined, undefined, 21, 21, undefined])
  })
  it('上書きと削除（上書き）では、大きさを保って後ろの位置を動かさない', () => {
    const d = setCharSize(b4('あ大12い'), at(1), at(4), 21)
    const last = (x: JDoc) => line(x).cols[x.paragraphs[0].cells.length - 1]
    for (const [o, t] of [[1, '小'], [1, '9'], [2, '9'], [2, '全'], [0, 'かき'], [3, '9']] as const) {
      const r = insertText(d, at(o), t, true).doc
      expect([o, t, last(r), r.paragraphs[0].cells.at(-1)?.char]).toEqual([o, t, last(d), 'い'])
    }
    expect(last(deleteRange(d, at(1), at(4), true).doc)).toBe(last(d))
  })
  it('行の大きさより優先し、戻すと指定が消える', () => {
    const d = setCharSize(setSize(b4('題名'), at(0), at(0), 21), at(1), at(2), 10.5)
    expect(line(d)).toMatchObject({ mags: [2, 1], rows: 2 })
    const back = setCharSize(d, at(0), at(2), null)
    expect(back.paragraphs[0].cells.some((c) => 'sizePt' in c)).toBe(false)
    expect(setCharSize(back, at(0), at(2), 21)).toBe(back)
  })
  it('罫線は文字ごとの大きさに合わせ、行の余りにも引ける', () => {
    const d = setCharSize(insertText(newDoc(), at(0), 'あ大い', false).doc, at(1), at(2), 24)
    expect(setEdge(d, 0, { dir: 'v', x: 2, y: 0 }, 'solid')).toBe(d)
    const box = setRect(d, 0, { x0: 0, y0: 0, x1: 8, y1: 2 }, 'solid', false)
    expect(edges(box)).toHaveLength(20)
    expect(box.paragraphs[0].cells).toHaveLength(6)
    expect(edges(setRect(box, 0, { x0: 0, y0: 0, x1: 8, y1: 2 }, null, true))).toEqual([])
  })
  it('保存で往復し、縦中横を解除しても大きさが残る', () => {
    const d = setCharSize(b4('あ12い'), at(1), at(3), 18)
    expect(deserialize(serialize(d))).toEqual(d)
    expect(separate(combine(d, at(1), at(3))!.doc, at(1)).doc).toEqual(d)
  })
  it('大きさを変えた後は選択を解き、続けて Enter を押しても文字が消えない', () => {
    let s = initialState(b4('あ大い'))
    s = reducer({ ...s, anchor: at(1), caret: at(2) }, { type: 'charSize', sizePt: 21 })
    expect([s.anchor, s.caret]).toEqual([null, at(2)])
    expect(text(reducer(s, { type: 'enter' }).doc)).toBe('あ大\nい')
  })
})

describe('本文を入れる枠', () => {
  const box = (over: Partial<Box> = {}): Box => ({ line: 0, slot: 3, lines: 2, chars: 2, border: 'solid', paragraphs: [{ cells: [] }], ...over })
  const KANA = 'あいうえおかきくけこさしすせそ'
  const slotsOf = (d: JDoc) => getLayout(d).lines.map((l) => l.slots.slice(l.start, l.end))
  const at = (d: JDoc) => getLayout(d).boxes.map((b) => [b.frame, b.local, b.slot])

  it('本文が枠の手前で折り返し、枠の後ろは元の幅に戻る', () => {
    const d = addBox(make(KANA), 0, box())
    expect(rows(d)).toEqual(['あいう', 'えおか', 'きくけこさ', 'しすせそ'])
    expect(text(d)).toBe(KANA)
  })
  it('枠が行の途中にあれば、続きは同じ行の枠の後ろから入る', () => {
    const d = addBox(make(KANA), 0, box({ slot: 2, chars: 1, lines: 1 }))
    expect(rows(d)[0]).toBe('あいうえ')
    expect(slotsOf(d)[0]).toEqual([0, 1, 3, 4])
    expect(posToVisual(d, { p: 0, o: 2 })).toEqual({ line: 0, unit: 6 })
  })
  it('枠の後ろの先頭にも行頭禁則が働く', () => {
    const d = addBox(make('あい。う'), 0, box({ slot: 2, chars: 1, lines: 1 }))
    expect(slotsOf(d)[0]).toEqual([0, 3, 4])
  })
  it('次の段落も枠をよけ、枠は前に足した行と一緒に動く', () => {
    const d = addBox(make('あ\nいうえお'), 0, box({ slot: 0 }))
    expect(rows(d)).toEqual(['あ', 'いうえ', 'お'])
    expect(slotsOf(d)[1]).toEqual([2, 3, 4])
    expect(at(insertText(d, { p: 0, o: 0 }, '\n', false).doc)).toEqual([[0, 1, 0]])
  })
  it('行いっぱいの枠では本文が枠の後ろの行へ移る', () => {
    const d = addBox(make('あ'), 0, box({ slot: 0, chars: 5 }))
    expect(getLayout(d).lines.map((l) => l.local)).toEqual([2])
    expect(frameToPos(d, 0, 0, 4)).toEqual({ p: 0, o: 1 })
  })
  it('段の残りに入らなければ次のページへ送り、重なる枠は後ろへずらす', () => {
    expect(at(addBox(make('一\n二\n三\n四\n五'), 4, box()))).toEqual([[1, 0, 3]])
    expect(at(addBox(addBox(make('あ'), 0, box()), 0, box({ slot: 2 })))).toEqual([[0, 0, 3], [0, 2, 2]])
  })
  it('用紙より大きい枠や大きい文字でも止まらない', () => {
    const big = addBox(make(KANA), 0, box({ line: 99, slot: 99, lines: 99, chars: 99 }))
    expect(rows(big).join('')).toBe(KANA)
    expect(getLayout(big).boxes[0]).toMatchObject({ slot: 0, lines: 5, chars: 5 })
    const d = setSize(addBox(make(KANA), 0, box({ slot: 1, chars: 3, lines: 5 })), { p: 0, o: 0 }, { p: 0, o: 0 }, 72)
    expect(rows(d).join('')).toBe(KANA)
  })
  it('段落が短くなると最後の行に付き、改行と結合では1つのまま近くの本文に付く', () => {
    const d = addBox(make(KANA), 0, box({ line: 2, lines: 1 }))
    expect(at(d)).toEqual([[0, 2, 3]])
    expect(at(deleteRange(d, { p: 0, o: 3 }, { p: 0, o: 15 }, false).doc)).toEqual([[0, 0, 3]])
    const split = enter(d, { p: 0, o: 5 }, false).doc
    expect(split.paragraphs.map((p) => p.boxes?.map((b) => b.line))).toEqual([undefined, [1]])
    const joined = backspace(split, { p: 1, o: 0 }, false).doc
    expect(joined).toEqual(d)
    expect(enter(d, { p: 0, o: 15 }, false).doc.paragraphs.map((p) => p.boxes?.length)).toEqual([1, undefined])
  })
  it('段抜きの行にも置け、縦横の切替で文字との関係が変わらない', () => {
    const d = addBox(setSpan(make('題\n一', { columns: 2 }), { p: 0, o: 0 }, { p: 0, o: 0 }, true), 0, box({ slot: 8 }))
    expect(getLayout(d).frames.map((f) => f.capacity)).toEqual([2, 3, 3])
    const v = setWritingMode(d, 'vertical')
    expect(at(v)).toEqual(at(d))
    expect(collectEdges(v, 0)).toHaveLength(8)
  })
  it('枠の中には罫線を引けず、外枠の線を描く。枠のそばの罫線は引ける', () => {
    const d = addBox(make('あ'), 0, box())
    expect(edges(d)).toHaveLength(8)
    expect(setEdge(d, 0, { dir: 'h', x: 3, y: 1 }, 'solid')).toBe(d)
    expect(edges(setEdge(d, 0, { dir: 'h', x: 1, y: 4 }, 'solid'))).toContain('h1,4')
    expect(at(setEdge(d, 0, { dir: 'h', x: 1, y: 4 }, 'solid'))).toEqual(at(d))
  })
  it('上書きでも、枠をはさんだ後ろの文字が動かない', () => {
    const d = addBox(make(KANA), 0, box({ slot: 2, chars: 1, lines: 1 }))
    expect(slotsOf(insertText(d, { p: 0, o: 1 }, '一二', true).doc)).toEqual(slotsOf(d))
  })
  it('挿入・選択・削除を1回ずつ元に戻せる', () => {
    const typed = reducer(initialState(), { type: 'insert', parts: textToCells('あ') })
    const { line: _, paragraphs: _p, ...rest } = box()
    const added = reducer(typed, { type: 'addBox', box: rest })
    expect(added.inside).toEqual({ p: 0, i: 0 })
    const removed = reducer(added, { type: 'removeBox' })
    expect(removed.doc).toEqual(typed.doc)
    expect(reducer(removed, { type: 'undo' }).doc).toBe(added.doc)
    expect(reducer(added, { type: 'undo' }).doc).toBe(typed.doc)
  })
  it('保存で往復し、不正な枠は拒否する', () => {
    const d = addBox(addBox(make('あ'), 0, box()), 0, box({ border: null }))
    expect(deserialize(serialize(d))).toEqual(d)
    const bad = (over: object) => JSON.stringify({ ...JSON.parse(serialize(d)), paragraphs: [{ cells: [], boxes: [{ ...box(), ...over }] }] })
    for (const over of [{ lines: 0 }, { slot: -1 }, { chars: 1.5 }, { border: 'x' }]) expect(() => deserialize(bad(over))).toThrow()
  })
})

describe('枠の中の文章', () => {
  const run = (...actions: Action[]) => actions.reduce(reducer, initialState(make('本文です')))
  const type = (t: string): Action => ({ type: 'insert', parts: textToCells(t) })
  const add: Action = { type: 'addBox', box: { slot: 2, lines: 2, chars: 3, border: 'solid' } }
  const inner = (s: ReturnType<typeof run>) => focusOf(s).doc

  it('枠を置くとそのまま中に入力でき、枠の幅で折り返し、本文は変わらない', () => {
    const s = run(add, type('一二三四'))
    expect(rows(inner(s))).toEqual(['一二三', '四'])
    expect(text(s.doc)).toBe('本文です')
    expect(countChars(s.doc)).toBe(8)
  })
  it('1マスの寸法が本文と同じで、文字の大きさも同じマス数を使う', () => {
    for (const mode of ['horizontal', 'vertical'] as const) {
      const s = run({ type: 'settings', patch: { writingMode: mode } }, add, type('一'))
      const [a, b] = [gridPt(s.doc.settings), gridPt(inner(s).settings)]
      expect(b.pitch).toBeCloseTo(a.pitch)
      expect(b.leading).toBeCloseTo(a.leading)
    }
  })
  it('改行・ルビ・大きさ・削除が枠の中だけに働き、1回ずつ元に戻せる', () => {
    const typed = run(add, type('漢字'))
    const ruby = reducer(typed, { type: 'annotate', at: { p: 0, o: 0 }, values: [{ ruby: 'かん' }] })
    expect(inner(ruby).paragraphs[0].cells[0].ruby).toBe('かん')
    const split = reducer(ruby, { type: 'enter' })
    expect([inner(split).paragraphs.length, split.doc.paragraphs.length]).toEqual([2, 1])
    const back = reducer(reducer(split, { type: 'undo' }), { type: 'undo' })
    expect(back.doc).toBe(typed.doc)
    expect([back.inside, back.caret]).toEqual([{ p: 0, i: 0 }, { p: 0, o: 2 }])
    const all = reducer(reducer(typed, { type: 'selectAll' }), { type: 'backspace' })
    expect([text(inner(all)), text(all.doc)]).toEqual(['', '本文です'])
    const empty = reducer(all, { type: 'backspace' })
    expect(empty.doc).toBe(all.doc)
  })
  it('あふれた文字は消えず、枠の数で知らせる', () => {
    const s = run(add, type('一二三四五六七八'))
    expect(text(inner(s))).toBe('一二三四五六七八')
    expect(countOverflowing(s.doc)).toBe(1)
    expect(countOverflowing(run(add, type('一二三四五六')).doc)).toBe(0)
  })
  it('枠を選んで打つと中の最後に入り、Delete では枠が消え、元に戻せる', () => {
    const chosen = reducer(run(add, type('一')), { type: 'selectBox', at: { p: 0, i: 0 } })
    expect(text(inner(reducer(chosen, type('二'))))).toBe('一二')
    const gone = reducer(chosen, { type: 'delete' })
    expect(gone.doc.paragraphs[0].boxes).toBeUndefined()
    expect(reducer(gone, { type: 'undo' }).doc).toBe(chosen.doc)
  })
  it('本文へ出るときに選択をつなげず、罫線モードでは枠の外へ出る', () => {
    const s = run(add, type('一二'))
    const out = reducer(s, { type: 'caret', pos: { p: 0, o: 4 }, extend: true, at: null })
    expect([out.inside, out.anchor]).toEqual([null, null])
    expect(text(reducer(out, type('。')).doc)).toBe('本文です。')
    expect(reducer(s, { type: 'ui', patch: { mode: 'border' } }).inside).toBeNull()
  })
  it('縦横の切替で枠の中の罫線も往復し、中身ごと保存できる', () => {
    const s = run(add, type('一二'), { type: 'rect', frame: 0, rect: { x0: 0, y0: 0, x1: 1, y1: 1 }, style: 'solid', inner: false })
    expect(collectEdges(inner(s), 0)).toHaveLength(4)
    expect(setWritingMode(setWritingMode(s.doc, 'vertical'), 'horizontal')).toEqual(s.doc)
    expect(deserialize(serialize(s.doc))).toEqual(s.doc)
  })
  it('中身の無い枠を開け、枠の中の枠は拒否する', () => {
    const raw = JSON.parse(serialize(run(add).doc))
    const saved = raw.paragraphs[0].boxes[0]
    delete saved.paragraphs
    expect(deserialize(JSON.stringify(raw)).paragraphs[0].boxes![0].paragraphs).toEqual([{ cells: [] }])
    saved.paragraphs = [{ cells: [], boxes: [{ ...saved }] }]
    expect(() => deserialize(JSON.stringify(raw))).toThrow()
  })
  it('余白を付けると中の文字数は同じまま本文の側で1マスずつ広がり、線は余白の真ん中に引く', () => {
    const s = run(add, type('一二三四'), { type: 'editBox', patch: { pad: true } })
    expect(rows(inner(s))).toEqual(['一二三', '四'])
    expect(getLayout(s.doc).boxes[0]).toMatchObject({ slot: 1, lines: 3, chars: 4 })
    expect(collectEdges(s.doc, 0)).toEqual([])
    expect(paddedBoxEdges(s.doc, 0)).toContainEqual({ dir: 'h', x: 1.25, y: 0.25, length: 3.5, style: 'solid' })
    expect(deserialize(serialize(s.doc))).toEqual(s.doc)
    expect(s.inside).toEqual({ p: 0, i: 0 })
    expect(reducer(s, { type: 'editBox', patch: { pad: false } }).doc).toEqual(run(add, type('一二三四')).doc)
  })
  it('用紙いっぱいの枠に余白を付けても、中に文字を置く場所が残る', () => {
    const s = run({ type: 'addBox', box: { slot: 0, lines: 5, chars: 5, border: 'solid', pad: true } }, type('一二三四五'))
    expect(rows(inner(s))).toEqual(['一二三四', '五'])
  })
})

describe('枠の移動と大きさ', () => {
  const box: Box = { line: 0, slot: 3, lines: 2, chars: 2, border: 'solid', paragraphs: textToCells('中').map((cells) => ({ cells })) }
  const KANA = 'あいうえおかきくけこさしすせそ'
  const at = (d: JDoc) => getLayout(d).boxes.map((b) => [b.frame, b.local, b.slot])
  const pick = (d: JDoc) => reducer(initialState(d), { type: 'selectBox', at: { p: 0, i: 0 } })

  it('移した先の行の段落に付き、本文も枠の中身も変わらない', () => {
    const d = addBox(make(KANA + '\nたちつ'), 0, box)
    const r = moveBox(d, { p: 0, i: 0 }, { frame: 0, local: 3, slot: 0 })
    expect(r.at).toEqual({ p: 1, i: 0 })
    expect(at(r.doc)).toEqual([[0, 3, 0]])
    expect(text(r.doc)).toBe(text(d))
    expect(r.doc.paragraphs[1].boxes![0].paragraphs).toBe(box.paragraphs)
    expect(at(moveBox(r.doc, r.at, { frame: 0, local: 1, slot: 2 }).doc)).toEqual([[0, 1, 2]])
  })
  it('文字のない場所へは空の段落を補って移す', () => {
    const d = addBox(make('あ'), 0, box)
    const r = moveBox(d, { p: 0, i: 0 }, { frame: 0, local: 3, slot: 1 })
    expect(at(r.doc)).toEqual([[0, 3, 1]])
    expect(r.doc.paragraphs).toHaveLength(4)
  })
  it('枠を外すと無くなるページの中でも動かせ、枠が消えない', () => {
    const d = addBox(make('一\n二\n三\n四\n五'), 4, box)
    const r = moveBox(d, { p: 4, i: 0 }, { frame: 1, local: 0, slot: 0 })
    expect(at(r.doc)).toEqual([[1, 0, 0]])
  })
  it('矢印で動かし、続けて動かした分は1回で元に戻る', () => {
    const s = pick(addBox(make(KANA), 0, box))
    const down = reducer(s, { type: 'nudgeBox', move: 'nextLine', resize: false })
    const left = reducer(down, { type: 'nudgeBox', move: 'prevChar', resize: false })
    expect(at(left.doc)).toEqual([[0, 1, 2]])
    expect(left.box).toEqual({ p: 0, i: 0 })
    expect(reducer(left, { type: 'undo' }).doc).toBe(s.doc)
    expect(reducer(s, { type: 'nudgeBox', move: 'nextChar', resize: false })).toBe(s)
    expect(reducer(s, { type: 'nudgeBox', move: 'prevLine', resize: false })).toBe(s)
  })
  it('大きさを変えても中の文字は残り、1マスより小さくも段より大きくもならない', () => {
    let s = pick(addBox(make(KANA), 0, box))
    expect(reducer(s, { type: 'nudgeBox', move: 'nextChar', resize: true })).toBe(s)
    for (let i = 0; i < 9; i++) s = reducer(s, { type: 'nudgeBox', move: 'prevChar', resize: true })
    for (let i = 0; i < 9; i++) s = reducer(s, { type: 'nudgeBox', move: 'nextLine', resize: true })
    expect(s.doc.paragraphs[0].boxes![0]).toMatchObject({ chars: 1, lines: 5, paragraphs: box.paragraphs })
  })
  it('線を変えられ、同じ設定なら文書を変えない', () => {
    const s = pick(addBox(make('あ'), 0, box))
    const r = reducer(s, { type: 'editBox', patch: { border: 'double' } })
    expect(collectEdges(r.doc, 0).every((e) => e.style === 'double')).toBe(true)
    expect(r.box).toEqual(s.box)
    expect(reducer(s, { type: 'editBox', patch: { border: 'solid', pad: false } })).toBe(s)
  })
})
