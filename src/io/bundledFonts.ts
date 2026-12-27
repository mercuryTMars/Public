import '@fontsource/biz-udmincho/400.css'
import '@fontsource/biz-udgothic/400.css'
import '@fontsource/klee-one/400.css'
import '@fontsource/zen-maru-gothic/400.css'

/** アプリに同梱した書体。どの端末でも、オフラインでも同じ表示になる */
export const BUNDLED_FONTS = [
  { family: 'Klee One', label: '教科書体（Klee One）' },
  { family: 'BIZ UDMincho', label: 'BIZ UD明朝' },
  { family: 'BIZ UDGothic', label: 'BIZ UDゴシック' },
  { family: 'Zen Maru Gothic', label: '丸ゴシック（Zen Maru Gothic）' },
] as const

export const isBundled = (family: string) => BUNDLED_FONTS.some((f) => f.family === family)

/**
 * 同梱書体は文字の範囲ごとに分割されていて、表示した分だけ読み込まれる。
 * 画面に出ていないページの文字も印刷で欠けないよう、本文全体の分を先に読み込む。
 */
export async function loadFontFor(family: string, text: string): Promise<void> {
  if (!isBundled(family) || !text) return
  await document.fonts.load(`16px "${family}"`, [...new Set(text)].join('')).catch(() => [])
}
