import { describe, expect, it } from 'vitest'
import { gradeBadge } from '../src/worker/badge'

describe('grade badges', () => {
  it('show a full grade with its score, in the grade’s colour', () => {
    const svg = gradeBadge('A', 95, false)
    expect(svg).toContain('aria-label="MCP Check: A · 95"')
    expect(svg).toContain('#10b981')
  })

  it('say a sign-in server’s grade covers only sign-in, in grey', () => {
    const svg = gradeBadge('F', 20, true)
    expect(svg).toContain('aria-label="MCP Check: sign-in · auth F"')
    expect(svg).toContain('#6b7280')
    expect(svg).not.toContain('#e11d48')
  })
})
