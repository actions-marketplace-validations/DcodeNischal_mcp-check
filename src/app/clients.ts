// Setup for adding a server to the common MCP clients. Server names and addresses come from whoever
// runs the server, so what goes into a command is cleaned first: pasting it must never run anything else.
import type { Era } from '../mcp/types'

export interface ClientSetup {
  id: string
  label: string
  /** What to do with `code`. */
  how: string
  code?: string
  /** Opens the client with the server filled in. */
  link?: { label: string; href: string }
}

/** A short name for the server: lower-case letters, digits and dashes, starting with a letter or digit. */
export function setupName(name: string | undefined, url: string): string {
  const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')
  return slug(name ?? '') || slug(new URL(url).hostname.replace(/^(mcp|www|api)\./, '')) || 'server'
}

/**
 * An address safe to paste into bash, zsh, PowerShell or cmd. Characters a shell could act on are
 * percent-encoded (the address still means the same), and the rest is quoted if it needs to be.
 */
export function shellUrl(url: string): string {
  const clean = new URL(url).href.replace(/[^A-Za-z0-9\-._~:/?#[\]@&*+,=%]/g, (c) => [...new TextEncoder().encode(c)].map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join(''))
  return /^[A-Za-z0-9\-._~:/@+,%]+$/.test(clean) ? clean : `"${clean}"`
}

export function clientSetups(server: { url: string; name?: string; era?: Era }): ClientSetup[] {
  const name = setupName(server.name, server.url)
  const type = server.era === 'legacy-sse' ? 'sse' : 'http'
  const { href: url } = new URL(server.url)
  return [
    { id: 'claude-code', label: 'Claude Code', how: 'Run this in your terminal:', code: `claude mcp add --transport ${type} ${name} ${shellUrl(url)}` },
    {
      id: 'cursor',
      label: 'Cursor',
      how: 'Add it in one click, or put this in .cursor/mcp.json:',
      code: JSON.stringify({ mcpServers: { [name]: { url } } }, null, 2),
      link: { label: 'Open in Cursor', href: `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(name)}&config=${encodeURIComponent(btoa(JSON.stringify({ url })))}` },
    },
    {
      id: 'vscode',
      label: 'VS Code',
      how: 'Add it in one click, or put this in .vscode/mcp.json:',
      code: JSON.stringify({ servers: { [name]: { type, url } } }, null, 2),
      link: { label: 'Open in VS Code', href: `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name, type, url }))}` },
    },
    { id: 'claude', label: 'Claude', how: 'In Claude’s settings, open Connectors, choose “Add custom connector”, and paste this address:', code: url },
  ]
}
