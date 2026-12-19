// Directory-wide numbers for /api/stats: grades, spec versions, sign-in, tools, and the most
// common problems. Each server's warnings and failures are stored as JSON at save time (the
// `issues` column), so these are plain SQL over the servers table, with no reports to unpack.
import type { Report } from '../checks/types'
import { registryStats } from './registry'
import { ensureSchema } from './store'

/** A server's warnings and failures, compact: id, title, f(ail) or w(arn). */
export function issuesOf(report: Report): string {
  return JSON.stringify(report.checks.filter((c) => c.status === 'fail' || c.status === 'warn').map((c) => ({ id: c.id, t: c.title, s: c.status === 'fail' ? 'f' : 'w' })))
}

/**
 * Whether a server's tools can change things, from their annotations, stored per server (the
 * tool_writes column) so the stats can cross it with other checks without unpacking reports.
 * 0: every tool declares readOnlyHint: true. 1: at least one declares it can change things
 * (readOnlyHint: false or destructiveHint: true). 2: none declares that, but some don't say, and the
 * spec's default for a tool that doesn't say is "may change things". Null: no tools were listed
 * (sign-in servers), so it isn't known.
 */
export function toolWrites(report: Pick<Report, 'tools' | 'partial'>): 0 | 1 | 2 | null {
  const tools = report.tools ?? []
  if (report.partial || !tools.length) return null
  const hints = (t: (typeof tools)[number]) => (t.annotations ?? {}) as { readOnlyHint?: unknown; destructiveHint?: unknown }
  if (tools.some((t) => hints(t).readOnlyHint === false || hints(t).destructiveHint === true)) return 1
  if (tools.every((t) => hints(t).readOnlyHint === true)) return 0
  return 2
}

export interface DirectoryStats {
  ok: true
  updatedAt: string
  /** Servers listed in the directory. */
  listed: number
  /** Servers whose tools could be graded (no sign-in needed). Grades and issues cover these. */
  graded: number
  /** Listed servers that require sign-in, graded on reachability and auth only. */
  signInRequired: number
  grades: Record<'A' | 'B' | 'C' | 'D' | 'F', number>
  /** Spec versions spoken by the servers that could be inspected, most common first. */
  versions: { version: string; servers: number }[]
  tools: { average: number; max: number }
  /** Graded servers whose warnings and failures are on record: the base for issue shares. */
  issuesBase: number
  /** The most common warnings and failures among graded servers. */
  issues: { id: string; title: string; servers: number; failing: number }[]
  registry: Record<string, number>
  /** When the registry was last counted (once a day: counting it reads every row). */
  registryAt?: string
  /**
   * Graded servers that accept requests from any website (fail security.origin), by what their
   * tools can do: declare they can change things, don't say (the spec's default is "may change
   * things"), all declare read-only, or not known yet (reports saved before tool_writes existed,
   * filled in as servers are re-checked).
   */
  originOpen?: { total: number; canWrite: number; unannotated: number; readOnly: number; unknown: number }
}

const LISTED = `listed = 1 AND blocked = 0`

// A little under a day, so a daily refresh that starts a few seconds early still counts it.
const REGISTRY_EVERY_MS = 23 * 60 * 60 * 1000
/** The UTC day of the last refresh attempt, whether or not it finished. */
const TRIED_KEY = 'directory_stats_tried'

/**
 * The stored stats, refreshed by the cron run once a day (counting reads about ten rows per
 * listed server, too many to do on every request). Computed on the spot only if none exist yet.
 */
export async function storedStats(db: D1Database): Promise<DirectoryStats> {
  await ensureSchema(db)
  const row = await db.prepare(`SELECT value FROM settings WHERE key = 'directory_stats'`).first<string>('value')
  return row ? (JSON.parse(row) as DirectoryStats) : refreshStats(db)
}

/**
 * Recompute and store the stats, at most once per UTC day. Returns true if it did.
 *
 * The attempt is recorded before the counting starts: a run that dies partway has already read every
 * row, so retrying it each hour would use up the account's 5M rows read a day. It waits for tomorrow.
 */
export async function refreshStatsIfDue(db: D1Database, now = Date.now()): Promise<boolean> {
  const day = new Date(now).toISOString().slice(0, 10)
  const tried = await db.prepare(`SELECT value FROM settings WHERE key = '${TRIED_KEY}'`).first<string>('value')
  if (tried === day) return false
  await db.prepare(`INSERT INTO settings (key, value) VALUES ('${TRIED_KEY}', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1`).bind(day).run()
  const row = await db.prepare(`SELECT value FROM settings WHERE key = 'directory_stats'`).first<string>('value')
  await refreshStats(db, row ? (JSON.parse(row) as DirectoryStats) : undefined)
  return true
}

async function refreshStats(db: D1Database, previous?: DirectoryStats): Promise<DirectoryStats> {
  const stats = await directoryStats(db, previous)
  const json = JSON.stringify(stats)
  await db.batch([
    db.prepare(`INSERT INTO settings (key, value) VALUES ('directory_stats', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1`).bind(json),
    // The day's row in the history, rewritten at each refresh so it ends up as the day's last numbers.
    db.prepare(`INSERT INTO stats_history (day, stats) VALUES (?1, ?2) ON CONFLICT (day) DO UPDATE SET stats = ?2`).bind(stats.updatedAt.slice(0, 10), json),
  ])
  return stats
}

export async function directoryStats(db: D1Database, previous?: DirectoryStats): Promise<DirectoryStats> {
  const registryFresh = previous?.registryAt && Date.now() - Date.parse(previous.registryAt) < REGISTRY_EVERY_MS
  await ensureSchema(db)
  const [totals, grades, versions, issues, originOpen] = await db.batch([
    db.prepare(`SELECT COUNT(*) AS listed, SUM(partial = 0) AS graded, SUM(partial) AS sign_in, SUM(partial = 0 AND issues IS NOT NULL) AS issues_base,
                       AVG(CASE WHEN partial = 0 THEN tools_count END) AS avg_tools, MAX(tools_count) AS max_tools
                FROM servers WHERE ${LISTED}`),
    db.prepare(`SELECT grade, COUNT(*) AS n FROM servers WHERE ${LISTED} AND partial = 0 GROUP BY grade`),
    db.prepare(`SELECT spec_version AS version, COUNT(*) AS n FROM servers WHERE ${LISTED} AND spec_version IS NOT NULL GROUP BY spec_version ORDER BY n DESC`),
    db.prepare(`SELECT json_extract(i.value, '$.id') AS check_id, MAX(json_extract(i.value, '$.t')) AS title, COUNT(*) AS n,
                       SUM(json_extract(i.value, '$.s') = 'f') AS failing
                FROM servers s, json_each(s.issues) i
                WHERE s.listed = 1 AND s.blocked = 0 AND s.partial = 0 AND s.issues IS NOT NULL
                GROUP BY check_id ORDER BY n DESC LIMIT 8`),
    // Accepts any website's requests, crossed with what the server's tools can do (see toolWrites).
    db.prepare(`SELECT COUNT(*) AS total, SUM(s.tool_writes = 1) AS can_write, SUM(s.tool_writes = 2) AS unannotated,
                       SUM(s.tool_writes = 0) AS read_only, SUM(s.tool_writes IS NULL) AS unknown
                FROM servers s, json_each(s.issues) i
                WHERE s.listed = 1 AND s.blocked = 0 AND s.partial = 0 AND s.issues IS NOT NULL
                  AND json_extract(i.value, '$.id') = 'security.origin' AND json_extract(i.value, '$.s') = 'f'`),
  ])
  const o = (originOpen?.results?.[0] ?? {}) as { total?: number; can_write?: number | null; unannotated?: number | null; read_only?: number | null; unknown?: number | null }
  const t = (totals?.results?.[0] ?? {}) as { listed?: number; graded?: number; sign_in?: number; issues_base?: number; avg_tools?: number | null; max_tools?: number | null }
  const gradeCounts: DirectoryStats['grades'] = { A: 0, B: 0, C: 0, D: 0, F: 0 }
  for (const r of (grades?.results ?? []) as { grade: keyof DirectoryStats['grades']; n: number }[]) if (r.grade in gradeCounts) gradeCounts[r.grade] = r.n
  return {
    ok: true,
    updatedAt: new Date().toISOString(),
    listed: t.listed ?? 0,
    graded: t.graded ?? 0,
    signInRequired: t.sign_in ?? 0,
    grades: gradeCounts,
    versions: ((versions?.results ?? []) as { version: string; n: number }[]).map((r) => ({ version: r.version, servers: r.n })),
    tools: { average: Math.round((t.avg_tools ?? 0) * 10) / 10, max: t.max_tools ?? 0 },
    issuesBase: t.issues_base ?? 0,
    issues: ((issues?.results ?? []) as { check_id: string; title: string; n: number; failing: number }[]).map((r) => ({ id: r.check_id, title: r.title, servers: r.n, failing: r.failing })),
    registry: registryFresh ? previous!.registry : await registryStats(db),
    registryAt: registryFresh ? previous!.registryAt : new Date().toISOString(),
    originOpen: { total: o.total ?? 0, canWrite: o.can_write ?? 0, unannotated: o.unannotated ?? 0, readOnly: o.read_only ?? 0, unknown: o.unknown ?? 0 },
  }
}

/** One day of /api/stats/history: the headline numbers from that day's last refresh. */
export interface StatsDay {
  day: string
  listed: number
  graded: number
  signInRequired: number
  grades: DirectoryStats['grades']
  versions: DirectoryStats['versions']
  issues: DirectoryStats['issues']
  originOpen?: DirectoryStats['originOpen']
}

/** The stats history, oldest first, at most a year of it. */
export async function statsHistory(db: D1Database): Promise<StatsDay[]> {
  await ensureSchema(db)
  const { results } = await db.prepare(`SELECT day, stats FROM stats_history ORDER BY day DESC LIMIT 366`).all<{ day: string; stats: string }>()
  return results
    .map(({ day, stats }) => {
      const s = JSON.parse(stats) as DirectoryStats
      return { day, listed: s.listed, graded: s.graded, signInRequired: s.signInRequired, grades: s.grades, versions: s.versions, issues: s.issues, ...(s.originOpen ? { originOpen: s.originOpen } : {}) }
    })
    .reverse()
}
