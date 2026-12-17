import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { STATIC_PAGES, pageHtml } from '../src/page-meta'

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8')

describe('static pages', () => {
  it('gives each page its own title, description, preview tags and canonical address', () => {
    for (const [name, page] of Object.entries(STATIC_PAGES)) {
      const html = pageHtml(index, name)
      expect(html).toContain(`<title>${page.title}</title>`)
      expect(html).toContain(`<meta name="description" content="${page.description}" />`)
      expect(html).toContain(`<meta property="og:title" content="${page.title}" />`)
      expect(html).toContain(`<meta property="og:url" content="https://mcp.nischaldhakal.com.np/${name}" />`)
      expect(html).toContain(`<link rel="canonical" href="https://mcp.nischaldhakal.com.np/${name}" />`)
      expect(html).not.toContain('MCP Check: grade any MCP server')
      // Everything else, including the app's script, stays as it was.
      expect(html.match(/<script/g)).toHaveLength(1)
    }
  })

  it('fails the build if index.html loses a tag it replaces', () => {
    expect(() => pageHtml(index.replace(/<meta property="og:url"[^>]*>/, ''), 'servers')).toThrow(/og:url/)
  })
})
