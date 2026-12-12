import { describe, expect, it } from 'vitest'
import { GRADING_VERSION, gradeChecks, regrade } from '../src/checks/grade'
import { runCheck } from '../src/checks/run'
import type { Report } from '../src/checks/types'
import { checkTarget } from '../src/security/target'
import { asFetch, badTools, legacySseServer, legacyStreamableServer, modernServer, protectedServer, route } from './fixtures/servers'

const URL_ = 'https://mcp.example.com/mcp'
const byId = (r: Report, id: string) => r.checks.find((c) => c.id === id)

describe('graded reports', () => {
  it('gives a well-built modern server an A with no failures', async () => {
    const r = await runCheck(URL_, { fetch: asFetch(modernServer()) })
    expect(r.connected).toBe(true)
    expect(r.era).toBe('modern')
    expect(r.tools).toHaveLength(2)
    expect(r.checks.filter((c) => c.status === 'fail')).toEqual([])
    expect(r.grade).toBe('A')
    expect(byId(r, 'protocol.era')?.status).toBe('pass')
    expect(byId(r, 'security.origin')?.status).toBe('pass')
    expect(byId(r, 'protocol.unknown-method')?.status).toBe('pass')
    expect(byId(r, 'tools.unknown-tool')?.status).toBe('pass')
  })

  it('flags a legacy server as behind the spec, but still connects and grades it', async () => {
    const r = await runCheck(URL_, { fetch: asFetch(legacyStreamableServer()) })
    expect(r.era).toBe('legacy-streamable')
    expect(byId(r, 'protocol.era')?.status).toBe('warn')
    expect(byId(r, 'protocol.notifications')?.status).toBe('pass')
    // The spec says servers MUST validate Origin, so accepting a foreign one fails.
    expect(byId(r, 'security.origin')?.status).toBe('fail')
    expect(byId(r, 'security.origin')?.weight).toBe(3)
    expect(['A', 'B']).toContain(r.grade)
    expect(r.gradingVersion).toBe(GRADING_VERSION)
  })

  it('reports the origin check as not tested when the foreign-origin request gets no answer', async () => {
    // The server answers normally, but the request carrying a foreign Origin never comes back.
    const base = asFetch(legacyStreamableServer())
    const dropsForeign = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new Headers(init?.headers).get('Origin')) throw new TypeError('fetch failed')
      return base(input, init)
    }) as typeof fetch
    const r = await runCheck(URL_, { fetch: dropsForeign })
    expect(r.connected).toBe(true)
    const origin = byId(r, 'security.origin')
    expect(origin?.status).toBe('skip')
    expect(origin?.detail).toMatch(/^Not tested/)
    expect(origin?.fix).toBeUndefined()
    // Same server, same answers otherwise: not failing an untested check can only help the grade.
    const answered = await runCheck(URL_, { fetch: base })
    expect(byId(answered, 'security.origin')?.status).toBe('fail')
    expect(r.score).toBeGreaterThanOrEqual(answered.score)
  })

  describe('a foreign Origin refused with something other than 403', () => {
    // Answers requests with a foreign Origin, and then every plain tools/list, as each case says.
    const serverThat = (foreign: number[], plain = 200) => {
      const base = asFetch(legacyStreamableServer())
      let asked = 0
      return (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (new Headers(init?.headers).get('Origin')) {
          const status = foreign[asked++] ?? foreign.at(-1)!
          return status === 200 ? base(input, init) : new Response('no', { status })
        }
        if (asked && plain !== 200) return new Response('no', { status: plain })
        return base(input, init)
      }) as typeof fetch
    }
    const originOf = async (f: typeof fetch) => byId(await runCheck(URL_, { fetch: f }), 'security.origin')

    it('passes when only the request with the Origin is refused', async () => {
      expect(await originOf(serverThat([500]))).toMatchObject({ status: 'pass', detail: expect.stringContaining('HTTP 500') })
    })
    it('fails when the refusal was a one-off, like a lost session', async () => {
      expect((await originOf(serverThat([404, 200])))?.status).toBe('fail')
    })
    it('is not tested when the same request without the Origin is refused too', async () => {
      expect(await originOf(serverThat([429], 429))).toMatchObject({ status: 'skip', detail: expect.stringMatching(/^Not tested/) })
    })
  })

  it('doesn’t count a call refused for sign-in or payment as mishandling an unknown tool', async () => {
    for (const status of [401, 402]) {
      const base = asFetch(modernServer())
      const gated = (async (input: RequestInfo | URL, init?: RequestInit) =>
        String(init?.body ?? '').includes('"tools/call"') ? Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32001, message: 'no' } }, { status }) : base(input, init)) as typeof fetch
      const r = await runCheck(URL_, { fetch: gated })
      expect(byId(r, 'tools.unknown-tool')).toMatchObject({ status: 'skip', detail: expect.stringContaining(`HTTP ${status}`) })
      expect(r.grade).toBe('A')
    }
  })

  it('fails servers two or more spec revisions behind', async () => {
    const r = await runCheck(URL_, { fetch: asFetch(legacyStreamableServer({ version: '2025-06-18' })) })
    expect(r.version).toBe('2025-06-18')
    expect(byId(r, 'protocol.era')?.status).toBe('fail')
  })

  it('fails the deprecated HTTP+SSE transport on the era check', async () => {
    const r = await runCheck('https://mcp.example.com/sse', { fetch: asFetch(legacySseServer()) })
    expect(r.era).toBe('legacy-sse')
    expect(byId(r, 'protocol.era')?.status).toBe('fail')
    expect(r.tools).toHaveLength(2)
  })

  it('catches broken tool definitions', async () => {
    const r = await runCheck(URL_, { fetch: asFetch(modernServer({ tools: badTools })) })
    expect(byId(r, 'tools.schemas')?.status).toBe('fail')
    expect(byId(r, 'tools.names')?.status).toBe('fail')
    expect(byId(r, 'tools.descriptions')?.status).not.toBe('pass')
    expect(byId(r, 'tools.annotations')?.status).toBe('warn')
    expect(r.grade).not.toBe('A')
  })

  it('catches stack traces leaking in error messages', async () => {
    const r = await runCheck(URL_, { fetch: asFetch(modernServer({ leaky: true })) })
    const leak = byId(r, 'security.error-leaks')
    expect(leak?.status).toBe('fail')
    expect(leak?.detail).toMatch(/stack trace|file path/)
  })

  it('warns about a bloated tool list', async () => {
    const huge = Array.from({ length: 60 }, (_, i) => ({ name: `tool_${i}`, description: 'x'.repeat(2000), inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }))
    const r = await runCheck(URL_, { fetch: asFetch(modernServer({ tools: huge })) })
    expect(['warn', 'fail']).toContain(byId(r, 'tools.size')?.status)
  })

  it('grades slow servers on speed', async () => {
    const r = await runCheck(URL_, { fetch: asFetch(modernServer({ delayMs: 1100 })), timeoutMs: 5000 })
    expect(byId(r, 'performance.connect')?.status).toBe('warn')
  }, 30_000)

  describe('a slow first connection', () => {
    // Delays the first request that connects; `then` can change how the second one is answered.
    const slowOnce = (server: typeof fetch, method: string, then?: () => Response) => {
      const asked: string[] = []
      let connects = 0
      const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const body = String(init?.body ?? '')
        asked.push(init?.method === 'DELETE' ? 'DELETE' : (/"method":"([^"]+)"/.exec(body)?.[1] ?? ''))
        if (body.includes(`"${method}"`) && !new Headers(init?.headers).get('Origin')) {
          if (++connects === 1) await new Promise((r) => setTimeout(r, 1100))
          else if (then) return then()
        }
        return server(input, init)
      }) as typeof fetch
      return { f, asked }
    }

    it('is timed again, and the faster try counts', async () => {
      const { f } = slowOnce(asFetch(modernServer()), 'server/discover')
      const r = await runCheck(URL_, { fetch: f })
      expect(byId(r, 'performance.connect')).toMatchObject({ status: 'pass', detail: expect.stringMatching(/faster of two tries; the other took 1\d{3} ms/) })
      expect(byId(r, 'performance.connect')?.fix).toBeUndefined()
      expect(r.checks.filter((c) => c.id === 'performance.connect')).toHaveLength(1)
    })
    it('is timed again on older servers, after every check that needs the session', async () => {
      const { f, asked } = slowOnce(asFetch(legacyStreamableServer()), 'initialize')
      const r = await runCheck(URL_, { fetch: f })
      expect(byId(r, 'performance.connect')?.status).toBe('pass')
      expect(asked.slice(asked.lastIndexOf('initialize') + 1).filter((m) => m !== 'DELETE')).toEqual([])
    })
    it('is timed again on servers that need sign-in', async () => {
      const { f } = slowOnce(asFetch(protectedServer()), 'server/discover')
      const r = await runCheck(URL_, { fetch: f })
      expect(r.partial).toBe(true)
      expect(byId(r, 'performance.connect')?.status).toBe('pass')
    })
    it('keeps the first time when the second try is refused', async () => {
      const { f } = slowOnce(asFetch(modernServer()), 'server/discover', () => new Response('slow down', { status: 429 }))
      expect(byId(await runCheck(URL_, { fetch: f }), 'performance.connect')).toMatchObject({ status: 'warn', detail: expect.not.stringContaining('two tries') })
    })
    it('isn’t repeated when the first try is fast', async () => {
      const asked: string[] = []
      const base = asFetch(legacyStreamableServer())
      await runCheck(URL_, { fetch: (async (input: RequestInfo | URL, init?: RequestInit) => { asked.push(String(init?.body ?? '')); return base(input, init) }) as typeof fetch })
      expect(asked.filter((b) => b.includes('"initialize"'))).toHaveLength(1)
    })
  })

  it('reports an unreachable server as F with a clear reason', async () => {
    const r = await runCheck(URL_, { fetch: asFetch(async () => new Response('nope', { status: 404, headers: { 'content-type': 'text/plain' } })) })
    expect(r.connected).toBe(false)
    expect(r.grade).toBe('F')
    expect(r.error).toBeTruthy()
  })
})

describe('protected servers', () => {
  const fetchFor = (opts: Parameters<typeof protectedServer>[0] = {}) => route({ 'https://': protectedServer(opts) })

  it('grades a correct OAuth setup without signing in', async () => {
    const r = await runCheck(URL_, { fetch: fetchFor() })
    expect(r.connected).toBe(false)
    expect(r.auth?.required).toBe(true)
    expect(r.auth?.issuer).toBe('https://auth.example.com')
    for (const id of ['auth.challenge', 'auth.resource-metadata', 'auth.as-metadata', 'auth.pkce', 'auth.registration']) {
      expect(byId(r, id)?.status, id).toBe('pass')
    }
    expect(byId(r, 'tools.listed')?.status).toBe('info')
    expect(r.partial).toBe(true)
  })

  it('finds metadata through the well-known fallback when the challenge omits it', async () => {
    const r = await runCheck(URL_, { fetch: fetchFor({ resourceMetadataHeader: false }) })
    expect(byId(r, 'auth.challenge')?.status).toBe('warn')
    expect(byId(r, 'auth.resource-metadata')?.status).toBe('pass')
  })

  it('fails missing PKCE and a mismatched issuer, and warns on registration-only setups', async () => {
    expect(byId(await runCheck(URL_, { fetch: fetchFor({ pkce: false }) }), 'auth.pkce')?.status).toBe('fail')
    expect(byId(await runCheck(URL_, { fetch: fetchFor({ issuerMismatch: true }) }), 'auth.as-metadata')?.status).toBe('fail')
    expect(byId(await runCheck(URL_, { fetch: fetchFor({ cimd: false, dcr: true }) }), 'auth.registration')?.status).toBe('warn')
  })

  it('never puts credentials in the report', async () => {
    const r = await runCheck(URL_, { fetch: asFetch(modernServer()), headers: { Authorization: 'Bearer top-secret' } })
    expect(r.authenticated).toBe(true)
    expect(JSON.stringify(r)).not.toContain('top-secret')
  })
})

describe('target guard', () => {
  it.each([
    ['http://mcp.example.com/mcp', 'https'],
    ['https://localhost/mcp', 'Local'],
    ['https://127.0.0.1/mcp', 'Private'],
    ['https://10.1.2.3/mcp', 'Private'],
    ['https://169.254.169.254/latest/meta-data', 'Private'],
    ['https://[::1]/mcp', 'Private'],
    ['https://printer.local/mcp', 'Local'],
    ['https://mcp.example.com:8443/mcp', 'port'],
    ['https://user:pass@mcp.example.com/mcp', 'credentials'],
    ['not a url', 'valid URL'],
  ])('rejects %s', (url, why) => {
    const v = checkTarget(url)
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.reason).toContain(why)
  })

  it('accepts public https URLs, and local ones only when allowed', () => {
    expect(checkTarget('https://mcp.example.com/mcp').ok).toBe(true)
    expect(checkTarget('http://localhost:3000/mcp', { allowLocal: true }).ok).toBe(true)
  })

  it('refuses to check a blocked URL at all', async () => {
    let called = false
    const r = await runCheck('https://127.0.0.1/mcp', { fetch: asFetch(async () => { called = true; return new Response() }) })
    expect(called).toBe(false)
    expect(r.error).toMatch(/Private/)
  })
})

describe('grading rules', () => {
  const check = (id: string, status: 'pass' | 'warn' | 'fail', weight = 3, category: 'protocol' | 'security' | 'tools' = 'protocol') => ({ id, category, title: id, status, weight, detail: '' })

  it('holds an A at B when a serious security check fails', () => {
    const many = Array.from({ length: 30 }, (_, i) => check(`p${i}`, 'pass'))
    expect(gradeChecks(many)).toEqual({ score: 100, grade: 'A' })
    const leaky = [...many, check('security.error-leaks', 'fail', 2, 'security')]
    expect(gradeChecks(leaky)).toEqual({ score: 98, grade: 'B', gradeCap: 'security.error-leaks' })
    // Other failures lower the score but don't cap it.
    expect(gradeChecks([...many, check('tools.size', 'fail', 1, 'tools')]).grade).toBe('A')
  })

  it('regrades reports made under the first rules', () => {
    const old = {
      url: URL_, checkedAt: '', durationMs: 0, connected: true, authenticated: false, version: '2025-06-18',
      steps: [], tools: [], prompts: [], resources: [], resourceTemplates: [], score: 95, grade: 'A' as const,
      checks: [
        ...Array.from({ length: 10 }, (_, i) => check(`p${i}`, 'pass')),
        check('protocol.era', 'warn'),
        check('security.origin', 'warn', 1, 'security'),
      ],
    }
    const r = regrade(old)
    expect(r.checks.find((c) => c.id === 'security.origin')).toMatchObject({ status: 'fail', weight: 3 })
    expect(r.checks.find((c) => c.id === 'protocol.era')?.status).toBe('fail')
    expect(r).toMatchObject({ score: 83, grade: 'B', gradingVersion: GRADING_VERSION })
    expect(regrade(r)).toBe(r)
  })

  it('stops counting refusals that had another cause', () => {
    const named = (id: string, status: 'pass' | 'fail', detail: string) => ({ ...check(id, status, 1), detail, ...(status === 'fail' ? { fix: 'Fix it.' } : {}) })
    const at2 = (checks: ReturnType<typeof named>[]) => regrade({ url: URL_, checkedAt: '', durationMs: 0, connected: true, authenticated: false, steps: [], tools: [], prompts: [], resources: [], resourceTemplates: [], score: 0, grade: 'F', gradingVersion: 2, checks: [check('p', 'pass'), ...checks] })
    const status = (id: string, s: 'pass' | 'fail', detail: string) => at2([named(id, s, detail)]).checks[1]
    expect(status('tools.unknown-tool', 'fail', "Calling a tool that doesn't exist got HTTP 401.")).toEqual(expect.objectContaining({ status: 'skip' }))
    expect(status('tools.unknown-tool', 'fail', "Calling a tool that doesn't exist got HTTP 402.")).not.toHaveProperty('fix')
    expect(status('security.origin', 'pass', 'A request with a foreign Origin header was refused (HTTP 404).')?.status).toBe('skip')
    // Real results stay as they were.
    expect(status('tools.unknown-tool', 'fail', 'Calling a tool that doesn\'t exist "succeeded".')?.status).toBe('fail')
    expect(status('tools.unknown-tool', 'fail', "Calling a tool that doesn't exist got HTTP 500.")?.status).toBe('fail')
    expect(status('security.origin', 'pass', 'A request with a foreign Origin header was refused (HTTP 500).')?.status).toBe('pass')
    expect(status('security.origin', 'pass', 'A request with a foreign Origin header was refused with 403.')?.status).toBe('pass')
    expect(at2([named('tools.unknown-tool', 'fail', "Calling a tool that doesn't exist got HTTP 401.")])).toMatchObject({ score: 100, grade: 'A', gradingVersion: 3 })
  })
})
