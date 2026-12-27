interface FontWindow { queryLocalFonts?: () => Promise<{ family: string }[]> }
const w = window as unknown as FontWindow

/** 許可を求めずに有無を調べる、よく使われる日本語フォント */
const COMMON = [
  'BIZ UDPMincho', 'BIZ UDPGothic', 'Noto Serif CJK JP', 'Noto Serif JP', 'Noto Sans CJK JP', 'Noto Sans JP',
  'Yu Mincho', 'Yu Gothic', 'MS Mincho', 'MS Gothic', 'Meiryo', 'Hiragino Mincho ProN', 'Hiragino Sans', 'IPAexMincho', 'IPAexGothic',
  'UD Digi Kyokasho N-R', 'UD Digi Kyokasho NK-R', 'UD デジタル 教科書体 N-R', 'Zen Old Mincho', 'Shippori Mincho', 'Kosugi Maru', 'M PLUS 1p',
]

async function installed(name: string): Promise<boolean> {
  if (/["\\]/.test(name)) return false
  try {
    await new FontFace('probe', `local("${name}"), local("${name} Regular")`).load()
    return true
  } catch {
    return false
  }
}

export async function findInstalled(names: string[] = COMMON): Promise<string[]> {
  const found = await Promise.all(names.map(installed))
  return names.filter((_, i) => found[i])
}

export const localFontsSupported = () => 'queryLocalFonts' in w

/** 端末の全フォント。ブラウザが許可を求める */
export async function listLocalFonts(): Promise<string[]> {
  const fonts = (await w.queryLocalFonts?.()) ?? []
  return [...new Set(fonts.map((f) => f.family))].filter((f) => !/["\\]/.test(f))
}
