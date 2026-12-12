// Directory pages and the sitemap read a snapshot of the directory's order, refreshed by the cron run
// every two hours and kept as a single settings row. Sorting and counting thousands of rows on every
// request would let anyone use up the free plan's 5M rows read a day; with the snapshot, any page costs
// about 30 row reads no matter how deep it is.
import { MODERN_VERSION } from '../mcp/types'
import { ensureSchema, type DirectoryEntry } from './store'

const SNAPSHOT_EVERY_MS = 2 * 60 * 60 * 1000
export const COLUMNS = 'id, url, name, grade, score, tools_count, spec_version, era, partial, auth_required, checked_at, description, owner_verified_at'
/** The same columns from `s`, for queries that join servers to a list of ids. */
export const S_COLUMNS = COLUMNS.split(', ').map((c) => `s.${c}`).join(', ')

// --- filters --------------------------------------------------------------------------------

/** What the directory can be narrowed to, besides a grade. Each is one bit in the snapshot. */
export const FILTERS = {
  /** Works without signing in. */
  open: { bit: 1, sql: 's.auth_required = 0' },
  /** Speaks the current spec revision. */
  current: { bit: 2, sql: `s.spec_version = '${MODERN_VERSION}'` },
  /** Every tool declares readOnlyHint (see toolWrites in stats.ts). */
  readonly: { bit: 4, sql: 's.tool_writes = 0' },
  /** The owner proved control of the domain. */
  verified: { bit: 8, sql: 's.owner_verified_at IS NOT NULL' },
} as const
export type Filter = keyof typeof FILTERS
const FILTER_NAMES = Object.keys(FILTERS) as Filter[]

export interface Narrowing {
  grade?: string
  filters?: Filter[]
}

/** The filters switched on in a query string (`open=1&current=1`), always in the same order. */
export const filtersFrom = (get: (name: string) => string | undefined): Filter[] => FILTER_NAMES.filter((f) => get(f) === '1')

/** The same narrowing as SQL on `s`. Built only from the constants above and a checked grade letter. */
export function narrowSql({ grade, filters = [] }: Narrowing): string {
  const letter = grade && /^[ABCDF]$/.test(grade) ? [`s.grade = '${grade}'`] : []
  return [...letter, ...filters.map((f) => FILTERS[f].sql)].map((c) => ` AND ${c}`).join('')
}

// --- the snapshot ---------------------------------------------------------------------------

// One settings row holds the whole directory, and D1 rows stop at 2 MB, so entries are packed at a
// fixed width instead of as JSON strings: 17 characters a server, 21 with its place by recency.
// 50,000 servers take about 1 MB, and filtering them compares characters without splitting anything.
const ID_CHARS = 12
const ROW_CHARS = 17 // id, grade letter, filter bits (one hex digit), day checked (three base-36 digits)
const RANK_CHARS = 4
const DAY_MS = 86_400_000
const KEY = 'directory_snapshot_2'

/** Listed servers in grade order, packed (see above), plus the positions of those rows by recency. */
export interface Snapshot {
  at: string
  rows: string
  recent: string
  /** Filters worth offering: at least one server matches, and its data is complete. */
  filters: Filter[]
}

const pack = (n: number, width: number) => n.toString(36).padStart(width, '0')
const bitsAt = (rows: string, i: number) => Number.parseInt(rows[i * ROW_CHARS + ID_CHARS + 1]!, 16)
const idAt = (rows: string, i: number) => rows.slice(i * ROW_CHARS, i * ROW_CHARS + ID_CHARS)

async function buildSnapshot(db: D1Database, excludeUrl: string): Promise<Snapshot> {
  const bits = FILTER_NAMES.map((f) => `(CASE WHEN ${FILTERS[f].sql} THEN ${FILTERS[f].bit} ELSE 0 END)`).join(' + ')
  const { results } = await db
    .prepare(`SELECT s.id, s.grade, s.checked_at, ${bits} AS bits FROM servers s WHERE s.listed = 1 AND s.blocked = 0 AND s.url != ?1
              ORDER BY s.grade ASC, s.partial ASC, s.score DESC, s.name ASC`)
    .bind(excludeUrl)
    .all<{ id: string; grade: string; checked_at: string; bits: number }>()
  // Older servers' tools are still being read for "read-only" (see backfillToolWrites in search.ts):
  // until that pass is done, the filter would leave out servers that belong in it.
  const writesKnown = (await db.prepare(`SELECT value FROM settings WHERE key = 'tool_writes_position'`).first<string>('value')) === 'done'
  return {
    at: new Date().toISOString(),
    rows: results.map((r) => `${r.id}${r.grade}${r.bits.toString(16)}${pack(Math.floor(Date.parse(r.checked_at) / DAY_MS), 3)}`).join(''),
    recent: results.map((_, i) => i).sort((a, b) => results[b]!.checked_at.localeCompare(results[a]!.checked_at)).map((i) => pack(i, RANK_CHARS)).join(''),
    filters: FILTER_NAMES.filter((f) => (f !== 'readonly' || writesKnown) && results.some((r) => r.bits & FILTERS[f].bit)),
  }
}

/** The stored snapshot, built on the spot only if there isn't one yet. */
export async function loadSnapshot(db: D1Database, excludeUrl: string): Promise<Snapshot> {
  await ensureSchema(db)
  const row = await db.prepare(`SELECT value FROM settings WHERE key = '${KEY}'`).first<string>('value')
  return row ? (JSON.parse(row) as Snapshot) : refreshSnapshot(db, excludeUrl)
}

export async function refreshSnapshot(db: D1Database, excludeUrl: string): Promise<Snapshot> {
  const snap = await buildSnapshot(db, excludeUrl)
  await db.batch([
    db.prepare(`INSERT INTO settings (key, value) VALUES ('${KEY}', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1`).bind(JSON.stringify(snap)),
    // The first format, replaced by this one.
    db.prepare(`DELETE FROM settings WHERE key = 'directory_snapshot'`),
  ])
  return snap
}

/** Rebuild the snapshot if it's over two hours old (from the cron run). */
export async function refreshSnapshotIfDue(db: D1Database, excludeUrl: string): Promise<boolean> {
  const at = await db.prepare(`SELECT json_extract(value, '$.at') AS at FROM settings WHERE key = '${KEY}'`).first<string>('at')
  if (at && Date.now() - Date.parse(at) < SNAPSHOT_EVERY_MS) return false
  await refreshSnapshot(db, excludeUrl)
  return true
}

/**
 * One page of the directory from the snapshot. `pinnedUrl` (MCP Check's own server) is always first
 * on page 1 when it matches the filters. Rows come from the live table, so grades are current; servers
 * unlisted since the snapshot simply drop out.
 */
export async function directoryPage(db: D1Database, q: { sort: 'grade' | 'recent'; page: number; pageSize: number; pinnedUrl: string } & Narrowing): Promise<{ servers: DirectoryEntry[]; total: number; filters: Filter[] }> {
  const snap = await loadSnapshot(db, q.pinnedUrl)
  const want = (q.filters ?? []).reduce((bits, f) => bits | FILTERS[f].bit, 0)
  const count = snap.rows.length / ROW_CHARS
  const start = (q.page - 1) * q.pageSize
  const ids: string[] = []
  let matched = 0
  for (let k = 0; k < count; k++) {
    const i = q.sort === 'recent' ? Number.parseInt(snap.recent.slice(k * RANK_CHARS, (k + 1) * RANK_CHARS), 36) : k
    if (q.grade && snap.rows[i * ROW_CHARS + ID_CHARS] !== q.grade) continue
    if (want && (bitsAt(snap.rows, i) & want) !== want) continue
    if (matched >= start && ids.length < q.pageSize) ids.push(idAt(snap.rows, i))
    matched++
    // Nothing narrows the list: the rest is only a number.
    if (!q.grade && !want && ids.length === q.pageSize) {
      matched = count
      break
    }
  }
  const [rows, pinned] = await db.batch([
    // CROSS JOIN keeps the id list as the outer loop, so each row is one primary-key lookup. With
    // "id IN (...)" D1 preferred scanning the whole listed index: every page read every server.
    db.prepare(`SELECT ${S_COLUMNS} FROM json_each(?1) AS j CROSS JOIN servers AS s ON s.id = j.value WHERE s.listed = 1 AND s.blocked = 0`).bind(JSON.stringify(ids)),
    db.prepare(`SELECT ${S_COLUMNS} FROM servers s WHERE s.url = ?1 AND s.listed = 1 AND s.blocked = 0${narrowSql(q)}`).bind(q.pinnedUrl),
  ])
  const byId = new Map(((rows?.results ?? []) as DirectoryEntry[]).map((r) => [r.id, r]))
  const top = (pinned?.results ?? []) as DirectoryEntry[]
  const servers = [...(q.page === 1 ? top : []), ...ids.map((id) => byId.get(id)).filter((r): r is DirectoryEntry => !!r)]
  return { servers, total: matched + top.length, filters: snap.filters }
}

/** The filters worth offering, for searches (which don't read the snapshot's rows). */
export async function offeredFilters(db: D1Database): Promise<Filter[]> {
  const value = await db.prepare(`SELECT json_extract(value, '$.filters') AS filters FROM settings WHERE key = '${KEY}'`).first<string>('filters')
  return value ? (JSON.parse(value) as Filter[]) : []
}

/** Every listed server for the sitemap, from the snapshot. */
export async function sitemapEntries(db: D1Database, pinnedUrl: string): Promise<{ id: string; date: string }[]> {
  const { rows } = await loadSnapshot(db, pinnedUrl)
  return Array.from({ length: rows.length / ROW_CHARS }, (_, i) => ({
    id: idAt(rows, i),
    date: new Date(Number.parseInt(rows.slice((i + 1) * ROW_CHARS - 3, (i + 1) * ROW_CHARS), 36) * DAY_MS).toISOString().slice(0, 10),
  }))
}
