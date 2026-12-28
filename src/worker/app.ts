import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type {
  AttendanceStatus,
  AttendanceUser,
  PunchKind,
  TeamMember,
  TeamReport,
} from '../shared/types'
import { canManage, channelIds, currentUser, identityMode, managerIds, type Env } from './auth'
import {
  dayKeyOf,
  emptyDay,
  ensureSchema,
  getSetting,
  isDayKey,
  isMonthKey,
  lastDayOfMonth,
  monthKeyOf,
  seedPreviewTeam,
  setSetting,
  summarizeDay,
  summarizeDays,
  upsertEmployee,
  type AttendanceRow,
  type EmployeeRow,
} from './db'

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
const BANGKOK_OFFSET = 7 * 60 * 60 * 1000

type TeamRow = AttendanceRow & { owner_sub: string }

/** Minutes since midnight in Bangkok for a timestamp. */
function bangkokMinutes(at: number): number {
  const shifted = new Date(at + BANGKOK_OFFSET)
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes()
}

function parseTime(value: string): number {
  const [hours, minutes] = value.split(':').map(Number)
  return hours! * 60 + minutes!
}

/** 0 = Sunday. Lunch time avoids any day-boundary rounding. */
function weekdayOf(day: string): number {
  return new Date(`${day}T12:00:00+07:00`).getUTCDay()
}

function readKind(body: unknown): { kind: PunchKind; note: string | null } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const record = body as Record<string, unknown>
  if (Object.keys(record).some((key) => key !== 'kind' && key !== 'note')) {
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
  return { kind: record.kind, note }
}

/** Requires a signed-in user, a database, and the manager role. */
async function guard(
  c: Context<AppContext>,
  authenticate: Authenticate,
  needManager: boolean,
): Promise<Response | null> {
  const user = await authenticate(c.req.raw, c.env)
  if (!user) return c.json({ error: 'ต้องเข้าสู่ระบบด้วย LINE ก่อนใช้งาน' }, 401)
  if (needManager && !canManage(c.req.raw, user, c.env))
    return c.json({ error: 'หน้านี้สำหรับหัวหน้าทีมเท่านั้น' }, 403)
  if (!['GET', 'HEAD'].includes(c.req.method)) {
    const origin = c.req.header('Origin')
    const self = new URL(c.req.url).origin
    if (origin && origin !== self)
      return c.json({ error: 'ปฏิเสธคำขอจากโดเมนอื่น' }, 403)
  }
  if (!c.env.DB) return c.json({ error: 'ระบบยังไม่ได้ตั้งค่าฐานข้อมูล' }, 503)
  await ensureSchema(c.env.DB)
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
  },
): AttendanceStatus {
  if (member.day.records.length > 0 && member.day.inAt) {
    return bangkokMinutes(member.day.inAt) > options.startMinutes
      ? 'late'
      : 'on-time'
  }
  if (options.onLeave) return 'leave'
  if (options.weekday === 0 || options.weekday === 6) return 'off'
  if (options.compareToToday >= 0) return 'pending'
  return 'absent'
}

/** Tests inject identities; production always verifies the LINE id token. */
export function createApp(authenticate: Authenticate = currentUser) {
  const app = new Hono<AppContext>()

  app.get('/api/health', (c) => c.json({ ok: true }))
  app.get('/api/debug', async (c) => {
    let workStart: string | null = null
    if (c.env.DB) {
      try {
        await ensureSchema(c.env.DB)
        workStart = await getSetting(c.env.DB, 'work_start')
      } catch {
        workStart = null
      }
    }
    return c.json({
      mode: identityMode(c.req.raw, c.env),
      database: Boolean(c.env.DB),
      channels: channelIds(c.env),
      channelCount: channelIds(c.env).length,
      managerCount: managerIds(c.env).length,
      workStart: workStart ?? c.env.WORK_START_TIME ?? '09:00',
    })
  })
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 4 * 1024,
      onError: (c) => c.json({ error: 'Request is too large.' }, 413),
    }),
  )

  app.get('/api/session', async (c) => {
    const user = await authenticate(c.req.raw, c.env)
    return c.json({
      user,
      mode: identityMode(c.req.raw, c.env),
      database: Boolean(c.env.DB),
      canManage: Boolean(user && canManage(c.req.raw, user, c.env)),
    })
  })

  /* ------------------------------- own records ------------------------------ */

  app.use('/api/attendance', async (c, next) => {
    const denied = await guard(c, authenticate, false)
    if (denied) return denied
    await next()
  })

  const loadState = async (c: Context<AppContext>) => {
    const user = c.get('user')
    const result = await c
      .get('db')
      .prepare(
        'SELECT id, kind, at, day, note FROM attendance WHERE owner_sub = ? ORDER BY at DESC LIMIT ?',
      )
      .bind(user.id, HISTORY_LIMIT)
      .all<AttendanceRow>()
    const rows = [...result.results].reverse()
    const days = summarizeDays(rows)
    const todayKey = dayKeyOf(Date.now())
    const today = days.find((entry) => entry.day === todayKey) ?? emptyDay(todayKey)
    return { user, mode: identityMode(c.req.raw, c.env), today, days }
  }

  app.get('/api/attendance', async (c) => c.json(await loadState(c)))

  app.post('/api/attendance', async (c) => {
    const parsed = readKind(await c.req.json().catch(() => null))
    if (!parsed) return c.json({ error: 'ข้อมูลลงเวลาไม่ถูกต้อง' }, 400)

    const user = c.get('user')
    const db = c.get('db')
    const last = await db
      .prepare(
        'SELECT kind FROM attendance WHERE owner_sub = ? ORDER BY at DESC LIMIT 1',
      )
      .bind(user.id)
      .first<{ kind: string }>()
    const isOpen = last?.kind === 'in'

    if (parsed.kind === 'in' && isOpen)
      return c.json({ error: 'คุณลงเวลาเข้างานแล้ว กรุณาลงเวลาออกงานก่อน' }, 409)
    if (parsed.kind === 'out' && !isOpen)
      return c.json({ error: 'ยังไม่มีเวลาเข้างาน กรุณาลงเวลาเข้างานก่อน' }, 409)

    const now = Date.now()
    await db
      .prepare(
        'INSERT INTO attendance (id, owner_sub, kind, at, day, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        crypto.randomUUID(),
        user.id,
        parsed.kind,
        now,
        dayKeyOf(now),
        parsed.note,
        now,
      )
      .run()
    await upsertEmployee(db, user.id, user.name, user.picture)

    return c.json(await loadState(c), 201)
  })

  /* ------------------------------- team report ------------------------------ */

  const teamGuard: MiddlewareHandler<AppContext> = async (c, next) => {
    const denied = await guard(c, authenticate, true)
    if (denied) return denied
    if (identityMode(c.req.raw, c.env) === 'preview')
      await seedPreviewTeam(c.get('db'), Date.now())
    await next()
  }
  app.use('/api/team', teamGuard)
  app.use('/api/team/*', teamGuard)

  const buildReport = async (
    c: Context<AppContext>,
    date: string,
    month: string,
  ): Promise<TeamReport> => {
    const db = c.get('db')
    const [employees, monthRows, leaveRows, savedStart] = await Promise.all([
      db
        .prepare('SELECT owner_sub, name, picture FROM employees ORDER BY name')
        .all<EmployeeRow>(),
      db
        .prepare(
          'SELECT owner_sub, id, kind, at, day, note FROM attendance WHERE day >= ? AND day <= ? ORDER BY at',
        )
        .bind(`${month}-01`, lastDayOfMonth(month))
        .all<TeamRow>(),
      db
        .prepare('SELECT owner_sub FROM leaves WHERE day = ?')
        .bind(date)
        .all<{ owner_sub: string }>(),
      getSetting(db, WORK_START_KEY),
    ])

    const candidate = savedStart ?? c.env.WORK_START_TIME ?? WORK_START_DEFAULT
    const workStart = TIME_PATTERN.test(candidate) ? candidate : WORK_START_DEFAULT
    const startMinutes = parseTime(workStart)
    const onLeave = new Set(leaveRows.results.map((row) => row.owner_sub))
    const todayKey = dayKeyOf(Date.now())
    const weekday = weekdayOf(date)
    const compareToToday = date.localeCompare(todayKey)

    const rows = monthRows.results
    const members: TeamMember[] = employees.results.map((employee) => {
      const ownRows = rows.filter((row) => row.owner_sub === employee.owner_sub)
      const dayRows = ownRows.filter((row) => row.day === date)
      const monthDays = summarizeDays(ownRows)
      const day = dayRows.length > 0 ? summarizeDay(date, dayRows) : emptyDay(date)
      return {
        id: employee.owner_sub,
        name: employee.name,
        ...(employee.picture ? { picture: employee.picture } : {}),
        day,
        month: {
          minutes: monthDays.reduce((sum, entry) => sum + entry.minutes, 0),
          days: monthDays.filter((entry) => entry.records.length > 0).length,
        },
        status: statusOf({ day }, {
          onLeave: onLeave.has(employee.owner_sub),
          weekday,
          compareToToday,
          startMinutes,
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
      mode: identityMode(c.req.raw, c.env),
      workStart,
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
      },
    }
  }

  const readRange = (
    c: Context<AppContext>,
  ): { date: string; month: string } | null => {
    const now = Date.now()
    const date = c.req.query('date') || dayKeyOf(now)
    const month = c.req.query('month') || monthKeyOf(now)
    if (!isDayKey(date) || !isMonthKey(month)) return null
    return { date, month }
  }

  app.get('/api/team', async (c) => {
    const range = readRange(c)
    if (!range) return c.json({ error: 'รูปแบบวันที่หรือเดือนไม่ถูกต้อง' }, 400)
    return c.json(await buildReport(c, range.date, range.month))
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
    return c.json({ ok: true })
  })

  app.put('/api/team/settings', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'รูปแบบเวลาไม่ถูกต้อง (HH:MM)' }, 400)
    const record = body as Record<string, unknown>
    if (Object.keys(record).some((key) => key !== 'workStart'))
      return c.json({ error: 'รูปแบบเวลาไม่ถูกต้อง (HH:MM)' }, 400)
    if (typeof record.workStart !== 'string' || !TIME_PATTERN.test(record.workStart))
      return c.json({ error: 'รูปแบบเวลาไม่ถูกต้อง (HH:MM)' }, 400)

    await setSetting(c.get('db'), WORK_START_KEY, record.workStart)
    return c.json({ ok: true, workStart: record.workStart })
  })

  app.notFound((c) =>
    c.req.path === '/api' || c.req.path.startsWith('/api/')
      ? c.json({ error: 'Endpoint not found.' }, 404)
      : c.env.ASSETS.fetch(c.req.raw),
  )
  app.onError(() =>
    Response.json(
      { error: 'เกิดข้อผิดพลาดในระบบ กรุณาลองอีกครั้ง' },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } },
    ),
  )
  return app
}
