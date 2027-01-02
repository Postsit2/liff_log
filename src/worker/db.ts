import type { AttendanceRecord, DaySummary, PunchKind } from '../shared/types'

/** Thailand has no daylight saving time, so a fixed offset is safe. */
const BANGKOK_OFFSET = 7 * 60 * 60 * 1000

/** Bangkok calendar day for a timestamp, e.g. "2026-12-28". */
export function isRetryableD1Error(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /network connection lost|fetch failed|timed out|timeout/i.test(message)
}

export async function retryD1<T>(fn: () => Promise<T>, attempts = 5): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      if (!isRetryableD1Error(error) || attempt === attempts - 1) throw error
      await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** attempt))
    }
  }
  throw lastError
}

export const dayKeyOf = (at: number): string =>
  new Date(at + BANGKOK_OFFSET).toISOString().slice(0, 10)

/** Bangkok month key for a timestamp, e.g. "2026-12". */
export const monthKeyOf = (at: number): string => dayKeyOf(at).slice(0, 7)

export const isDayKey = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))

export const isMonthKey = (value: string): boolean =>
  /^\d{4}-(0[1-9]|1[0-2])$/.test(value)

/** Last day of a month key, e.g. "2026-02" → "2026-02-28". */
export function lastDayOfMonth(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number)
  const day = new Date(Date.UTC(year!, monthNumber!, 0)).getUTCDate()
  return `${month}-${String(day).padStart(2, '0')}`
}

export const SCHEMA_VERSION = '2026-12-31'

const schema = [
  `CREATE TABLE IF NOT EXISTS attendance (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    kind TEXT NOT NULL,
    at INTEGER NOT NULL,
    day TEXT NOT NULL,
    note TEXT,
    photo_key TEXT,
    lat REAL,
    lon REAL,
    branch_id TEXT,
    device_id TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS attendance_owner_at ON attendance(owner_sub, at DESC)`,
  `CREATE INDEX IF NOT EXISTS attendance_day ON attendance(day, at)`,
  `CREATE TABLE IF NOT EXISTS employees (
    owner_sub TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    nickname TEXT,
    picture TEXT,
    shift TEXT,
    is_new INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS leaves (
    owner_sub TEXT NOT NULL,
    day TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (owner_sub, day)
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY,
    actor_sub TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT,
    at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log(at DESC)`,
  `CREATE TABLE IF NOT EXISTS error_log (
    id TEXT PRIMARY KEY,
    event TEXT NOT NULL,
    path TEXT,
    method TEXT,
    user_id TEXT,
    error_message TEXT,
    error_stack TEXT,
    at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS error_log_at ON error_log(at DESC)`,
  `CREATE TABLE IF NOT EXISTS holidays (
    day TEXT PRIMARY KEY,
    note TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS leave_requests (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    day TEXT NOT NULL,
    reason TEXT,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    decided_by TEXT,
    decided_at INTEGER,
    decision_note TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS leave_requests_status ON leave_requests(status, created_at)`,
  `CREATE TABLE IF NOT EXISTS correction_requests (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    record_id TEXT,
    day TEXT NOT NULL,
    kind TEXT NOT NULL,
    at INTEGER NOT NULL,
    note TEXT,
    reason TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    decided_by TEXT,
    decided_at INTEGER,
    decision_note TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS correction_requests_status ON correction_requests(status, created_at)`,
  `CREATE INDEX IF NOT EXISTS correction_requests_owner ON correction_requests(owner_sub, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS qr_codes (
    token TEXT PRIMARY KEY,
    created_by TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS qr_codes_expires ON qr_codes(expires_at)`,
  `CREATE TABLE IF NOT EXISTS qr_announcement_acks (
    owner_sub TEXT NOT NULL,
    announcement_id TEXT NOT NULL,
    day TEXT NOT NULL,
    acked_at INTEGER NOT NULL,
    PRIMARY KEY (owner_sub, announcement_id, day)
  )`,
  `CREATE TABLE IF NOT EXISTS branches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    radius INTEGER NOT NULL DEFAULT 100,
    kiosk INTEGER NOT NULL DEFAULT 0,
    refresh_seconds INTEGER NOT NULL DEFAULT 2,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS roster (
    date TEXT NOT NULL,
    owner_sub TEXT NOT NULL,
    shift TEXT NOT NULL,
    PRIMARY KEY (date, owner_sub)
  )`,
  `CREATE TABLE IF NOT EXISTS shift_swaps (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    requester_sub TEXT NOT NULL,
    target_sub TEXT NOT NULL,
    reason TEXT,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    decided_by TEXT,
    decided_at INTEGER,
    decision_note TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS shift_swaps_status ON shift_swaps(status, created_at)`,
  `CREATE TABLE IF NOT EXISTS backups (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    window_start INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    user_sub TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    is_manager INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS schema_versions (
    version TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS backups_created ON backups(created_at DESC)`,
]

const ready = new WeakMap<D1Database, Promise<void>>()
export function ensureSchema(db: D1Database): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = retryD1(async () => {
      await db.batch(schema.map((sql) => db.prepare(sql)))
      const alters = [
        'ALTER TABLE employees ADD COLUMN shift TEXT',
        'ALTER TABLE employees ADD COLUMN nickname TEXT',
        'ALTER TABLE employees ADD COLUMN is_new INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE leave_requests ADD COLUMN decision_note TEXT',
        'ALTER TABLE attendance ADD COLUMN photo_key TEXT',
        'ALTER TABLE attendance ADD COLUMN branch_id TEXT',
        'ALTER TABLE attendance ADD COLUMN device_id TEXT',
        'ALTER TABLE attendance ADD COLUMN lat REAL',
        'ALTER TABLE attendance ADD COLUMN lon REAL',
        'ALTER TABLE branches ADD COLUMN kiosk INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE branches ADD COLUMN refresh_seconds INTEGER NOT NULL DEFAULT 2',
      ]
      for (const sql of alters) {
        try {
          await db.prepare(sql).run()
        } catch {
          // Column already exists; ignore.
        }
      }
      await db
        .prepare('INSERT OR IGNORE INTO schema_versions (version, applied_at) VALUES (?, ?)')
        .bind(SCHEMA_VERSION, Date.now())
        .run()
    }).catch((error) => {
      ready.delete(db)
      throw error
    })
    ready.set(db, pending)
  }
  return pending
}

export async function checkRateLimit(
  db: D1Database,
  key: string,
  limit: number,
): Promise<boolean> {
  const minuteBucket = Math.floor(Date.now() / 60_000)
  const fullKey = `${key}:${minuteBucket}`
  const existing = await db
    .prepare('SELECT count FROM rate_limits WHERE key = ?')
    .bind(fullKey)
    .first<{ count: number }>()
  const current = (existing?.count ?? 0) + 1
  if (current > limit) return false
  await db
    .prepare(
      'INSERT INTO rate_limits (key, count, window_start) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = excluded.count',
    )
    .bind(fullKey, current, minuteBucket * 60_000)
    .run()
  return true
}

export async function getSchemaVersion(db: D1Database): Promise<string | null> {
  try {
    const row = await db
      .prepare('SELECT version FROM schema_versions ORDER BY applied_at DESC LIMIT 1')
      .first<{ version: string }>()
    return row?.version ?? null
  } catch {
    return null
  }
}

export type AttendanceRow = {
  id: string
  kind: string
  at: number
  day: string
  note: string | null
  photo_key: string | null
}

export type EmployeeRow = {
  owner_sub: string
  name: string
  nickname: string | null
  picture: string | null
  shift: string | null
  is_new: number
}

export const mapRecord = (row: AttendanceRow): AttendanceRecord => ({
  id: row.id,
  kind: row.kind === 'out' ? 'out' : 'in',
  at: row.at,
  day: row.day,
  ...(row.note ? { note: row.note } : {}),
  ...(row.photo_key ? { photoKey: row.photo_key } : {}),
})

export function summarizeDay(
  day: string,
  rows: AttendanceRow[],
): DaySummary {
  const sorted = [...rows].sort((a, b) => a.at - b.at)
  let open: number | null = null
  let inAt: number | null = null
  let outAt: number | null = null
  let totalMs = 0
  const seen = new Set<string>()

  for (const row of sorted) {
    const kind: PunchKind = row.kind === 'out' ? 'out' : 'in'
    const dedupeKey = `${kind}:${row.at}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    if (kind === 'in') {
      // A repeated "in" while a session is open is ignored so it cannot
      // extend or duplicate the worked time.
      if (open === null) {
        open = row.at
        if (inAt === null) inAt = row.at
      }
    } else if (open !== null && row.at > open) {
      totalMs += row.at - open
      outAt = row.at
      open = null
    }
  }

  return {
    day,
    inAt,
    outAt,
    minutes: Math.round(totalMs / 60_000),
    otMinutes: 0,
    openSince: open,
    records: sorted.map(mapRecord),
  }
}

export const emptyDay = (day: string): DaySummary => ({
  day,
  inAt: null,
  outAt: null,
  minutes: 0,
  otMinutes: 0,
  openSince: null,
  records: [],
})

/** Group rows by day. Newest day first. */
export function summarizeDays(rows: AttendanceRow[]): DaySummary[] {
  const groups = new Map<string, AttendanceRow[]>()
  for (const row of rows) {
    const list = groups.get(row.day)
    if (list) list.push(row)
    else groups.set(row.day, [row])
  }
  return [...groups.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([day, list]) => summarizeDay(day, list))
}

export async function getSetting(
  db: D1Database,
  key: string,
): Promise<string | null> {
  const row = await db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .bind(key)
    .first<{ value: string }>()
  return row?.value ?? null
}

export async function setSetting(
  db: D1Database,
  key: string,
  value: string,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(key, value, Date.now())
    .run()
}

export type AuditEntry = {
  id: string
  actor: string
  action: string
  detail: string | null
  at: number
}

export async function insertAudit(
  db: D1Database,
  actor: string,
  action: string,
  detail?: string | null,
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO audit_log (id, actor_sub, action, detail, at) VALUES (?, ?, ?, ?, ?)',
    )
    .bind(crypto.randomUUID(), actor, action, detail ?? null, Date.now())
    .run()
}

export async function recordError(
  db: D1Database | undefined,
  entry: {
    event: string
    path?: string | null
    method?: string | null
    userId?: string | null
    error: unknown
  },
): Promise<void> {
  if (!db) return
  let message: string
  let stack: string | null = null
  if (entry.error instanceof Error) {
    message = entry.error.message
    stack = entry.error.stack ?? null
  } else {
    message = String(entry.error)
  }
  try {
    await ensureSchema(db)
    await db
      .prepare(
        'INSERT INTO error_log (id, event, path, method, user_id, error_message, error_stack, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        crypto.randomUUID(),
        entry.event,
        entry.path ?? null,
        entry.method ?? null,
        entry.userId ?? null,
        message,
        stack,
        Date.now(),
      )
      .run()
  } catch {
    // Best-effort; never mask the original error.
  }
}

export async function getRecentAudit(
  db: D1Database,
  limit = 50,
): Promise<AuditEntry[]> {
  const result = await db
    .prepare(
      'SELECT a.id, COALESCE(e.name, a.actor_sub) AS actor, a.action, a.detail, a.at FROM audit_log a LEFT JOIN employees e ON e.owner_sub = a.actor_sub ORDER BY a.at DESC LIMIT ?',
    )
    .bind(limit)
    .all<{ id: string; actor: string; action: string; detail: string | null; at: number }>()
  return result.results.map((row) => ({
    id: row.id,
    actor: row.actor,
    action: row.action,
    detail: row.detail,
    at: row.at,
  }))
}

/** Remember the LINE display name so the team page can show it. */
export async function upsertEmployee(
  db: D1Database,
  id: string,
  name: string,
  picture?: string,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO employees (owner_sub, name, picture, shift, is_new, updated_at) VALUES (?, ?, ?, NULL, 1, ?)
       ON CONFLICT(owner_sub) DO UPDATE SET name = excluded.name, picture = excluded.picture, updated_at = excluded.updated_at`,
    )
    .bind(id, name, picture ?? null, Date.now())
    .run()
}

export async function setEmployeeNickname(
  db: D1Database,
  id: string,
  nickname: string,
): Promise<void> {
  await db
    .prepare('UPDATE employees SET nickname = ?, updated_at = ? WHERE owner_sub = ?')
    .bind(nickname, Date.now(), id)
    .run()
}

export async function countNewEmployees(db: D1Database): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS c FROM employees WHERE is_new = 1')
    .first<{ c: number }>()
  return row?.c ?? 0
}

export async function acknowledgeNewEmployees(db: D1Database): Promise<void> {
  await db.prepare('UPDATE employees SET is_new = 0').run()
}

export async function setEmployeeShift(
  db: D1Database,
  id: string,
  shift: string,
): Promise<void> {
  await db
    .prepare('UPDATE employees SET shift = ?, updated_at = ? WHERE owner_sub = ?')
    .bind(shift, Date.now(), id)
    .run()
}

export async function setEmployeeName(
  db: D1Database,
  id: string,
  name: string,
): Promise<void> {
  await db
    .prepare('UPDATE employees SET name = ?, updated_at = ? WHERE owner_sub = ?')
    .bind(name, Date.now(), id)
    .run()
}

export async function deleteEmployee(
  db: D1Database,
  id: string,
): Promise<void> {
  await db.prepare('DELETE FROM attendance WHERE owner_sub = ?').bind(id).run()
  await db.prepare('DELETE FROM leaves WHERE owner_sub = ?').bind(id).run()
  await db.prepare('DELETE FROM leave_requests WHERE owner_sub = ?').bind(id).run()
  await db.prepare('DELETE FROM employees WHERE owner_sub = ?').bind(id).run()
}

/* -------------------------------------------------------------------------- */
/*                    Local preview sample team (dev only)                    */
/* -------------------------------------------------------------------------- */

const DEMO_TEAM = [
  { id: 'demo-somchai', name: 'สมชาย ใจดี', offset: 0 },
  { id: 'demo-nattaporn', name: 'ณัฐพร ศรีสุข', offset: 12 },
  { id: 'demo-kittipong', name: 'กิตติพงษ์ วงศ์ทอง', offset: 27 },
  { id: 'demo-aree', name: 'อารีย์ มั่นคง', offset: 41 },
]

/**
 * Adds a few sample employees with recent shifts so the team page can be
 * tried locally. Runs only in local preview and only while the table is empty.
 */
export async function seedPreviewTeam(
  db: D1Database,
  now: number,
): Promise<void> {
  const existing = await db
    .prepare("SELECT COUNT(*) AS total FROM employees WHERE owner_sub != 'local-preview'")
    .first<{ total: number }>()
  if ((existing?.total ?? 0) > 0) return

  const minute = 60_000
  const statements = DEMO_TEAM.map((member) =>
    db
      .prepare(
        'INSERT OR REPLACE INTO employees (owner_sub, name, picture, updated_at) VALUES (?, ?, NULL, ?)',
      )
      .bind(member.id, member.name, now),
  )

  const today = dayKeyOf(now)
  const start = Date.parse(`${today}T00:00:00+07:00`)
  for (let back = 9; back >= 0; back -= 1) {
    const dayStart = start - back * 24 * 60 * minute
    const dayKey = dayKeyOf(dayStart + 12 * 60 * minute)
    const weekday = new Date(dayStart + 12 * 60 * minute).getUTCDay()

    DEMO_TEAM.forEach((member, index) => {
      // One absence per member keeps the report realistic.
      if ((back + index) % 7 === 3) return
      const dayLog = (offsetMinutes: number) => dayStart + offsetMinutes * minute
      statements.push(
        db
          .prepare(
            'INSERT INTO attendance (id, owner_sub, kind, at, day, note, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)',
          )
          .bind(
            crypto.randomUUID(),
            member.id,
            'in',
            dayLog(8 * 60 + 55 + member.offset),
            dayKey,
            dayLog(8 * 60 + 55 + member.offset),
          ),
      )
      // The last demo member is still working today.
      if (back === 0 && index === DEMO_TEAM.length - 1) return
      statements.push(
        db
          .prepare(
            'INSERT INTO attendance (id, owner_sub, kind, at, day, note, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)',
          )
          .bind(
            crypto.randomUUID(),
            member.id,
            'out',
            dayLog(17 * 60 + 35 + member.offset),
            dayKey,
            dayLog(17 * 60 + 35 + member.offset),
          ),
      )
    })
  }

  // One sample leave today so the team page shows every status.
  statements.push(
    db
      .prepare(
        'INSERT OR REPLACE INTO leaves (owner_sub, day, created_at) VALUES (?, ?, ?)',
      )
      .bind('demo-aree', today, now),
  )

  await db.batch(statements)
}
