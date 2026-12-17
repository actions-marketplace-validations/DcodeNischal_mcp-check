import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig, type Plugin } from 'vite'
import { STATIC_PAGES, pageHtml } from './src/page-meta'

/** Writes servers.html, trends.html and the rest next to index.html, each with its own title and tags. */
function staticPages(): Plugin {
  return {
    name: 'mcp-check-static-pages',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const index = bundle['index.html']
      if (!index || index.type !== 'asset') return
      for (const name of Object.keys(STATIC_PAGES)) {
        this.emitFile({ type: 'asset', fileName: `${name}.html`, source: pageHtml(String(index.source), name) })
      }
    },
  }
}

// The Cloudflare plugin runs the Worker inside Vite in development and builds both the app and
// the Worker for deployment.
export default defineConfig({
  plugins: [vue(), tailwindcss(), cloudflare(), staticPages()],
})
