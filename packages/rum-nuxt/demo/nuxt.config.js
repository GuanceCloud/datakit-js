export default defineNuxtConfig({
  compatibilityDate: '2026-07-01',
  devtools: { enabled: false },
  nitro: {
    // Bundle Vue and its renderer together so Nitro does not trace different workspace copies.
    externals: { inline: ['vue', '@vue/server-renderer'] }
  },
  css: ['~/assets/demo.css'],
  build: {
    transpile: [
      '@cloudcare/browser-core',
      '@cloudcare/browser-rum',
      '@cloudcare/browser-rum-nuxt'
    ]
  }
})
