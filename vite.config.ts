import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { version } from './package.json'

/** 古いブラウザ用の woff を外し、配布サイズを半分にする */
const woff2Only: Plugin = {
  name: 'woff2-only',
  enforce: 'pre',
  transform(code, id) {
    if (!id.includes('@fontsource') || !id.includes('.css')) return
    return { code: code.replace(/,\s*url\([^)]+\.woff\) format\('woff'\)/g, ''), map: null }
  },
}

export default defineConfig({
  // サブパスに置いても動くよう相対パスにする
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version) },
  // 小さいフォント片を CSS に埋め込まない
  build: { assetsInlineLimit: 0 },
  plugins: [
    woff2Only,
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'licenses/*.txt'],
      // オフラインでも全書体を使えるよう、フォントも事前に保存する
      workbox: { globPatterns: ['**/*.{js,css,html,woff2}'] },
      manifest: {
        name: '文テキ',
        short_name: '文テキ',
        description: '方眼紙モデルの日本語ワープロ。縦書き・罫線・ルビ・漢文訓点に対応。',
        lang: 'ja',
        display: 'standalone',
        start_url: './',
        scope: './',
        background_color: '#e7e5e4',
        theme_color: '#e7e5e4',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
