import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type {
  AttendanceStatus,
  AttendanceUser,
  DaySummary,
  IdentityMode,
  PunchKind,
  QrMode,
  ShiftKey,
  TeamMember,
  TeamReport,
} from '../shared/types'
import { channelIds, currentUser, identityMode, managerIds, type Env } from './auth'
import { buildPushPayload } from '@block65/webcrypto-web-push'
import {
  dayKeyOf,
  emptyDay,
  ensureSchema,
  retryD1,
  getRecentAudit,
  getSetting,
  insertAudit,
  recordError,
  isDayKey,
  isMonthKey,
  lastDayOfMonth,
  monthKeyOf,
  seedPreviewTeam,
  setEmployeeShift,
  setEmployeeNickname,
  setEmployeeName,
  deleteEmployee,
  countNewEmployees,
  acknowledgeNewEmployees,
  setSetting,
  summarizeDay,
  summarizeDays,
  upsertEmployee,
  getSchemaVersion,
  checkRateLimit,
  type AttendanceRow,
  type EmployeeRow,
} from './db'
import { isWanPhra } from './thaiLunar'
import { APP_VERSION } from '../shared/version'

type AppContext = {
  Bindings: Env
  Variables: { user: AttendanceUser; db: D1Database }
}
type Authenticate = (request: Request, env: Env) => Promise<AttendanceUser | null>

const HISTORY_LIMIT = 200
const NOTE_LIMIT = 200
const WORK_START_DEFAULT = '09:00'
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
const WORK_START_KEY = 'work_start'
const QR_MODE_KEY = 'qr_mode'
const QR_DISPLAY_KEY_KEY = 'qr_display_key'
const QR_ANNOUNCEMENTS_KEY = 'qr_announcements'
const QR_ANNOUNCEMENT_KEY = 'qr_announcement'
const QR_ANNOUNCEMENT_MAX = 500
const QR_ANNOUNCEMENT_MAX_ITEMS = 10
const LOCKED_MONTHS_KEY = 'locked_months'
const REVIEWED_MONTHS_KEY = 'reviewed_months'

type ResolvedShift = {
  start: string
  late: number
  forcedOut: string | null
  offOnHoly: boolean
  hasSchedule: boolean
}
type ShiftOverrides = Record<
  string,
  { start?: string; late?: number; forcedOut?: string | null; offOnHoly?: boolean }
>
const FIXED_SHIFTS: Record<string, ResolvedShift> = {
  back: { start: '05:30', late: 10, forcedOut: '12:00', offOnHoly: true, hasSchedule: true },
  cashier_am: { start: '05:30', late: 10, forcedOut: '16:00', offOnHoly: false, hasSchedule: true },
  cashier_pm: { start: '10:00', late: 10, forcedOut: '20:00', offOnHoly: true, hasSchedule: true },
  cleaner: { start: '10:00', late: 10, forcedOut: '16:00', offOnHoly: true, hasSchedule: true },
  manager: { start: '05:00', late: 60, forcedOut: '20:00', offOnHoly: true, hasSchedule: true },
  owner: { start: '', late: 0, forcedOut: null, offOnHoly: false, hasSchedule: false },
}

function resolveShiftConfig(
  shift: string | null,
  workStart: string,
  overrides: ShiftOverrides,
): ResolvedShift {
  const key = shift ?? 'standard'
  if (key === 'standard')
    return {
      start: workStart,
      late: 0,
      forcedOut: null,
      offOnHoly: true,
      hasSchedule: true,
    }
  const base = FIXED_SHIFTS[key] ?? FIXED_SHIFTS.manager!
  const override = overrides[key]
  if (!override) return base
  return {
    ...base,
    start:
      typeof override.start === 'string' && TIME_PATTERN.test(override.start)
        ? override.start
        : base.start,
    late:
      typeof override.late === 'number' && Number.isFinite(override.late)
        ? override.late
        : base.late,
    forcedOut:
      override.forcedOut === null
        ? null
        : typeof override.forcedOut === 'string' && TIME_PATTERN.test(override.forcedOut)
          ? override.forcedOut
          : base.forcedOut,
    offOnHoly:
      typeof override.offOnHoly === 'boolean' ? override.offOnHoly : base.offOnHoly,
  }
}

function cappedDayMinutes(day: DaySummary, cfg: ResolvedShift): number {
  if (!cfg.hasSchedule || !cfg.forcedOut) return day.minutes
  const forcedTs =
    Date.parse(`${day.day}T00:00:00+07:00`) + parseTime(cfg.forcedOut) * 60_000
  let totalMs = 0
  let open: number | null = null
  for (const record of [...day.records].sort((a, b) => a.at - b.at)) {
    if (record.kind === 'in') {
      if (open === null) open = record.at
    } else if (open !== null) {
      const out = Math.min(record.at, forcedTs)
      if (out > open) totalMs += out - open
      open = null
    }
  }
  if (open !== null) {
    const closeAt = Math.min(Date.now(), forcedTs)
    if (closeAt > open) totalMs += closeAt - open
  }
  return Math.round(totalMs / 60_000)
}

function overtimeMinutes(day: DaySummary, cfg: ResolvedShift): number {
  if (!cfg.hasSchedule || !cfg.forcedOut) return 0
  const forcedTs =
    Date.parse(`${day.day}T00:00:00+07:00`) + parseTime(cfg.forcedOut) * 60_000
  let totalMs = 0
  let open: number | null = null
  for (const record of [...day.records].sort((a, b) => a.at - b.at)) {
    if (record.kind === 'in') {
      if (open === null) open = record.at
    } else if (open !== null) {
      const start = Math.max(open, forcedTs)
      if (record.at > start) totalMs += record.at - start
      open = null
    }
  }
  return Math.round(totalMs / 60_000)
}

function parseLockedMonths(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const months = parsed.filter(
      (item): item is string => typeof item === 'string' && isMonthKey(item),
    )
    return [...new Set(months)].sort()
  } catch {
    return []
  }
}

async function readLockedMonths(db: D1Database): Promise<string[]> {
  return parseLockedMonths(await getSetting(db, LOCKED_MONTHS_KEY))
}

function parseReviewedMonths(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.filter((item): item is string => typeof item === 'string' && isMonthKey(item)))].sort()
  } catch {
    return []
  }
}

async function readReviewedMonths(db: D1Database): Promise<string[]> {
  return parseReviewedMonths(await getSetting(db, REVIEWED_MONTHS_KEY))
}

async function monthIsLocked(db: D1Database, month: string): Promise<boolean> {
  return (await readLockedMonths(db)).includes(month)
}

type Announcement = { id: string; text: string; requireAck: boolean; updatedAt: number; expiresAt: number | null }

/** Reads the announcement list; falls back to the old single-text setting. */
function parseAnnouncements(raw: string | null, legacy: string | null): Announcement[] {
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed.flatMap((item) => {
          if (!item || typeof item !== 'object') return []
          const record = item as Record<string, unknown>
          if (typeof record.id !== 'string' || typeof record.text !== 'string') return []
          const text = record.text.trim()
          if (!text) return []
          const expiresAt =
            typeof record.expiresAt === 'number' && Number.isFinite(record.expiresAt)
              ? record.expiresAt
              : null
          // Hide announcements that have already expired.
          if (expiresAt !== null && expiresAt <= Date.now()) return []
          return [
            {
              id: record.id,
              text,
              requireAck: record.requireAck === true,
              updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : 0,
              expiresAt,
            },
          ]
        })
      }
    } catch {
      // Fall through to the legacy setting.
    }
  }
  const text = legacy?.trim()
  return text ? [{ id: 'legacy', text, requireAck: false, updatedAt: 0, expiresAt: null }] : []
}

async function readAnnouncements(db: D1Database): Promise<Announcement[]> {
  const [raw, legacy] = await Promise.all([
    getSetting(db, QR_ANNOUNCEMENTS_KEY),
    getSetting(db, QR_ANNOUNCEMENT_KEY),
  ])
  return parseAnnouncements(raw, legacy)
}

async function ackedAnnouncementIds(db: D1Database, userId: string): Promise<Set<string>> {
  const result = await db
    .prepare('SELECT announcement_id FROM qr_announcement_acks WHERE owner_sub = ? AND day = ?')
    .bind(userId, dayKeyOf(Date.now()))
    .all<{ announcement_id: string }>()
  return new Set(result.results.map((row) => row.announcement_id))
}
const QR_TOKEN_TTL_MS = 60_000
const AUTO_QR_FREE_BEFORE_MINUTES = 6 * 60
const BANGKOK_OFFSET = 7 * 60 * 60 * 1000

type QrSettings = { enabled: boolean; mode: QrMode; officeReady: boolean }

function readQrMode(raw: string | null): QrMode {
  return raw === 'on' || raw === 'auto' ? raw : 'off'
}

/** Decides whether a check-in at `at` needs a QR scan from a manager. */
function qrRequiredFor(qr: QrSettings, kind: PunchKind, at: number): boolean {
  if (kind !== 'in') return false
  if (qr.mode === 'off') return false
  if (qr.mode === 'on') return true
  // Auto mode: before 06:00 no scan is needed, but only when the office
  // geofence is configured so the location is still checked.
  if (bangkokMinutes(at) < AUTO_QR_FREE_BEFORE_MINUTES && qr.officeReady) return false
  return true
}

async function readQrSettings(db: D1Database): Promise<QrSettings> {
  const [modeRaw, officeLat, officeLon, officeRadius] = await Promise.all([
    getSetting(db, QR_MODE_KEY),
    getSetting(db, 'office_lat'),
    getSetting(db, 'office_lon'),
    getSetting(db, 'office_radius'),
  ])
  return {
    enabled: readQrMode(modeRaw) !== 'off',
    mode: readQrMode(modeRaw),
    officeReady: Boolean(officeLat && officeLon && officeRadius),
  }
}

type TeamRow = AttendanceRow & { owner_sub: string }

/** Minutes since midnight in Bangkok for a timestamp. */
function bangkokMinutes(at: number): number {
  const shifted = new Date(at + BANGKOK_OFFSET)
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes()
}

function haversine(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000
  const toRad = (v: number) => (v * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

function parseTime(value: string): number {
  const [hours, minutes] = value.split(':').map(Number)
  return hours! * 60 + minutes!
}

/** 0 = Sunday. Lunch time avoids any day-boundary rounding. */
function weekdayOf(day: string): number {
  return new Date(`${day}T12:00:00+07:00`).getUTCDay()
}

function readKind(body: unknown): {
  kind: PunchKind
  note: string | null
  lat: number | null
  lon: number | null
  noCamera: boolean
  qrToken: string | null
  deviceId: string | null
} | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const record = body as Record<string, unknown>
  if (
    Object.keys(record).some(
      (key) =>
        key !== 'kind' &&
        key !== 'note' &&
        key !== 'lat' &&
        key !== 'lon' &&
        key !== 'noCamera' &&
        key !== 'qrToken' &&
        key !== 'deviceId',
    )
  ) {
    return null
  }
  if (record.kind !== 'in' && record.kind !== 'out') return null
  if (record.note !== undefined) {
    if (typeof record.note !== 'string' || record.note.trim().length > NOTE_LIMIT) {
      return null
    }
  }
  const note =
    typeof record.note === 'string' && record.note.trim()
      ? record.note.trim()
      : null
  let lat: number | null = null
  let lon: number | null = null
  if (record.lat !== undefined) {
    if (typeof record.lat !== 'number' || !Number.isFinite(record.lat)) return null
    lat = record.lat
  }
  if (record.lon !== undefined) {
    if (typeof record.lon !== 'number' || !Number.isFinite(record.lon)) return null
    lon = record.lon
  }
  const noCamera = record.noCamera === true
  let qrToken: string | null = null
  let deviceId: string | null = null
  if (record.deviceId !== undefined) {
    if (typeof record.deviceId !== 'string' || record.deviceId.length > 128) return null
    deviceId = record.deviceId.trim() || null
  }
  if (record.qrToken !== undefined) {
    if (typeof record.qrToken !== 'string' || record.qrToken.length > 200) return null
    qrToken = record.qrToken.trim() || null
  }
  return { kind: record.kind, note, lat, lon, noCamera, qrToken, deviceId }
}

async function issueQrToken(
  db: D1Database,
  createdBy: string,
): Promise<{ token: string; expiresAt: number }> {
  const now = Date.now()
  await db
    .prepare('DELETE FROM qr_codes WHERE expires_at < ?')
    .bind(now - 60 * 60 * 1000)
    .run()
  const token =
    crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')
  const expiresAt = now + QR_TOKEN_TTL_MS
  await db
    .prepare('INSERT INTO qr_codes (token, created_by, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .bind(token, createdBy, expiresAt, now)
    .run()
  return { token, expiresAt }
}

const MANAGER_IDS_KEY = 'manager_line_ids'
const VIEWER_IDS_KEY = 'viewer_line_ids'
const DASHBOARD_IDS_KEY = 'dashboard_line_ids'

async function readStoredIds(db: D1Database | null | undefined, key: string): Promise<string[]> {
  if (!db) return []
  try {
    const raw = await getSetting(db, key)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
  } catch {
    return []
  }
}

/** Manager LINE ids stored in D1 settings (full access). */
async function readStoredManagerIds(db?: D1Database | null): Promise<string[]> {
  return readStoredIds(db, MANAGER_IDS_KEY)
}

/** Viewer LINE ids stored in D1 settings (team view only). */
async function readStoredViewerIds(db?: D1Database | null): Promise<string[]> {
  return readStoredIds(db, VIEWER_IDS_KEY)
}

/** Dashboard LINE ids stored in D1 settings (manager page + /dashboard). */
async function readStoredDashboardIds(db?: D1Database | null): Promise<string[]> {
  return readStoredIds(db, DASHBOARD_IDS_KEY)
}

/** Returns the active QR token, or creates a new one when none is valid. */
async function currentOrNewQrToken(
  db: D1Database,
  createdBy: string,
): Promise<{ token: string; expiresAt: number }> {
  const now = Date.now()
  const active = await db
    .prepare(
      'SELECT token, expires_at FROM qr_codes WHERE expires_at > ? ORDER BY created_at DESC LIMIT 1',
    )
    .bind(now)
    .first<{ token: string; expires_at: number }>()
  if (active) return { token: active.token, expiresAt: active.expires_at }
  return issueQrToken(db, createdBy)
}

async function isManagerOrOwner(
  request: Request,
  user: AttendanceUser,
  env: Env,
  db?: D1Database | null,
): Promise<boolean> {
  if (identityMode(request, env) === 'preview') return true
  if (user.id === 'Uc44608914d67ace8f07dd7e678efcfcd') return true
  if (managerIds(env).includes(user.id)) return true
  if (db && (await readStoredManagerIds(db)).includes(user.id)) return true
  if (db && (await readStoredDashboardIds(db)).includes(user.id)) return true
  return false
}

/** True when the user may open the admin /dashboard page. */
async function isDashboardOrOwner(
  request: Request,
  user: AttendanceUser,
  env: Env,
  db?: D1Database | null,
): Promise<boolean> {
  if (identityMode(request, env) === 'preview') return true
  if (user.id === 'Uc44608914d67ace8f07dd7e678efcfcd') return true
  if (managerIds(env).includes(user.id)) return true
  if (db && (await readStoredDashboardIds(db)).includes(user.id)) return true
  return false
}

async function canViewTeam(
  request: Request,
  user: AttendanceUser,
  env: Env,
  db?: D1Database | null,
): Promise<boolean> {
  if (user.id === 'Uc44608914d67ace8f07dd7e678efcfcd') return true
  if (await isManagerOrOwner(request, user, env, db)) return true
  return db ? (await readStoredViewerIds(db)).includes(user.id) : false
}

/** Requires a signed-in user, a database, and the manager role. */
async function guard(
  c: Context<AppContext>,
  authenticate: Authenticate,
  level: 'auth' | 'team' | 'admin' | 'dashboard' = 'auth',
): Promise<Response | null> {
  const user = await authenticate(c.req.raw, c.env)
  if (!user) return c.json({ error: 'ต้องเข้าสู่ระบบด้วย LINE ก่อนใช้งาน' }, 401)
  if (!['GET', 'HEAD'].includes(c.req.method)) {
    const origin = c.req.header('Origin')
    const self = new URL(c.req.url).origin
    if (origin && origin !== self)
      return c.json({ error: 'ปฏิเสธคำขอจากโดเมนอื่น' }, 403)
  }
  if (!c.env.DB) return c.json({ error: 'ระบบยังไม่ได้ตั้งค่าฐานข้อมูล' }, 503)
  await ensureSchema(c.env.DB)
  if (level === 'team' && !(await canViewTeam(c.req.raw, user, c.env, c.env.DB)))
    return c.json({ error: 'หน้านี้สำหรับหัวหน้าทีมเท่านั้น' }, 403)
  if (level === 'admin' && !(await isManagerOrOwner(c.req.raw, user, c.env, c.env.DB)))
    return c.json({ error: 'หน้านี้สำหรับหัวหน้าทีมเท่านั้น' }, 403)
  if (level === 'dashboard' && !(await isDashboardOrOwner(c.req.raw, user, c.env, c.env.DB)))
    return c.json({ error: 'หน้านี้สำหรับผู้ดูแลแดชบอร์ดเท่านั้น' }, 403)
  c.set('user', user)
  c.set('db', c.env.DB)
  return null
}

function statusOf(
  member: { day: { records: unknown[]; inAt: number | null } },
  options: {
    onLeave: boolean
    weekday: number
    compareToToday: number
    startMinutes: number
    lateMinutes: number
    isHoliday: boolean
    offOnHoly: boolean
    hasSchedule: boolean
  },
): AttendanceStatus {
  if (member.day.records.length > 0 && member.day.inAt) {
    if (!options.hasSchedule) return 'on-time'
    return bangkokMinutes(member.day.inAt) > options.startMinutes + options.lateMinutes
      ? 'late'
      : 'on-time'
  }
  if (options.onLeave) return 'leave'
  if (options.hasSchedule && options.offOnHoly && options.isHoliday) return 'off'
  if (!options.hasSchedule) {
    if (options.compareToToday >= 0) return 'pending'
    return 'pending'
  }
  if (options.compareToToday >= 0) return 'pending'
  return 'absent'
}

/** Tests inject identities; production always verifies the LINE id token. */
const buildTeamReport = async (
  db: D1Database,
  env: Env,
  date: string,
  month: string,
  mode: IdentityMode = 'line',
): Promise<TeamReport> => {
  const monthStartMs = Date.parse(`${month}-01T00:00:00+07:00`)
  const monthEndMs = Date.parse(`${lastDayOfMonth(month)}T23:59:59+07:00`)
  const [employees, monthRows, leaveRows, holidayRows, auditRows, savedStart, officeLat, officeLon, officeRadius, savedShifts, savedQrMode, savedQrAnnouncements, savedLegacyAnnouncement, savedLockedMonths, savedQrBranchId, savedReviewedMonths] =
    await Promise.all([
      db
        .prepare('SELECT owner_sub, name, picture, shift FROM employees ORDER BY name')
        .all<EmployeeRow>(),
      db
        .prepare(
                       'SELECT owner_sub, id, kind, at, day, note, photo_key FROM attendance WHERE day >= ? AND day <= ? ORDER BY at',
        )
        .bind(`${month}-01`, lastDayOfMonth(month))
        .all<TeamRow>(),
      db
        .prepare('SELECT owner_sub, day FROM leaves WHERE day >= ? AND day <= ?')
        .bind(`${month}-01`, lastDayOfMonth(month))
        .all<{ owner_sub: string; day: string }>(),
      db
        .prepare('SELECT day FROM holidays WHERE day >= ? AND day <= ?')
        .bind(`${month}-01`, lastDayOfMonth(month))
        .all<{ day: string }>(),
      db
        .prepare(
          "SELECT actor_sub, action, detail, at FROM audit_log WHERE action IN ('record_deleted','duplicate_punch','suspicious_travel','shared_device') AND at >= ? AND at <= ?",
        )
        .bind(monthStartMs, monthEndMs)
        .all<{ actor_sub: string; action: string; detail: string | null; at: number }>(),
      getSetting(db, WORK_START_KEY),
      getSetting(db, 'office_lat'),
      getSetting(db, 'office_lon'),
      getSetting(db, 'office_radius'),
      getSetting(db, 'shift_configs'),
      getSetting(db, QR_MODE_KEY),
      getSetting(db, QR_ANNOUNCEMENTS_KEY),
      getSetting(db, QR_ANNOUNCEMENT_KEY),
      getSetting(db, LOCKED_MONTHS_KEY),
      getSetting(db, 'qr_branch_id'),
      getSetting(db, REVIEWED_MONTHS_KEY),
    ])

  const candidate = savedStart ?? env.WORK_START_TIME ?? WORK_START_DEFAULT
  const workStart = TIME_PATTERN.test(candidate) ? candidate : WORK_START_DEFAULT
  const startMinutes = parseTime(workStart)
  let shiftOverrides: ShiftOverrides = {}
  if (savedShifts) {
    try {
      shiftOverrides = JSON.parse(savedShifts)
    } catch {
      shiftOverrides = {}
    }
  }
  const leaveByUser = new Map<string, Set<string>>()
  for (const row of leaveRows.results) {
    if (!leaveByUser.has(row.owner_sub)) leaveByUser.set(row.owner_sub, new Set())
    leaveByUser.get(row.owner_sub)!.add(row.day)
  }
  const onLeave = new Set(
    [...leaveByUser.entries()]
      .filter(([, days]) => days.has(date))
      .map(([user]) => user),
  )
  const manualHolidays = new Set(holidayRows.results.map((row) => row.day))
  const adjustmentsByUser = new Map<string, number>()
  const anomalyActions = new Set([
    'duplicate_punch',
    'suspicious_travel',
    'shared_device',
  ])
  const anomaliesByUser = new Map<string, { type: string; detail: string | null; at: number }[]>()
  const allAnomalies: { memberId: string; type: string; detail: string | null; at: number }[] = []
  for (const row of auditRows.results) {
    if (row.action === 'record_deleted') {
      const id = (row.detail || '').split(' ')[0]
      if (id) adjustmentsByUser.set(id, (adjustmentsByUser.get(id) ?? 0) + 1)
      continue
    }
    if (!anomalyActions.has(row.action)) continue
    if (dayKeyOf(row.at) !== date) continue
    const list = anomaliesByUser.get(row.actor_sub) ?? []
    const item = { type: row.action, detail: row.detail, at: row.at }
    list.push(item)
    anomaliesByUser.set(row.actor_sub, list)
    allAnomalies.push({ memberId: row.actor_sub, ...item })
  }
  const todayKey = dayKeyOf(Date.now())
  const weekday = weekdayOf(date)
  const compareToToday = date.localeCompare(todayKey)

  const rows = monthRows.results
  const shiftConfig = (shift: string | null) =>
    resolveShiftConfig(shift, workStart, shiftOverrides)
  const capMinutes = cappedDayMinutes
  const otMinutes = overtimeMinutes
  const monthDayKeys: string[] = []
  const lastDayNum = Number(lastDayOfMonth(month).slice(8, 10))
  for (let d = 1; d <= lastDayNum; d++)
    monthDayKeys.push(`${month}-${String(d).padStart(2, '0')}`)

  const members: TeamMember[] = employees.results.map((employee) => {
    const ownRows = rows.filter((row) => row.owner_sub === employee.owner_sub)
    const dayRows = ownRows.filter((row) => row.day === date)
    const summarizedMonthDays = summarizeDays(ownRows)
    const rawDay = dayRows.length > 0 ? summarizeDay(date, dayRows) : emptyDay(date)
    const cfg = shiftConfig(employee.shift)
    const dayMinutes = capMinutes(rawDay, cfg)
    const dayOt = otMinutes(rawDay, cfg)
    const day = { ...rawDay, minutes: dayMinutes, otMinutes: dayOt, openSince: cfg.forcedOut && rawDay.openSince && Date.now() >= Date.parse(`${date}T00:00:00+07:00`) + parseTime(cfg.forcedOut) * 60_000 ? null : rawDay.openSince }
    const monthMinutes = summarizedMonthDays.reduce((sum, entry) => sum + capMinutes(entry, cfg), 0)
    const monthOt = summarizedMonthDays.reduce((sum, entry) => sum + otMinutes(entry, cfg), 0)
    const shiftStartMinutes = cfg.hasSchedule ? parseTime(cfg.start) : startMinutes
    const userLeaveDays = leaveByUser.get(employee.owner_sub) ?? new Set<string>()
    const monthDayStatuses = monthDayKeys.map((dk) => {
      const dkRows = ownRows.filter((r) => r.day === dk)
      const raw = dkRows.length > 0 ? summarizeDay(dk, dkRows) : emptyDay(dk)
      const mins = capMinutes(raw, cfg)
      const wd = weekdayOf(dk)
      const cmp = dk.localeCompare(todayKey)
      const isHol = isWanPhra(dk) || manualHolidays.has(dk)
      const st = statusOf(
        { day: { records: raw.records, inAt: raw.inAt } },
        {
          onLeave: userLeaveDays.has(dk),
          weekday: wd,
          compareToToday: cmp,
          startMinutes: shiftStartMinutes,
          lateMinutes: cfg.late,
          isHoliday: isHol,
          offOnHoly: cfg.offOnHoly,
          hasSchedule: cfg.hasSchedule,
        },
      )
      return { day: dk, status: st, minutes: mins, inAt: raw.inAt, outAt: raw.outAt }
    })
    return {
      id: employee.owner_sub,
      name: employee.name,
      ...(employee.nickname ? { nickname: employee.nickname } : {}),
      ...(employee.picture ? { picture: employee.picture } : {}),
      shift: (employee.shift as TeamMember['shift']) ?? null,
      day,
      month: {
        minutes: monthMinutes,
        otMinutes: monthOt,
        days: summarizedMonthDays.filter((entry) => entry.records.length > 0).length,
      },
      monthDays: monthDayStatuses,
      adjustments: adjustmentsByUser.get(employee.owner_sub) ?? 0,
      anomalies: anomaliesByUser.get(employee.owner_sub) ?? [],
      status: statusOf({ day }, {
        onLeave: onLeave.has(employee.owner_sub),
        weekday,
        compareToToday,
        startMinutes: shiftStartMinutes,
        lateMinutes: cfg.late,
        isHoliday: isWanPhra(date) || manualHolidays.has(date),
        offOnHoly: cfg.offOnHoly,
        hasSchedule: cfg.hasSchedule,
      }),
    }
  })

  const order: Record<AttendanceStatus, number> = {
    late: 0,
    'on-time': 1,
    pending: 2,
    leave: 3,
    off: 4,
    absent: 5,
  }
  members.sort(
    (a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name, 'th'),
  )

  const count = (status: AttendanceStatus) =>
    members.filter((member) => member.status === status).length

  return {
    date,
    month,
    mode,
    workStart,
    qrMode: readQrMode(savedQrMode),
    qrAnnouncements: parseAnnouncements(savedQrAnnouncements, savedLegacyAnnouncement),
    qrBranchId: savedQrBranchId?.trim() || null,
    office: {
      lat: officeLat ? Number(officeLat) : null,
      lon: officeLon ? Number(officeLon) : null,
      radius: officeRadius ? Number(officeRadius) : null,
    },
    lockedMonths: parseLockedMonths(savedLockedMonths),
    reviewedMonths: parseReviewedMonths(savedReviewedMonths),
    members,
    totals: {
      staff: members.length,
      present: members.filter((member) => member.day.records.length > 0).length,
      onTime: count('on-time'),
      late: count('late'),
      absent: count('absent'),
      leave: count('leave'),
      dayMinutes: members.reduce((sum, member) => sum + member.day.minutes, 0),
      monthMinutes: members.reduce((sum, member) => sum + member.month.minutes, 0),
      monthOtMinutes: members.reduce((sum, member) => sum + member.month.otMinutes, 0),
    },
    anomalies: allAnomalies,
  }
}

function buildPayrollCsv(report: TeamReport): string {
  const lines = ['รหัส,ชื่อ,กะ,วันที่มีเวลา,นาทีรวม,ชั่วโมงรวม,นาที OT,ชั่วโมง OT,สาย (วัน)']
  for (const member of report.members) {
    const lateDays = member.monthDays.filter((day) => day.status === 'late').length
    const escape = (value: string) => `"${String(value).replace(/"/g, '""')}"`
    lines.push(
      [
        escape(member.id),
        escape(member.name),
        escape(member.shift ?? '-'),
        member.month.days,
        member.month.minutes,
        (member.month.minutes / 60).toFixed(2),
        member.month.otMinutes,
        (member.month.otMinutes / 60).toFixed(2),
        lateDays,
      ].join(','),
    )
  }
  return lines.join('\n')
}

function buildPayrollJson(report: TeamReport): string {
  return JSON.stringify(
    report.members.map((member) => ({
      employeeId: member.id,
      name: member.name,
      shift: member.shift ?? null,
      days: member.month.days,
      minutes: member.month.minutes,
      hours: Number((member.month.minutes / 60).toFixed(2)),
      otMinutes: member.month.otMinutes,
      otHours: Number((member.month.otMinutes / 60).toFixed(2)),
      lateDays: member.monthDays.filter((day) => day.status === 'late').length,
    })),
    null,
    2,
  )
}

export function createApp(authenticate: Authenticate = currentUser) {
  const app = new Hono<AppContext>()

  app.get('/api/health', async (c) => {
    const db = c.env.DB
    const schemaVersion = db ? await getSchemaVersion(db).catch(() => null) : null
    return c.json({ ok: true, version: APP_VERSION, schemaVersion })
  })

  app.get('/api/health/db', async (c) => {
    if (!c.env.DB) return c.json({ ok: false, error: 'DB not configured' }, 503)
    const start = Date.now()
    try {
      await c.env.DB.prepare('SELECT 1').first()
      return c.json({ ok: true, latencyMs: Date.now() - start })
    } catch (error) {
      return c.json(
        {
          ok: false,
          latencyMs: Date.now() - start,
          error: error instanceof Error ? error.message : String(error),
        },
        503,
      )
    }
  })
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 6 * 1024 * 1024,
      onError: (c) => c.json({ error: 'Request is too large.' }, 413),
    }),
  )

  app.get('/api/session', async (c) => {
    const user = await authenticate(c.req.raw, c.env)
    let manage = false
    let viewTeam = false
    let dashboard = false
    if (user?.id === 'Uc44608914d67ace8f07dd7e678efcfcd') {
      manage = true
      viewTeam = true
      dashboard = true
    }
    if (user && c.env.DB) {
      try {
        await ensureSchema(c.env.DB)
        if (!viewTeam) manage = await isManagerOrOwner(c.req.raw, user, c.env, c.env.DB)
        if (!viewTeam) viewTeam = await canViewTeam(c.req.raw, user, c.env, c.env.DB)
        dashboard = await isDashboardOrOwner(c.req.raw, user, c.env, c.env.DB)
      } catch {
        if (user?.id !== 'Uc44608914d67ace8f07dd7e678efcfcd') {
          manage = false
          viewTeam = false
          dashboard = false
        }
      }
    } else if (user) {
      manage = identityMode(c.req.raw, c.env) === 'preview' || user.id === 'Uc44608914d67ace8f07dd7e678efcfcd'
      viewTeam = manage
      dashboard = manage
    }
    return c.json({
      user,
      mode: identityMode(c.req.raw, c.env),
      database: Boolean(c.env.DB),
      canManage: manage,
      canViewTeam: viewTeam,
      canDashboard: dashboard,
    })
  })

  /* ------------------------------- own records ------------------------------ */

  app.use('/api/attendance', async (c, next) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    await next()
  })
  app.use('/api/attendance/*', async (c, next) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    await next()
  })

  const loadState = async (c: Context<AppContext>) => {
    const user = c.get('user')
    const db = c.get('db')
    await upsertEmployee(db, user.id, user.name, user.picture)
    const result = await db
      .prepare(
        'SELECT id, kind, at, day, note, photo_key FROM attendance WHERE owner_sub = ? ORDER BY at DESC LIMIT ?',
      )
      .bind(user.id, HISTORY_LIMIT)
      .all<AttendanceRow>()
    const rows = [...result.results].reverse()
    const rawDays = summarizeDays(rows)
    const employee = await db
      .prepare('SELECT shift FROM employees WHERE owner_sub = ?')
      .bind(user.id)
      .first<{ shift: string | null }>()
    const [savedShifts, savedStart, lockedMonths] = await Promise.all([
      getSetting(db, 'shift_configs'),
      getSetting(db, WORK_START_KEY),
      readLockedMonths(db),
    ])
    let shiftOverrides: ShiftOverrides = {}
    if (savedShifts) {
      try {
        shiftOverrides = JSON.parse(savedShifts)
      } catch {
        shiftOverrides = {}
      }
    }
    const startCandidate = savedStart ?? c.env.WORK_START_TIME ?? WORK_START_DEFAULT
    const workStart = TIME_PATTERN.test(startCandidate) ? startCandidate : WORK_START_DEFAULT
    const cfg = resolveShiftConfig(employee?.shift ?? null, workStart, shiftOverrides)
    const days = rawDays.map((entry) => ({
      ...entry,
      minutes: cappedDayMinutes(entry, cfg),
      otMinutes: overtimeMinutes(entry, cfg),
    }))
    const todayKey = dayKeyOf(Date.now())
    const today = days.find((entry) => entry.day === todayKey) ?? emptyDay(todayKey)
    const rosterRow = await db.prepare('SELECT shift FROM roster WHERE date = ? AND owner_sub = ?').bind(todayKey, user.id).first<{ shift: string }>()
    const qr = await readQrSettings(db)
    const announcements = await readAnnouncements(db)
    const acked = await ackedAnnouncementIds(db, user.id)
    const branchRows = await db
      .prepare('SELECT lat, lon, radius FROM branches')
      .all<{ lat: number; lon: number; radius: number }>()
    let locations = branchRows.results.map((row) => ({
      lat: row.lat,
      lon: row.lon,
      radius: row.radius,
    }))
    if (!locations.length) {
      const lat = await getSetting(db, 'office_lat')
      const lon = await getSetting(db, 'office_lon')
      const radius = await getSetting(db, 'office_radius')
      if (lat && lon && radius) {
        locations = [
          { lat: Number(lat), lon: Number(lon), radius: Number(radius) },
        ]
      }
    }
    return {
      user,
      mode: identityMode(c.req.raw, c.env),
      shift: (employee?.shift as ShiftKey | null) ?? null,
      today,
      days,
      locations,
      qrRequired: qrRequiredFor(qr, 'in', Date.now()),
      qrMode: qr.mode,
      announcements: announcements.map((item) => ({
        ...item,
        acked: acked.has(`${item.id}:${item.updatedAt}`),
      })),
      lockedMonths,
      rosterShift: (rosterRow?.shift as ShiftKey | null) ?? null,
    }
  }

  app.get('/api/attendance', async (c) => {
    const rid = crypto.randomUUID()
    const start = Date.now()
    const user = c.get('user')
    console.log(
      JSON.stringify({
        level: 'info',
        event: 'attendance.get.start',
        rid,
        userId: user?.id ?? null,
      }),
    )
    try {
      const result = await retryD1(() => loadState(c))
      console.log(
        JSON.stringify({
          level: 'info',
          event: 'attendance.get.ok',
          rid,
          userId: user?.id ?? null,
          ms: Date.now() - start,
        }),
      )
      return c.json(result)
    } catch (error) {
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'attendance.get.fail',
          rid,
          userId: user?.id ?? null,
          ms: Date.now() - start,
          error:
            error instanceof Error
              ? { name: error.name, message: error.message, stack: error.stack }
              : String(error),
        }),
      )
      throw error
    }
  })

  app.post('/api/attendance', async (c) => {
    const rid = crypto.randomUUID()
    const start = Date.now()
    const user = c.get('user')
    const db = c.get('db')
    // Durable per-user rate limit (works across Worker instances).
    if (!(await checkRateLimit(db, `punch:${user?.id ?? 'anon'}`, 20))) {
      return c.json({ error: 'คำขอมากเกินไป กรุณารอสักครู่' }, 429)
    }
    console.log(
      JSON.stringify({
        level: 'info',
        event: 'attendance.post.start',
        rid,
        userId: user?.id ?? null,
      }),
    )
    try {
    const contentType = c.req.header('content-type') || ''
    let body: unknown = null
    let photoFile: File | null = null
    if (contentType.includes('multipart')) {
      const formData = await c.req.formData().catch(() => null)
      if (!formData) return c.json({ error: 'ข้อมูลลงเวลาไม่ถูกต้อง' }, 400)
      const latRaw = formData.get('lat')
      const lonRaw = formData.get('lon')
      body = {
        kind: formData.get('kind'),
        note: formData.get('note') ?? undefined,
        lat:
          latRaw === null || latRaw === ''
            ? undefined
            : Number(latRaw),
        lon:
          lonRaw === null || lonRaw === ''
            ? undefined
            : Number(lonRaw),
        noCamera: formData.get('noCamera') === 'true',
        deviceId: (formData.get('deviceId') as string | null) ?? undefined,
      }
      const f = formData.get('file')
      if (f instanceof File) photoFile = f
    } else {
      body = await c.req.json().catch(() => null)
    }
    const parsed = readKind(body)
    if (!parsed) return c.json({ error: 'ข้อมูลลงเวลาไม่ถูกต้อง' }, 400)
    if (await monthIsLocked(db, monthKeyOf(Date.now())))
      return c.json({ error: 'เดือนนี้ถูกล็อกแล้ว ไม่สามารถลงเวลาได้' }, 423)

    const anomalyTravelSpeedKmh = Number(await getSetting(db, 'anomaly_travel_speed_kmh')) || 300
    const anomalySharedDeviceWindowMs =
      Number(await getSetting(db, 'anomaly_shared_device_window_ms')) || 5 * 60 * 1000
    const anomalyDuplicateWindowMs =
      Number(await getSetting(db, 'anomaly_duplicate_window_ms')) || 60_000

    let selectedBranchId: string | null = null
    // Geofence check against all configured branches (or the single office).
    if (parsed.kind === 'in') {
      await ensureSchema(db)
      const branches = await db
        .prepare('SELECT id, name, lat, lon, radius FROM branches')
        .all<{ id: string; name: string; lat: number; lon: number; radius: number }>()
      const candidates = branches.results.length
        ? branches.results
        : await (async () => {
            const lat = await getSetting(db, 'office_lat')
            const lon = await getSetting(db, 'office_lon')
            const radius = await getSetting(db, 'office_radius')
            if (!lat || !lon || !radius) return []
            return [
              {
                id: 'default',
                name: 'ออฟฟิศ',
                lat: Number(lat),
                lon: Number(lon),
                radius: Number(radius),
              },
            ]
          })()
      if (candidates.length) {
        if (parsed.lat === null || parsed.lon === null) {
          return c.json({ error: 'กรุณาเปิด GPS เพื่อลงเวลา' }, 400)
        }
        let nearest = candidates[0]!
        let nearestDistance = haversine(parsed.lat, parsed.lon, nearest.lat, nearest.lon)
        for (const branch of candidates.slice(1)) {
          const distance = haversine(parsed.lat, parsed.lon, branch.lat, branch.lon)
          if (distance < nearestDistance) {
            nearest = branch
            nearestDistance = distance
          }
        }
        if (nearestDistance > nearest.radius) {
          return c.json(
            { error: `คุณอยู่นอกพื้นที่อนุญาต (${Math.round(nearestDistance)} ม.)` },
            403,
          )
        }
        selectedBranchId = nearest.id
        // Fraud detection: impossible travel since last punch.
        const lastGeo = await db
          .prepare(
            'SELECT at, lat, lon, device_id FROM attendance WHERE owner_sub = ? ORDER BY at DESC LIMIT 1',
          )
          .bind(user.id)
          .first<{ at: number; lat: number | null; lon: number | null; device_id: string | null }>()
        if (
          lastGeo &&
          lastGeo.lat !== null &&
          lastGeo.lon !== null &&
          parsed.lat !== null &&
          parsed.lon !== null
        ) {
          const km = haversine(lastGeo.lat, lastGeo.lon, parsed.lat, parsed.lon) / 1000
          const hours = Math.max(0.001, (Date.now() - lastGeo.at) / 3600000)
          if (km / hours > anomalyTravelSpeedKmh) {
            await insertAudit(db, user.id, 'suspicious_travel', `${km.toFixed(1)}km in ${hours.toFixed(2)}h`)
            await sendWebPushToManagers(db, c.env, 'ความผิดปกติ', `${user.id}: เดินทางเป็นไปไม่ได้`)
            return c.json({ error: 'ตรวจพบการเดินทางที่เป็นไปไม่ได้ กรุณาติดต่อผู้จัดการ' }, 403)
          }
        }
        // Fraud detection: same device used by another user recently.
        if (parsed.deviceId) {
          const recent = await db
            .prepare(
              'SELECT owner_sub FROM attendance WHERE device_id = ? AND owner_sub != ? AND at >= ?',
            )
            .bind(parsed.deviceId, user.id, Date.now() - anomalySharedDeviceWindowMs)
            .first<{ owner_sub: string }>()
          if (recent) {
            await insertAudit(db, user.id, 'shared_device', parsed.deviceId)
            await sendWebPushToManagers(db, c.env, 'ความผิดปกติ', `${user.id}: ใช้อุปกรณ์ร่วม`)
            return c.json({ error: 'อุปกรณ์นี้ถูกใช้โดยบัญชีอื่นเมื่อเร็วๆ นี้' }, 403)
          }
        }
      }
    }

    // Soft device binding: record (do not block) when the device changes.
    if (parsed.deviceId) {
      const previousDevice = await db
        .prepare('SELECT device_id FROM attendance WHERE owner_sub = ? ORDER BY at DESC LIMIT 1')
        .bind(user.id)
        .first<{ device_id: string | null }>()
      if (previousDevice?.device_id && previousDevice.device_id !== parsed.deviceId) {
        await insertAudit(db, user.id, 'device_changed', `${previousDevice.device_id} -> ${parsed.deviceId}`)
      }
    }

    // Prevent duplicate or impossible punches: reject a repeated kind within a
    // short window and any punch that is older than the previous one.
    const previousPunch = await db
      .prepare('SELECT kind, at FROM attendance WHERE owner_sub = ? ORDER BY at DESC LIMIT 1')
      .bind(user.id)
      .first<{ kind: string; at: number }>()
    if (previousPunch) {
      if (previousPunch.at > Date.now()) {
        return c.json({ error: 'เวลาของเครื่องไม่ถูกต้อง กรุณาลองใหม่' }, 400)
      }
      if (previousPunch.kind === parsed.kind && Date.now() - previousPunch.at < anomalyDuplicateWindowMs) {
        await insertAudit(db, user.id, 'duplicate_punch', `${previousPunch.kind} within ${Date.now() - previousPunch.at}ms`)
        await sendWebPushToManagers(db, c.env, 'ความผิดปกติ', `${user.id}: ลงเวลาซ้ำ`)
        return c.json({ error: 'ลงเวลาซ้ำเร็วเกินไป กรุณารอสักครู่' }, 409)
      }
    }

    const last = await db
      .prepare(
        'SELECT kind FROM attendance WHERE owner_sub = ? AND day = ? ORDER BY at DESC LIMIT 1',
      )
      .bind(user.id, dayKeyOf(Date.now()))
      .first<{ kind: string }>()
    const isOpen = last?.kind === 'in'

    if (parsed.kind === 'in' && isOpen)
      return c.json({ error: 'คุณลงเวลาเข้างานแล้ว กรุณาลงเวลาออกงานก่อน' }, 409)
    if (parsed.kind === 'out' && !isOpen)
      return c.json({ error: 'ยังไม่มีเวลาเข้างาน กรุณาลงเวลาเข้างานก่อน' }, 409)

    // Announcements marked "must acknowledge" block check-in until accepted.
    if (parsed.kind === 'in') {
      const required = (await readAnnouncements(db)).filter((item) => item.requireAck)
      if (required.length) {
        const acked = await ackedAnnouncementIds(db, user.id)
        if (required.some((item) => !acked.has(`${item.id}:${item.updatedAt}`)))
          return c.json({ error: 'กรุณากดรับทราบประกาศก่อนลงเวลาเข้างาน' }, 400)
      }
    }

    // QR check-in: a manager shows a rotating QR that the employee scans.
    const qr = await readQrSettings(db)
    if (qrRequiredFor(qr, parsed.kind, Date.now())) {
      if (!parsed.qrToken)
        return c.json({ error: 'กรุณาสแกน QR จากผู้จัดการเพื่อลงเวลาเข้างาน' }, 400)
      const code = await db
        .prepare('SELECT expires_at FROM qr_codes WHERE token = ?')
        .bind(parsed.qrToken)
        .first<{ expires_at: number }>()
      if (!code || code.expires_at <= Date.now())
        return c.json({ error: 'QR หมดอายุหรือไม่ถูกต้อง กรุณาสแกน QR ใหม่' }, 400)
    }

    // Require a selfie photo on check-in when storage is available.
    const files = c.env.FILES
    let photoKey: string | null = null
    if (parsed.kind === 'in' && files && !parsed.noCamera) {
      if (!photoFile) return c.json({ error: 'กรุณาถ่าย selfie เพื่อลงเวลา' }, 400)
      if (!photoFile.type.startsWith('image/'))
        return c.json({ error: 'ไฟล์ต้องเป็นรูปภาพ' }, 400)
      if (photoFile.size > 6 * 1024 * 1024)
        return c.json({ error: 'ไฟล์ใหญ่เกิน 6MB' }, 400)
    }

    const now = Date.now()
    const id = crypto.randomUUID()
    if (parsed.kind === 'in' && files && photoFile && !parsed.noCamera) {
      photoKey = `${user.id}/${id}.jpg`
      await files.put(photoKey, await photoFile.arrayBuffer(), {
        httpMetadata: { contentType: photoFile.type || 'image/jpeg' },
      })
    }

    await db
      .prepare(
        'INSERT INTO attendance (id, owner_sub, kind, at, day, note, photo_key, lat, lon, branch_id, device_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        id,
        user.id,
        parsed.kind,
        now,
        dayKeyOf(now),
        parsed.note,
        photoKey,
        parsed.lat,
        parsed.lon,
        selectedBranchId,
        parsed.deviceId,
        now,
      )
      .run()
    await upsertEmployee(db, user.id, user.name, user.picture)
    await insertAudit(db, user.id, `punch_${parsed.kind}`, photoKey)
    // Notify managers when an employee checks in late.
    if (parsed.kind === 'in') {
      try {
        const employee = await db
          .prepare('SELECT shift FROM employees WHERE owner_sub = ?')
          .bind(user.id)
          .first<{ shift: string | null }>()
        const savedStart = await getSetting(db, WORK_START_KEY)
        const savedShifts = await getSetting(db, 'shift_configs')
        const candidate = savedStart ?? c.env.WORK_START_TIME ?? WORK_START_DEFAULT
        const workStart = TIME_PATTERN.test(candidate) ? candidate : WORK_START_DEFAULT
        let overrides: ShiftOverrides = {}
        if (savedShifts) {
          try {
            overrides = JSON.parse(savedShifts)
          } catch {
            overrides = {}
          }
        }
        const cfg = resolveShiftConfig(employee?.shift ?? null, workStart, overrides)
        if (
          cfg.hasSchedule &&
          bangkokMinutes(now) > parseTime(cfg.start) + cfg.late
        ) {
          await sendTelegramIfEnabled(
            c.env,
            `${user.name ?? user.id} ลงเวลาเข้างานสาย (${new Date(now + BANGKOK_OFFSET).toISOString().slice(11, 16)})`,
          )
        }
      } catch {
        // Ignore notification failures.
      }
    }
    // A QR token is single use: consume it so the manager screen rotates
    // to a fresh code right after a successful scan.
    if (parsed.qrToken)
      await db.prepare('DELETE FROM qr_codes WHERE token = ?').bind(parsed.qrToken).run()

      console.log(
        JSON.stringify({
          level: 'info',
          event: 'attendance.post.ok',
          rid,
          userId: user?.id ?? null,
          kind: parsed.kind,
          ms: Date.now() - start,
        }),
      )
      return c.json(await loadState(c), 201)
    } catch (error) {
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'attendance.post.fail',
          rid,
          userId: user?.id ?? null,
          ms: Date.now() - start,
          error:
            error instanceof Error
              ? { name: error.name, message: error.message, stack: error.stack }
              : String(error),
        }),
      )
      throw error
    }
  })

  /* ------------------------- leave requests (employee) ---------------------- */

  app.post('/api/attendance/selfie', async (c) => {
    const user = c.get('user')
    const db = c.get('db')
    const files = c.env.FILES
    if (!files) return c.json({ error: 'ยังไม่ได้ตั้งค่าพื้นที่จัดเก็บรูป' }, 503)
    const formData = await c.req.formData().catch(() => null)
    if (!formData) return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    const file = formData.get('file')
    if (!(file instanceof File)) return c.json({ error: 'ไม่พบไฟล์รูป' }, 400)
    if (!file.type.startsWith('image/'))
      return c.json({ error: 'ไฟล์ต้องเป็นรูปภาพ' }, 400)
    if (file.size > 6 * 1024 * 1024)
      return c.json({ error: 'ไฟล์ใหญ่เกิน 6MB' }, 400)
    const latest = await db
      .prepare(
        "SELECT id FROM attendance WHERE owner_sub = ? AND kind = 'in' ORDER BY at DESC LIMIT 1",
      )
      .bind(user.id)
      .first<{ id: string }>()
    if (!latest) return c.json({ error: 'ยังไม่มีเวลาเข้างาน' }, 409)
    const key = `${user.id}/${Date.now()}.jpg`
    await files.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: file.type || 'image/jpeg' },
    })
    await db
      .prepare('UPDATE attendance SET photo_key = ? WHERE id = ?')
      .bind(key, latest.id)
      .run()
    await insertAudit(db, user.id, 'selfie', key)
    return c.json({ ok: true, key })
  })

  app.get('/api/attendance/selfie-image', async (c) => {
    const files = c.env.FILES
    if (!files) return c.json({ error: 'ยังไม่ได้ตั้งค่าพื้นที่จัดเก็บรูป' }, 503)
    const key = c.req.query('key')
    if (!key) return c.json({ error: 'ไม่พบ key' }, 400)
    const obj = await files.get(key)
    if (!obj) return c.json({ error: 'ไม่พบรูป' }, 404)
    const headers = new Headers()
    obj.writeHttpMetadata(headers)
    if (!headers.get('content-type')) headers.set('content-type', 'image/jpeg')
    return new Response(obj.body, { headers })
  })

  app.get('/api/attendance/leave-requests', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const user = c.get('user')
    const db = c.get('db')
    const result = await db
      .prepare(
        'SELECT id, day, reason, status, created_at, decided_by, decided_at, decision_note FROM leave_requests WHERE owner_sub = ? ORDER BY created_at DESC LIMIT 50',
      )
      .bind(user.id)
      .all<{
        id: string
        day: string
        reason: string | null
        status: string
        created_at: number
        decided_by: string | null
        decided_at: number | null
        decision_note: string | null
      }>()
    return c.json(result.results)
  })

  app.post('/api/attendance/leave-request', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body.day !== 'string' || !isDayKey(body.day))
      return c.json({ error: 'ข้อมูลการขอลาไม่ถูกต้อง' }, 400)
    const reason =
      typeof body.reason === 'string' ? body.reason.trim().slice(0, 200) : null
    const db = c.get('db')
    const user = c.get('user')
    if (await monthIsLocked(db, String(body.day).slice(0, 7)))
      return c.json({ error: 'เดือนนี้ถูกล็อกแล้ว ไม่สามารถขอลาได้' }, 423)
    await db
      .prepare(
        'INSERT INTO leave_requests (id, owner_sub, day, reason, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(crypto.randomUUID(), user.id, body.day, reason, 'pending', Date.now())
      .run()
    await upsertEmployee(db, user.id, user.name, user.picture)
    await insertAudit(db, user.id, 'leave_requested', `${body.day}`)
    await sendTelegramIfEnabled(
      c.env,
      `มีคำขอลาใหม่: ${user.name ?? user.id} วันที่ ${body.day}${reason ? ` เหตุผล: ${reason}` : ''}`,
    )
    return c.json({ ok: true })
  })

  /* ---------------------- correction requests (employee) -------------------- */

  app.get('/api/attendance/correction-requests', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const user = c.get('user')
    const db = c.get('db')
    const result = await db
      .prepare(
        `SELECT id, record_id AS recordId, day, kind, at, note, reason, status,
                created_at AS createdAt, decision_note AS decisionNote
         FROM correction_requests WHERE owner_sub = ?
         ORDER BY created_at DESC LIMIT 50`,
      )
      .bind(user.id)
      .all<{
        id: string
        recordId: string | null
        day: string
        kind: string
        at: number
        note: string | null
        reason: string
        status: string
        createdAt: number
        decisionNote: string | null
      }>()
    return c.json(result.results)
  })

  app.post('/api/attendance/correction-requests', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'ข้อมูลคำขอแก้เวลาไม่ถูกต้อง' }, 400)
    if (
      Object.keys(body).some(
        (key) => !['recordId', 'kind', 'at', 'note', 'reason'].includes(key),
      )
    )
      return c.json({ error: 'ข้อมูลคำขอแก้เวลาไม่ถูกต้อง' }, 400)
    if (body.kind !== 'in' && body.kind !== 'out')
      return c.json({ error: 'ประเภทเวลาไม่ถูกต้อง' }, 400)
    if (typeof body.at !== 'number' || !Number.isFinite(body.at))
      return c.json({ error: 'เวลาไม่ถูกต้อง' }, 400)
    const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
    if (!reason) return c.json({ error: 'กรุณาระบุเหตุผล' }, 400)
    if (reason.length > 200) return c.json({ error: 'เหตุผลยาวเกิน 200 ตัวอักษร' }, 400)
    if (
      body.note !== undefined &&
      body.note !== null &&
      (typeof body.note !== 'string' || body.note.trim().length > NOTE_LIMIT)
    )
      return c.json({ error: 'หมายเหตุไม่ถูกต้อง' }, 400)
    let note: string | null = null
    if (typeof body.note === 'string' && body.note.trim()) note = body.note.trim()

    const user = c.get('user')
    const db = c.get('db')
    const day = dayKeyOf(body.at)
    if (await monthIsLocked(db, day.slice(0, 7)))
      return c.json({ error: 'เดือนนี้ถูกล็อกแล้ว ไม่สามารถส่งคำขอแก้เวลาได้' }, 423)

    let recordId: string | null = null
    if (body.recordId !== undefined && body.recordId !== null) {
      if (typeof body.recordId !== 'string')
        return c.json({ error: 'รายการลงเวลาไม่ถูกต้อง' }, 400)
      const record = await db
        .prepare('SELECT id, owner_sub, day FROM attendance WHERE id = ?')
        .bind(body.recordId)
        .first<{ id: string; owner_sub: string; day: string }>()
      if (!record || record.owner_sub !== user.id)
        return c.json({ error: 'ไม่พบรายการลงเวลา' }, 404)
      if (await monthIsLocked(db, record.day.slice(0, 7)))
        return c.json({ error: 'เดือนนี้ถูกล็อกแล้ว ไม่สามารถส่งคำขอแก้เวลาได้' }, 423)
      recordId = record.id
    }

    await db
      .prepare(
        `INSERT INTO correction_requests
         (id, owner_sub, record_id, day, kind, at, note, reason, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .bind(
        crypto.randomUUID(),
        user.id,
        recordId,
        day,
        body.kind,
        body.at,
        note,
        reason,
        Date.now(),
      )
      .run()
    await upsertEmployee(db, user.id, user.name, user.picture)
    await insertAudit(db, user.id, 'correction_requested', `${day} ${body.kind}@${body.at}`)
    await sendTelegramIfEnabled(
      c.env,
      `มีคำขอแก้เวลาใหม่: ${user.name ?? user.id} วันที่ ${day} (${body.kind === 'in' ? 'เข้างาน' : 'ออกงาน'})`,
    )
    return c.json({ ok: true }, 201)
  })

  /* --------------------------- PDPA data export/delete ---------------------- */

  app.get('/api/attendance/export', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const user = c.get('user')
    const db = c.get('db')
    const [attendance, leaves, leaveRequests, correctionRequests, employee] = await Promise.all([
      db.prepare('SELECT * FROM attendance WHERE owner_sub = ? ORDER BY at').bind(user.id).all(),
      db.prepare('SELECT * FROM leaves WHERE owner_sub = ?').bind(user.id).all(),
      db.prepare('SELECT * FROM leave_requests WHERE owner_sub = ?').bind(user.id).all(),
      db.prepare('SELECT * FROM correction_requests WHERE owner_sub = ?').bind(user.id).all(),
      db.prepare('SELECT * FROM employees WHERE owner_sub = ?').bind(user.id).first(),
    ])
    return c.json({
      exportedAt: Date.now(),
      user,
      employee,
      attendance: attendance.results,
      leaves: leaves.results,
      leaveRequests: leaveRequests.results,
      correctionRequests: correctionRequests.results,
    })
  })

  app.delete('/api/attendance/account', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const user = c.get('user')
    const db = c.get('db')
    await db.batch([
      db.prepare('DELETE FROM attendance WHERE owner_sub = ?').bind(user.id),
      db.prepare('DELETE FROM leaves WHERE owner_sub = ?').bind(user.id),
      db.prepare('DELETE FROM leave_requests WHERE owner_sub = ?').bind(user.id),
      db.prepare('DELETE FROM correction_requests WHERE owner_sub = ?').bind(user.id),
      db.prepare('DELETE FROM qr_announcement_acks WHERE owner_sub = ?').bind(user.id),
      db.prepare('DELETE FROM employees WHERE owner_sub = ?').bind(user.id),
    ])
    await insertAudit(db, user.id, 'account_deleted', user.id)
    return c.json({ ok: true })
  })

  /* ------------------------- today's checked-in colleagues ------------------ */

  app.get('/api/attendance/colleagues', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const db = c.get('db')
    const day = dayKeyOf(Date.now())
    const rows = await db
      .prepare(
        `SELECT e.name, e.picture,
           (SELECT at FROM attendance WHERE owner_sub = e.owner_sub AND day = ? AND kind = 'in' ORDER BY at DESC LIMIT 1) AS in_at,
           (SELECT at FROM attendance WHERE owner_sub = e.owner_sub AND day = ? AND kind = 'out' ORDER BY at DESC LIMIT 1) AS out_at
         FROM employees e
         WHERE EXISTS (SELECT 1 FROM attendance WHERE owner_sub = e.owner_sub AND day = ? AND kind = 'in')
         ORDER BY in_at`,
      )
      .bind(day, day, day)
      .all<{ name: string | null; picture: string | null; in_at: number | null; out_at: number | null }>()
    return c.json({
      day,
      colleagues: rows.results.map((row) => ({
        name: row.name ?? 'พนักงาน',
        picture: row.picture,
        inAt: row.in_at,
        outAt: row.out_at,
      })),
    })
  })

  /* ------------------------------- team report ------------------------------ */

  const teamViewGuard: MiddlewareHandler<AppContext> = async (c, next) => {
    const denied = await guard(c, authenticate, 'team')
    if (denied) return denied
    if (identityMode(c.req.raw, c.env) === 'preview')
      await seedPreviewTeam(c.get('db'), Date.now())
    await next()
  }
  const teamAdminGuard: MiddlewareHandler<AppContext> = async (c, next) => {
    if (c.req.path === '/api/team') return next()
    if (c.req.path === '/api/team/employee' && c.req.method === 'PUT') {
      const denied = await guard(c, authenticate, 'team')
      if (denied) return denied
      if (identityMode(c.req.raw, c.env) === 'preview')
        await seedPreviewTeam(c.get('db'), Date.now())
      await next()
      return
    }
    const dashboardOnly =
      c.req.path === '/api/team/branches' || c.req.path === '/api/team/error-log'
    const denied = await guard(c, authenticate, dashboardOnly ? 'dashboard' : 'admin')
    if (denied) return denied
    if (identityMode(c.req.raw, c.env) === 'preview')
      await seedPreviewTeam(c.get('db'), Date.now())
    await next()
  }
  app.use('/api/team/*', teamAdminGuard)


  const buildReport = async (c: Context<AppContext>, date: string, month: string) =>
    buildTeamReport(c.get('db'), c.env, date, month, identityMode(c.req.raw, c.env))

  const readRange = (
    c: Context<AppContext>,
  ): { date: string; month: string } | null => {
    const now = Date.now()
    const date = c.req.query('date') || dayKeyOf(now)
    const month = c.req.query('month') || monthKeyOf(now)
    if (!isDayKey(date) || !isMonthKey(month)) return null
    return { date, month }
  }

  app.get('/api/team/anomalies', async (c) => {
    const db = c.get('db')
    const date = c.req.query('date') || dayKeyOf(Date.now())
    if (!isDayKey(date)) return c.json({ error: 'รูปแบบวันที่ไม่ถูกต้อง' }, 400)
    const memberId = c.req.query('memberId') || null
    const anomalyActions = ['duplicate_punch', 'suspicious_travel', 'shared_device']
    const rows = await db
      .prepare(
        `SELECT id, actor_sub, action, detail, at FROM audit_log WHERE action IN (${anomalyActions.map(() => '?').join(',')})`,
      )
      .bind(...anomalyActions)
      .all<{ id: string; actor_sub: string; action: string; detail: string | null; at: number }>()
    const ackRows = await db
      .prepare("SELECT detail FROM audit_log WHERE action = 'anomaly_acknowledged'")
      .all<{ detail: string | null }>()
    const acked = new Set(ackRows.results.map((row) => row.detail).filter(Boolean))
    const falsePositiveRows = await db
      .prepare("SELECT detail FROM audit_log WHERE action = 'anomaly_false_positive'")
      .all<{ detail: string | null }>()
    const falsePositives = new Set(falsePositiveRows.results.map((row) => row.detail).filter(Boolean))
    const employees = await db
      .prepare('SELECT owner_sub, name FROM employees')
      .all<{ owner_sub: string; name: string }>()
    const nameBy = new Map(employees.results.map((row) => [row.owner_sub, row.name]))
    const anomalies = rows.results
      .filter((row) => dayKeyOf(row.at) === date)
      .filter((row) => !memberId || row.actor_sub === memberId)
      .map((row) => ({
        id: row.id,
        memberId: row.actor_sub,
        memberName: nameBy.get(row.actor_sub) ?? row.actor_sub,
        type: row.action,
        detail: row.detail,
        at: row.at,
        acknowledged: acked.has(row.id) || falsePositives.has(row.id),
        falsePositive: falsePositives.has(row.id),
      }))
    return c.json({ anomalies })
  })

  app.post('/api/team/anomalies/ack', async (c) => {
    const denied = await guard(c, authenticate, 'team')
    if (denied) return denied
    const db = c.get('db')
    const user = c.get('user')
    const body = (await c.req.json().catch(() => null)) as { id?: unknown; ids?: unknown } | null
    const anomalyActions = ['duplicate_punch', 'suspicious_travel', 'shared_device']
    const ids = Array.isArray(body?.ids)
      ? body.ids.filter((value): value is string => typeof value === 'string')
      : typeof body?.id === 'string'
        ? [body.id]
        : []
    if (ids.length === 0) return c.json({ error: 'ไม่พบรายการ' }, 400)
    let acknowledged = 0
    for (const id of ids) {
      const row = await db
        .prepare(
          `SELECT id FROM audit_log WHERE id = ? AND action IN (${anomalyActions.map(() => '?').join(',')})`,
        )
        .bind(id, ...anomalyActions)
        .first<{ id: string }>()
      if (!row) continue
      const existing = await db
        .prepare("SELECT id FROM audit_log WHERE action = 'anomaly_acknowledged' AND detail = ?")
        .bind(id)
        .first<{ id: string }>()
      if (!existing) {
        await insertAudit(db, user.id, 'anomaly_acknowledged', id)
        acknowledged += 1
      }
    }
    return c.json({ ok: true, acknowledged })
  })

  const handleAnomalyFalsePositive = async (c: Context<AppContext>) => {
    const denied = await guard(c, authenticate, 'team')
    if (denied) return denied
    const db = c.get('db')
    const user = c.get('user')
    const body = (await c.req.json().catch(() => null)) as { id?: unknown; ids?: unknown } | null
    const anomalyActions = ['duplicate_punch', 'suspicious_travel', 'shared_device']
    const ids = Array.isArray(body?.ids)
      ? body.ids.filter((value): value is string => typeof value === 'string')
      : typeof body?.id === 'string'
        ? [body.id]
        : []
    if (ids.length === 0) return c.json({ error: 'ไม่พบรายการ' }, 400)
    let marked = 0
    for (const id of ids) {
      const row = await db
        .prepare(
          `SELECT id FROM audit_log WHERE id = ? AND action IN (${anomalyActions.map(() => '?').join(',')})`,
        )
        .bind(id, ...anomalyActions)
        .first<{ id: string }>()
      if (!row) continue
      const existing = await db
        .prepare("SELECT id FROM audit_log WHERE action = 'anomaly_false_positive' AND detail = ?")
        .bind(id)
        .first<{ id: string }>()
      if (!existing) {
        await insertAudit(db, user.id, 'anomaly_false_positive', id)
        marked += 1
      }
    }
    return c.json({ ok: true, marked })
  }
  app.post('/api/team/anomalies/false-positive', handleAnomalyFalsePositive)

  app.post('/api/team/anomalies/correct', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const user = c.get('user')
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    const anomalyId = typeof body.anomalyId === 'string' ? body.anomalyId : null
    const memberId = typeof body.memberId === 'string' ? body.memberId : null
    const kind = body.kind === 'in' || body.kind === 'out' ? body.kind : null
    const at = typeof body.at === 'number' && Number.isFinite(body.at) ? body.at : null
    const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : null
    if (!memberId || !kind || !at || !reason)
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    if (reason.length > 200) return c.json({ error: 'เหตุผลยาวเกิน 200 ตัวอักษร' }, 400)
    const day = dayKeyOf(at)
    if (await monthIsLocked(db, day.slice(0, 7)))
      return c.json({ error: 'เดือนนี้ถูกล็อกแล้ว ไม่สามารถส่งคำขอแก้เวลาได้' }, 423)
    if (anomalyId) {
      const anomalyActions = ['duplicate_punch', 'suspicious_travel', 'shared_device']
      const row = await db
        .prepare(
          `SELECT id FROM audit_log WHERE id = ? AND action IN (${anomalyActions.map(() => '?').join(',')})`,
        )
        .bind(anomalyId, ...anomalyActions)
        .first<{ id: string }>()
      if (!row) return c.json({ error: 'ไม่พบความผิดปกติ' }, 404)
    }
    const id = crypto.randomUUID()
    await db
      .prepare(
        `INSERT INTO correction_requests
         (id, owner_sub, record_id, day, kind, at, note, reason, status, created_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .bind(id, memberId, day, kind, at, note, reason, Date.now())
      .run()
    await insertAudit(
      db,
      user.id,
      'correction_requested',
      `${memberId} ${day} ${kind}@${at} (anomaly ${anomalyId ?? '-'})`.slice(0, 500),
    )
    return c.json({ ok: true, id })
  })

  app.get('/api/team/new-count', async (c) => {
    const count = await countNewEmployees(c.get('db'))
    return c.json({ count })
  })

  app.post('/api/team/new-ack', async (c) => {
    await acknowledgeNewEmployees(c.get('db'))
    return c.json({ ok: true })
  })

  app.get('/api/team', teamViewGuard, async (c) => {
    const range = readRange(c)
    if (!range) return c.json({ error: 'รูปแบบวันที่หรือเดือนไม่ถูกต้อง' }, 400)
    return c.json(await retryD1(() => buildReport(c, range.date, range.month)))
  })

  app.get('/api/summary', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const range = readRange(c)
    if (!range) return c.json({ error: 'รูปแบบวันที่หรือเดือนไม่ถูกต้อง' }, 400)
    const report = await retryD1(() => buildReport(c, range.date, range.month))
    const user = c.get('user')
    const viewTeam = await canViewTeam(c.req.raw, user, c.env, c.env.DB)
    if (viewTeam) return c.json(report)
    const self = report.members.filter((m) => m.id === user.id)
    report.members = self
    report.anomalies = (report.anomalies ?? []).filter((item) =>
      self.some((member) => member.id === item.memberId),
    )
    report.totals = {
      staff: self.length,
      present: self.filter((m) => m.day.records.length > 0).length,
      onTime: self.filter((m) => m.status === 'on-time').length,
      late: self.filter((m) => m.status === 'late').length,
      absent: self.filter((m) => m.status === 'absent').length,
      leave: self.filter((m) => m.status === 'leave').length,
      dayMinutes: self.reduce((s, m) => s + m.day.minutes, 0),
      monthMinutes: self.reduce((s, m) => s + m.month.minutes, 0),
      monthOtMinutes: self.reduce((s, m) => s + m.month.otMinutes, 0),
    }
    return c.json(report)
  })

  app.post('/api/team/leave', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'ข้อมูลการลาไม่ถูกต้อง' }, 400)
    const record = body as Record<string, unknown>
    if (Object.keys(record).some((key) => !['memberId', 'day', 'leave'].includes(key)))
      return c.json({ error: 'ข้อมูลการลาไม่ถูกต้อง' }, 400)
    if (
      typeof record.memberId !== 'string' ||
      typeof record.day !== 'string' ||
      !isDayKey(record.day) ||
      typeof record.leave !== 'boolean'
    )
      return c.json({ error: 'ข้อมูลการลาไม่ถูกต้อง' }, 400)

    const db = c.get('db')
    if (await monthIsLocked(db, record.day.slice(0, 7)))
      return c.json({ error: 'เดือนนี้ถูกล็อกแล้ว ไม่สามารถเปลี่ยนสถานะลาได้' }, 423)
    const employee = await db
      .prepare('SELECT owner_sub FROM employees WHERE owner_sub = ?')
      .bind(record.memberId)
      .first<{ owner_sub: string }>()
    if (!employee) return c.json({ error: 'ไม่พบพนักงานคนนี้' }, 404)

    if (record.leave) {
      await db
        .prepare(
          'INSERT OR REPLACE INTO leaves (owner_sub, day, created_at) VALUES (?, ?, ?)',
        )
        .bind(record.memberId, record.day, Date.now())
        .run()
    } else {
      await db
        .prepare('DELETE FROM leaves WHERE owner_sub = ? AND day = ?')
        .bind(record.memberId, record.day)
        .run()
    }
    await insertAudit(
      db,
      c.get('user').id,
      record.leave ? 'leave_set' : 'leave_cleared',
      `${record.memberId} ${record.day}`,
    )
    return c.json({ ok: true })
  })

  app.put('/api/team/employee', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'ข้อมูลพนักงานไม่ถูกต้อง' }, 400)
    const record = body as Record<string, unknown>
    if (Object.keys(record).some((key) => !['memberId', 'shift', 'nickname', 'name'].includes(key)))
      return c.json({ error: 'ข้อมูลพนักงานไม่ถูกต้อง' }, 400)
    if (typeof record.memberId !== 'string')
      return c.json({ error: 'ข้อมูลพนักงานไม่ถูกต้อง' }, 400)
    const allowedShifts = new Set([
      'standard',
      'back',
      'cashier_am',
      'cashier_pm',
      'cleaner',
      'manager',
      'owner',
    ])
    if (record.shift !== undefined) {
      if (typeof record.shift !== 'string' || !allowedShifts.has(record.shift))
        return c.json({ error: 'ประเภทกะไม่ถูกต้อง' }, 400)
    }
    if (record.nickname !== undefined && typeof record.nickname !== 'string')
      return c.json({ error: 'ชื่อเล่นไม่ถูกต้อง' }, 400)
    if (record.name !== undefined && typeof record.name !== 'string')
      return c.json({ error: 'ชื่อไม่ถูกต้อง' }, 400)

    const db = c.get('db')
    const employee = await db
      .prepare('SELECT owner_sub FROM employees WHERE owner_sub = ?')
      .bind(record.memberId)
      .first<{ owner_sub: string }>()
    if (!employee) return c.json({ error: 'ไม่พบพนักงานคนนี้' }, 404)

    if (typeof record.shift === 'string') {
      await setEmployeeShift(db, record.memberId, record.shift)
      await insertAudit(
        db,
        c.get('user').id,
        'shift_changed',
        `${record.memberId} -> ${record.shift}`,
      )
    }
    if (typeof record.nickname === 'string') {
      await setEmployeeNickname(db, record.memberId, record.nickname)
      await insertAudit(
        db,
        c.get('user').id,
        'nickname_changed',
        `${record.memberId} -> ${record.nickname}`,
      )
    }
    if (typeof record.name === 'string') {
      await setEmployeeName(db, record.memberId, record.name)
      await insertAudit(
        db,
        c.get('user').id,
        'name_changed',
        `${record.memberId} -> ${record.name}`,
      )
    }
    return c.json({ ok: true })
  })

  app.delete('/api/team/employee/:id', async (c) => {
    const memberId = c.req.param('id')
    const db = c.get('db')
    const employee = await db
      .prepare('SELECT owner_sub FROM employees WHERE owner_sub = ?')
      .bind(memberId)
      .first<{ owner_sub: string }>()
    if (!employee) return c.json({ error: 'ไม่พบพนักงานคนนี้' }, 404)
    await deleteEmployee(db, memberId)
    await insertAudit(db, c.get('user').id, 'employee_deleted', memberId)
    return c.json({ ok: true })
  })

  app.delete('/api/team/record/:id', async (c) => {
    const id = c.req.param('id')
    const db = c.get('db')
    const row = await db
      .prepare('SELECT owner_sub, day FROM attendance WHERE id = ?')
      .bind(id)
      .first<{ owner_sub: string; day: string }>()
    if (!row) return c.json({ error: 'ไม่พบรายการ' }, 404)
    if (await monthIsLocked(db, row.day.slice(0, 7)))
      return c.json({ error: 'เดือนนี้ถูกล็อกแล้ว ไม่สามารถลบรายการได้' }, 423)
    await db.prepare('DELETE FROM attendance WHERE id = ?').bind(id).run()
    await insertAudit(db, c.get('user').id, 'record_deleted', `${row.owner_sub} ${id}`)
    return c.json({ ok: true })
  })

  app.get('/api/team/audit', async (c) => {
    const db = c.get('db')
    const entries = await getRecentAudit(db, 50)
    return c.json({ entries })
  })

  app.get('/api/team/error-log', async (c) => {
    const db = c.get('db')
    const result = await db
      .prepare(
        'SELECT id, event, path, method, user_id, error_message, error_stack, at FROM error_log ORDER BY at DESC LIMIT 50',
      )
      .all<{
        id: string
        event: string
        path: string | null
        method: string | null
        user_id: string | null
        error_message: string | null
        error_stack: string | null
        at: number
      }>()
    return c.json({ entries: result.results })
  })

  app.put('/api/team/settings', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'ข้อมูลการตั้งค่าไม่ถูกต้อง' }, 400)
    const record = body as Record<string, unknown>
    const allowed = new Set([
      'workStart',
      'officeLat',
      'officeLon',
      'officeRadius',
      'qrMode',
      'qrAnnouncements',
      'qrBranchId',
      'lockedMonths',
    ])
    if (Object.keys(record).some((key) => !allowed.has(key)))
      return c.json({ error: 'ข้อมูลการตั้งค่าไม่ถูกต้อง' }, 400)

    const db = c.get('db')
    const user = c.get('user')
    if (record.workStart !== undefined) {
      if (typeof record.workStart !== 'string' || !TIME_PATTERN.test(record.workStart))
        return c.json({ error: 'รูปแบบเวลาไม่ถูกต้อง (HH:MM)' }, 400)
      await setSetting(db, WORK_START_KEY, record.workStart)
      await insertAudit(db, user.id, 'work_start_changed', record.workStart)
    }
    if (record.officeLat !== undefined) {
      if (typeof record.officeLat !== 'number' || !Number.isFinite(record.officeLat))
        return c.json({ error: 'พิกัดไม่ถูกต้อง' }, 400)
      await setSetting(db, 'office_lat', String(record.officeLat))
    }
    if (record.officeLon !== undefined) {
      if (typeof record.officeLon !== 'number' || !Number.isFinite(record.officeLon))
        return c.json({ error: 'พิกัดไม่ถูกต้อง' }, 400)
      await setSetting(db, 'office_lon', String(record.officeLon))
    }
    if (record.officeRadius !== undefined) {
      if (
        typeof record.officeRadius !== 'number' ||
        !Number.isFinite(record.officeRadius) ||
        record.officeRadius < 0
      )
        return c.json({ error: 'รัศมีไม่ถูกต้อง' }, 400)
      await setSetting(db, 'office_radius', String(record.officeRadius))
    }
    if (record.officeLat !== undefined || record.officeLon !== undefined || record.officeRadius !== undefined) {
      await insertAudit(db, user.id, 'office_settings_changed', null)
    }
    if (record.qrMode !== undefined) {
      if (record.qrMode !== 'off' && record.qrMode !== 'on' && record.qrMode !== 'auto')
        return c.json({ error: 'ค่าการสแกน QR ไม่ถูกต้อง' }, 400)
      await setSetting(db, QR_MODE_KEY, record.qrMode)
      await insertAudit(db, user.id, 'qr_mode_changed', record.qrMode)
    }
    if (record.qrAnnouncements !== undefined) {
      if (!Array.isArray(record.qrAnnouncements))
        return c.json({ error: 'ข้อมูลประกาศไม่ถูกต้อง' }, 400)
      if (record.qrAnnouncements.length > QR_ANNOUNCEMENT_MAX_ITEMS)
        return c.json({ error: `เพิ่มประกาศได้ไม่เกิน ${QR_ANNOUNCEMENT_MAX_ITEMS} รายการ` }, 400)
      const stored = await readAnnouncements(db)
      const storedById = new Map(stored.map((item) => [item.id, item]))
      const items: Announcement[] = []
      const seen = new Set<string>()
      for (const entry of record.qrAnnouncements) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry))
          return c.json({ error: 'ข้อมูลประกาศไม่ถูกต้อง' }, 400)
        const item = entry as Record<string, unknown>
        if (typeof item.text !== 'string') return c.json({ error: 'ข้อความประกาศไม่ถูกต้อง' }, 400)
        const text = item.text.trim()
        if (!text) continue
        if (text.length > QR_ANNOUNCEMENT_MAX)
          return c.json({ error: `ข้อความประกาศยาวเกิน ${QR_ANNOUNCEMENT_MAX} ตัวอักษร` }, 400)
        if (typeof item.requireAck !== 'boolean')
          return c.json({ error: 'ค่าต้องกดรับทราบไม่ถูกต้อง' }, 400)
        let expiresAt: number | null = null
        if (item.expiresAt !== undefined && item.expiresAt !== null) {
          if (typeof item.expiresAt !== 'number' || !Number.isFinite(item.expiresAt))
            return c.json({ error: 'วันหมดอายุไม่ถูกต้อง' }, 400)
          expiresAt = item.expiresAt
        }
        let id = typeof item.id === 'string' && item.id ? item.id.slice(0, 64) : crypto.randomUUID()
        if (seen.has(id)) id = crypto.randomUUID()
        seen.add(id)
        const previous = storedById.get(id)
        const changed =
          !previous ||
          previous.text !== text ||
          previous.requireAck !== item.requireAck ||
          (previous.expiresAt ?? null) !== expiresAt
        items.push({
          id,
          text,
          requireAck: item.requireAck,
          updatedAt: changed ? Date.now() : previous.updatedAt,
          expiresAt,
        })
      }
      await setSetting(db, QR_ANNOUNCEMENTS_KEY, JSON.stringify(items))
      await insertAudit(
        db,
        user.id,
        'qr_announcements_changed',
        items.map((item) => item.text).join(' | ').slice(0, 500) || null,
      )
    }
    if (record.qrBranchId !== undefined) {
      if (record.qrBranchId !== null && typeof record.qrBranchId !== 'string')
        return c.json({ error: 'รหัสสาขาไม่ถูกต้อง' }, 400)
      const value =
        typeof record.qrBranchId === 'string' ? record.qrBranchId.trim() : ''
      await setSetting(db, 'qr_branch_id', value)
      await insertAudit(db, user.id, 'qr_branch_changed', value || null)
    }
    if (record.lockedMonths !== undefined) {
      if (!Array.isArray(record.lockedMonths))
        return c.json({ error: 'ข้อมูลเดือนที่ล็อกไม่ถูกต้อง' }, 400)
      if (
        record.lockedMonths.some(
          (item) => typeof item !== 'string' || !isMonthKey(item),
        )
      )
        return c.json({ error: 'ข้อมูลเดือนที่ล็อกไม่ถูกต้อง' }, 400)
      const months = [...new Set(record.lockedMonths as string[])].sort()
      const currentLocked = await readLockedMonths(db)
      const reviewed = await readReviewedMonths(db)
      const newlyLocked = months.filter((month) => !currentLocked.includes(month))
      if (newlyLocked.some((month) => !reviewed.includes(month))) {
        return c.json({ error: 'ต้องอนุมัติ payroll ก่อนล็อกเดือน' }, 400)
      }
      await setSetting(db, LOCKED_MONTHS_KEY, JSON.stringify(months))
      await insertAudit(db, user.id, 'locked_months_changed', months.join(', ') || null)
    }

    return c.json({ ok: true })
  })

  /* ---------------------- manager LINE ids (dashboard) ---------------------- */

  app.get('/api/admin/manager-ids', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    return c.json({
      ids: await readStoredManagerIds(c.get('db')),
      viewerIds: await readStoredViewerIds(c.get('db')),
      dashboardIds: await readStoredDashboardIds(c.get('db')),
      envCount: managerIds(c.env).length,
    })
  })

  app.put('/api/admin/manager-ids', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    const record = body as Record<string, unknown>
    const rawIds = record.ids
    if (!Array.isArray(rawIds)) return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    if (rawIds.length > 50) return c.json({ error: 'เพิ่มผู้จัดการได้ไม่เกิน 50 คน' }, 400)
    const ids: string[] = []
    for (const raw of rawIds) {
      if (typeof raw !== 'string') return c.json({ error: 'LINE ID ไม่ถูกต้อง' }, 400)
      const id = raw.trim()
      if (!/^[A-Za-z0-9._-]{4,64}$/.test(id))
        return c.json({ error: 'LINE ID ไม่ถูกต้อง (ต้องเป็นตัวอักษรหรือตัวเลข ไม่มีช่องว่าง)' }, 400)
      if (!ids.includes(id)) ids.push(id)
    }

    let viewerIds: string[] | null = null
    if (record.viewerIds !== undefined) {
      if (!Array.isArray(record.viewerIds))
        return c.json({ error: 'ข้อมูลผู้ดูไม่ถูกต้อง' }, 400)
      if (record.viewerIds.length > 50)
        return c.json({ error: 'เพิ่มผู้ดูได้ไม่เกิน 50 คน' }, 400)
      const viewers: string[] = []
      for (const raw of record.viewerIds) {
        if (typeof raw !== 'string') return c.json({ error: 'LINE ID ไม่ถูกต้อง' }, 400)
        const id = raw.trim()
        if (!/^[A-Za-z0-9._-]{4,64}$/.test(id))
          return c.json(
            { error: 'LINE ID ไม่ถูกต้อง (ต้องเป็นตัวอักษรหรือตัวเลข ไม่มีช่องว่าง)' },
            400,
          )
        if (!ids.includes(id) && !viewers.includes(id)) viewers.push(id)
      }
      viewerIds = viewers
    }

    let dashboardIds: string[] | null = null
    if (record.dashboardIds !== undefined) {
      if (!(await isDashboardOrOwner(c.req.raw, c.get('user'), c.env, c.get('db'))))
        return c.json({ error: 'เฉพาะผู้ดูแลแดชบอร์ดเท่านั้นที่แก้ไขรายชื่อนี้ได้' }, 403)
      if (!Array.isArray(record.dashboardIds))
        return c.json({ error: 'ข้อมูลผู้ดูแลแดชบอร์ดไม่ถูกต้อง' }, 400)
      if (record.dashboardIds.length > 50)
        return c.json({ error: 'เพิ่มผู้ดูแลแดชบอร์ดได้ไม่เกิน 50 คน' }, 400)
      const admins: string[] = []
      for (const raw of record.dashboardIds) {
        if (typeof raw !== 'string') return c.json({ error: 'LINE ID ไม่ถูกต้อง' }, 400)
        const id = raw.trim()
        if (!/^[A-Za-z0-9._-]{4,64}$/.test(id))
          return c.json(
            { error: 'LINE ID ไม่ถูกต้อง (ต้องเป็นตัวอักษรหรือตัวเลข ไม่มีช่องว่าง)' },
            400,
          )
        if (!ids.includes(id) && !admins.includes(id)) admins.push(id)
      }
      dashboardIds = admins
    }

    const db = c.get('db')
    await setSetting(db, MANAGER_IDS_KEY, JSON.stringify(ids))
    await insertAudit(
      db,
      c.get('user').id,
      'manager_ids_changed',
      ids.join(', ').slice(0, 500) || null,
    )
    if (viewerIds !== null) {
      await setSetting(db, VIEWER_IDS_KEY, JSON.stringify(viewerIds))
      await insertAudit(
        db,
        c.get('user').id,
        'viewer_ids_changed',
        viewerIds.join(', ').slice(0, 500) || null,
      )
    }
    if (dashboardIds !== null) {
      await setSetting(db, DASHBOARD_IDS_KEY, JSON.stringify(dashboardIds))
      await insertAudit(
        db,
        c.get('user').id,
        'dashboard_ids_changed',
        dashboardIds.join(', ').slice(0, 500) || null,
      )
    }
    return c.json({
      ids,
      viewerIds: viewerIds ?? (await readStoredViewerIds(db)),
      dashboardIds: dashboardIds ?? (await readStoredDashboardIds(db)),
    })
  })

  async function restoreBackupPayload(
    db: D1Database,
    userId: string,
    payload: string,
  ): Promise<{ attendance: number; employees: number; branches: number; settings: number }> {
    let data: {
      attendance?: { results?: Record<string, unknown>[] }
      employees?: { results?: Record<string, unknown>[] }
      settings?: { results?: Record<string, unknown>[] }
      branches?: { results?: Record<string, unknown>[] }
    }
    try {
      data = JSON.parse(payload)
    } catch {
      throw new Error('ข้อมูลสำรองไม่ถูกต้อง')
    }
    await db.prepare('DELETE FROM attendance').run()
    await db.prepare('DELETE FROM employees').run()
    await db.prepare('DELETE FROM branches').run()
    const attRows = data.attendance?.results ?? []
    const empRows = data.employees?.results ?? []
    const branchRows = data.branches?.results ?? []
    const settingsRows = data.settings?.results ?? []
    const statements = []
    for (const r of attRows) {
      statements.push(
        db
          .prepare(
            'INSERT INTO attendance (id, owner_sub, kind, at, day, note, photo_key, lat, lon, branch_id, device_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .bind(
            r.id,
            r.owner_sub,
            r.kind,
            r.at,
            r.day,
            r.note ?? null,
            r.photo_key ?? null,
            r.lat ?? null,
            r.lon ?? null,
            r.branch_id ?? null,
            r.device_id ?? null,
            r.created_at ?? r.at,
          ),
      )
    }
    for (const r of empRows) {
      statements.push(
        db
          .prepare(
            'INSERT INTO employees (owner_sub, name, nickname, picture, shift, is_new, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
          .bind(
            r.owner_sub,
            r.name,
            r.nickname ?? null,
            r.picture ?? null,
            r.shift ?? null,
            r.is_new ?? 0,
            r.updated_at ?? Date.now(),
          ),
      )
    }
    for (const r of branchRows) {
      statements.push(
        db
          .prepare(
            'INSERT INTO branches (id, name, lat, lon, radius, kiosk, refresh_seconds, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .bind(r.id, r.name, r.lat, r.lon, r.radius ?? 100, r.kiosk ?? 0, r.refresh_seconds ?? 2, r.created_at ?? Date.now()),
      )
    }
    for (const r of settingsRows) {
      statements.push(
        db
          .prepare(
            'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
          )
          .bind(r.key, r.value, r.updated_at ?? Date.now()),
      )
    }
    if (statements.length) await db.batch(statements)
    await insertAudit(db, userId, 'backup_restored', 'payload')
    return { attendance: attRows.length, employees: empRows.length, branches: branchRows.length, settings: settingsRows.length }
  }

  /* --------------------------- Backups (manager) ---------------------------- */

  app.get('/api/admin/backups', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const rows = await db
      .prepare('SELECT id, created_at, kind FROM backups ORDER BY created_at DESC LIMIT 20')
      .all<{ id: string; created_at: number; kind: string }>()
    return c.json({ backups: rows.results })
  })

  app.post('/api/admin/backup/restore', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const id = typeof body?.id === 'string' ? body.id : null
    const row = id
      ? await db.prepare('SELECT payload FROM backups WHERE id = ?').bind(id).first<{ payload: string }>()
      : await db.prepare('SELECT payload FROM backups ORDER BY created_at DESC LIMIT 1').first<{ payload: string }>()
    if (!row?.payload) return c.json({ error: 'ไม่พบข้อมูลสำรอง' }, 404)
    try {
      const restored = await restoreBackupPayload(db, c.get('user').id, row.payload)
      return c.json({ ok: true, restored })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : 'ข้อมูลสำรองไม่ถูกต้อง' }, 400)
    }
  })

  app.get('/api/admin/backups/r2', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const files = c.env.FILES
    if (!files) return c.json({ error: 'ยังไม่ได้ตั้งค่าพื้นที่จัดเก็บไฟล์' }, 503)
    const listed = await files.list({ prefix: 'backups/' })
    const objects = listed.objects.map((item) => ({
      key: item.key,
      size: item.size,
      uploaded: item.uploaded,
    }))
    return c.json({ backups: objects })
  })

  app.post('/api/admin/backup/restore-r2', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const files = c.env.FILES
    if (!files) return c.json({ error: 'ยังไม่ได้ตั้งค่าพื้นที่จัดเก็บไฟล์' }, 503)
    const db = c.get('db')
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const key = typeof body?.key === 'string' ? body.key : null
    if (!key) return c.json({ error: 'กรุณาระบุ key ของไฟล์สำรอง' }, 400)
    const object = await files.get(key)
    if (!object) return c.json({ error: 'ไม่พบไฟล์สำรอง' }, 404)
    const payload = await object.text()
    try {
      const restored = await restoreBackupPayload(db, c.get('user').id, payload)
      return c.json({ ok: true, restored })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : 'ข้อมูลสำรองไม่ถูกต้อง' }, 400)
    }
  })

  /* --------------------------- Push notifications --------------------------- */

  app.get('/api/push/vapid-public-key', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const db = c.get('db')
    await ensureSchema(db)
    const vapid = await ensureVapidKeys(db)
    return c.json({ publicKey: vapid.publicKey })
  })

  app.post('/api/push/subscribe', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const db = c.get('db')
    const user = c.get('user')
    await ensureSchema(db)
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const subscription = (body?.subscription ?? body) as Record<string, unknown> | null
    const endpoint = typeof subscription?.endpoint === 'string' ? subscription.endpoint : null
    const keys = subscription?.keys as Record<string, unknown> | undefined
    const p256dh = typeof keys?.p256dh === 'string' ? keys.p256dh : null
    const auth = typeof keys?.auth === 'string' ? keys.auth : null
    if (!endpoint || !p256dh || !auth) return c.json({ error: 'ข้อมูล subscription ไม่ถูกต้อง' }, 400)
    const manager = await isManagerOrOwner(c.req.raw, user, c.env, db)
    await db
      .prepare(
        'INSERT INTO push_subscriptions (endpoint, user_sub, p256dh, auth, is_manager, created_at) VALUES (?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_sub = excluded.user_sub, p256dh = excluded.p256dh, auth = excluded.auth, is_manager = excluded.is_manager',
      )
      .bind(endpoint, user.id, p256dh, auth, manager ? 1 : 0, Date.now())
      .run()
    return c.json({ ok: true })
  })

  /* --------------------------- Payroll export --------------------------- */

  app.post('/api/team/payroll/export', async (c) => {
    const denied = await guard(c, authenticate, 'dashboard')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const db = c.get('db')
    await ensureSchema(db)
    const body = (await c.req.json().catch(() => null)) as { month?: unknown; format?: unknown } | null
    const month = typeof body?.month === 'string' ? body.month : ''
    if (!isMonthKey(month)) return c.json({ error: 'รูปแบบเดือนไม่ถูกต้อง' }, 400)
    const format = body?.format === 'json' ? 'json' : 'csv'
    const report = await buildTeamReport(db, c.env, `${month}-01`, month, identityMode(c.req.raw, c.env))
    const content = format === 'json' ? buildPayrollJson(report) : buildPayrollCsv(report)
    const contentType = format === 'json' ? 'application/json' : 'text/csv'
    const lockedRaw = await getSetting(db, LOCKED_MONTHS_KEY)
    let locked: string[] = []
    if (lockedRaw) {
      try {
        locked = JSON.parse(lockedRaw)
      } catch {
        locked = []
      }
    }
    if (!locked.includes(month)) {
      const next = [...locked, month].sort()
      await setSetting(db, LOCKED_MONTHS_KEY, JSON.stringify(next))
      await insertAudit(db, c.get('user').id, 'locked_months_changed', next.join(', '))
    }
    await insertAudit(db, c.get('user').id, 'payroll_exported', month)
    let key: string | null = null
    const files = c.env.FILES
    if (files) {
      key = `payroll/${month}.${format === 'json' ? 'json' : 'csv'}`
      await files.put(key, content, { httpMetadata: { contentType } })
    }
    return c.json({ ok: true, month, format, content, csv: format === 'csv' ? content : null, key })
  })

  app.post('/api/team/payroll/review', async (c) => {
    const denied = await guard(c, authenticate, 'dashboard')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const db = c.get('db')
    await ensureSchema(db)
    const body = (await c.req.json().catch(() => null)) as { month?: unknown } | null
    const month = typeof body?.month === 'string' ? body.month : ''
    if (!isMonthKey(month)) return c.json({ error: 'รูปแบบเดือนไม่ถูกต้อง' }, 400)
    const reviewed = await readReviewedMonths(db)
    if (!reviewed.includes(month)) {
      const next = [...reviewed, month].sort()
      await setSetting(db, REVIEWED_MONTHS_KEY, JSON.stringify(next))
      await insertAudit(db, c.get('user').id, 'payroll_reviewed', month)
    }
    return c.json({ ok: true, month })
  })

  /* --------------------------- Branches (manager) --------------------------- */

  app.get('/api/team/available-months', async (c) => {
    const denied = await guard(c, authenticate, 'dashboard')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const db = c.get('db')
    await ensureSchema(db)
    const rows = await db
      .prepare("SELECT DISTINCT substr(day, 1, 7) AS month FROM attendance ORDER BY month DESC")
      .all<{ month: string }>()
    const lockedRaw = await getSetting(db, LOCKED_MONTHS_KEY)
    let locked: string[] = []
    if (lockedRaw) {
      try { locked = JSON.parse(lockedRaw) } catch { locked = [] }
    }
    const months = (rows.results ?? []).map((r) => r.month).filter((m) => !locked.includes(m))
    return c.json({ months })
  })

  app.get('/api/team/roster', async (c) => {
    const denied = await guard(c, authenticate, 'dashboard')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const db = c.get('db')
    await ensureSchema(db)
    const month = c.req.query('month') || ''
    const where = month ? 'WHERE substr(date,1,7) = ?' : ''
    const binds = month ? [month] : []
    const rows = await db.prepare(`SELECT date, owner_sub, shift FROM roster ${where}`).bind(...binds).all<{ date: string; owner_sub: string; shift: string }>()
    return c.json({ items: rows.results ?? [] })
  })

  app.post('/api/team/roster', async (c) => {
    const denied = await guard(c, authenticate, 'dashboard')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const db = c.get('db')
    await ensureSchema(db)
    const body = await c.req.json().catch(() => null) as { date?: string; ownerSub?: string; shift?: string } | null
    const date = body?.date?.trim() ?? ''
    const ownerSub = body?.ownerSub?.trim() ?? ''
    const shift = body?.shift?.trim() ?? ''
    if (!date || !ownerSub || !shift) return c.json({ error: 'missing fields' }, 400)
    await db.prepare('INSERT INTO roster (date, owner_sub, shift) VALUES (?,?,?) ON CONFLICT(date, owner_sub) DO UPDATE SET shift = excluded.shift').bind(date, ownerSub, shift).run()
    return c.json({ ok: true })
  })

  app.delete('/api/team/roster', async (c) => {
    const denied = await guard(c, authenticate, 'dashboard')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const db = c.get('db')
    await ensureSchema(db)
    const body = await c.req.json().catch(() => null) as { date?: string; ownerSub?: string } | null
    const date = body?.date?.trim() ?? ''
    const ownerSub = body?.ownerSub?.trim() ?? ''
    if (!date || !ownerSub) return c.json({ error: 'missing fields' }, 400)
    await db.prepare('DELETE FROM roster WHERE date = ? AND owner_sub = ?').bind(date, ownerSub).run()
    return c.json({ ok: true })
  })

  /* --------------------------- shift swap requests --------------------------- */

  app.get('/api/team/shift-swaps', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const db = c.get('db')
    await ensureSchema(db)
    const user = c.get('user')
    const status = c.req.query('status') || ''
    const manager = await isManagerOrOwner(c.req.raw, user, c.env, db)
    let sql = 'SELECT id, date, requester_sub, target_sub, reason, status, created_at, decided_by, decided_at, decision_note FROM shift_swaps'
    const binds: unknown[] = []
    const conditions: string[] = []
    if (!manager) {
      conditions.push('(requester_sub = ? OR target_sub = ?)')
      binds.push(user.id, user.id)
    }
    if (status) {
      conditions.push('status = ?')
      binds.push(status)
    }
    if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ')
    sql += ' ORDER BY created_at DESC'
    const rows = await db.prepare(sql).bind(...binds).all<{
      id: string; date: string; requester_sub: string; target_sub: string; reason: string | null; status: string; created_at: number; decided_by: string | null; decided_at: number | null; decision_note: string | null
    }>()
    return c.json({ items: rows.results ?? [] })
  })

  app.post('/api/team/shift-swaps', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const db = c.get('db')
    await ensureSchema(db)
    const user = c.get('user')
    const body = await c.req.json().catch(() => null) as { date?: string; targetSub?: string; reason?: string } | null
    const date = body?.date?.trim() ?? ''
    const targetSub = body?.targetSub?.trim() ?? ''
    const reason = body?.reason?.trim() ?? ''
    if (!date || !targetSub) return c.json({ error: 'missing fields' }, 400)
    if (targetSub === user.id) return c.json({ error: 'cannot swap with yourself' }, 400)
    const id = crypto.randomUUID()
    await db.prepare('INSERT INTO shift_swaps (id, date, requester_sub, target_sub, reason, status, created_at) VALUES (?,?,?,?,?,?,?)').bind(id, date, user.id, targetSub, reason || null, 'pending', Date.now()).run()
    await sendLinePush(c.env, targetSub, `คำขอสลับกะ: ${user.id} ขอสลับกะวันที่ ${date}${reason ? ` (${reason})` : ''}`)
    await sendWebPushToManagers(c.get('db'), c.env, 'คำขอสลับกะ', `${user.id} ขอสลับกะวันที่ ${date}`)
    return c.json({ ok: true, id })
  })

  app.post('/api/team/shift-swaps/:id/decide', async (c) => {
    const denied = await guard(c, authenticate, 'dashboard')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const db = c.get('db')
    await ensureSchema(db)
    const user = c.get('user')
    const id = c.req.param('id')
    const body = await c.req.json().catch(() => null) as { approve?: boolean; note?: string } | null
    const approve = Boolean(body?.approve)
    const note = body?.note?.trim() ?? ''
    const row = await db.prepare('SELECT id, date, requester_sub, target_sub, status FROM shift_swaps WHERE id = ?').bind(id).first<{ id: string; date: string; requester_sub: string; target_sub: string; status: string }>()
    if (!row) return c.json({ error: 'not found' }, 404)
    if (row.status !== 'pending') return c.json({ error: 'already decided' }, 400)
    const newStatus = approve ? 'approved' : 'rejected'
    await db.prepare('UPDATE shift_swaps SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?').bind(newStatus, user.id, Date.now(), note || null, id).run()
    const decisionText = approve ? 'อนุมัติ' : 'ปฏิเสธ'
    await sendLinePush(c.env, row.requester_sub, `คำขอสลับกะวันที่ ${row.date}: ${decisionText}${note ? ` (${note})` : ''}`)
    await sendWebPushToUser(c.get('db'), c.env, row.requester_sub, 'ผลคำขอสลับกะ', `วันที่ ${row.date}: ${decisionText}`)
    if (approve) {
      // Swap roster entries for that date if both exist.
      const reqRow = await db.prepare('SELECT shift FROM roster WHERE date = ? AND owner_sub = ?').bind(row.date, row.requester_sub).first<{ shift: string }>()
      const tgtRow = await db.prepare('SELECT shift FROM roster WHERE date = ? AND owner_sub = ?').bind(row.date, row.target_sub).first<{ shift: string }>()
      if (reqRow && tgtRow) {
        await db.prepare('UPDATE roster SET shift = ? WHERE date = ? AND owner_sub = ?').bind(tgtRow.shift, row.date, row.requester_sub).run()
        await db.prepare('UPDATE roster SET shift = ? WHERE date = ? AND owner_sub = ?').bind(reqRow.shift, row.date, row.target_sub).run()
      } else if (reqRow && !tgtRow) {
        await db.prepare('DELETE FROM roster WHERE date = ? AND owner_sub = ?').bind(row.date, row.requester_sub).run()
        await db.prepare('INSERT INTO roster (date, owner_sub, shift) VALUES (?,?,?)').bind(row.date, row.target_sub, reqRow.shift).run()
      } else if (!reqRow && tgtRow) {
        await db.prepare('DELETE FROM roster WHERE date = ? AND owner_sub = ?').bind(row.date, row.target_sub).run()
        await db.prepare('INSERT INTO roster (date, owner_sub, shift) VALUES (?,?,?)').bind(row.date, row.requester_sub, tgtRow.shift).run()
      }
    }
    return c.json({ ok: true })
  })

  app.get('/api/team/gps-summary', async (c) => {
    const denied = await guard(c, authenticate, 'dashboard')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const db = c.get('db')
    await ensureSchema(db)
    const branches = await db.prepare('SELECT id, name, lat, lon, radius FROM branches').all<{ id: string; name: string; lat: number; lon: number; radius: number }>()
    const out = []
    for (const b of branches.results ?? []) {
      const agg = await db.prepare('SELECT COUNT(*) AS n, AVG(lat) AS avgLat, AVG(lon) AS avgLon FROM attendance WHERE branch_id = ? AND lat IS NOT NULL AND lon IS NOT NULL').bind(b.id).first<{ n: number; avgLat: number | null; avgLon: number | null }>()
      let avgDist = null
      if (agg && agg.avgLat !== null && agg.avgLon !== null) {
        const R = 6371000
        const toRad = Math.PI / 180
        const dLat = (b.lat - agg.avgLat) * toRad
        const dLon = (b.lon - agg.avgLon) * toRad
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(agg.avgLat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2
        avgDist = Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)))
      }
      out.push({ id: b.id, name: b.name, radius: b.radius, punches: agg?.n ?? 0, avgDistance: avgDist })
    }
    return c.json({ items: out })
  })

  app.post('/api/team/attendance/cleanup', async (c) => {
    const denied = await guard(c, authenticate, 'dashboard')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const body = await c.req.json().catch(() => ({})) as { months?: number }
    const months = Math.max(1, Math.min(60, Number(body.months ?? 12)))
    const cutoff = new Date()
    cutoff.setMonth(cutoff.getMonth() - months)
    const cutoffKey = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, '0')}`
    const db = c.get('db')
    await ensureSchema(db)
    const res = await db.prepare('DELETE FROM attendance WHERE day < ?').bind(cutoffKey).run()
    await insertAudit(db, c.get('user').id, 'data_cleanup', `months=${months} cutoff=${cutoffKey}`)
    return c.json({ ok: true, deleted: res.meta?.changes ?? 0, cutoff: cutoffKey })
  })

  app.get('/api/attendance/history', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const user = c.get('user')
    const month = c.req.query('month') || new Date().toISOString().slice(0, 7)
    const db = c.get('db')
    await ensureSchema(db)
    const rows = await db.prepare('SELECT id, kind, at, day FROM attendance WHERE owner_sub = ? AND substr(day,1,7) = ? ORDER BY at DESC LIMIT 200').bind(user.id, month).all<{ id: string; kind: string; at: number; day: string }>()
    return c.json({ items: rows.results ?? [] })
  })

  app.get('/api/team/branches', async (c) => {
    const denied = await guard(c, authenticate, 'dashboard')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const db = c.get('db')
    await ensureSchema(db)
    const rows = await db
      .prepare('SELECT id, name, lat, lon, radius, kiosk, refresh_seconds, created_at FROM branches ORDER BY name')
      .all<{ id: string; name: string; lat: number; lon: number; radius: number; kiosk: number; refresh_seconds: number; created_at: number }>()
    return c.json({ branches: rows.results })
  })

  app.put('/api/team/branches', async (c) => {
    const denied = await guard(c, authenticate, 'dashboard')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const body = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    const record = body as Record<string, unknown>
    const db = c.get('db')
    await ensureSchema(db)
    if (Array.isArray(record.branches)) {
      const branches: { id: string; name: string; lat: number; lon: number; radius: number; kiosk: number; refreshSeconds: number }[] = []
      for (const entry of record.branches) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry))
          return c.json({ error: 'ข้อมูลสาขาไม่ถูกต้อง' }, 400)
        const item = entry as Record<string, unknown>
        if (typeof item.name !== 'string' || !item.name.trim())
          return c.json({ error: 'ชื่อสาขาไม่ถูกต้อง' }, 400)
        if (typeof item.lat !== 'number' || !Number.isFinite(item.lat))
          return c.json({ error: 'พิกัดไม่ถูกต้อง' }, 400)
        if (typeof item.lon !== 'number' || !Number.isFinite(item.lon))
          return c.json({ error: 'พิกัดไม่ถูกต้อง' }, 400)
        const radius = typeof item.radius === 'number' ? item.radius : 100
        if (!Number.isFinite(radius) || radius <= 0)
          return c.json({ error: 'รัศมีไม่ถูกต้อง' }, 400)
        const kiosk = item.kiosk === true || item.kiosk === 1 ? 1 : 0
        if (typeof item.refreshSeconds === 'number' && (!Number.isFinite(item.refreshSeconds) || item.refreshSeconds <= 0))
          return c.json({ error: 'อัตราการรีเฟรชไม่ถูกต้อง' }, 400)
        const refreshSeconds = typeof item.refreshSeconds === 'number' ? item.refreshSeconds : 2
        branches.push({
          id: typeof item.id === 'string' && item.id ? item.id : crypto.randomUUID(),
          name: item.name.trim(),
          lat: item.lat,
          lon: item.lon,
          radius,
          kiosk,
          refreshSeconds,
        })
      }
      await db.prepare('DELETE FROM branches').run()
      for (const branch of branches) {
        await db
          .prepare(
            'INSERT INTO branches (id, name, lat, lon, radius, kiosk, refresh_seconds, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .bind(branch.id, branch.name, branch.lat, branch.lon, branch.radius, branch.kiosk, branch.refreshSeconds, Date.now())
          .run()
      }
      await insertAudit(db, c.get('user').id, 'branches_changed', String(branches.length))
      return c.json({ branches })
    }
    return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
  })

  /* --------------------------- Edit attendance (manager) --------------------- */

  app.put('/api/team/attendance/:id', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const id = c.req.param('id')
    const body = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    const record = body as Record<string, unknown>
    const db = c.get('db')
    await ensureSchema(db)
    const existing = await db
      .prepare('SELECT id, owner_sub, kind, at, day, note FROM attendance WHERE id = ?')
      .bind(id)
      .first<{ id: string; owner_sub: string; kind: string; at: number; day: string; note: string | null }>()
    if (!existing) return c.json({ error: 'ไม่พบรายการ' }, 404)
    const targetMonth =
      typeof record.at === 'number' && Number.isFinite(record.at)
        ? dayKeyOf(record.at).slice(0, 7)
        : existing.day.slice(0, 7)
    if (
      (await monthIsLocked(db, existing.day.slice(0, 7))) ||
      (await monthIsLocked(db, targetMonth))
    )
      return c.json({ error: 'เดือนนี้ถูกล็อกแล้ว ไม่สามารถแก้ไขเวลาได้' }, 423)
    const reason = typeof record.reason === 'string' ? record.reason.trim() : ''
    if (!reason) return c.json({ error: 'กรุณาระบุเหตุผล' }, 400)
    if (reason.length > 200) return c.json({ error: 'เหตุผลยาวเกิน 200 ตัวอักษร' }, 400)
    const updates: string[] = []
    const binds: (string | number | null)[] = []
    if (record.kind !== undefined) {
      if (record.kind !== 'in' && record.kind !== 'out')
        return c.json({ error: 'ประเภทไม่ถูกต้อง' }, 400)
      updates.push('kind = ?')
      binds.push(record.kind)
    }
    if (record.at !== undefined) {
      if (typeof record.at !== 'number' || !Number.isFinite(record.at))
        return c.json({ error: 'เวลาไม่ถูกต้อง' }, 400)
      updates.push('at = ?')
      binds.push(record.at)
      updates.push('day = ?')
      binds.push(dayKeyOf(record.at))
    }
    if (record.note !== undefined) {
      if (record.note !== null && typeof record.note !== 'string')
        return c.json({ error: 'หมายเหตุไม่ถูกต้อง' }, 400)
      updates.push('note = ?')
      binds.push(record.note === null ? null : String(record.note).trim())
    }
    if (!updates.length) return c.json({ error: 'ไม่มีข้อมูลที่จะแก้ไข' }, 400)
    binds.push(id)
    await db
      .prepare(`UPDATE attendance SET ${updates.join(', ')} WHERE id = ?`)
      .bind(...binds)
      .run()
    await insertAudit(
      db,
      c.get('user').id,
      'attendance_edited',
      `${existing.owner_sub}: ${existing.kind}@${existing.at} -> ${JSON.stringify(record)} reason=${reason}`.slice(0, 500),
    )
    return c.json({ ok: true })
  })

  /* --------------------------- Trends (manager) ----------------------------- */

  app.get('/api/team/trends', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const month = c.req.query('month')
    if (!month || !isMonthKey(month)) return c.json({ error: 'เดือนไม่ถูกต้อง' }, 400)
    const db = c.get('db')
    await ensureSchema(db)
    const start = `${month}-01`
    const end = lastDayOfMonth(month)
    const rows = await db
      .prepare(
        'SELECT day, kind, COUNT(*) AS n FROM attendance WHERE day >= ? AND day <= ? GROUP BY day, kind ORDER BY day',
      )
      .bind(start, end)
      .all<{ day: string; kind: string; n: number }>()
    const byDay = new Map<string, { in: number; out: number }>()
    for (const row of rows.results) {
      const entry = byDay.get(row.day) ?? { in: 0, out: 0 }
      if (row.kind === 'in') entry.in += row.n
      else if (row.kind === 'out') entry.out += row.n
      byDay.set(row.day, entry)
    }
    const days = [...byDay.entries()].map(([day, value]) => ({
      day,
      checkIns: value.in,
      checkOuts: value.out,
    }))
    return c.json({ month, days })
  })

  /* --------------------------- Monthly summary (manager analytics) ---------- */

  app.get('/api/team/monthly-summary', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    if (!(await isManagerOrOwner(c.req.raw, c.get('user'), c.env, c.get('db')))) return c.json({ error: 'forbidden' }, 403)
    const db = c.get('db')
    await ensureSchema(db)
    const monthsParam = Number(c.req.query('months') || '6')
    const count = Math.min(12, Math.max(1, Number.isFinite(monthsParam) ? monthsParam : 6))
    const now = new Date()
    const bangkok = new Date(now.getTime() + 7 * 60 * 60 * 1000)
    const y = bangkok.getUTCFullYear()
    const m = bangkok.getUTCMonth()
    const monthList: string[] = []
    for (let i = count - 1; i >= 0; i--) {
      const total = y * 12 + m - i
      const yy = Math.floor(total / 12)
      const mm = ((total % 12) + 12) % 12
      monthList.push(`${yy}-${String(mm + 1).padStart(2, '0')}`)
    }
    const items = []
    for (const month of monthList) {
      const report = await buildTeamReport(db, c.env, `${month}-01`, month, identityMode(c.req.raw, c.env))
      const presentDays = report.members.reduce(
        (sum, member) => sum + (member.monthDays ?? []).filter((d) => d.inAt != null).length,
        0,
      )
      const lateDays = report.members.reduce(
        (sum, member) => sum + (member.monthDays ?? []).filter((d) => d.status === 'late').length,
        0,
      )
      const lateRate = presentDays > 0 ? Math.round((lateDays / presentDays) * 100) : 0
      items.push({
        month,
        otMinutes: report.totals.monthOtMinutes,
        presentDays,
        lateDays,
        lateRate,
      })
    }
    return c.json({ months: items })
  })

  /* --------------------------- QR check-in (manager) ------------------------ */

  /** Records that the employee accepted the required announcements today. */
  app.post('/api/announcements/ack', async (c) => {
    const denied = await guard(c, authenticate, 'auth')
    if (denied) return denied
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    const ids = (body as Record<string, unknown>).ids
    if (!Array.isArray(ids)) return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    const db = c.get('db')
    const user = c.get('user')
    const announcements = await readAnnouncements(db)
    const required = new Map(
      announcements
        .filter((item) => item.requireAck)
        .map((item) => [item.id, item.updatedAt]),
    )
    const day = dayKeyOf(Date.now())
    for (const id of ids) {
      if (typeof id !== 'string' || !required.has(id)) continue
      const version = required.get(id) ?? 0
      await db
        .prepare(
          `INSERT INTO qr_announcement_acks (owner_sub, announcement_id, day, acked_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(owner_sub, announcement_id, day) DO UPDATE SET acked_at = excluded.acked_at`,
        )
        .bind(user.id, `${id}:${version}`, day, Date.now())
        .run()
    }
    const acked = await ackedAnnouncementIds(db, user.id)
    return c.json({
      announcements: announcements.map((item) => ({
        ...item,
        acked: acked.has(`${item.id}:${item.updatedAt}`),
      })),
    })
  })

  app.post('/api/team/qr-token', async (c) => {
    const issued = await currentOrNewQrToken(c.get('db'), c.get('user').id)
    return c.json(issued)
  })

  /** Stable link a manager can send to another device (e.g. a shop tablet). */
  app.post('/api/team/qr-link', async (c) => {
    const db = c.get('db')
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const branchId =
      body && typeof body.branchId === 'string' ? body.branchId.trim() : ''
    let key = await getSetting(db, QR_DISPLAY_KEY_KEY)
    if (!key) {
      key = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')
      await setSetting(db, QR_DISPLAY_KEY_KEY, key)
      await insertAudit(db, c.get('user').id, 'qr_link_created', null)
    }
    const url = `${new URL(c.req.url).origin}/qr?key=${key}${branchId ? `&branch=${encodeURIComponent(branchId)}` : ''}`
    return c.json({ url, key })
  })

  /** Invalidates the old display link and creates a new one. */
  app.post('/api/team/qr-link/reset', async (c) => {
    const db = c.get('db')
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const branchId =
      body && typeof body.branchId === 'string' ? body.branchId.trim() : ''
    const key = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')
    await setSetting(db, QR_DISPLAY_KEY_KEY, key)
    await insertAudit(db, c.get('user').id, 'qr_link_reset', null)
    const url = `${new URL(c.req.url).origin}/qr?key=${key}${branchId ? `&branch=${encodeURIComponent(branchId)}` : ''}`
    return c.json({ url, key })
  })

  /** Public QR display feed for the link above; needs no LINE login. */
  app.get('/api/qr', async (c) => {
    const key = c.req.query('key') || ''
    if (!c.env.DB) return c.json({ error: 'ระบบยังไม่ได้ตั้งค่าฐานข้อมูล' }, 503)
    try {
      const db = c.env.DB!
      const result = await retryD1(async () => {
        await ensureSchema(db)
        const saved = await getSetting(db, QR_DISPLAY_KEY_KEY)
        if (!saved || !key || key !== saved) {
          const invalid = new Error('INVALID_QR_LINK')
          ;(invalid as Error & { status?: number }).status = 403
          throw invalid
        }
        const announcements = await readAnnouncements(db)
        const lastPunch = await db
          .prepare('SELECT MAX(at) AS at FROM attendance WHERE day = ?')
          .bind(dayKeyOf(Date.now()))
          .first<{ at: number | null }>()
        const tokenData = await currentOrNewQrToken(db, 'qr-link')
        // Pick the branch shown on the QR display page.
        const branchRows = await db
          .prepare('SELECT id, name, lat, lon, radius, kiosk, refresh_seconds FROM branches ORDER BY name')
          .all<{ id: string; name: string; lat: number; lon: number; radius: number; kiosk: number; refresh_seconds: number }>()
        const branchParam = c.req.query('branch')?.trim() || ''
        const storedId = await getSetting(db, 'qr_branch_id')
        const candidateId = branchParam || storedId || ''
        let branch =
          (branchRows.results ?? []).find((b) => b.id === candidateId) ||
          (branchParam ? null : (branchRows.results ?? [])[0]) ||
          null
        if (branchParam && !branch) {
          // Fall back to stored/default if the requested branch is unknown.
          branch = (branchRows.results ?? []).find((b) => b.id === storedId) ?? (branchRows.results ?? [])[0] ?? null
        }
        if (!branch) {
          const lat = await getSetting(db, 'office_lat')
          const lon = await getSetting(db, 'office_lon')
          const radius = await getSetting(db, 'office_radius')
          if (lat && lon && radius) {
            branch = { id: 'default', name: 'ออฟฟิศ', lat: Number(lat), lon: Number(lon), radius: Number(radius), kiosk: 0, refresh_seconds: 2 }
          }
        }
        return {
          tokenData,
          announcements,
          lastPunchAt: lastPunch?.at ?? 0,
          branch,
          branches: branchRows.results ?? [],
        }
      })
      return c.json({
        ...result.tokenData,
        announcements: result.announcements,
        lastPunchAt: result.lastPunchAt,
        branch: result.branch,
        branches: result.branches,
      })
    } catch (error) {
      const status = (error as Error & { status?: number })?.status
      if (status === 403) {
        return c.json({ error: 'ลิงก์ QR ไม่ถูกต้องหรือถูกยกเลิกแล้ว' }, 403)
      }
      console.error(
        JSON.stringify({
          level: 'warn',
          event: 'qr.display.d1',
          error: error instanceof Error ? error.message : String(error),
        }),
      )
      return c.json({ error: 'ฐานข้อมูลไม่พร้อม กรุณาลองใหม่' }, 503)
    }
  })

  /* ------------------------------ shift times (manager) --------------------- */

  app.get('/api/team/shifts', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const raw = await getSetting(db, 'shift_configs')
    let overrides: Record<string, unknown> = {}
    if (raw) {
      try {
        overrides = JSON.parse(raw)
      } catch {
        overrides = {}
      }
    }
    const defaults: Record<string, { start: string; late: number; forcedOut: string | null; offOnHoly: boolean }> = {
      back: { start: '05:30', late: 10, forcedOut: '12:00', offOnHoly: true },
      cashier_am: { start: '05:30', late: 10, forcedOut: '16:00', offOnHoly: false },
      cashier_pm: { start: '10:00', late: 10, forcedOut: '20:00', offOnHoly: true },
      cleaner: { start: '10:00', late: 10, forcedOut: '16:00', offOnHoly: true },
      manager: { start: '05:00', late: 60, forcedOut: '20:00', offOnHoly: true },
    }
    const allKeys = [...new Set([...Object.keys(defaults), ...Object.keys(overrides)])]
    const shifts = allKeys.map((key) => {
      const base = defaults[key] ?? { start: '09:00', late: 10, forcedOut: null, offOnHoly: false }
      const override = (overrides[key] ?? {}) as Record<string, unknown>
      return {
        key,
        start: typeof override.start === 'string' && TIME_PATTERN.test(override.start) ? override.start : base.start,
        late: typeof override.late === 'number' && Number.isFinite(override.late) ? override.late : base.late,
        forcedOut:
          override.forcedOut === null
            ? null
            : typeof override.forcedOut === 'string' && TIME_PATTERN.test(override.forcedOut)
              ? override.forcedOut
              : base.forcedOut,
        offOnHoly: typeof override.offOnHoly === 'boolean' ? override.offOnHoly : base.offOnHoly,
      }
    })
    return c.json({ shifts })
  })

  app.put('/api/team/shifts', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'ข้อมูลกะไม่ถูกต้อง' }, 400)
    const record = body as Record<string, unknown>
    if (!Array.isArray(record.shifts)) return c.json({ error: 'ข้อมูลกะไม่ถูกต้อง' }, 400)
    const shifts: Record<string, { start: string; late: number; forcedOut: string | null; offOnHoly: boolean }> = {}
    const seen = new Set<string>()
    for (const item of record.shifts) {
      if (!item || typeof item !== 'object' || Array.isArray(item))
        return c.json({ error: 'ข้อมูลกะไม่ถูกต้อง' }, 400)
      const s = item as Record<string, unknown>
      if (typeof s.key !== 'string' || !/^[a-zA-Z0-9_]+$/.test(s.key))
        return c.json({ error: 'กะไม่ถูกต้อง' }, 400)
      if (seen.has(s.key)) return c.json({ error: 'กะซ้ำ' }, 400)
      seen.add(s.key)
      if (typeof s.start !== 'string' || !TIME_PATTERN.test(s.start))
        return c.json({ error: 'รูปแบบเวลาไม่ถูกต้อง (HH:MM)' }, 400)
      if (typeof s.late !== 'number' || !Number.isFinite(s.late) || s.late < 0)
        return c.json({ error: 'ค่ามาสายไม่ถูกต้อง' }, 400)
      if (s.forcedOut !== null && (typeof s.forcedOut !== 'string' || !TIME_PATTERN.test(s.forcedOut)))
        return c.json({ error: 'รูปแบบเวลาออกงานไม่ถูกต้อง (HH:MM)' }, 400)
      if (typeof s.offOnHoly !== 'boolean')
        return c.json({ error: 'ค่าวันหยุดไม่ถูกต้อง' }, 400)
      shifts[s.key] = { start: s.start, late: s.late, forcedOut: s.forcedOut as string | null, offOnHoly: s.offOnHoly }
    }
    const db = c.get('db')
    const user = c.get('user')
    await setSetting(db, 'shift_configs', JSON.stringify(shifts))
    await insertAudit(db, user.id, 'shift_configs_changed', null)
    return c.json({ ok: true })
  })

  /* ------------------------ leave requests (manager) ------------------------ */

  app.get('/api/team/leave-requests', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const result = await db
      .prepare(
        `SELECT lr.id, lr.owner_sub, lr.day, lr.reason, lr.status, lr.created_at,
                lr.decision_note AS decisionNote,
                e.name AS name, e.picture AS picture
         FROM leave_requests lr
         LEFT JOIN employees e ON e.owner_sub = lr.owner_sub
         ORDER BY lr.created_at DESC LIMIT 50`,
      )
      .all<{
        id: string
        owner_sub: string
        day: string
        reason: string | null
        status: string
        created_at: number
        decisionNote: string | null
        name: string | null
        picture: string | null
      }>()
    return c.json({ requests: result.results })
  })

  app.post('/api/team/leave-request/decide', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    if (
      !body ||
      typeof body.id !== 'string' ||
      typeof body.approve !== 'boolean'
    )
      return c.json({ error: 'ข้อมูลการตัดสินไม่ถูกต้อง' }, 400)
    const note =
      typeof body.note === 'string' ? body.note.trim().slice(0, 200) : null
    const db = c.get('db')
    const user = c.get('user')
    const row = await db
      .prepare('SELECT owner_sub, day, status FROM leave_requests WHERE id = ?')
      .bind(body.id)
      .first<{ owner_sub: string; day: string; status: string }>()
    if (!row) return c.json({ error: 'ไม่พบคำขอ' }, 404)
    if (row.status !== 'pending')
      return c.json({ error: 'คำขอนี้ตัดสินแล้ว' }, 409)
    if (await monthIsLocked(db, row.day.slice(0, 7)))
      return c.json({ error: 'เดือนนี้ถูกล็อกแล้ว ไม่สามารถอนุมัติคำขอลาได้' }, 423)
    const status = body.approve ? 'approved' : 'rejected'
    await db
      .prepare(
        'UPDATE leave_requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?',
      )
      .bind(status, user.id, Date.now(), note, body.id)
      .run()
    if (body.approve) {
      await db
        .prepare(
          'INSERT OR REPLACE INTO leaves (owner_sub, day, created_at) VALUES (?, ?, ?)',
        )
        .bind(row.owner_sub, row.day, Date.now())
        .run()
    }
    await insertAudit(db, user.id, `leave_${status}`, `${row.owner_sub} ${row.day}`)
    // Notify the requester about the decision.
    const leaveStatusText = body.approve ? 'อนุมัติแล้ว' : 'ไม่ได้รับการอนุมัติ'
    const leaveNoteText = !body.approve && note ? ` เหตุผล: ${note}` : ''
    await sendLinePush(
      c.env,
      row.owner_sub,
      `คำขอลาวันที่ ${row.day} ${leaveStatusText}${leaveNoteText}`,
    )
    return c.json({ ok: true })
  })

  /* ----------------------- correction requests (manager) -------------------- */

  app.get('/api/team/correction-requests', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const result = await db
      .prepare(
        `SELECT cr.id, cr.owner_sub AS ownerSub, cr.record_id AS recordId, cr.day,
                cr.kind, cr.at, cr.note, cr.reason, cr.status,
                cr.created_at AS createdAt, cr.decision_note AS decisionNote,
                e.name AS name, e.picture AS picture,
                a.kind AS oldKind, a.at AS oldAt, a.note AS oldNote
         FROM correction_requests cr
         LEFT JOIN employees e ON e.owner_sub = cr.owner_sub
         LEFT JOIN attendance a ON a.id = cr.record_id
         ORDER BY cr.created_at DESC LIMIT 50`,
      )
      .all<{
        id: string
        ownerSub: string
        recordId: string | null
        day: string
        kind: string
        at: number
        note: string | null
        reason: string
        status: string
        createdAt: number
        decisionNote: string | null
        name: string | null
        picture: string | null
        oldKind: string | null
        oldAt: number | null
        oldNote: string | null
      }>()
    return c.json({ requests: result.results })
  })

  app.post('/api/team/correction-request/decide', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body.id !== 'string' || typeof body.approve !== 'boolean')
      return c.json({ error: 'ข้อมูลการตัดสินไม่ถูกต้อง' }, 400)
    const note =
      typeof body.note === 'string' ? body.note.trim().slice(0, 200) : null
    const db = c.get('db')
    const user = c.get('user')
    const row = await db
      .prepare(
        `SELECT owner_sub, record_id, day, kind, at, note, reason, status
         FROM correction_requests WHERE id = ?`,
      )
      .bind(body.id)
      .first<{
        owner_sub: string
        record_id: string | null
        day: string
        kind: string
        at: number
        note: string | null
        reason: string
        status: string
      }>()
    if (!row) return c.json({ error: 'ไม่พบคำขอ' }, 404)
    if (row.status !== 'pending')
      return c.json({ error: 'คำขอนี้ตัดสินแล้ว' }, 409)
    const targetDay = dayKeyOf(row.at)
    if (
      (await monthIsLocked(db, row.day.slice(0, 7))) ||
      (await monthIsLocked(db, targetDay.slice(0, 7)))
    )
      return c.json({ error: 'เดือนนี้ถูกล็อกแล้ว ไม่สามารถอนุมัติคำขอแก้เวลาได้' }, 423)

    if (body.approve) {
      if (row.record_id) {
        const existing = await db
          .prepare('SELECT id, owner_sub FROM attendance WHERE id = ?')
          .bind(row.record_id)
          .first<{ id: string; owner_sub: string }>()
        if (!existing || existing.owner_sub !== row.owner_sub)
          return c.json({ error: 'รายการลงเวลาที่ขอนี้ชี้ไปไม่มีอยู่แล้ว' }, 409)
        await db
          .prepare('UPDATE attendance SET kind = ?, at = ?, day = ?, note = ? WHERE id = ?')
          .bind(row.kind, row.at, targetDay, row.note, row.record_id)
          .run()
      } else {
        await db
          .prepare(
            'INSERT INTO attendance (id, owner_sub, kind, at, day, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
          .bind(
            crypto.randomUUID(),
            row.owner_sub,
            row.kind,
            row.at,
            targetDay,
            row.note,
            Date.now(),
          )
          .run()
      }
    }

    const status = body.approve ? 'approved' : 'rejected'
    await db
      .prepare(
        'UPDATE correction_requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?',
      )
      .bind(status, user.id, Date.now(), note, body.id)
      .run()
    await insertAudit(
      db,
      user.id,
      `correction_${status}`,
      `${row.owner_sub} ${row.day} ${row.kind}@${row.at}`.slice(0, 500),
    )
    // Notify the requester about the decision.
    const corrStatusText = body.approve ? 'อนุมัติแล้ว' : 'ไม่ได้รับการอนุมัติ'
    const corrNoteText = !body.approve && note ? ` เหตุผล: ${note}` : ''
    await sendLinePush(
      c.env,
      row.owner_sub,
      `คำขอแก้เวลาวันที่ ${row.day} ${corrStatusText}${corrNoteText}`,
    )
    return c.json({ ok: true })
  })

  /* ------------------------------ holidays --------------------------------- */

  app.get('/api/team/holidays', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const month = c.req.query('month')
    let query = 'SELECT day, note, created_at FROM holidays ORDER BY day'
    const binds: string[] = []
    if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      query = 'SELECT day, note, created_at FROM holidays WHERE day >= ? AND day <= ? ORDER BY day'
      binds.push(`${month}-01`, lastDayOfMonth(month))
    }
    const stmt = db.prepare(query)
    const result = binds.length ? await stmt.bind(...binds).all() : await stmt.all()
    return c.json({ holidays: result.results })
  })

  app.post('/api/team/holiday', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body.day !== 'string' || !isDayKey(body.day))
      return c.json({ error: 'วันที่ไม่ถูกต้อง' }, 400)
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 100) : null
    const db = c.get('db')
    await db
      .prepare(
        'INSERT OR REPLACE INTO holidays (day, note, created_at) VALUES (?, ?, ?)',
      )
      .bind(body.day, note, Date.now())
      .run()
    await insertAudit(db, c.get('user').id, 'holiday_set', body.day)
    return c.json({ ok: true })
  })

  app.delete('/api/team/holiday/:day', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const day = c.req.param('day')
    if (!isDayKey(day)) return c.json({ error: 'วันที่ไม่ถูกต้อง' }, 400)
    const db = c.get('db')
    await db.prepare('DELETE FROM holidays WHERE day = ?').bind(day).run()
    await insertAudit(db, c.get('user').id, 'holiday_deleted', day)
    return c.json({ ok: true })
  })

  app.put('/api/team/holiday', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body.oldDay !== 'string' || !isDayKey(body.oldDay))
      return c.json({ error: 'วันที่ไม่ถูกต้อง' }, 400)
    if (typeof body.newDay !== 'string' || !isDayKey(body.newDay))
      return c.json({ error: 'วันที่ไม่ถูกต้อง' }, 400)
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 100) : null
    const db = c.get('db')
    if (body.newDay !== body.oldDay) {
      await db.prepare('DELETE FROM holidays WHERE day = ?').bind(body.oldDay).run()
    }
    await db
      .prepare(
        'INSERT OR REPLACE INTO holidays (day, note, created_at) VALUES (?, ?, ?)',
      )
      .bind(body.newDay, note, Date.now())
      .run()
    await insertAudit(db, c.get('user').id, 'holiday_edited', `${body.oldDay} -> ${body.newDay}`)
    return c.json({ ok: true })
  })

  /* --------------------------- daily notify (10:30) -------------------------- */

  app.post('/api/team/notify-daily', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const { enabled, token } = await getLineApiSettings(db, c.env)
    if (!enabled || !token) return c.json({ error: 'ยังไม่ได้ตั้งค่า Messaging API' }, 503)
    const user = c.get('user')
    const today = dayKeyOf(Date.now())
    const report = await buildReport(c, today, today.slice(0, 7))
    const late = report.members.filter((m) => m.status === 'late')
    const absent = report.members.filter((m) => m.status === 'absent')
    const text = [
      `สรุปประจำวัน ${today}`,
      `มาสาย ${late.length} คน: ${late.map((m) => m.name).join(', ') || '-'}`,
      `ขาด ${absent.length} คน: ${absent.map((m) => m.name).join(', ') || '-'}`,
    ].join('\n')
    let response: Response
    try {
      response = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ to: user.id, messages: [{ type: 'text', text }] }),
      })
    } catch {
      return c.json({ error: 'เชื่อมต่อ LINE ไม่ได้' }, 502)
    }
    if (!response.ok) return c.json({ error: 'ส่งข้อความไม่สำเร็จ' }, 502)
    await insertAudit(db, user.id, 'daily_notify', today)
    return c.json({ ok: true })
  })

  /* --------------------------- telegram settings --------------------------- */

  app.get('/api/settings/telegram', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const enabled = await getSetting(db, 'telegram_enabled')
    const chatId = await getSetting(db, 'telegram_chat_id')
    const botToken = await getSetting(db, 'telegram_bot_token')
    return c.json({ enabled: enabled === 'true', chatId: chatId ?? '', hasToken: Boolean(botToken) })
  })

  app.put('/api/settings/telegram', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    const record = body as Record<string, unknown>
    if (typeof record.enabled !== 'boolean')
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    if (typeof record.chatId !== 'string')
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    if (record.botToken !== undefined && typeof record.botToken !== 'string')
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    const db = c.get('db')
    await setSetting(db, 'telegram_enabled', String(record.enabled))
    await setSetting(db, 'telegram_chat_id', record.chatId.trim())
    if (typeof record.botToken === 'string' && record.botToken.trim()) {
      const encrypted = await encryptTelegramToken(c.env, record.botToken.trim())
      await setSetting(db, 'telegram_bot_token', encrypted)
    }
    return c.json({ ok: true })
  })

  app.post('/api/settings/telegram/test', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const user = c.get('user')
    const enabled = await getSetting(db, 'telegram_enabled')
    const chatId = await getSetting(db, 'telegram_chat_id')
    const storedToken = await getSetting(db, 'telegram_bot_token')
    const botToken = await decryptTelegramToken(c.env, storedToken)
    if (enabled !== 'true' || !chatId || !botToken) {
      await insertAudit(db, user?.id ?? 'unknown', 'notification_test', JSON.stringify({ channel: 'telegram', ok: false, error: 'not_configured' }))
      return c.json({ error: 'ยังไม่ได้ตั้งค่า Telegram' }, 400)
    }
    try {
      const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: 'ทดสอบการแจ้งเตือนจากระบบลงเวลา' }),
      })
      if (!response.ok) {
        await insertAudit(db, user?.id ?? 'unknown', 'notification_test', JSON.stringify({ channel: 'telegram', ok: false, error: 'send_failed' }))
        return c.json({ error: 'ส่งข้อความไม่สำเร็จ' }, 502)
      }
    } catch {
      await insertAudit(db, user?.id ?? 'unknown', 'notification_test', JSON.stringify({ channel: 'telegram', ok: false, error: 'connection_failed' }))
      return c.json({ error: 'เชื่อมต่อ Telegram ไม่ได้' }, 502)
    }
    await insertAudit(db, user?.id ?? 'unknown', 'notification_test', JSON.stringify({ channel: 'telegram', ok: true }))
    return c.json({ ok: true })
  })

  /* --------------------------- line api settings --------------------------- */

  app.get('/api/settings/line', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const enabled = await getSetting(db, 'line_enabled')
    const token = await getSetting(db, 'line_channel_access_token')
    const hasToken =
      token === null
        ? Boolean(c.env.LINE_CHANNEL_ACCESS_TOKEN)
        : Boolean(token.trim())
    return c.json({ enabled: enabled === null ? true : enabled === 'true', hasToken })
  })

  app.put('/api/settings/line', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    const record = body as Record<string, unknown>
    if (typeof record.enabled !== 'boolean')
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    if (record.token !== undefined && typeof record.token !== 'string')
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    const db = c.get('db')
    await setSetting(db, 'line_enabled', String(record.enabled))
    if (typeof record.token === 'string' && record.token.trim()) {
      const encrypted = await encryptLineToken(c.env, record.token.trim())
      await setSetting(db, 'line_channel_access_token', encrypted)
    }
    return c.json({ ok: true })
  })

  app.post('/api/settings/line/test', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const user = c.get('user')
    const { enabled, token } = await getLineApiSettings(db, c.env)
    if (!enabled || !token) {
      await insertAudit(db, user?.id ?? 'unknown', 'notification_test', JSON.stringify({ channel: 'line', ok: false, error: 'not_configured' }))
      return c.json({ error: 'ยังไม่ได้ตั้งค่า LINE API' }, 400)
    }
    try {
      const response = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ to: user.id, messages: [{ type: 'text', text: 'ทดสอบการส่งข้อความ LINE' }] }),
      })
      if (!response.ok) {
        await insertAudit(db, user?.id ?? 'unknown', 'notification_test', JSON.stringify({ channel: 'line', ok: false, error: 'send_failed' }))
        return c.json({ error: 'ส่งข้อความไม่สำเร็จ' }, 502)
      }
    } catch {
      await insertAudit(db, user?.id ?? 'unknown', 'notification_test', JSON.stringify({ channel: 'line', ok: false, error: 'connection_failed' }))
      return c.json({ error: 'เชื่อมต่อ LINE ไม่ได้' }, 502)
    }
    await insertAudit(db, user?.id ?? 'unknown', 'notification_test', JSON.stringify({ channel: 'line', ok: true }))
    return c.json({ ok: true })
  })

  /* --------------------------- anomaly thresholds --------------------------- */

  app.get('/api/settings/anomalies', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const travel = await getSetting(db, 'anomaly_travel_speed_kmh')
    const shared = await getSetting(db, 'anomaly_shared_device_window_ms')
    const dup = await getSetting(db, 'anomaly_duplicate_window_ms')
    return c.json({
      travelSpeedKmh: travel ? Number(travel) : 300,
      sharedDeviceWindowMs: shared ? Number(shared) : 5 * 60 * 1000,
      duplicateWindowMs: dup ? Number(dup) : 60_000,
    })
  })

  app.put('/api/settings/anomalies', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400)
    const record = body as Record<string, unknown>
    const travel = Number(record.travelSpeedKmh)
    const shared = Number(record.sharedDeviceWindowMs)
    const dup = Number(record.duplicateWindowMs)
    if (!Number.isFinite(travel) || travel <= 0) return c.json({ error: 'ความเร็วต้องมากกว่า 0' }, 400)
    if (!Number.isFinite(shared) || shared <= 0) return c.json({ error: 'ช่วงเวลาอุปกรณ์ต้องมากกว่า 0' }, 400)
    if (!Number.isFinite(dup) || dup <= 0) return c.json({ error: 'ช่วงเวลาซ้ำต้องมากกว่า 0' }, 400)
    const db = c.get('db')
    await setSetting(db, 'anomaly_travel_speed_kmh', String(travel))
    await setSetting(db, 'anomaly_shared_device_window_ms', String(shared))
    await setSetting(db, 'anomaly_duplicate_window_ms', String(dup))
    return c.json({ ok: true })
  })

  app.get('/api/settings/notifications/health', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const rows = await db
      .prepare("SELECT id, actor_sub, action, detail, at FROM audit_log WHERE action = 'notification_test' ORDER BY at DESC LIMIT 20")
      .all<{ id: string; actor_sub: string; detail: string | null; at: number }>()
    const log = rows.results.map((r) => {
      let parsed: { channel?: string; ok?: boolean; error?: string } = {}
      try { parsed = r.detail ? JSON.parse(r.detail) : {} } catch { parsed = {} }
      return { id: r.id, channel: parsed.channel ?? 'unknown', ok: Boolean(parsed.ok), error: parsed.error ?? null, at: r.at, actor: r.actor_sub }
    })
    const last = (channel: string) => log.find((e) => e.channel === channel) ?? null
    return c.json({ telegram: last('telegram'), line: last('line'), log })
  })

  /* --------------------------- telegram bot webhook ------------------------- */

  app.post('/api/settings/telegram/webhook', async (c) => {
    const denied = await guard(c, authenticate, 'admin')
    if (denied) return denied
    const db = c.get('db')
    const storedToken = await getSetting(db, 'telegram_bot_token')
    const botToken = await decryptTelegramToken(c.env, storedToken)
    const chatId = await getSetting(db, 'telegram_chat_id')
    if (!botToken || !chatId) return c.json({ error: 'ยังไม่ได้ตั้งค่า Telegram' }, 400)
    const secret = crypto.randomUUID()
    await setSetting(db, 'telegram_webhook_secret', secret)
    const url = new URL(c.req.url).origin + '/api/telegram/webhook'
    try {
      const response = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, secret_token: secret }),
      })
      if (!response.ok) return c.json({ error: 'ตั้งค่า webhook ไม่สำเร็จ' }, 502)
    } catch {
      return c.json({ error: 'เชื่อมต่อ Telegram ไม่ได้' }, 502)
    }
    return c.json({ ok: true, url })
  })

  app.post('/api/telegram/webhook', async (c) => {
    const db = c.env.DB
    if (!db) return c.json({ ok: false, error: 'database unavailable' }, 503)
    await ensureSchema(db)

    // Basic per-IP rate limiting.
    const ip =
      c.req.header('CF-Connecting-IP') ||
      c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ||
      'unknown'
    if (!(await checkRateLimit(db, `telegram_webhook:${ip}`, 30))) {
      return c.json({ ok: false, error: 'too many requests' }, 429)
    }

    const secret = await getSetting(db, 'telegram_webhook_secret')
    if (!secret) return c.json({ ok: false, error: 'webhook not configured' }, 401)
    const header = c.req.header('X-Telegram-Bot-Api-Secret-Token')
    if (header !== secret) return c.json({ ok: false, error: 'invalid secret' }, 401)

    const configuredChat = await getSetting(db, 'telegram_chat_id')
    if (!configuredChat) return c.json({ ok: false, error: 'chat not configured' }, 400)
    const botToken = await decryptTelegramToken(c.env, await getSetting(db, 'telegram_bot_token'))
    if (!botToken) return c.json({ ok: false, error: 'token not configured' }, 400)

    const update: unknown = await c.req.json().catch(() => null)
    if (!update || typeof update !== 'object' || Array.isArray(update))
      return c.json({ ok: true })
    const record = update as Record<string, unknown>
    const message =
      record.message && typeof record.message === 'object' && !Array.isArray(record.message)
        ? (record.message as Record<string, unknown>)
        : null
    if (!message || typeof message.text !== 'string') return c.json({ ok: true })
    const chat =
      message.chat && typeof message.chat === 'object' && !Array.isArray(message.chat)
        ? (message.chat as Record<string, unknown>)
        : null
    const chatId = chat && typeof chat.id === 'number' ? chat.id : null
    if (chatId === null) return c.json({ ok: true })
    if (String(chatId) !== configuredChat.trim()) return c.json({ ok: true })
    const text = message.text.trim()
    const today = dayKeyOf(Date.now())
    const parts = text.split(/\s+/)
    const command = (parts[0] || '').split('@')[0].toLowerCase()
    const args = parts.slice(1).join(' ').trim()
    let reply = ''
    if (command === '/start' || command === '/help') {
      reply =
        'คำสั่งที่ใช้ได้:\n' +
        '/today - สรุปวันนี้\n' +
        '/summary - สรุปรายละเอียดพนักงาน\n' +
        '/download - ลิงก์ดาวน์โหลดสรุป (PDF)\n' +
        '/qr - ลิงก์แสดง QR ลงเวลา\n' +
        '/qrreset - สร้างลิงก์ QR ใหม่\n' +
        '/health - สถานะระบบ\n' +
        '/announcements - ดูประกาศ\n' +
        '/announce <ข้อความ> - เพิ่มประกาศ\n' +
        '/editannounce <id> <ข้อความ> - แก้ไขประกาศ\n' +
        '/delannounce <id> - ลบประกาศ\n' +
        '/requests - ดูคำขอลารอพิจารณา\n' +
        '/lineon - เปิด LINE API\n' +
        '/lineoff - ปิด LINE API\n' +
        '/lineset <token> - แก้ไข LINE API token\n' +
        '/linestatus - สถานะ LINE API\n' +
        '/approve <L|C> <id> [เหตุผล] - อนุมัติคำขอ (L=ลา C=แก้เวลา)\n' +
        '/reject <L|C> <id> [เหตุผล] - ปฏิเสธคำขอ\n' +
        '/help - แสดงคำสั่ง'
    } else if (command === '/health') {
      reply = `ระบบปกติ (${today})`
    } else if (command === '/today') {
      const report = await buildTeamReport(db, c.env, today, today.slice(0, 7), 'line')
      const late = report.members.filter((member) => member.status === 'late')
      const absent = report.members.filter((member) => member.status === 'absent')
      reply = `สรุป ${today}\nมาสาย ${late.length} คน\nขาด ${absent.length} คน`
    } else if (command === '/summary') {
      const month = today.slice(0, 7)
      const report = await buildTeamReport(db, c.env, today, month, 'line')
      const present = report.members.filter((m) => m.day.records.length > 0).length
      const late = report.members.filter((m) => m.status === 'late').length
      const absent = report.members.filter((m) => m.status === 'absent').length
      const onLeave = report.members.filter((m) => m.status === 'leave').length
      reply =
        `สรุปเดือน ${month}\n` +
        `พนักงาน ${report.members.length} คน\n` +
        `มาวันนี้ ${present} คน · สาย ${late} · ขาด ${absent} · ลา ${onLeave}\n` +
        `รวมนาทีเดือนนี้ ${report.totals.monthMinutes} · OT ${report.totals.monthOtMinutes}\n` +
        `เปิดหน้าสรุป: ${new URL(c.req.url).origin}/summary`
    } else if (command === '/download') {
      reply = `ดาวน์โหลดสรุป (PDF/A5) ได้ที่:\n${new URL(c.req.url).origin}/summary`
    } else if (command === '/qr') {
      let key = await getSetting(db, QR_DISPLAY_KEY_KEY)
      if (!key) {
        key = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')
        await setSetting(db, QR_DISPLAY_KEY_KEY, key)
        await insertAudit(db, 'telegram', 'qr_link_created', null)
      }
      const url = `${new URL(c.req.url).origin}/qr?key=${key}`
      reply = `ลิงก์แสดง QR ลงเวลา:\n${url}`
    } else if (command === '/qrreset') {
      const key = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')
      await setSetting(db, QR_DISPLAY_KEY_KEY, key)
      await insertAudit(db, 'telegram', 'qr_link_reset', null)
      const url = `${new URL(c.req.url).origin}/qr?key=${key}`
      reply = `สร้างลิงก์ QR ใหม่แล้ว:\n${url}`
    } else if (command === '/announcements') {
      const items = await readAnnouncements(db)
      if (items.length === 0) reply = 'ยังไม่มีประกาศ'
      else reply = items.map((item) => `${item.id.slice(0, 8)}: ${item.text}`).join('\n')
    } else if (command === '/announce') {
      if (!args) {
        reply = 'กรุณาระบุข้อความประกาศ'
      } else if (args.length > QR_ANNOUNCEMENT_MAX) {
        reply = `ข้อความประกาศยาวเกิน ${QR_ANNOUNCEMENT_MAX} ตัวอักษร`
      } else {
        const items = await readAnnouncements(db)
        if (items.length >= QR_ANNOUNCEMENT_MAX_ITEMS) {
          reply = `เพิ่มประกาศได้ไม่เกิน ${QR_ANNOUNCEMENT_MAX_ITEMS} รายการ`
        } else {
          items.push({
            id: crypto.randomUUID(),
            text: args,
            requireAck: false,
            updatedAt: Date.now(),
            expiresAt: null,
          })
          await setSetting(db, QR_ANNOUNCEMENTS_KEY, JSON.stringify(items))
          await insertAudit(db, 'telegram', 'qr_announcements_changed', args.slice(0, 500))
          reply = 'เพิ่มประกาศแล้ว'
        }
      }
    } else if (command === '/editannounce') {
      const [idPrefix, ...rest] = args.split(/\s+/)
      const newText = rest.join(' ').trim()
      if (!idPrefix || !newText) {
        reply = 'ใช้: /editannounce <id> <ข้อความ>'
      } else if (newText.length > QR_ANNOUNCEMENT_MAX) {
        reply = `ข้อความประกาศยาวเกิน ${QR_ANNOUNCEMENT_MAX} ตัวอักษร`
      } else {
        const items = await readAnnouncements(db)
        const index = items.findIndex((item) => item.id.startsWith(idPrefix))
        if (index === -1) {
          reply = 'ไม่พบประกาศนี้'
        } else {
          items[index] = {
            ...items[index],
            text: newText,
            updatedAt: Date.now(),
          }
          await setSetting(db, QR_ANNOUNCEMENTS_KEY, JSON.stringify(items))
          await insertAudit(db, 'telegram', 'qr_announcements_changed', newText.slice(0, 500))
          reply = 'แก้ไขประกาศแล้ว'
        }
      }
    } else if (command === '/delannounce') {
      const idPrefix = args.trim()
      if (!idPrefix) {
        reply = 'ใช้: /delannounce <id>'
      } else {
        const items = await readAnnouncements(db)
        const next = items.filter((item) => !item.id.startsWith(idPrefix))
        if (next.length === items.length) {
          reply = 'ไม่พบประกาศนี้'
        } else {
          await setSetting(db, QR_ANNOUNCEMENTS_KEY, JSON.stringify(next))
          await insertAudit(db, 'telegram', 'qr_announcements_changed', null)
          reply = 'ลบประกาศแล้ว'
        }
      }
    } else if (command === '/requests') {
      const leaveRows = await db
        .prepare(
          `SELECT lr.id, lr.owner_sub, lr.day, lr.reason, e.name
           FROM leave_requests lr LEFT JOIN employees e ON e.owner_sub = lr.owner_sub
           WHERE lr.status = 'pending' ORDER BY lr.created_at DESC LIMIT 20`,
        )
        .all<{ id: string; owner_sub: string; day: string; reason: string | null; name: string | null }>()
      const corrRows = await db
        .prepare(
          `SELECT cr.id, cr.owner_sub, cr.day, cr.kind, cr.at, cr.reason, e.name
           FROM correction_requests cr LEFT JOIN employees e ON e.owner_sub = cr.owner_sub
           WHERE cr.status = 'pending' ORDER BY cr.created_at DESC LIMIT 20`,
        )
        .all<{ id: string; owner_sub: string; day: string; kind: string; at: number; reason: string; name: string | null }>()
      const lines: string[] = []
      if (leaveRows.results.length > 0) {
        lines.push('คำขอลา:')
        for (const r of leaveRows.results) {
          lines.push(`L:${r.id.slice(0, 8)} ${r.name ?? r.owner_sub} · ${r.day}${r.reason ? ' · ' + r.reason : ''}`)
        }
      }
      if (corrRows.results.length > 0) {
        lines.push('คำขอแก้เวลา:')
        for (const r of corrRows.results) {
          const d = new Date(r.at)
          const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
          lines.push(
            `C:${r.id.slice(0, 8)} ${r.name ?? r.owner_sub} · ${r.day} ${r.kind === 'in' ? 'เข้า' : 'ออก'} ${timeStr}${r.reason ? ' · ' + r.reason : ''}`,
          )
        }
      }
      reply = lines.length > 0 ? lines.join('\n') : 'ไม่มีคำขอลารอพิจารณา'
    } else if (command === '/approve' || command === '/reject') {
      const typeToken = (parts[1] || '').toUpperCase()
      const idPrefix = parts[2] || ''
      const note = parts.slice(3).join(' ').trim() || null
      const approve = command === '/approve'
      if ((typeToken !== 'L' && typeToken !== 'C') || !idPrefix) {
        reply = 'ใช้: /approve <L|C> <id> หรือ /reject <L|C> <id> [เหตุผล]'
      } else if (typeToken === 'L') {
        const rows = await db
          .prepare("SELECT id, owner_sub, day, status FROM leave_requests WHERE status = 'pending'")
          .all<{ id: string; owner_sub: string; day: string; status: string }>()
        const matches = rows.results.filter((r) => r.id === idPrefix || r.id.startsWith(idPrefix))
        if (matches.length === 0) {
          reply = 'ไม่พบคำขอลาที่รอพิจารณา'
        } else if (matches.length > 1) {
          reply = 'พบหลายคำขอ โปรดใช้ id เต็ม'
        } else {
          const row = matches[0]
          if (await monthIsLocked(db, row.day.slice(0, 7))) {
            reply = 'เดือนนี้ถูกล็อกแล้ว ไม่สามารถตัดสินได้'
          } else {
            const status = approve ? 'approved' : 'rejected'
            await db
              .prepare(
                'UPDATE leave_requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?',
              )
              .bind(status, 'telegram', Date.now(), note, row.id)
              .run()
            if (approve) {
              await db
                .prepare('INSERT OR REPLACE INTO leaves (owner_sub, day, created_at) VALUES (?, ?, ?)')
                .bind(row.owner_sub, row.day, Date.now())
                .run()
            }
            await insertAudit(db, 'telegram', `leave_${status}`, `${row.owner_sub} ${row.day}`)
            const leaveStatusText = approve ? 'อนุมัติแล้ว' : 'ไม่ได้รับการอนุมัติ'
            const leaveNoteText = !approve && note ? ` เหตุผล: ${note}` : ''
            await sendLinePush(c.env, row.owner_sub, `คำขอลาวันที่ ${row.day} ${leaveStatusText}${leaveNoteText}`)
            reply = approve ? 'อนุมัติคำขอลาแล้ว' : 'ปฏิเสธคำขอลาแล้ว'
          }
        }
      } else {
        const rows = await db
          .prepare(
            "SELECT id, owner_sub, record_id, day, kind, at, note, reason, status FROM correction_requests WHERE status = 'pending'",
          )
          .all<{
            id: string
            owner_sub: string
            record_id: string | null
            day: string
            kind: string
            at: number
            note: string | null
            reason: string
            status: string
          }>()
        const matches = rows.results.filter((r) => r.id === idPrefix || r.id.startsWith(idPrefix))
        if (matches.length === 0) {
          reply = 'ไม่พบคำขอแก้เวลาที่รอพิจารณา'
        } else if (matches.length > 1) {
          reply = 'พบหลายคำขอ โปรดใช้ id เต็ม'
        } else {
          const row = matches[0]
          const targetDay = dayKeyOf(row.at)
          if (
            (await monthIsLocked(db, row.day.slice(0, 7))) ||
            (await monthIsLocked(db, targetDay.slice(0, 7)))
          ) {
            reply = 'เดือนนี้ถูกล็อกแล้ว ไม่สามารถตัดสินได้'
          } else {
            if (approve) {
              if (row.record_id) {
                const existing = await db
                  .prepare('SELECT id, owner_sub FROM attendance WHERE id = ?')
                  .bind(row.record_id)
                  .first<{ id: string; owner_sub: string }>()
                if (!existing || existing.owner_sub !== row.owner_sub) {
                  reply = 'รายการลงเวลาที่ขอนี้ชี้ไปไม่มีอยู่แล้ว'
                } else {
                  await db
                    .prepare('UPDATE attendance SET kind = ?, at = ?, day = ?, note = ? WHERE id = ?')
                    .bind(row.kind, row.at, targetDay, row.note, row.record_id)
                    .run()
                }
              } else {
                await db
                  .prepare(
                    'INSERT INTO attendance (id, owner_sub, kind, at, day, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
                  )
                  .bind(crypto.randomUUID(), row.owner_sub, row.kind, row.at, targetDay, row.note, Date.now())
                  .run()
              }
            }
            if (!reply) {
              const status = approve ? 'approved' : 'rejected'
              await db
                .prepare(
                  'UPDATE correction_requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?',
                )
                .bind(status, 'telegram', Date.now(), note, row.id)
                .run()
              await insertAudit(
                db,
                'telegram',
                `correction_${status}`,
                `${row.owner_sub} ${row.day} ${row.kind}@${row.at}`.slice(0, 500),
              )
              const corrStatusText = approve ? 'อนุมัติแล้ว' : 'ไม่ได้รับการอนุมัติ'
              const corrNoteText = !approve && note ? ` เหตุผล: ${note}` : ''
              await sendLinePush(c.env, row.owner_sub, `คำขอแก้เวลาวันที่ ${row.day} ${corrStatusText}${corrNoteText}`)
              reply = approve ? 'อนุมัติคำขอแก้เวลาแล้ว' : 'ปฏิเสธคำขอแก้เวลาแล้ว'
            }
          }
        }
      }
    } else if (
      command === '/line' ||
      command === '/lineapi' ||
      command === '/lineon' ||
      command === '/lineoff' ||
      command === '/lineset' ||
      command === '/linestatus' ||
      command === '/lineclear'
    ) {
      let action = ''
      let rest = args
      if (command === '/lineon') action = 'on'
      else if (command === '/lineoff') action = 'off'
      else if (command === '/lineset') action = 'set'
      else if (command === '/linestatus') action = 'status'
      else if (command === '/lineclear') action = 'clear'
      else {
        const [sub, ...parts] = args.split(/\s+/)
        action = (sub || '').toLowerCase()
        rest = parts.join(' ').trim()
      }
      if (action === 'on') {
        await setSetting(db, 'line_enabled', 'true')
        reply = 'เปิด LINE API แล้ว'
      } else if (action === 'off') {
        await setSetting(db, 'line_enabled', 'false')
        reply = 'ปิด LINE API แล้ว'
      } else if (action === 'set') {
        if (!rest) {
          reply = 'ใช้: /lineset <token> หรือ /line set <token>'
        } else {
          const encrypted = await encryptLineToken(c.env, rest)
          await setSetting(db, 'line_channel_access_token', encrypted)
          await setSetting(db, 'line_enabled', 'true')
          reply = 'บันทึก LINE API token แล้ว และเปิดใช้งาน'
        }
      } else if (action === 'clear') {
        await setSetting(db, 'line_channel_access_token', '')
        await setSetting(db, 'line_enabled', 'false')
        reply = 'ลบ LINE API token และปิดใช้งานแล้ว'
      } else if (action === 'status') {
        const { enabled, token } = await getLineApiSettings(db, c.env)
        const hasToken = Boolean(token)
        reply = `LINE API: ${enabled ? 'เปิด' : 'ปิด'}\nToken: ${hasToken ? 'มี' : 'ไม่มี'}`
      } else {
        reply = 'ใช้: /line on | /line off | /line set <token> | /line status'
      }
    } else {
      reply = 'ไม่รู้จักคำสั่ง พิมพ์ /help เพื่อดูคำสั่ง'
    }
    await sendTelegramMessage(botToken, chatId, reply)
    return c.json({ ok: true })
  })

  app.notFound((c) =>
    c.req.path === '/api' || c.req.path.startsWith('/api/')
      ? c.json({ error: 'Endpoint not found.' }, 404)
      : c.env.ASSETS.fetch(c.req.raw),
  )
  app.onError(async (err, c) => {
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'app.unhandled',
        path: c.req.path,
        method: c.req.method,
        error:
          err instanceof Error
            ? { name: err.name, message: err.message, stack: err.stack }
            : String(err),
      }),
    )
    await recordError(c.env.DB, {
      event: 'app.unhandled',
      path: c.req.path,
      method: c.req.method,
      userId: c.get('user')?.id ?? null,
      error: err,
    })
    await notifyErrorAlert(
      c.env,
      'app.unhandled',
      c.req.path,
      err instanceof Error ? err.message : String(err),
    )
    return Response.json(
      { error: 'เกิดข้อผิดพลาดในระบบ กรุณาลองอีกครั้ง' },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } },
    )
  },
  )
  return app
}

let lastErrorAlertAt = 0

/** Sends a LINE alert to managers for a new system error, at most once per minute. */
export async function notifyErrorAlert(
  env: Env,
  event: string,
  path: string | null,
  message: string,
): Promise<void> {
  const db = env.DB
  const { enabled, token } = await getLineApiSettings(db, env)
  if (!enabled || !token) return
  const now = Date.now()
  if (now - lastErrorAlertAt < 60_000) return
  if (env.DB) {
    try {
      const last = await getSetting(env.DB, 'error_alert_at')
      if (last && now - Number(last) < 60_000) return
      await setSetting(env.DB, 'error_alert_at', String(now))
    } catch {
      // Alert even when D1 is unavailable.
    }
  }
  lastErrorAlertAt = now
  const recipients = Array.from(new Set([...managerIds(env), ...(await readStoredManagerIds(env.DB))]))
  if (recipients.length === 0) return
  const text = `แจ้งเตือนข้อผิดพลาดในระบบ\n${event}${path ? ` ${path}` : ''}\n${message.slice(0, 300)}`
  await Promise.all(
    recipients.map(async (to) => {
      try {
        await fetch('https://api.line.me/v2/bot/message/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ to, messages: [{ type: 'text', text }] }),
        })
      } catch {
        // Ignore individual delivery failures.
      }
    }),
  )
  await sendTelegramIfEnabled(env, text)
}

export async function runDailyNotify(env: Env): Promise<void> {
  const db = env.DB
  if (!db) return
  await ensureSchema(db)
  const { enabled, token } = await getLineApiSettings(db, env)
  if (!enabled || !token) return
  const today = dayKeyOf(Date.now())
  const month = today.slice(0, 7)
  const report = await buildTeamReport(db, env, today, month, 'line')
  const late = report.members.filter((member) => member.status === 'late')
  const absent = report.members.filter((member) => member.status === 'absent')
  const text = [
    `สรุปประจำวัน ${today}`,
    `มาสาย ${late.length} คน: ${late.map((member) => member.name).join(', ') || '-'}`,
    `ขาด ${absent.length} คน: ${absent.map((member) => member.name).join(', ') || '-'}`,
  ].join('\n')
  const recipients = (env.MANAGER_LINE_IDS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  for (const recipient of recipients) {
    try {
      await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ to: recipient, messages: [{ type: 'text', text }] }),
      })
    } catch {
      // Ignore individual delivery failures.
    }
  }
  await sendTelegramIfEnabled(env, text)
  await insertAudit(db, recipients[0] ?? 'system', 'daily_notify_auto', today)
}

function telegramSecret(env: Env): string | null {
  return env.TELEGRAM_ENCRYPTION_KEY || env.LINE_CHANNEL_ACCESS_TOKEN || null
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function telegramCryptoKey(env: Env): Promise<CryptoKey | null> {
  const secret = telegramSecret(env)
  if (!secret) return null
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: new TextEncoder().encode('telegram-bot-token'),
      iterations: 100_000,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

async function encryptTelegramToken(env: Env, token: string): Promise<string> {
  const key = await telegramCryptoKey(env)
  if (!key) return token
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(token),
  )
  return `enc:v1:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(encrypted))}`
}

async function decryptTelegramToken(env: Env, value: string | null): Promise<string | null> {
  if (!value) return null
  if (!value.startsWith('enc:v1:')) return value
  const key = await telegramCryptoKey(env)
  if (!key) return null
  const parts = value.split(':')
  if (parts.length !== 4) return null
  try {
    const iv = base64ToBytes(parts[2])
    const encrypted = base64ToBytes(parts[3])
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, encrypted)
    return new TextDecoder().decode(decrypted)
  } catch {
    return null
  }
}

function lineSecret(env: Env): string | null {
  return env.LINE_ENCRYPTION_KEY || env.TELEGRAM_ENCRYPTION_KEY || env.LINE_CHANNEL_ACCESS_TOKEN || null
}

async function lineCryptoKey(env: Env): Promise<CryptoKey | null> {
  const secret = lineSecret(env)
  if (!secret) return null
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: new TextEncoder().encode('line-channel-access-token'),
      iterations: 100_000,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

async function encryptLineToken(env: Env, token: string): Promise<string> {
  const key = await lineCryptoKey(env)
  if (!key) return token
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(token),
  )
  return `enc:v1:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(encrypted))}`
}

async function decryptLineToken(env: Env, value: string | null): Promise<string | null> {
  if (!value) return null
  if (!value.startsWith('enc:v1:')) return value
  const key = await lineCryptoKey(env)
  if (!key) return null
  const parts = value.split(':')
  if (parts.length !== 4) return null
  try {
    const iv = base64ToBytes(parts[2])
    const encrypted = base64ToBytes(parts[3])
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, encrypted)
    return new TextDecoder().decode(decrypted)
  } catch {
    return null
  }
}

async function sendTelegramMessage(
  botToken: string,
  chatId: string | number,
  text: string,
): Promise<void> {
  try {
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    })
  } catch {
    // Ignore delivery failures.
  }
}

/** Reads the effective LINE Messaging API settings, falling back to env. */
async function getLineApiSettings(
  db: D1Database | null | undefined,
  env: Env,
): Promise<{ enabled: boolean; token: string | null }> {
  if (!db) {
    return { enabled: true, token: env.LINE_CHANNEL_ACCESS_TOKEN ?? null }
  }
  try {
    await ensureSchema(db)
  } catch {
    // Fall through to env-based settings.
  }
  let enabledRaw: string | null = null
  let tokenRaw: string | null = null
  try {
    enabledRaw = await getSetting(db, 'line_enabled')
    tokenRaw = await getSetting(db, 'line_channel_access_token')
  } catch {
    return { enabled: true, token: env.LINE_CHANNEL_ACCESS_TOKEN ?? null }
  }
  const enabled = enabledRaw === null ? true : enabledRaw === 'true'
  const token =
    tokenRaw === null
      ? (env.LINE_CHANNEL_ACCESS_TOKEN ?? null)
      : ((await decryptLineToken(env, tokenRaw))?.trim() || null)
  return { enabled, token }
}

function toBase64UrlBytes(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function ensureVapidKeys(db: D1Database): Promise<{ publicKey: string; privateKey: string; subject: string }> {
  await ensureSchema(db)
  let publicKey = await getSetting(db, 'vapid_public_key')
  let privateKey = await getSetting(db, 'vapid_private_key')
  let subject = await getSetting(db, 'vapid_subject')
  if (!publicKey || !privateKey) {
    const keyPair = (await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair
    const publicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey) as ArrayBuffer)
    const jwk = (await crypto.subtle.exportKey('jwk', keyPair.privateKey)) as { d?: string }
    publicKey = toBase64UrlBytes(publicRaw)
    privateKey = jwk.d ?? ''
    subject = subject || 'mailto:admin@checkin.local'
    await setSetting(db, 'vapid_public_key', publicKey)
    await setSetting(db, 'vapid_private_key', privateKey)
    await setSetting(db, 'vapid_subject', subject)
  }
  return { publicKey, privateKey, subject: subject || 'mailto:admin@checkin.local' }
}

async function sendWebPushToSubscription(
  db: D1Database,
  env: Env,
  row: { endpoint: string; p256dh: string; auth: string },
  title: string,
  body: string,
): Promise<void> {
  try {
    const vapid = await ensureVapidKeys(db)
    const subscription = {
      endpoint: row.endpoint,
      expirationTime: null,
      keys: { p256dh: row.p256dh, auth: row.auth },
    }
    const payload = await buildPushPayload(
      { data: { title, body, url: '/' } },
      subscription,
      vapid,
    )
    const response = await fetch(row.endpoint, {
      method: payload.method,
      headers: payload.headers,
      body: payload.body,
    })
    if (response.status === 404 || response.status === 410) {
      await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(row.endpoint).run()
    }
  } catch {
    // Ignore delivery failures.
  }
}

async function sendWebPushToManagers(db: D1Database, env: Env, title: string, body: string): Promise<void> {
  if (!db) return
  await ensureSchema(db)
  const rows = await db
    .prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE is_manager = 1')
    .all<{ endpoint: string; p256dh: string; auth: string }>()
  for (const row of rows.results ?? []) {
    await sendWebPushToSubscription(db, env, row, title, body)
  }
}

async function sendWebPushToUser(db: D1Database, env: Env, userSub: string, title: string, body: string): Promise<void> {
  if (!db) return
  await ensureSchema(db)
  const rows = await db
    .prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_sub = ?')
    .bind(userSub)
    .all<{ endpoint: string; p256dh: string; auth: string }>()
  for (const row of rows.results ?? []) {
    await sendWebPushToSubscription(db, env, row, title, body)
  }
}

/** Sends a LINE push message to a single user. Silently ignores failures. */
async function sendLinePush(env: Env, to: string, text: string): Promise<void> {
  const db = env.DB
  const { enabled, token } = await getLineApiSettings(db, env)
  if (!enabled || !token || !to) return
  try {
    await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ to, messages: [{ type: 'text', text }] }),
    })
  } catch {
    // Ignore delivery failures.
  }
}

async function sendTelegramIfEnabled(env: Env, text: string): Promise<void> {
  if (!env.DB) return
  try {
    const enabled = await getSetting(env.DB, 'telegram_enabled')
    if (enabled !== 'true') return
    const storedToken = await getSetting(env.DB, 'telegram_bot_token')
    const botToken = await decryptTelegramToken(env, storedToken)
    const chatId = await getSetting(env.DB, 'telegram_chat_id')
    if (!botToken || !chatId) return
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    })
  } catch {
    // Ignore Telegram delivery failures.
  }
}

export async function runDailyBackup(env: Env): Promise<void> {
  const db = env.DB
  if (!db) return
  await ensureSchema(db)
  const now = Date.now()
  const payload = JSON.stringify({
    attendance: await db.prepare('SELECT * FROM attendance').all(),
    employees: await db.prepare('SELECT * FROM employees').all(),
    settings: await db.prepare('SELECT * FROM settings').all(),
    branches: await db.prepare('SELECT * FROM branches').all(),
  })
  await db
    .prepare('INSERT INTO backups (id, created_at, kind, payload) VALUES (?, ?, ?, ?)')
    .bind(crypto.randomUUID(), now, 'daily', payload)
    .run()
  await db
    .prepare('DELETE FROM backups WHERE created_at < ?')
    .bind(now - 7 * 24 * 60 * 60 * 1000)
    .run()
  // Mirror the backup to R2 when available for durable storage.
  if (env.FILES) {
    try {
      const key = `backups/daily-${new Date(now).toISOString().slice(0, 10)}.json`
      await env.FILES.put(key, payload, {
        httpMetadata: { contentType: 'application/json' },
      })
    } catch {
      // Ignore R2 backup failures.
    }
  }
  await insertAudit(db, 'system', 'daily_backup', new Date(now).toISOString())
}

export async function runMonthlyPayrollExport(env: Env): Promise<void> {
  const db = env.DB
  if (!db) return
  await ensureSchema(db)
  const now = Date.now()
  const bangkok = new Date(now + 7 * 60 * 60 * 1000)
  bangkok.setUTCMonth(bangkok.getUTCMonth() - 1)
  const month = `${bangkok.getUTCFullYear()}-${String(bangkok.getUTCMonth() + 1).padStart(2, '0')}`
  try {
    const report = await buildTeamReport(db, env, `${month}-01`, month, 'line')
    const csv = buildPayrollCsv(report)
    const lockedRaw = await getSetting(db, LOCKED_MONTHS_KEY)
    let locked: string[] = []
    if (lockedRaw) {
      try {
        locked = JSON.parse(lockedRaw)
      } catch {
        locked = []
      }
    }
    if (!locked.includes(month)) {
      const next = [...locked, month].sort()
      await setSetting(db, LOCKED_MONTHS_KEY, JSON.stringify(next))
      await insertAudit(db, 'system', 'locked_months_changed', next.join(', '))
    }
    await insertAudit(db, 'system', 'payroll_exported', month)
    if (env.FILES) {
      await env.FILES.put(`payroll/${month}.csv`, csv, { httpMetadata: { contentType: 'text/csv' } })
    }
  } catch {
    // Ignore scheduled payroll export failures.
  }
}
