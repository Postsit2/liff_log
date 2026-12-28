import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type {
  AttendanceUser,
  PunchKind,
  TeamMember,
  TeamReport,
} from '../shared/types'
import { canManage, currentUser, identityMode, type Env } from './auth'
import {
  dayKeyOf,
  emptyDay,
  ensureSchema,
  isDayKey,
  isMonthKey,
  lastDayOfMonth,
  monthKeyOf,
  seedPreviewTeam,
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

type TeamRow = AttendanceRow & { owner_sub: string }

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

/** Tests inject identities; production always verifies the LINE id token. */
export function createApp(authenticate: Authenticate = currentUser) {
  const app = new Hono<AppContext>()

  app.get('/api/health', (c) => c.json({ ok: true }))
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

  app.use('/api/team', async (c, next) => {
    const denied = await guard(c, authenticate, true)
    if (denied) return denied
    if (identityMode(c.req.raw, c.env) === 'preview')
      await seedPreviewTeam(c.get('db'), Date.now())
    await next()
  })

  app.get('/api/team', async (c) => {
    const now = Date.now()
    const date = c.req.query('date') || dayKeyOf(now)
    const month = c.req.query('month') || monthKeyOf(now)
    if (!isDayKey(date) || !isMonthKey(month))
      return c.json({ error: 'รูปแบบวันที่หรือเดือนไม่ถูกต้อง' }, 400)

    const db = c.get('db')
    const [employees, monthRows] = await Promise.all([
      db
        .prepare('SELECT owner_sub, name, picture FROM employees ORDER BY name')
        .all<EmployeeRow>(),
      db
        .prepare(
          'SELECT owner_sub, id, kind, at, day, note FROM attendance WHERE day >= ? AND day <= ? ORDER BY at',
        )
        .bind(`${month}-01`, lastDayOfMonth(month))
        .all<TeamRow>(),
    ])

    const rows = monthRows.results
    const members: TeamMember[] = employees.results.map((employee) => {
      const ownRows = rows.filter((row) => row.owner_sub === employee.owner_sub)
      const dayRows = ownRows.filter((row) => row.day === date)
      const monthDays = summarizeDays(ownRows)
      return {
        id: employee.owner_sub,
        name: employee.name,
        ...(employee.picture ? { picture: employee.picture } : {}),
        day: dayRows.length > 0 ? summarizeDay(date, dayRows) : emptyDay(date),
        month: {
          minutes: monthDays.reduce((sum, entry) => sum + entry.minutes, 0),
          days: monthDays.filter((entry) => entry.records.length > 0).length,
        },
      }
    })

    members.sort((a, b) => {
      const aIn = a.day.records.length > 0 ? 0 : 1
      const bIn = b.day.records.length > 0 ? 0 : 1
      return aIn - bIn || a.name.localeCompare(b.name, 'th')
    })

    const report: TeamReport = {
      date,
      month,
      mode: identityMode(c.req.raw, c.env),
      members,
      totals: {
        staff: members.length,
        present: members.filter((member) => member.day.records.length > 0).length,
        dayMinutes: members.reduce((sum, member) => sum + member.day.minutes, 0),
        monthMinutes: members.reduce((sum, member) => sum + member.month.minutes, 0),
      },
    }
    return c.json(report)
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
