// Pages whose title and description never change between visits. The build writes each one out as its
// own HTML file (see vite.config.ts), so they're served as static files and don't run the Worker.
import { PAGE_TITLES } from './page-titles'

export const SITE_ORIGIN = 'https://mcp.nischaldhakal.com.np'

export const STATIC_PAGES: Record<string, { title: string; description: string }> = {
  servers: { title: PAGE_TITLES.servers, description: 'Browse public MCP servers graded A to F on spec compliance, tool quality, OAuth, security and speed. Re-checked regularly.' },
  trends: { title: PAGE_TITLES.trends, description: 'How public MCP servers are doing, day by day: grades, spec versions, and what servers most often get wrong.' },
  compare: { title: PAGE_TITLES.compare, description: 'Two MCP servers side by side: grade, spec version, sign-in, tools, and every check they differ on.' },
  methodology: { title: PAGE_TITLES.methodology, description: 'Every check MCP Check runs on a server, how much each one counts, and how the score becomes a grade.' },
}

const escapeAttr = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)

/** The app's index.html with one page's title, description, preview tags and canonical address. */
export function pageHtml(index: string, name: string): string {
  const page = STATIC_PAGES[name]
  if (!page) throw new Error(`No static page called ${name}`)
  const url = `${SITE_ORIGIN}/${name}`
  const title = escapeAttr(page.title)
  const description = escapeAttr(page.description)
  const swaps: [RegExp, string][] = [
    [/<title>[^<]*<\/title>/, `<title>${title}</title>`],
    [/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${description}" />`],
    [/<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${title}" />`],
    [/<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${description}" />`],
    [/<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${url}" />\n    <link rel="canonical" href="${url}" />`],
  ]
  let html = index
  for (const [pattern, replacement] of swaps) {
    // Fail the build rather than ship a page that silently kept the home page's tags.
    if (!pattern.test(html)) throw new Error(`index.html has no match for ${pattern}`)
    html = html.replace(pattern, replacement)
  }
  return html
}
