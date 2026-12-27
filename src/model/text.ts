const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' })

/** 書記素（見た目の1文字）単位に分割する */
export const splitChars = (text: string): string[] =>
  Array.from(segmenter.segment(text), (s) => s.segment)

/** 縦中横で1マスにまとめられる半角の文字数 */
export const MAX_COMBINED = 4

/** 縦中横で1マスにまとめた半角2〜4文字かどうか。マスの char にまとめて入っている */
export const isCombined = (char: string) => /^[\x21-\x7e]{2,4}$/.test(char)

/** 半角（半マス幅）かどうか。空マス '' と、1マスにまとめた文字は全角扱い */
export function isHalf(char: string): boolean {
  if (isCombined(char)) return false
  const c = char.codePointAt(0)
  if (c === undefined) return false
  return (c >= 0x20 && c <= 0x24f) || c === 0x203e || (c >= 0xff61 && c <= 0xffdc) || (c >= 0xffe8 && c <= 0xffee)
}

/** 幅。1マス = 2単位 */
export const widthOf = (char: string) => (isHalf(char) ? 1 : 2)

const NOT_AT_START = new Set(
  '、。，．・：；？！ヽヾゝゞ々ー゛゜）〕］｝〉》」』】’”ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ,.:;?!)]}､｡･ｰﾞﾟ｣ｧｨｩｪｫｯｬｭｮ',
)
const NOT_AT_END = new Set('（〔［｛〈《「『【‘“([{｢')

export const cannotStartLine = (char: string) => char !== '' && NOT_AT_START.has(char)
export const cannotEndLine = (char: string) => char !== '' && NOT_AT_END.has(char)
