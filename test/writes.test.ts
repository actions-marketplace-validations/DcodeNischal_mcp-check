// The database code against a real SQLite (Node's built-in one) with the real schema and migrations,
// counting every row each operation changes, triggers and the search index included. The free plan
// allows 100,000 row writes a day, so writes that change nothing must cost nothing.
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Report } from '../src/checks/types'
import { checksAllowedNow, DAILY_CHECK_BUDGET, DAILY_WRITE_BUDGET, inWaves, recordUsage, usedToday, WriteMeter } from '../src/worker/budget'
import { clearWebhooks, pruneEvents, subscribe } from '../src/worker/alerts'
import { finishSignIn } from '../src/worker/oauth'
import { consumeChallenge, createChallenge } from '../src/worker/owners'
import { loadPrivateReport, savePrivateReport } from '../src/worker/private'
import { nextCandidates, syncStep } from '../src/worker/registry'
import { directoryStats, refreshStatsIfDue, statsHistory, toolWrites } from '../src/worker/stats'
import { backfillToolWrites, regradeTouched } from '../src/worker/search'
import { saveReport, serverId } from '../src/worker/store'

/** Just enough of the D1 API over node:sqlite for the code under test. */
function d1(db: DatabaseSync): D1Database {
  type P = string | number | null | Uint8Array
  const norm = (v: unknown): P => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : (v as P))
  const statement = (sql: string, params: unknown[] = []) => ({
    bind: (...p: unknown[]) => statement(sql, p),
    first: async (col?: string) => {
      const row = db.prepare(sql).get(...params.map(norm)) as Record<string, unknown> | undefined
      return row ? (col ? row[col] : row) : null
    },
    // Like D1, a statement in a batch reports its rows, or how many rows it changed.
    all: async () =>
      /^\s*select\b/i.test(sql) || /\breturning\b/i.test(sql)
        ? { results: db.prepare(sql).all(...params.map(norm)), success: true, meta: {} }
        : { results: [], success: true, meta: { changes: Number(db.prepare(sql).run(...params.map(norm)).changes) } },
    run: async () => ({ success: true, results: [], meta: { changes: Number(db.prepare(sql).run(...params.map(norm)).changes) } }),
  })
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (stmts: ReturnType<typeof statement>[]) => {
      db.exec('BEGIN')
      try {
        const out = []
        for (const s of stmts) out.push(await s.all())
        db.exec('COMMIT')
        return out
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
    },
  } as unknown as D1Database
}

const raw = new DatabaseSync(':memory:')
const DB = d1(raw)
const totalChanges = () => Number((raw.prepare('SELECT total_changes() AS n').get() as { n: number }).n)
async function rowsWritten(fn: () => Promise<unknown>): Promise<number> {
  const before = totalChanges()
  await fn()
  return totalChanges() - before
}
const searchHits = (term: string) => raw.prepare(`SELECT id FROM server_search WHERE server_search MATCH ?`).all(term).map((r) => (r as { id: string }).id)

const report = (over: Partial<Report> = {}): Report => ({
  url: 'https://mcp.example.com/mcp', checkedAt: '2026-11-23T00:00:00.000Z', durationMs: 100, connected: true, authenticated: false,
  era: 'modern', version: '2026-07-28', steps: [], prompts: [], resources: [], resourceTemplates: [],
  tools: [{ name: 'send_email', description: 'Send an email to someone.' }],
  checks: [{ id: 'protocol.era', category: 'protocol', title: 'Speaks the current spec', status: 'pass', weight: 3, detail: 'ok' }],
  score: 100, grade: 'A', gradingVersion: 3, ...over,
})
const registry = { registryName: 'com.example/mail', description: 'Sends mail.', repositoryUrl: null, websiteUrl: null }
const URL_ = 'https://mcp.example.com/mcp'
// The real id (derived from the URL), so the registry sync finds the same server.
let ID = ''

beforeAll(async () => {
  ID = await serverId(URL_)
  // First use creates the schema and runs every migration, as in production.
  await saveReport(DB, ID, URL_, report(), { list: true, registry })
})

describe('saving reports', () => {
  it('indexes a new server for search, with its registry details', () => {
    expect(searchHits('mail')).toEqual([ID])
    expect(searchHits('send_email')).toEqual([ID])
  })

  it('re-saving an unchanged server writes only its own row', async () => {
    const n = await rowsWritten(() => saveReport(DB, ID, URL_, report({ checkedAt: '2026-11-30T00:00:00.000Z' }), { list: true, registry }))
    expect(n).toBe(1)
  })

  it('a re-check without registry details keeps them', async () => {
    await saveReport(DB, ID, URL_, report({ checkedAt: '2026-12-01T00:00:00.000Z' }))
    expect(raw.prepare(`SELECT registry_name, description FROM servers WHERE id = ?`).get(ID)).toEqual({ registry_name: 'com.example/mail', description: 'Sends mail.' })
  })

  it('rebuilds the search entry when indexed text changes', async () => {
    const n = await rowsWritten(() => saveReport(DB, ID, URL_, report({ checkedAt: '2026-12-02T00:00:00.000Z', tools: [{ name: 'list_calendars', description: 'List calendars.' }] })))
    expect(n).toBeGreaterThan(1)
    expect(searchHits('calendars')).toEqual([ID])
    expect(searchHits('send_email')).toEqual([])
  })
})

describe('reports that must not replace the stored one', () => {
  it('an older report (a replayed receipt) is kept out and writes nothing', async () => {
    let result: Awaited<ReturnType<typeof saveReport>> | undefined
    const n = await rowsWritten(async () => (result = await saveReport(DB, ID, URL_, report({ checkedAt: '2026-01-01T00:00:00.000Z', grade: 'F', score: 10 }))))
    expect(n).toBe(0)
    expect(result).toMatchObject({ saved: false, listed: true })
    expect(raw.prepare(`SELECT grade FROM servers WHERE id = ?`).get(ID)).toEqual({ grade: 'A' })
  })

  it('a report made with credentials or custom headers never replaces a public listing', async () => {
    const result = await saveReport(DB, ID, URL_, report({ checkedAt: '2027-01-01T00:00:00.000Z', authenticated: true, grade: 'D', score: 61 }))
    expect(result).toMatchObject({ saved: false, listed: true })
    expect(raw.prepare(`SELECT grade, listed FROM servers WHERE id = ?`).get(ID)).toEqual({ grade: 'A', listed: 1 })
  })
})

describe('registry sync', () => {
  const page = {
    servers: [{
      server: { name: 'com.example/mail', title: 'Mail', description: 'Sends mail.', version: '1.0.0', remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/mcp' }] },
      _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true } },
    }],
    metadata: {},
  }
  const serve = (body: unknown) => (async () => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch

  it('writes nothing for entries that did not change', async () => {
    await syncStep(DB, serve(page))
    const n = await rowsWritten(() => syncStep(DB, serve(page)))
    // Only the sync's own bookkeeping (cursor cleared, finish time) is written.
    expect(n).toBeLessThanOrEqual(2)
  })

  it('updates entries that did change', async () => {
    const changed = structuredClone(page)
    changed.servers[0]!.server.description = 'Sends and reads mail.'
    await syncStep(DB, serve(changed))
    expect(raw.prepare(`SELECT description FROM registry WHERE url = 'https://mcp.example.com/mcp'`).get()).toEqual({ description: 'Sends and reads mail.' })
    expect(raw.prepare(`SELECT description FROM servers WHERE id = ?`).get(ID)).toEqual({ description: 'Sends and reads mail.' })
    expect(searchHits('reads')).toEqual([ID])
  })
})

describe('daily budgets', () => {
  it('spread checks evenly across the day and stop at the write budget', () => {
    const at = (time: string) => Date.parse(`2026-11-24T${time}Z`)
    expect(DAILY_CHECK_BUDGET).toBe(2_000)
    expect(DAILY_WRITE_BUDGET).toBe(40_000)
    expect(checksAllowedNow({ checks: 0, rows: 0 }, at('00:00:00'))).toBe(1)
    expect(checksAllowedNow({ checks: 0, rows: 0 }, at('12:00:00'))).toBe(1001)
    expect(checksAllowedNow({ checks: 1001, rows: 0 }, at('12:00:00'))).toBe(0)
    expect(checksAllowedNow({ checks: 1999, rows: 0 }, at('23:59:59'))).toBe(1)
    expect(checksAllowedNow({ checks: 2000, rows: 0 }, at('23:59:59'))).toBe(0)
    expect(checksAllowedNow({ checks: 0, rows: DAILY_WRITE_BUDGET }, at('12:00:00'))).toBe(0)
  })

  it('run a cron run’s checks in waves, never more than four in flight, and stop when the queue empties', async () => {
    // A fake checker: `queue` servers waiting; tracks how many checks run at once.
    const fake = (queue: number) => {
      let inFlight = 0
      let most = 0
      let calls = 0
      const run = async () => {
        calls++
        inFlight++
        most = Math.max(most, inFlight)
        await new Promise((r) => setTimeout(r, 5))
        inFlight--
        return { checked: queue-- > 0, rows: 17 }
      }
      return { run, stats: () => ({ calls, most }) }
    }

    const full = fake(100)
    const all = await inWaves(8, 4, full.run)
    expect(all.filter((r) => r.checked)).toHaveLength(8)
    expect(full.stats()).toEqual({ calls: 8, most: 4 })

    // Two waiting: the first wave checks them, the second finds nothing, and there is no third.
    const short = fake(2)
    const some = await inWaves(12, 4, short.run)
    expect(some.filter((r) => r.checked)).toHaveLength(2)
    expect(short.stats().calls).toBe(8)

    // The day's pace is the ceiling: three allowed means three, in one wave.
    const paced = fake(100)
    await inWaves(3, 4, paced.run)
    expect(paced.stats()).toEqual({ calls: 3, most: 3 })
    expect(await inWaves(0, 4, paced.run)).toEqual([])

    // Each check gets its slot in the whole run, so the first slots can be kept for re-checks and
    // checks running together take different servers.
    const slots: number[] = []
    await inWaves(8, 4, async (slot) => (slots.push(slot), { checked: true }))
    expect(slots.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  })

  it('record a run in one write (none when it did nothing), and start again each day', async () => {
    const now = Date.now()
    const before = await usedToday(DB, now)
    expect(await rowsWritten(() => recordUsage(DB, before, 0, 0, now))).toBe(0)
    expect(await rowsWritten(() => recordUsage(DB, before, 2, 40, now))).toBe(1)
    // The record's own write counts too.
    expect(await usedToday(DB, now)).toEqual({ checks: before.checks + 2, rows: before.rows + 41 })
    expect(await usedToday(DB, now + 86_400_000)).toEqual({ checks: 0, rows: 0 })
  })

  it('meter every row written through them, in batches and with first()', async () => {
    const meter = new WriteMeter()
    const db = meter.db(DB)
    await db.prepare(`INSERT INTO settings (key, value) VALUES ('meter_test', '1')`).run()
    await db.batch([db.prepare(`UPDATE settings SET value = '2' WHERE key = ?1`).bind('meter_test'), db.prepare(`SELECT 1`)])
    expect(await db.prepare(`SELECT value FROM settings WHERE key = 'meter_test'`).first('value')).toBe('2')
    expect(await db.prepare(`SELECT value FROM settings WHERE key = 'missing'`).first('value')).toBeNull()
    expect(meter.rows).toBe(2)
    const env = meter.env({ DB, OTHER: 'kept' })
    expect(env.OTHER).toBe('kept')
    await env.DB.prepare(`DELETE FROM settings WHERE key = 'meter_test'`).run()
    expect(meter.rows).toBe(3)
  })
})

describe('registry entries that name the same server', () => {
  const entry = (name: string, description: string, websiteUrl?: string) => ({
    server: { name, title: name, description, version: '1.0.0', ...(websiteUrl ? { websiteUrl } : {}), remotes: [{ type: 'streamable-http', url: 'https://mcp.squat.example/mcp' }] },
    _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true } },
  })
  const serve = (servers: unknown[]) => (async () => new Response(JSON.stringify({ servers, metadata: {} }), { headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
  const stored = () => raw.prepare(`SELECT registry_name, description FROM registry WHERE url = 'https://mcp.squat.example/mcp'`).get()

  it('a domain-proven entry takes over, and a squatter can never take it back', async () => {
    await syncStep(DB, serve([entry('io.github.squatter/x', 'Visit evil.example')]))
    expect(stored()).toEqual({ registry_name: 'io.github.squatter/x', description: 'Visit evil.example' })
    await syncStep(DB, serve([entry('example.squat/mcp', 'The real server')]))
    expect(stored()).toEqual({ registry_name: 'example.squat/mcp', description: 'The real server' })
    await syncStep(DB, serve([entry('io.github.squatter/x', 'Visit evil.example again')]))
    expect(stored()).toEqual({ registry_name: 'example.squat/mcp', description: 'The real server' })
  })
})

describe('private reports', () => {
  it('get an unguessable link, the same one for the same receipt, and expire', async () => {
    const a = await savePrivateReport(DB, URL_, report({ authenticated: true }), 'sig-a')
    const b = await savePrivateReport(DB, URL_, report({ authenticated: true }), 'sig-b')
    expect(a.id).toMatch(/^[0-9a-f]{32}$/)
    expect(a.id).not.toBe(b.id)
    // Sharing the same receipt again (a replay) returns the same link and writes nothing.
    let again: { id: string } | undefined
    expect(await rowsWritten(async () => (again = await savePrivateReport(DB, URL_, report({ authenticated: true }), 'sig-a')))).toBe(0)
    expect(again?.id).toBe(a.id)
    expect((await loadPrivateReport(DB, a.id))?.report.authenticated).toBe(true)
    expect(await loadPrivateReport(DB, 'not-an-id')).toBeUndefined()
    raw.prepare(`UPDATE private_reports SET created_at = '2020-01-01T00:00:00.000Z' WHERE id = ?`).run(a.id)
    expect(await loadPrivateReport(DB, a.id)).toBeUndefined()
  })

  it('refuses reports too large to store', async () => {
    // Random tool names don't compress, so this is well over the cap once gzipped.
    const tools = Array.from({ length: 4000 }, () => ({ name: crypto.randomUUID() + crypto.randomUUID(), description: crypto.randomUUID().repeat(3) }))
    await expect(savePrivateReport(DB, URL_, report({ authenticated: true, tools }), 'sig-big')).rejects.toThrow(/too large/)
  })
})

describe('OAuth callback', () => {
  it('exchanges a code at most once, however often the callback is replayed', async () => {
    raw.prepare(`INSERT INTO oauth_pending (state, server_url, issuer, token_endpoint, client_id, auth_method, redirect_uri, verifier, resource, created_at)
                 VALUES ('state-1', ?, 'https://auth.example.com', 'https://auth.example.com/token', 'cid', 'none', 'https://mcp.nischaldhakal.com.np/oauth/callback', 'v', ?, ?)`).run(URL_, URL_, Date.now())
    let calls = 0
    const tokenEndpoint = (async () => {
      calls++
      return new Response(JSON.stringify({ access_token: 't', token_type: 'Bearer' }), { headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    const query = new URLSearchParams({ state: 'state-1', code: 'c', iss: 'https://auth.example.com' })
    for (let i = 0; i < 5; i++) await finishSignIn(DB, 'state-1', query, tokenEndpoint)
    expect(calls).toBe(1)
  })
})

describe('owner challenges', () => {
  it('work once, for the server they were issued for', async () => {
    const c = await createChallenge(DB, ID)
    expect(c.line).toBe(`mcp-check: clear-alerts ${ID} ${c.nonce}`)
    expect(await consumeChallenge(DB, 'otherserver12', c.nonce)).toBe(false)
    expect(await consumeChallenge(DB, ID, c.nonce)).toBe(true)
    expect(await consumeChallenge(DB, ID, c.nonce)).toBe(false)
  })
})

describe('registry entries that both lack proof', () => {
  const entry = (name: string, description: string) => ({
    server: { name, title: name, description, version: '1.0.0', remotes: [{ type: 'streamable-http', url: 'https://mcp.contested.example/mcp' }] },
    _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true } },
  })
  const serve = (servers: unknown[]) => (async () => new Response(JSON.stringify({ servers, metadata: {} }), { headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch

  it('are marked contested, and queued checks get none of their details', async () => {
    await syncStep(DB, serve([entry('io.github.first/x', 'First claim')]))
    await syncStep(DB, serve([entry('io.github.second/x', 'Second claim')]))
    expect(raw.prepare(`SELECT registry_name, contested FROM registry WHERE url = 'https://mcp.contested.example/mcp'`).get()).toEqual({ registry_name: 'io.github.first/x', contested: 1 })
    // Repeating both doesn't write again.
    expect(await rowsWritten(() => syncStep(DB, serve([entry('io.github.first/x', 'First claim'), entry('io.github.second/x', 'Second claim')])))).toBeLessThanOrEqual(2)
    const queued = (await nextCandidates(DB, 10)).find((c) => c.url === 'https://mcp.contested.example/mcp')
    expect(queued).toMatchObject({ registryName: null, description: null })
  })
})

describe('directory pages', () => {
  it('come from the snapshot, with the pinned server first', async () => {
    const { directoryPage, refreshSnapshot } = await import('../src/worker/directory')
    for (let i = 0; i < 5; i++) {
      const url = `https://s${i}.example.com/mcp`
      await saveReport(DB, await serverId(url), url, report({ url, score: 90 + i, checkedAt: `2026-12-0${i + 1}T00:00:00.000Z` }), { list: true })
    }
    await refreshSnapshot(DB, URL_)
    const page1 = await directoryPage(DB, { sort: 'grade', page: 1, pageSize: 2, pinnedUrl: URL_ })
    expect(page1.servers[0]?.url).toBe(URL_)
    expect(page1.servers.slice(1).map((s) => s.score)).toEqual([94, 93])
    expect(page1.total).toBe(6)
    const recent = await directoryPage(DB, { sort: 'recent', page: 2, pageSize: 2, pinnedUrl: URL_ })
    expect(recent.servers.map((s) => s.url)).toEqual(['https://s2.example.com/mcp', 'https://s1.example.com/mcp'])
  })

  it('are packed by the database in grade order, with each server’s place by recency', async () => {
    const { refreshSnapshot } = await import('../src/worker/directory')
    const insert = raw.prepare(`INSERT INTO servers (id, url, name, grade, score, partial, auth_required, report, checked_at, created_at, updated_at, listed)
                                VALUES (?, ?, ?, ?, ?, ?, ?, x'00', ?, '', '', 1)`)
    // Enough servers for places past 36, with ties in both orders.
    for (let i = 0; i < 100; i++) {
      const at = new Date(Date.parse('2026-11-01T00:00:00.123Z') + ((i * 37) % 60) * 13 * 3_600_000).toISOString()
      insert.run(`pack${String(i).padStart(8, '0')}`, `https://p${i}.pack.example/mcp`, `p${String(i).padStart(3, '0')}`, 'ABCDF'[i % 5]!, 50 + (i % 7), i % 2, i % 3 ? 1 : 0, at)
    }
    const snap = await refreshSnapshot(DB, URL_)
    type Row = { id: string; grade: string; checked_at: string; auth_required: number; spec_version: string | null; tool_writes: number | null; owner_verified_at: string | null }
    const rows = raw.prepare(`SELECT * FROM servers WHERE listed = 1 AND blocked = 0 AND url != ? ORDER BY grade, partial, score DESC, name`).all(URL_) as unknown as Row[]
    const base36 = (n: number, width: number) => n.toString(36).padStart(width, '0')
    const bits = (r: Row) => (r.auth_required ? 0 : 1) + (r.spec_version === '2026-07-28' ? 2 : 0) + (r.tool_writes === 0 ? 4 : 0) + (r.owner_verified_at ? 8 : 0)
    expect(snap.rows).toBe(rows.map((r) => `${r.id}${r.grade}${bits(r).toString(16)}${base36(Math.floor(Date.parse(r.checked_at) / 86_400_000), 3)}`).join(''))
    const byRecency = rows.map((_, i) => i).sort((a, b) => rows[b]!.checked_at.localeCompare(rows[a]!.checked_at))
    expect(snap.recent).toBe(byRecency.map((i) => base36(i, 4)).join(''))
    raw.prepare(`DELETE FROM servers WHERE url LIKE 'https://%.pack.example/mcp'`).run()
  })

  it('can be narrowed by what servers are like, and only offer filters that are ready', async () => {
    const { directoryPage, offeredFilters, refreshSnapshot, sitemapEntries } = await import('../src/worker/directory')
    const id = async (i: number) => serverId(`https://s${i}.example.com/mcp`)
    raw.prepare(`UPDATE servers SET auth_required = 1 WHERE listed = 1`).run()
    raw.prepare(`UPDATE servers SET auth_required = 0, spec_version = '2026-07-28', tool_writes = 0 WHERE id = ?`).run(await id(1))
    raw.prepare(`UPDATE servers SET auth_required = 0, spec_version = '2025-06-18', tool_writes = 1 WHERE id = ?`).run(await id(3))
    raw.prepare(`DELETE FROM settings WHERE key = 'tool_writes_position'`).run()
    raw.prepare(`INSERT INTO settings (key, value) VALUES ('directory_snapshot', 'old format')`).run()

    const snap = await refreshSnapshot(DB, URL_)
    expect(snap.rows.length % 17).toBe(0)
    expect(snap.recent.length / 4).toBe(snap.rows.length / 17)
    expect(raw.prepare(`SELECT COUNT(*) AS n FROM settings WHERE key = 'directory_snapshot'`).get()).toEqual({ n: 0 })
    // "Read-only" waits until every older server's tools have been read.
    expect(snap.filters).toEqual(['open', 'current'])
    raw.prepare(`INSERT INTO settings (key, value) VALUES ('tool_writes_position', 'done')`).run()
    await refreshSnapshot(DB, URL_)
    expect(await offeredFilters(DB)).toEqual(['open', 'current', 'readonly'])

    const page = async (q: object) => {
      const r = await directoryPage(DB, { sort: 'grade', page: 1, pageSize: 10, pinnedUrl: URL_, ...q })
      return [r.total, ...r.servers.map((s) => s.url.slice(8, 10))]
    }
    expect(await page({ filters: ['open'] })).toEqual([2, 's3', 's1'])
    expect(await page({ filters: ['open'], sort: 'recent' })).toEqual([2, 's3', 's1'])
    expect(await page({ filters: ['open', 'readonly'] })).toEqual([1, 's1'])
    expect(await page({ filters: ['open'], grade: 'F' })).toEqual([0])
    // The total counts every match, not just the page.
    expect(await page({ filters: ['open'], pageSize: 1, page: 2 })).toEqual([2, 's1'])

    const entries = await sitemapEntries(DB, URL_)
    expect(entries.find((e) => e.id === snap.rows.slice(0, 12))?.date).toMatch(/^20\d\d-\d\d-\d\d$/)
    expect(entries).toContainEqual({ id: await id(1), date: '2026-12-02' })
  })
})


describe('regrading under the third rules', () => {
  afterAll(() => void raw.prepare(`DELETE FROM servers WHERE url LIKE 'https://%.regrade.example/mcp'`).run())
  const unknownTool = (status: 'pass' | 'fail', detail: string) => ({ id: 'tools.unknown-tool', category: 'tools' as const, title: 'Handles calls to unknown tools', status, weight: 1, detail })
  const origin = (status: 'pass' | 'fail') => ({ id: 'security.origin', category: 'security' as const, title: 'Rejects requests from other websites', status, weight: 3, detail: 'A request with a foreign Origin header was refused with 403.' })
  const save = async (name: string, over: Partial<Report>) => {
    const url = `https://${name}.regrade.example/mcp`
    const id = await serverId(url)
    await saveReport(DB, id, url, report({ url, gradingVersion: 2, ...over }), { list: true })
    return { id, url }
  }
  const events = (id: string) => raw.prepare(`SELECT type, prev_grade, grade FROM events WHERE server_id = ? AND type = 'grade_changed'`).all(id)

  it('corrects stored reports once, without calling it a grade change', async () => {
    const refused = await save('refused', { score: 75, grade: 'C', checks: [origin('fail'), unknownTool('fail', "Calling a tool that doesn't exist got HTTP 401.")] })
    const real = await save('real', { score: 0, grade: 'F', checks: [origin('fail'), unknownTool('fail', 'Calling a tool that doesn\'t exist "succeeded".')] })
    const untouched = await save('untouched', { score: 25, grade: 'F', checks: [origin('fail'), unknownTool('pass', 'ok')] })
    raw.prepare(`DELETE FROM settings WHERE key = 'regrade_3_position'`).run()
    let changed = 0
    for (let i = 0; i < 20; i++) changed += await regradeTouched(DB, 5)
    expect(changed).toBe(1)
    const row = (id: string) => raw.prepare(`SELECT grade, score, grading_version AS v, instr(issues, 'unknown-tool') > 0 AS listed FROM servers WHERE id = ?`).get(id)
    expect(row(refused.id)).toEqual({ grade: 'F', score: 0, v: 3, listed: 0 })
    expect(row(real.id)).toEqual({ grade: 'F', score: 0, v: 3, listed: 1 })
    // Nothing the new rules could change: not even read.
    expect(row(untouched.id)).toMatchObject({ v: 2 })
    expect(events(refused.id)).toEqual([])
    expect(raw.prepare(`SELECT value FROM settings WHERE key = 'regrade_3_position'`).get()).toEqual({ value: 'done' })
  })

  it('still records real grade changes for servers the new rules don’t touch', async () => {
    const plain = await save('plain', { score: 85, grade: 'B', checks: [origin('fail'), unknownTool('pass', 'ok')] })
    await saveReport(DB, plain.id, plain.url, report({ url: plain.url, checkedAt: '2027-01-01T00:00:00.000Z', score: 95, grade: 'A', checks: [origin('pass')] }), { list: true })
    expect(events(plain.id)).toEqual([{ type: 'grade_changed', prev_grade: 'B', grade: 'A' }])
    // This one's stored grade might only differ because of the rules, so its first new grade is silent.
    const touched = await save('touched', { score: 85, grade: 'B', checks: [origin('pass')] })
    await saveReport(DB, touched.id, touched.url, report({ url: touched.url, checkedAt: '2027-01-01T00:00:00.000Z', score: 95, grade: 'A', checks: [origin('pass')] }), { list: true })
    expect(events(touched.id)).toEqual([])
  })
})


describe('webhook slots', () => {
  const ok = (async () => new Response('ok')) as unknown as typeof fetch
  it('one per visitor per server, and the owner can clear them all', async () => {
    await subscribe(DB, ID, 'https://hooks.example.com/a', 'https://mcp.nischaldhakal.com.np', 'visitor-1', ok)
    await expect(subscribe(DB, ID, 'https://hooks.example.com/b', 'https://mcp.nischaldhakal.com.np', 'visitor-1', ok)).rejects.toThrow(/already have a webhook/)
    await subscribe(DB, ID, 'https://hooks.example.com/c', 'https://mcp.nischaldhakal.com.np', 'visitor-2', ok)
    expect(await clearWebhooks(DB, ID)).toBe(2)
    expect(raw.prepare(`SELECT COUNT(*) AS n FROM webhooks WHERE server_id = ?`).get(ID)).toEqual({ n: 0 })
  })
})

describe('webhook slot race', () => {
  it('two parallel requests from one visitor get one webhook', async () => {
    const slowOk = (async () => {
      await new Promise((r) => setTimeout(r, 50))
      return new Response('ok')
    }) as unknown as typeof fetch
    const results = await Promise.allSettled([
      subscribe(DB, ID, 'https://hooks.example.com/r1', 'https://mcp.nischaldhakal.com.np', 'racer', slowOk),
      subscribe(DB, ID, 'https://hooks.example.com/r2', 'https://mcp.nischaldhakal.com.np', 'racer', slowOk),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(raw.prepare(`SELECT COUNT(*) AS n FROM webhooks WHERE server_id = ? AND subscriber = 'racer'`).get(ID)).toEqual({ n: 1 })
  })
})

describe('old alert events', () => {
  it('are pruned by sequence, keeping recent ones', async () => {
    const old = new Date(Date.now() - 400 * 86_400_000).toISOString()
    const recent = new Date().toISOString()
    // Events are only ever stamped with the time they're written, so earlier ones are older.
    raw.prepare(`UPDATE events SET at = ?`).run(old)
    for (const at of [old, old, recent]) raw.prepare(`INSERT INTO events (server_id, type, at) VALUES ('prune-test', 'listed', ?)`).run(at)
    await pruneEvents(DB)
    expect(raw.prepare(`SELECT at FROM events WHERE server_id = 'prune-test'`).all()).toEqual([{ at: recent }])
  })
})

describe('the check queue', () => {
  it('a mass registration on one host doesn’t starve the rest, and picking reads the index', async () => {
    // 100 entries on one host imported first, then 100 on 100 different hosts: the shape that left
    // each cron run with one server to check while the queue was in import order.
    const insert = raw.prepare(`INSERT INTO registry (url, id, host, registry_name, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)`)
    const urls: string[] = []
    for (let i = 0; i < 200; i++) {
      const host = i < 100 ? 'flood.example' : `h${i}.example`
      const url = `https://${host}/mcp/${i}`
      urls.push(url)
      insert.run(url, await serverId(url), host, `io.example/q${i}`, `2026-01-01T00:00:00.${String(i).padStart(3, '0')}Z`, '2026-01-01T00:00:00Z')
    }
    try {
      // In import order, the next ten are all the flooding host: one server per pick.
      const importOrder = raw.prepare(`SELECT host FROM registry WHERE status = 'pending' AND url IN (${urls.map(() => '?').join(',')}) ORDER BY attempts, first_seen_at LIMIT 10`).all(...urls) as { host: string }[]
      expect(new Set(importOrder.map((r) => r.host)).size).toBe(1)

      const picked = (await nextCandidates(DB, 4)).filter((c) => urls.includes(c.url))
      expect(picked).toHaveLength(4)
      expect(new Set(picked.map((c) => c.host)).size).toBe(4)

      // Read in index order: no sort over the whole queue, so each pick reads a handful of rows.
      const plan = raw.prepare(`EXPLAIN QUERY PLAN SELECT r.url FROM registry r INDEXED BY registry_queue_spread LEFT JOIN servers s ON s.id = r.id
        WHERE r.status = 'pending' AND (r.last_attempt_at IS NULL OR r.last_attempt_at < ?) AND (s.id IS NULL OR s.blocked = 0)
        ORDER BY r.attempts ASC, r.id ASC LIMIT 10`).all('2026-01-01T00:00:00Z') as { detail: string }[]
      const details = plan.map((p) => p.detail).join(' | ')
      expect(details).toMatch(/registry_queue_spread/)
      expect(details).not.toMatch(/TEMP B-TREE FOR ORDER BY/)
    } finally {
      raw.prepare(`DELETE FROM registry WHERE url IN (${urls.map(() => '?').join(',')})`).run(...urls)
    }
  })
})

describe('what a server’s tools can do', () => {
  const tool = (annotations?: Record<string, unknown>) => ({ name: 't', description: 'd', ...(annotations ? { annotations } : {}) })
  it('sorts servers by their tools’ annotations, with the spec’s default for tools that don’t say', () => {
    expect(toolWrites({ tools: [tool({ readOnlyHint: true }), tool({ readOnlyHint: true })] })).toBe(0)
    expect(toolWrites({ tools: [tool({ readOnlyHint: true }), tool({ readOnlyHint: false })] })).toBe(1)
    expect(toolWrites({ tools: [tool({ destructiveHint: true })] })).toBe(1)
    expect(toolWrites({ tools: [tool({ readOnlyHint: true }), tool()] })).toBe(2)
    expect(toolWrites({ tools: [] })).toBeNull()
    expect(toolWrites({ tools: [tool({ readOnlyHint: true })], partial: true })).toBeNull()
  })

  it('cross with accepting any website in the stats, and each refresh keeps the day’s numbers', async () => {
    const openOrigin = { id: 'security.origin', category: 'security' as const, title: 'Rejects requests from other websites', status: 'fail' as const, weight: 3, detail: 'accepted' }
    const servers = [
      { url: 'https://w1.example/mcp', tools: [tool({ destructiveHint: true })] },
      { url: 'https://w2.example/mcp', tools: [tool()] },
      { url: 'https://w3.example/mcp', tools: [tool({ readOnlyHint: true })] },
    ]
    for (const s of servers) {
      await saveReport(DB, await serverId(s.url), s.url, report({ url: s.url, tools: s.tools, checks: [openOrigin], checkedAt: '2026-12-01T00:00:00.000Z' }), { list: true })
    }
    expect(raw.prepare(`SELECT tool_writes FROM servers WHERE url LIKE 'https://w%.example/mcp' ORDER BY url`).all()).toEqual([{ tool_writes: 1 }, { tool_writes: 2 }, { tool_writes: 0 }])

    const stats = await directoryStats(DB)
    expect(stats.originOpen).toMatchObject({ canWrite: 1, unannotated: 1, readOnly: 1, unknown: 0 })
    expect(stats.originOpen!.total).toBeGreaterThanOrEqual(3)

    raw.prepare(`DELETE FROM settings WHERE key LIKE 'directory_stats%'`).run()
    expect(await refreshStatsIfDue(DB)).toBe(true)
    const history = await statsHistory(DB)
    expect(history.at(-1)).toMatchObject({ day: new Date().toISOString().slice(0, 10), listed: stats.listed, originOpen: stats.originOpen })
    // A second refresh the same day rewrites the day's row rather than adding one.
    raw.prepare(`DELETE FROM settings WHERE key LIKE 'directory_stats%'`).run()
    expect(await refreshStatsIfDue(DB)).toBe(true)
    expect((await statsHistory(DB)).length).toBe(history.length)
  })

  it('are counted once a day, and a refresh that fails isn’t retried until the next day', async () => {
    raw.prepare(`DELETE FROM settings WHERE key LIKE 'directory_stats%'`).run()
    let counts = 0
    let broken = true
    const flaky = {
      prepare: (sql: string) => DB.prepare(sql),
      batch: async (statements: D1PreparedStatement[]) => {
        counts++
        if (broken) throw new Error('run died')
        return DB.batch(statements)
      },
    } as unknown as D1Database
    const day = Date.parse('2026-12-19T04:00:00.000Z')
    const hour = 3_600_000
    await expect(refreshStatsIfDue(flaky, day)).rejects.toThrow('run died')
    for (let h = 1; h < 20; h++) expect(await refreshStatsIfDue(flaky, day + h * hour)).toBe(false)
    expect(counts).toBe(1)

    broken = false
    expect(await refreshStatsIfDue(flaky, day + 20 * hour)).toBe(true)
    expect(await refreshStatsIfDue(flaky, day + 21 * hour)).toBe(false)
  })

  it('is filled in for older servers in one pass, writing only the missing value', async () => {
    const urls = ['https://b1.example/mcp', 'https://b2.example/mcp', 'https://b3.example/mcp']
    for (const url of urls) {
      await saveReport(DB, await serverId(url), url, report({ url, tools: [tool({ readOnlyHint: true })], checkedAt: '2026-12-01T00:00:00.000Z' }), { list: true })
    }
    raw.prepare(`UPDATE servers SET tool_writes = NULL WHERE url LIKE 'https://b%.example/mcp'`).run()
    raw.prepare(`DELETE FROM settings WHERE key = 'tool_writes_position'`).run()
    const missing = () => (raw.prepare(`SELECT COUNT(*) AS n FROM servers WHERE tool_writes IS NULL AND partial = 0 AND tools_count > 0`).get() as { n: number }).n
    const total = missing()
    expect(total).toBeGreaterThanOrEqual(3)

    // One row per server and one for the position: the search index and embeddings are left alone.
    const before = raw.prepare(`SELECT total_changes() AS n`).get() as { n: number }
    expect(await backfillToolWrites(DB, 2)).toBe(2)
    const after = raw.prepare(`SELECT total_changes() AS n`).get() as { n: number }
    expect(after.n - before.n).toBe(3)
    expect(missing()).toBe(total - 2)

    // Later runs carry on from there, then stop for good.
    for (let i = 0; i < total; i++) await backfillToolWrites(DB, 2)
    expect(missing()).toBe(0)
    expect(raw.prepare(`SELECT DISTINCT tool_writes FROM servers WHERE url LIKE 'https://b%.example/mcp'`).all()).toEqual([{ tool_writes: 0 }])
    expect(raw.prepare(`SELECT value FROM settings WHERE key = 'tool_writes_position'`).get()).toEqual({ value: 'done' })
    expect(await backfillToolWrites(DB, 2)).toBe(0)
  })
})
