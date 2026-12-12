import { describe, expect, it } from 'vitest'
import { clientSetups, setupName, shellUrl } from '../src/app/clients'
import { fixPrompt, problems } from '../src/app/fixes'
import { percent } from '../src/app/grades'
import type { CheckResult } from '../src/checks/types'

describe('client setup', () => {
  const find = (id: string, server: Parameters<typeof clientSetups>[0]) => clientSetups(server).find((s) => s.id === id)!

  it('fills in each client’s command, settings and link', () => {
    const server = { url: 'https://docs.example.com/mcp', name: 'Example Docs', era: 'modern' as const }
    expect(find('claude-code', server).code).toBe('claude mcp add --transport http example-docs https://docs.example.com/mcp')
    expect(JSON.parse(find('cursor', server).code!)).toEqual({ mcpServers: { 'example-docs': { url: server.url } } })
    const cursor = new URL(find('cursor', server).link!.href)
    expect(JSON.parse(atob(cursor.searchParams.get('config')!))).toEqual({ url: server.url })
    const vscode = find('vscode', server).link!.href
    expect(JSON.parse(decodeURIComponent(vscode.slice(vscode.indexOf('?') + 1)))).toEqual({ name: 'example-docs', type: 'http', url: server.url })
    expect(find('claude-code', { ...server, era: 'legacy-sse' }).code).toContain('--transport sse')
  })

  it('never lets a server’s name or address run anything when pasted', () => {
    expect(setupName('--scope user; rm -rf ~', 'https://x.example/mcp')).toBe('scope-user-rm-rf')
    expect(setupName('日本語', 'https://mcp.x.example/mcp')).toBe('x-example')
    for (const nasty of ['https://x.example/$(id)', 'https://x.example/`id`', "https://x.example/';id;'", 'https://x.example/a|b;c', 'https://x.example/?q=$(id)&r=`id`', 'https://x.example/?a=1!x^y"z']) {
      const shown = shellUrl(nasty)
      expect(shown.replace(/^"|"$/g, '')).not.toMatch(/[$`'";|!^\\()<>\s]/)
      // A character that joins commands is only there inside quotes.
      if (/[&*?#]/.test(shown)) expect(shown).toMatch(/^".*"$/)
    }
    expect(shellUrl('https://x.example/mcp?key=1&v=2')).toBe('"https://x.example/mcp?key=1&v=2"')
  })
})

describe('fixing problems', () => {
  const check = (id: string, status: CheckResult['status'], weight: number): CheckResult => ({ id, status, weight, category: 'tools', title: `Title ${id}`, detail: `Detail\n of ${id}`, fix: `Fix ${id}` })
  const report = { url: 'https://x.example/mcp', grade: 'C' as const, score: 74, version: '2025-11-25', checks: [check('a', 'pass', 9), check('b', 'warn', 9), check('c', 'fail', 1), check('d', 'fail', 3), check('e', 'skip', 3)] }

  it('puts failures before warnings, and weightier ones first', () => {
    expect(problems(report).map((c) => c.id)).toEqual(['d', 'c', 'b'])
  })

  it('makes a prompt with every problem and its fix, and nothing that passed', () => {
    const prompt = fixPrompt(report)
    expect(prompt).toContain('1. Title d [failed, d]\n   Found: Detail of d\n   Fix: Fix d')
    expect(prompt).toContain('3. Title b [warning, b]')
    expect(prompt).not.toMatch(/Title [ae]/)
    expect(prompt).toContain('npx @dcodenischal/mcp-check https://x.example/mcp')
  })

  it('rounds shares without turning few into none or most into all', () => {
    expect([percent(1, 1000), percent(0, 10), percent(999, 1000), percent(10, 10), percent(1, 3), percent(0, 0)]).toEqual(['<1%', '0%', '>99%', '100%', '33%', '0%'])
  })
})
