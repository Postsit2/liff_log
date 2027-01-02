import { afterAll, beforeAll, expect, setSystemTime, test } from 'bun:test'
import { Miniflare } from 'miniflare'
import { createApp } from '../src/worker/app'
import { currentUser, type Env } from '../src/worker/auth'

const runtime = new Miniflare({
  workers: [
    {
      config: {
        name: 'test-db',
        compatibilityDate: '2026-11-11',
        manifest: {
          mainModule: 'index.js',
          modules: {
            'index.js': {
              type: 'esm',
              contents:
                'export default { fetch() { return new Response("test") } }',
            },
          },
        },
        env: {
          DB: { type: 'd1', name: 'attendance-test' },
          FILES: { type: 'r2', name: 'files-test' },
        },
      },
    },
  ],
  port: 0,
})
let env: Env
beforeAll(async () => {
  const db = await runtime.getD1Database('DB')
  const files = await runtime.getR2Bucket('FILES')
  env = {
    DB: db as unknown as D1Database,
    FILES: files as unknown as R2Bucket,
    ASSETS: {
      fetch: async () => new Response('public page'),
    } as unknown as Fetcher,
  }
}, 20_000)
afterAll(() => runtime.dispose())

// This identity seam exists only in the app factory. The Worker entrypoint
// never reads these test headers and always verifies the LINE id token.
const app = createApp(async (request) => {
  const sub = request.headers.get('test-user')
  return sub ? { id: sub, name: sub } : null
})
const call = (
  path: string,
  user?: string,
  method = 'GET',
  body?: unknown,
  origin?: string,
) =>
  app.request(
    `https://app.example.test${path}`,
    {
      method,
      headers: {
        ...(user ? { 'test-user': user } : {}),
        ...(origin ? { Origin: origin } : {}),
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  )

type State = {
  user: { id: string; name: string }
  mode: string
  today: {
    day: string
    inAt: number | null
    outAt: number | null
    minutes: number
    openSince: number | null
    records: unknown[]
  }
  days: { day: string; minutes: number }[]
}

test('unauthenticated data routes refuse access and public assets remain public', async () => {
  for (const [path, method] of [
    ['/api/attendance', 'GET'],
    ['/api/attendance', 'POST'],
  ]) {
    const response = await call(path!, undefined, method)
    expect(response.status).toBe(401)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  }
  expect(await (await call('/')).text()).toBe('public page')
  expect((await call('/api/health')).status).toBe(200)
  const session = (await (await call('/api/session')).json()) as {
    user: unknown
    mode: string
  }
  expect(session).toMatchObject({ user: null, mode: 'setup' })
})

test('check-in and check-out work once per session and are isolated by owner', async () => {
  const started = await call('/api/attendance', 'alice', 'POST', { kind: 'in', noCamera: true })
  expect(started.status).toBe(201)
  const open = (await started.json()) as State
  expect(open.today.records).toHaveLength(1)
  expect(typeof open.today.inAt).toBe('number')
  expect(open.today.openSince).not.toBeNull()

  expect(
    (await call('/api/attendance', 'alice', 'POST', { kind: 'in', noCamera: true })).status,
  ).toBe(409)
  expect(
    (await call('/api/attendance', 'bob', 'POST', { kind: 'out' })).status,
  ).toBe(409)

  const ended = await call('/api/attendance', 'alice', 'POST', { kind: 'out' })
  expect(ended.status).toBe(201)
  const closed = (await ended.json()) as State
  expect(closed.today.openSince).toBeNull()
  expect(closed.today.records).toHaveLength(2)
  expect(closed.today.minutes).toBeGreaterThanOrEqual(0)

  const bobState = (await (await call('/api/attendance', 'bob')).json()) as State
  expect(bobState.today.records).toHaveLength(0)
  expect(bobState.days).toHaveLength(0)
})

test('rejects foreign origins, malformed input and oversized bodies', async () => {
  expect(
    (
      await call('/api/attendance', 'alice', 'POST', { kind: 'in', noCamera: true }, 'https://foreign.example')
    ).status,
  ).toBe(403)
  for (const body of [
    { kind: 'maybe' },
    { kind: 'in', note: 'x'.repeat(201) },
    { kind: 'in', owner_sub: 'bob' },
    [],
    null,
  ]) {
    expect((await call('/api/attendance', 'carol', 'POST', body)).status).toBe(400)
  }
  expect(
    (await call('/api/attendance', 'carol', 'POST', { kind: 'in', note: 'x'.repeat(7_000_000) }))
      .status,
  ).toBe(413)
})

test('team report shows daily times and monthly totals for managers only', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss, alice' }
  const asBoss = (path: string) =>
    app.request(
      `https://app.example.test${path}`,
      { headers: { 'test-user': 'boss' } },
      bossEnv,
    )
  const day = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const month = day.slice(0, 7)

  expect((await asBoss('/api/team')).status).toBe(200)
  const response = await asBoss(`/api/team?date=${day}&month=${month}`)
  expect(response.status).toBe(200)
  const report = (await response.json()) as {
    date: string
    month: string
    members: {
      id: string
      name: string
      day: { inAt: number | null; outAt: number | null; minutes: number; records: unknown[] }
      month: { minutes: number; days: number }
    }[]
    totals: { staff: number; present: number; dayMinutes: number; monthMinutes: number }
  }
  expect(report.date).toBe(day)
  expect(report.totals.staff).toBe(report.members.length)
  const alice = report.members.find((member) => member.id === 'alice')
  expect(alice).toBeDefined()
  expect(typeof alice!.day.inAt).toBe('number')
  expect(typeof alice!.day.outAt).toBe('number')
  expect(alice!.month.days).toBeGreaterThanOrEqual(1)
  expect(report.totals.dayMinutes).toBeGreaterThanOrEqual(alice!.day.minutes)

  expect(
    (
      await app.request(
        'https://app.example.test/api/team',
        { headers: { 'test-user': 'alice' } },
        env,
      )
    ).status,
  ).toBe(403)
  expect((await asBoss('/api/team?date=28-12-2026&month=2026-12')).status).toBe(400)
  expect((await asBoss('/api/team?date=2026-12-28&month=2026-13')).status).toBe(400)
  expect(
    (
      await app.request('https://app.example.test/api/team', {}, bossEnv)
    ).status,
  ).toBe(401)

  const session = (await (
    await app.request(
      'https://app.example.test/api/session',
      { headers: { 'test-user': 'boss' } },
      bossEnv,
    )
  ).json()) as { canManage: boolean }
  expect(session.canManage).toBe(true)
})

test('reports late, absent and leave statuses and saves the work start time', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss, alice' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )
  const keyOf = (at: number) =>
    new Date(at + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const weekdayOf = (key: string) =>
    new Date(`${key}T12:00:00+07:00`).getUTCDay()
  const today = keyOf(Date.now())
  const month = today.slice(0, 7)
  let pastWeekday = ''
  let pastSaturday = ''
  for (let back = 1; back < 15 && (!pastWeekday || !pastSaturday); back += 1) {
    const key = keyOf(Date.now() - back * 86_400_000)
    const weekday = weekdayOf(key)
    if (!pastWeekday && weekday !== 0 && weekday !== 6) pastWeekday = key
    if (!pastSaturday && weekday === 6) pastSaturday = key
  }

  expect((await asBoss('/api/team/settings', 'PUT', { workStart: '00:00' })).status).toBe(200)
  const report = (await (
    await asBoss(`/api/team?date=${today}&month=${month}`)
  ).json()) as {
    workStart: string
    members: { id: string; status: string }[]
    totals: { late: number; absent: number; leave: number }
  }
  expect(report.workStart).toBe('00:00')
  expect(report.members.find((member) => member.id === 'alice')!.status).toBe('late')
  expect(report.totals.late).toBeGreaterThanOrEqual(1)

  const pastReport = (await (
    await asBoss(`/api/team?date=${pastWeekday}&month=${month}`)
  ).json()) as typeof report
  expect(pastReport.members.find((member) => member.id === 'alice')!.status).toBe('absent')
  expect(pastReport.totals.absent).toBeGreaterThanOrEqual(1)

  expect(
    (
      await asBoss('/api/team/leave', 'POST', {
        memberId: 'alice',
        day: pastWeekday,
        leave: true,
      })
    ).status,
  ).toBe(200)
  const leaveReport = (await (
    await asBoss(`/api/team?date=${pastWeekday}&month=${pastWeekday.slice(0, 7)}`)
  ).json()) as typeof report
  expect(leaveReport.members.find((member) => member.id === 'alice')!.status).toBe('leave')
  expect(leaveReport.totals.leave).toBe(1)
  expect(leaveReport.totals.absent).toBe(1)

  expect(
    (
      await asBoss('/api/team/leave', 'POST', {
        memberId: 'alice',
        day: pastWeekday,
        leave: false,
      })
    ).status,
  ).toBe(200)
  const reverted = (await (
    await asBoss(`/api/team?date=${pastWeekday}&month=${pastWeekday.slice(0, 7)}`)
  ).json()) as typeof report
  expect(reverted.members.find((member) => member.id === 'alice')!.status).toBe('absent')

  const weekendReport = (await (
    await asBoss(`/api/team?date=${pastSaturday}&month=${month}`)
  ).json()) as typeof report
  expect(weekendReport.members.find((member) => member.id === 'alice')!.status).toBe('absent')

  for (const workStart of ['25:00', '9:00', '', 9]) {
    expect(
      (await asBoss('/api/team/settings', 'PUT', { workStart })).status,
    ).toBe(400)
  }
  expect(
    (
      await asBoss('/api/team/leave', 'POST', {
        memberId: 'nobody',
        day: pastWeekday,
        leave: true,
      })
    ).status,
  ).toBe(404)
  expect(
    (
      await app.request(
        'https://app.example.test/api/team/settings',
        {
          method: 'PUT',
          headers: { 'test-user': 'alice', 'Content-Type': 'application/json' },
          body: JSON.stringify({ workStart: '08:00' }),
        },
        env,
      )
    ).status,
  ).toBe(403)
})

test('missing database reports setup and preview identity never activates on hosted origins', async () => {
  const noDb = await app.request(
    'https://app.example.test/api/attendance',
    { headers: { 'test-user': 'alice' } },
    { ...env, DB: undefined },
  )
  expect(noDb.status).toBe(503)
  expect(await currentUser(new Request('https://app.example.test/'), {} as Env)).toBeNull()
  expect(
    await currentUser(new Request('https://app.example.test/', {
      headers: { Authorization: 'Bearer token' },
    }), { ...env, LINE_LOGIN_CHANNEL_ID: '1234567890' }),
  ).toBeNull()
  expect(
    await currentUser(new Request('http://localhost:5000/'), {} as Env),
  ).toMatchObject({ id: 'local-preview' })
})

test('check-in uploads a large photo to R2', async () => {
  const large = new Uint8Array(3 * 1024 * 1024)
  const form = new FormData()
  form.append('kind', 'in')
  form.append('lat', '0')
  form.append('lon', '0')
  form.append('file', new File([large], 'large.jpg', { type: 'image/jpeg' }))
  const response = await app.request(
    'https://app.example.test/api/attendance',
    { method: 'POST', headers: { 'test-user': 'dave' }, body: form },
    env,
  )
  expect(response.status).toBe(201)
  const state = (await response.json()) as State
  expect(state.today.records).toHaveLength(1)
  expect(state.today.records[0]).toMatchObject({ kind: 'in' })
  expect(typeof (state.today.records[0] as { photoKey?: string }).photoKey).toBe('string')
})

test('selfie upload accepts a file larger than 2MB', async () => {
  const started = await app.request(
    'https://app.example.test/api/attendance',
    {
      method: 'POST',
      headers: { 'test-user': 'eve', 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'in', noCamera: true }),
    },
    env,
  )
  expect(started.status).toBe(201)

  const large = new Uint8Array(3 * 1024 * 1024)
  const form = new FormData()
  form.append('file', new File([large], 'large.jpg', { type: 'image/jpeg' }))
  const response = await app.request(
    'https://app.example.test/api/attendance/selfie',
    { method: 'POST', headers: { 'test-user': 'eve' }, body: form },
    env,
  )
  expect(response.status).toBe(200)
  const result = (await response.json()) as { ok: boolean; key: string }
  expect(result.ok).toBe(true)
  expect(typeof result.key).toBe('string')
})

test('managers can edit holidays and shift configs with validation', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss, alice' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )

  await asBoss('/api/team/holiday', 'POST', { day: '2026-12-25', note: 'old note' })

  for (const body of [
    { oldDay: '25-12-2026', newDay: '2026-12-26' },
    { oldDay: '2026-12-25', newDay: '2026-13-26' },
    { oldDay: '2026-12-25' },
    {},
    null,
  ]) {
    expect((await asBoss('/api/team/holiday', 'PUT', body)).status).toBe(400)
  }

  expect(
    (
      await asBoss('/api/team/holiday', 'PUT', {
        oldDay: '2026-12-25',
        newDay: '2026-12-26',
        note: 'new note',
      })
    ).status,
  ).toBe(200)

  const holidays = (await (await asBoss('/api/team/holidays?month=2026-12')).json()) as {
    holidays: { day: string; note: string | null }[]
  }
  expect(holidays.holidays.some((holiday) => holiday.day === '2026-12-26')).toBe(true)
  expect(holidays.holidays.some((holiday) => holiday.day === '2026-12-25')).toBe(false)
  expect(
    holidays.holidays.find((holiday) => holiday.day === '2026-12-26')?.note,
  ).toBe('new note')

  await asBoss('/api/team/holiday/2026-12-26', 'DELETE')

  const shiftsResponse = await asBoss('/api/team/shifts')
  expect(shiftsResponse.status).toBe(200)
  const shifts = (await shiftsResponse.json()) as {
    shifts: { key: string; start: string; late: number; forcedOut: string | null; offOnHoly: boolean }[]
  }
  expect(shifts.shifts).toHaveLength(5)
  expect(shifts.shifts.find((shift) => shift.key === 'cleaner')).toBeDefined()

  for (const body of [
    {},
    { shifts: 'no' },
    { shifts: [{ key: 'cleaner', start: '9:00', late: 10, forcedOut: null, offOnHoly: true }] },
    { shifts: [{ key: 'cleaner', start: '10:00', late: -1, forcedOut: null, offOnHoly: true }] },
    { shifts: [{ key: 'cleaner', start: '10:00', late: 10, forcedOut: 'bad', offOnHoly: true }] },
    { shifts: [{ key: 'cleaner', start: '10:00', late: 10, forcedOut: null, offOnHoly: 'yes' }] },
  ]) {
    expect((await asBoss('/api/team/shifts', 'PUT', body)).status).toBe(400)
  }

  expect(
    (
      await asBoss('/api/team/shifts', 'PUT', {
        shifts: [
          { key: 'cleaner', start: '11:11', late: 15, forcedOut: '17:30', offOnHoly: false },
        ],
      })
    ).status,
  ).toBe(200)

  const updatedShifts = (await (await asBoss('/api/team/shifts')).json()) as typeof shifts
  const cleaner = updatedShifts.shifts.find((shift) => shift.key === 'cleaner')!
  expect(cleaner.start).toBe('11:11')
  expect(cleaner.late).toBe(15)
  expect(cleaner.forcedOut).toBe('17:30')
  expect(cleaner.offOnHoly).toBe(false)

  // Add a new shift (new key) succeeds and appears in the list.
  expect(
    (
      await asBoss('/api/team/shifts', 'PUT', {
        shifts: [
          { key: 'cleaner', start: '11:11', late: 15, forcedOut: '17:30', offOnHoly: false },
          { key: 'night_shift', start: '22:00', late: 5, forcedOut: null, offOnHoly: true },
        ],
      })
    ).status,
  ).toBe(200)
  const withAdded = (await (await asBoss('/api/team/shifts')).json()) as typeof shifts
  expect(withAdded.shifts.find((shift) => shift.key === 'night_shift')).toBeDefined()

  // Duplicate key is rejected.
  expect(
    (
      await asBoss('/api/team/shifts', 'PUT', {
        shifts: [
          { key: 'night_shift', start: '22:00', late: 5, forcedOut: null, offOnHoly: true },
          { key: 'night_shift', start: '23:00', late: 5, forcedOut: null, offOnHoly: true },
        ],
      })
    ).status,
  ).toBe(400)

  // Invalid key format is rejected.
  expect(
    (
      await asBoss('/api/team/shifts', 'PUT', {
        shifts: [{ key: 'bad-key', start: '22:00', late: 5, forcedOut: null, offOnHoly: true }],
      })
    ).status,
  ).toBe(400)

  // Delete a shift by omitting it; it no longer appears.
  expect(
    (
      await asBoss('/api/team/shifts', 'PUT', {
        shifts: [{ key: 'cleaner', start: '11:11', late: 15, forcedOut: '17:30', offOnHoly: false }],
      })
    ).status,
  ).toBe(200)
  const afterDelete = (await (await asBoss('/api/team/shifts')).json()) as typeof shifts
  expect(afterDelete.shifts.find((shift) => shift.key === 'night_shift')).toBeUndefined()

  expect(
    (
      await app.request(
        'https://app.example.test/api/team/holidays',
        { headers: { 'test-user': 'alice' } },
        env,
      )
    ).status,
  ).toBe(403)
  expect(
    (
      await app.request(
        'https://app.example.test/api/team/shifts',
        { method: 'PUT', headers: { 'test-user': 'alice', 'Content-Type': 'application/json' }, body: JSON.stringify({ shifts: [] }) },
        env,
      )
    ).status,
  ).toBe(403)
})

test('QR check-in needs a fresh manager QR; auto mode skips it before 06:00 only inside the office area', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )
  const asUser = (user: string, body?: unknown) =>
    call('/api/attendance', user, body === undefined ? 'GET' : 'POST', body)

  // Mode "on": every check-in needs a valid QR token.
  expect((await asBoss('/api/team/settings', 'PUT', { qrMode: 'on' })).status).toBe(200)
  const stateOn = (await (await asUser('qruser')).json()) as { qrRequired?: boolean }
  expect(stateOn.qrRequired).toBe(true)
  expect((await asUser('qruser', { kind: 'in', noCamera: true })).status).toBe(400)
  expect(
    (await asUser('qruser', { kind: 'in', noCamera: true, qrToken: 'not-a-real-token' })).status,
  ).toBe(400)
  const issued = (await (
    await asBoss('/api/team/qr-token', 'POST', {})
  ).json()) as { token: string; expiresAt: number }
  expect(issued.token.length).toBeGreaterThan(20)
  expect(issued.expiresAt).toBeGreaterThan(Date.now())
  // While the token is valid and unused, asking again returns the same one.
  const sameActive = (await (
    await asBoss('/api/team/qr-token', 'POST', {})
  ).json()) as { token: string }
  expect(sameActive.token).toBe(issued.token)
  expect(
    (await asUser('qruser', { kind: 'in', noCamera: true, qrToken: issued.token })).status,
  ).toBe(201)
  expect((await asUser('qruser')).status).toBe(200)
  // After a successful scan the token is consumed: reusing it fails and the
  // manager page gets a fresh token on its next poll.
  expect(
    (await asUser('qruser2', { kind: 'in', noCamera: true, qrToken: issued.token })).status,
  ).toBe(400)
  const rotated = (await (
    await asBoss('/api/team/qr-token', 'POST', {})
  ).json()) as { token: string }
  expect(rotated.token).not.toBe(issued.token)

  // Expired QR tokens are rejected.
  const expired = (await (
    await asBoss('/api/team/qr-token', 'POST', {})
  ).json()) as { token: string }
  const db = env.DB!
  await db
    .prepare('UPDATE qr_codes SET expires_at = ? WHERE token = ?')
    .bind(Date.now() - 1_000, expired.token)
    .run()
  expect(
    (await asUser('qruser2', { kind: 'in', noCamera: true, qrToken: expired.token })).status,
  ).toBe(400)

  // Mode "auto" + office geofence: before 06:00 Bangkok no scan is needed,
  // but the GPS position must be inside the office radius.
  expect((await asBoss('/api/team/settings', 'PUT', { qrMode: 'auto' })).status).toBe(200)
  expect(
    (
      await asBoss('/api/team/settings', 'PUT', {
        officeLat: 13.7563,
        officeLon: 100.5018,
        officeRadius: 100,
      })
    ).status,
  ).toBe(200)
  try {
    setSystemTime(new Date('2026-12-31T05:30:00+07:00'))
    const stateAuto = (await (await asUser('qruser3')).json()) as { qrRequired?: boolean }
    expect(stateAuto.qrRequired).toBe(false)
    expect(
      (await asUser('qruser3', { kind: 'in', noCamera: true, lat: 13.7563, lon: 100.5018 }))
        .status,
    ).toBe(201)
    expect(
      (await asUser('qruser4', { kind: 'in', noCamera: true, lat: 13.75, lon: 100.6 })).status,
    ).toBe(403)
    expect(
      (await asUser('qruser4', { kind: 'in', noCamera: true })).status,
    ).toBe(400)
    // After 06:00 the QR is required again.
    setSystemTime(new Date('2026-12-31T06:00:00+07:00'))
    expect(
      (await asUser('qruser5', { kind: 'in', noCamera: true, lat: 13.7563, lon: 100.5018 }))
        .status,
    ).toBe(400)
  } finally {
    setSystemTime()
  }

  // A manager can create a link that another device opens without login.
  const linkResponse = await asBoss('/api/team/qr-link', 'POST', {})
  expect(linkResponse.status).toBe(200)
  const linkBody = (await linkResponse.json()) as { url: string; key: string }
  expect(linkBody.url).toContain(`/qr?key=${linkBody.key}`)
  expect((await asBoss('/api/team/qr-link', 'POST', {})).status).toBe(200)
  expect((await call(`/api/qr?key=${linkBody.key}`)).status).toBe(200)
  expect((await call('/api/qr?key=wrong')).status).toBe(403)
  expect((await call('/api/qr')).status).toBe(403)
  const publicToken = (await (
    await call(`/api/qr?key=${linkBody.key}`)
  ).json()) as { token: string; expiresAt: number }
  expect(publicToken.expiresAt).toBeGreaterThan(Date.now())
  expect(
    (
      await asUser('qrlinkuser', {
        kind: 'in',
        noCamera: true,
        qrToken: publicToken.token,
        lat: 13.7563,
        lon: 100.5018,
      })
    ).status,
  ).toBe(201)
  expect(
    (
      await app.request('https://app.example.test/api/team/qr-link', {
        method: 'POST',
        headers: { 'test-user': 'alice', 'Content-Type': 'application/json' },
        body: '{}',
      }, env)
    ).status,
  ).toBe(403)
  // Resetting the link kills the old key and creates a working new one.
  const resetResponse = await asBoss('/api/team/qr-link/reset', 'POST', {})
  expect(resetResponse.status).toBe(200)
  const resetBody = (await resetResponse.json()) as { url: string; key: string }
  expect(resetBody.key).not.toBe(linkBody.key)
  expect((await call(`/api/qr?key=${linkBody.key}`)).status).toBe(403)
  expect((await call(`/api/qr?key=${resetBody.key}`)).status).toBe(200)
  // Announcements under the QR: managers can mark some as "must acknowledge".
  expect(
    (
      await asBoss('/api/team/settings', 'PUT', {
        qrAnnouncements: [
          { id: 'a1', text: '  วันนี้ประชุม 10:00 น.  ', requireAck: false },
          { id: 'a2', text: 'ตรวจเครื่องแบบก่อนเข้างาน', requireAck: true },
        ],
      })
    ).status,
  ).toBe(200)
  expect((await asBoss('/api/team/settings', 'PUT', { qrAnnouncements: 'x' })).status).toBe(400)
  expect(
    (
      await asBoss('/api/team/settings', 'PUT', {
        qrAnnouncements: [{ id: 'x', text: 'ok', requireAck: 'yes' }],
      })
    ).status,
  ).toBe(400)
  expect(
    (
      await asBoss('/api/team/settings', 'PUT', {
        qrAnnouncements: [{ id: 'x', text: 'x'.repeat(501), requireAck: false }],
      })
    ).status,
  ).toBe(400)
  expect(
    (
      await asBoss('/api/team/settings', 'PUT', {
        qrAnnouncements: Array.from({ length: 11 }, (_, i) => ({
          id: `m${i}`,
          text: `ข้อความ ${i}`,
          requireAck: false,
        })),
      })
    ).status,
  ).toBe(400)
  const withNote = (await (await call(`/api/qr?key=${resetBody.key}`)).json()) as {
    announcements?: { id: string; text: string; requireAck: boolean }[]
  }
  expect(
    withNote.announcements?.map(({ id, text, requireAck }) => ({ id, text, requireAck })),
  ).toEqual([
    { id: 'a1', text: 'วันนี้ประชุม 10:00 น.', requireAck: false },
    { id: 'a2', text: 'ตรวจเครื่องแบบก่อนเข้างาน', requireAck: true },
  ])
  const reportWithNote = (await (await asBoss('/api/team')).json()) as {
    qrAnnouncements?: { id: string; text: string; requireAck: boolean }[]
  }
  expect(reportWithNote.qrAnnouncements?.length).toBe(2)
  const stateWithNote = (await (await asUser('qruser')).json()) as {
    announcements?: { id: string; text: string; requireAck: boolean; acked: boolean }[]
  }
  expect(stateWithNote.announcements?.map((item) => [item.id, item.acked])).toEqual([
    ['a1', false],
    ['a2', false],
  ])

  // Check-in is blocked until the required announcement is acknowledged.
  expect((await asBoss('/api/team/settings', 'PUT', { qrMode: 'on' })).status).toBe(200)
  const noteToken = (await (
    await asBoss('/api/team/qr-token', 'POST', {})
  ).json()) as { token: string }
  const notePunch = {
    kind: 'in',
    noCamera: true,
    lat: 13.7563,
    lon: 100.5018,
    qrToken: noteToken.token,
  }
  expect((await asUser('qrnoteuser', notePunch)).status).toBe(400)
  expect(
    (await call('/api/announcements/ack', 'qrnoteuser', 'POST', { ids: ['nope'] })).status,
  ).toBe(200)
  expect((await asUser('qrnoteuser', notePunch)).status).toBe(400)
  const ackResponse = await call('/api/announcements/ack', 'qrnoteuser', 'POST', {
    ids: ['a2'],
  })
  expect(ackResponse.status).toBe(200)
  const ackBody = (await ackResponse.json()) as {
    announcements: { id: string; acked: boolean }[]
  }
  expect(ackBody.announcements.map((item) => [item.id, item.acked])).toEqual([
    ['a1', false],
    ['a2', true],
  ])
  expect((await asUser('qrnoteuser', notePunch)).status).toBe(201)

  // Editing an important notice makes employees acknowledge it again.
  expect(
    (
      await asBoss('/api/team/settings', 'PUT', {
        qrAnnouncements: [
          { id: 'a1', text: 'วันนี้ประชุม 10:00 น.', requireAck: false },
          { id: 'a2', text: 'ตรวจเครื่องแบบก่อนเข้างาน (แก้ไข)', requireAck: true },
        ],
      })
    ).status,
  ).toBe(200)
  const editedState = (await (await asUser('qrnoteuser')).json()) as {
    announcements?: { id: string; requireAck: boolean; acked: boolean }[]
  }
  expect(editedState.announcements?.find((item) => item.id === 'a2')?.acked).toBe(false)
  const editedToken = (await (
    await asBoss('/api/team/qr-token', 'POST', {})
  ).json()) as { token: string }
  const editedPunch = { ...notePunch, qrToken: editedToken.token }
  expect((await asUser('qrnoteuser2', editedPunch)).status).toBe(400)
  const reAck = await call('/api/announcements/ack', 'qrnoteuser2', 'POST', { ids: ['a2'] })
  expect(reAck.status).toBe(200)
  expect((await asUser('qrnoteuser2', editedPunch)).status).toBe(201)

  expect(
    (await asBoss('/api/team/settings', 'PUT', { qrAnnouncements: [] })).status,
  ).toBe(200)

  // Manager LINE ids can be added from the dashboard and work right away.
  const mgrGet = await asBoss('/api/admin/manager-ids')
  expect(mgrGet.status).toBe(200)
  const mgrBody = (await mgrGet.json()) as { ids: string[]; envCount: number }
  expect(mgrBody.ids).toEqual([])
  expect(mgrBody.envCount).toBe(1)
  expect(
    (await asBoss('/api/admin/manager-ids', 'PUT', { ids: ['bad id with space'] })).status,
  ).toBe(400)
  expect((await call('/api/admin/manager-ids', 'newmanager')).status).toBe(403)
  const savedManagers = await asBoss('/api/admin/manager-ids', 'PUT', {
    ids: ['U1234567890abcdef1234567890abcdef', 'U1234567890abcdef1234567890abcdef'],
  })
  expect(savedManagers.status).toBe(200)
  expect(((await savedManagers.json()) as { ids: string[] }).ids).toEqual([
    'U1234567890abcdef1234567890abcdef',
  ])
  expect((await call('/api/admin/manager-ids', 'U1234567890abcdef1234567890abcdef')).status).toBe(
    200,
  )
  expect((await call('/api/admin/manager-ids', 'plainuser')).status).toBe(403)
  const clearedManagers = await asBoss('/api/admin/manager-ids', 'PUT', { ids: [] })
  expect(clearedManagers.status).toBe(200)
  expect((await call('/api/admin/manager-ids', 'U1234567890abcdef1234567890abcdef')).status).toBe(
    403,
  )

  // Reset to off so later runs start from the default.
  expect((await asBoss('/api/team/settings', 'PUT', { qrMode: 'off' })).status).toBe(200)
  expect(
    (
      await asUser('plainuser', {
        kind: 'in',
        noCamera: true,
        lat: 13.7563,
        lon: 100.5018,
      })
    ).status,
  ).toBe(201)
})

test('employees can request time corrections and managers approve them', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )
  const asFrank = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'frank', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      env,
    )

  expect(
    (
      await asFrank('/api/attendance', 'POST', {
        kind: 'in',
        noCamera: true,
        lat: 13.7563,
        lon: 100.5018,
      })
    ).status,
  ).toBe(201)
  const ended = await asFrank('/api/attendance', 'POST', { kind: 'out' })
  expect(ended.status).toBe(201)
  const state = (await ended.json()) as State
  const out = (state.today.records as { id: string; kind: string; at: number }[]).find(
    (record) => record.kind === 'out',
  )!
  const newAt = out.at - 3_600_000

  const requested = await asFrank('/api/attendance/correction-requests', 'POST', {
    recordId: out.id,
    kind: 'out',
    at: newAt,
    note: 'แก้ไขแล้ว',
    reason: 'ลงเวลาออกผิด',
  })
  expect(requested.status).toBe(201)

  const own = (await (await asFrank('/api/attendance/correction-requests')).json()) as {
    id: string
    recordId: string | null
    status: string
  }[]
  const editRequest = own.find((item) => item.recordId === out.id)!
  expect(editRequest.status).toBe('pending')

  const managerList = (await (await asBoss('/api/team/correction-requests')).json()) as {
    requests: { id: string; oldAt: number | null; reason: string }[]
  }
  expect(managerList.requests.some((item) => item.id === editRequest.id)).toBe(true)
  expect(managerList.requests.find((item) => item.id === editRequest.id)?.oldAt).toBe(out.at)

  expect(
    (
      await asBoss('/api/team/correction-request/decide', 'POST', {
        id: editRequest.id,
        approve: true,
      })
    ).status,
  ).toBe(200)
  const afterEdit = (await (await asFrank('/api/attendance')).json()) as {
    today: { records: { kind: string; at: number; note?: string }[] }
  }
  expect(
    afterEdit.today.records.some(
      (record) => record.kind === 'out' && record.at === newAt && record.note === 'แก้ไขแล้ว',
    ),
  ).toBe(true)
  expect(
    (
      await asBoss('/api/team/correction-request/decide', 'POST', {
        id: editRequest.id,
        approve: true,
      })
    ).status,
  ).toBe(409)

  const addAt = Date.parse('2030-02-01T09:00:00+07:00')
  expect(
    (
      await asFrank('/api/attendance/correction-requests', 'POST', {
        kind: 'in',
        at: addAt,
        reason: 'ลืมลงเวลาเข้า',
      })
    ).status,
  ).toBe(201)
  const ownAfterAdd = (await (await asFrank('/api/attendance/correction-requests')).json()) as {
    id: string
    recordId: string | null
  }[]
  const addRequest = ownAfterAdd.find((item) => item.recordId === null)!
  expect(
    (
      await asBoss('/api/team/correction-request/decide', 'POST', {
        id: addRequest.id,
        approve: true,
      })
    ).status,
  ).toBe(200)
  const report = (await (
    await asBoss('/api/team?date=2030-02-01&month=2030-02')
  ).json()) as { members: { id: string; day: { inAt: number | null } }[] }
  expect(report.members.find((member) => member.id === 'frank')?.day.inAt).toBe(addAt)
})

test('locked months block edits, deletions, leave changes and correction requests', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )
  const asLockUser = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'lockuser', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      env,
    )
  const at = Date.parse('2030-01-10T09:00:00+07:00')
  const recordId = 'lock-test-record'
  await env.DB!.prepare(
    'INSERT OR REPLACE INTO employees (owner_sub, name, updated_at) VALUES (?, ?, ?)',
  )
    .bind('lockuser', 'Lock User', Date.now())
    .run()
  await env.DB!.prepare(
    'INSERT OR REPLACE INTO attendance (id, owner_sub, kind, at, day, note, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)',
  )
    .bind(recordId, 'lockuser', 'in', at, '2030-01-10', at)
    .run()

  expect(
    (await asBoss('/api/team/settings', 'PUT', { lockedMonths: ['bad-month'] })).status,
  ).toBe(400)
  expect(
    (await asBoss('/api/team/payroll/review', 'POST', { month: '2030-01' })).status,
  ).toBe(200)
  expect(
    (await asBoss('/api/team/settings', 'PUT', { lockedMonths: ['2030-01'] })).status,
  ).toBe(200)
  const report = (await (
    await asBoss('/api/team?date=2030-01-10&month=2030-01')
  ).json()) as { lockedMonths: string[] }
  expect(report.lockedMonths).toEqual(['2030-01'])

  expect(
    (
      await asBoss(`/api/team/attendance/${recordId}`, 'PUT', {
        kind: 'in',
        at: at + 60_000,
        reason: 'test',
      })
    ).status,
  ).toBe(423)
  expect((await asBoss(`/api/team/record/${recordId}`, 'DELETE')).status).toBe(423)
  expect(
    (
      await asBoss('/api/team/leave', 'POST', {
        memberId: 'lockuser',
        day: '2030-01-10',
        leave: true,
      })
    ).status,
  ).toBe(423)
  expect(
    (
      await asLockUser('/api/attendance/correction-requests', 'POST', {
        kind: 'out',
        at: Date.parse('2030-01-10T18:00:00+07:00'),
        reason: 'test',
      })
    ).status,
  ).toBe(423)

  expect(
    (await asBoss('/api/team/settings', 'PUT', { lockedMonths: [] })).status,
  ).toBe(200)
  expect(
    (
      await asBoss(`/api/team/attendance/${recordId}`, 'PUT', {
        kind: 'in',
        at: at + 60_000,
        reason: 'test หลังปลดล็อก',
      })
    ).status,
  ).toBe(200)
})

test('permissions come from LINE ID lists, not employee shift', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )
  const asUser = (user: string, path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': user, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      env,
    )
  const sessionFor = async (user: string) =>
    (await (await asUser(user, '/api/session')).json()) as {
      canManage: boolean
      canViewTeam: boolean
      canDashboard: boolean
    }

  for (const [id, shift] of [
    ['shiftowner', 'owner'],
    ['shiftmanager', 'manager'],
    ['idmanager', 'standard'],
  ] as const) {
    await env.DB!.prepare(
      'INSERT OR REPLACE INTO employees (owner_sub, name, shift, is_new, updated_at) VALUES (?, ?, ?, 0, ?)',
    )
      .bind(id, id, shift, Date.now())
      .run()
  }

  expect(await sessionFor('shiftowner')).toMatchObject({
    canManage: false,
    canViewTeam: false,
  })
  expect(await sessionFor('shiftmanager')).toMatchObject({
    canManage: false,
    canViewTeam: false,
  })

  expect(
    (
      await asBoss('/api/admin/manager-ids', 'PUT', {
        ids: ['boss'],
        viewerIds: ['shiftmanager'],
      })
    ).status,
  ).toBe(200)
  expect(await sessionFor('shiftmanager')).toMatchObject({
    canManage: false,
    canViewTeam: true,
    canDashboard: false,
  })
  expect((await asUser('shiftmanager', '/api/team')).status).toBe(200)
  expect(
    (
      await asUser('shiftmanager', '/api/team/settings', 'PUT', { workStart: '08:00' })
    ).status,
  ).toBe(403)

  const saved = await asBoss('/api/admin/manager-ids', 'PUT', {
    ids: ['boss', 'idmanager'],
    viewerIds: ['shiftmanager', 'shiftowner', 'idmanager'],
  })
  expect(saved.status).toBe(200)
  expect((await saved.json()) as unknown).toMatchObject({
    ids: ['boss', 'idmanager'],
    viewerIds: ['shiftmanager', 'shiftowner'],
  })
  expect(await sessionFor('idmanager')).toMatchObject({
    canManage: true,
    canViewTeam: true,
    canDashboard: false,
  })
  expect((await asUser('idmanager', '/api/team/branches')).status).toBe(403)

  // Dashboard access is a separate LINE ID list.
  expect(
    (
      await asUser('idmanager', '/api/admin/manager-ids', 'PUT', {
        ids: ['boss'],
        dashboardIds: ['idmanager'],
      })
    ).status,
  ).toBe(403)
  expect(
    (
      await asBoss('/api/admin/manager-ids', 'PUT', {
        ids: ['boss', 'idmanager'],
        viewerIds: ['shiftmanager'],
        dashboardIds: ['dashboarduser'],
      })
    ).status,
  ).toBe(200)
  expect(await sessionFor('idmanager')).toMatchObject({
    canManage: true,
    canDashboard: false,
  })
  expect(await sessionFor('dashboarduser')).toMatchObject({
    canManage: true,
    canDashboard: true,
  })
  expect((await asUser('dashboarduser', '/api/team/branches')).status).toBe(200)

  expect(
    (
      await asBoss('/api/admin/manager-ids', 'PUT', {
        ids: ['boss'],
        viewerIds: ['bad id with space'],
      })
    ).status,
  ).toBe(400)

  expect(
    (
      await asBoss('/api/admin/manager-ids', 'PUT', {
        ids: [],
        viewerIds: [],
        dashboardIds: [],
      })
    ).status,
  ).toBe(200)
})

test('LINE settings encrypt token at rest and decrypt for use', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss', LINE_ENCRYPTION_KEY: 'test-key' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )

  expect(
    (await asBoss('/api/settings/line', 'PUT', { enabled: true, token: 'secret-line-token' })).status,
  ).toBe(200)

  const row = await env.DB!.prepare(
    "SELECT value FROM settings WHERE key = 'line_channel_access_token'",
  ).first<{ value: string }>()
  expect(row?.value).not.toBe('secret-line-token')
  expect(row?.value?.startsWith('enc:v1:')).toBe(true)

  const settings = (await (await asBoss('/api/settings/line')).json()) as { hasToken: boolean }
  expect(settings.hasToken).toBe(true)

  // With the key present the token decrypts and the request reaches LINE.
  expect((await asBoss('/api/settings/line/test', 'POST')).status).toBe(502)
})

test('LINE settings do not fall back to env when the encryption key is missing', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss', LINE_ENCRYPTION_KEY: 'test-key' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )
  const noKeyEnv = { ...env, MANAGER_LINE_IDS: 'boss' }
  const asNoKey = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      noKeyEnv,
    )

  expect(
    (await asBoss('/api/settings/line', 'PUT', { enabled: true, token: 'another-secret' })).status,
  ).toBe(200)
  expect((await asNoKey('/api/settings/line/test', 'POST')).status).toBe(400)
})

test('R2 backup list and restore work', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )

  const key = 'backups/test-restore.json'
  const payload = JSON.stringify({
    attendance: { results: [] },
    employees: { results: [{ owner_sub: 'backupuser', name: 'Backup User', updated_at: Date.now() }] },
    settings: { results: [{ key: 'work_start', value: '07:00', updated_at: Date.now() }] },
    branches: { results: [{ id: 'b1', name: 'Branch 1', lat: 1, lon: 2, radius: 50, created_at: Date.now() }] },
  })
  await env.FILES!.put(key, payload, { httpMetadata: { contentType: 'application/json' } })

  const list = (await (await asBoss('/api/admin/backups/r2')).json()) as {
    backups: { key: string }[]
  }
  expect(list.backups.some((item) => item.key === key)).toBe(true)

  const restoreResponse = await asBoss('/api/admin/backup/restore-r2', 'POST', { key })
  expect(restoreResponse.status).toBe(200)
  const restored = (await restoreResponse.json()) as {
    restored: { attendance: number; employees: number; branches: number; settings: number }
  }
  expect(restored.restored).toMatchObject({ attendance: 0, employees: 1, branches: 1, settings: 1 })

  const employee = await env.DB!.prepare('SELECT name FROM employees WHERE owner_sub = ?')
    .bind('backupuser')
    .first<{ name: string }>()
  expect(employee?.name).toBe('Backup User')
})

test('anomaly list and acknowledge work for managers', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss, alice' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )
  const day = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)

  await call('/api/attendance', 'alice', 'POST', { kind: 'out' })
  await call('/api/attendance', 'alice', 'POST', { kind: 'in', noCamera: true })
  await call('/api/attendance', 'alice', 'POST', { kind: 'in', noCamera: true })

  const list = await asBoss(`/api/team/anomalies?date=${day}`)
  expect(list.status).toBe(200)
  const anomaliesBody = (await list.json()) as { anomalies: { id: string; memberId: string; type: string; acknowledged: boolean }[] }
  const anomalies = anomaliesBody.anomalies
  const duplicate = anomalies.find((item) => item.memberId === 'alice' && item.type === 'duplicate_punch')
  expect(duplicate).toBeDefined()
  expect(duplicate!.acknowledged).toBe(false)

  const filtered = await asBoss(`/api/team/anomalies?date=${day}&memberId=alice`)
  expect(filtered.status).toBe(200)
  const filteredBody = (await filtered.json()) as { anomalies: { memberId: string }[] }
  expect(filteredBody.anomalies.every((item) => item.memberId === 'alice')).toBe(true)

  const ack = await asBoss('/api/team/anomalies/ack', 'POST', { id: duplicate!.id })
  expect(ack.status).toBe(200)

  const after = await asBoss(`/api/team/anomalies?date=${day}&memberId=alice`)
  const afterBody = (await after.json()) as { anomalies: { id: string; acknowledged: boolean }[] }
  const acked = afterBody.anomalies.find(
    (item) => item.id === duplicate!.id,
  )
  expect(acked?.acknowledged).toBe(true)
})

test('anomaly can create a correction request', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss, alice' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )
  const day = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)

  const list = await asBoss(`/api/team/anomalies?date=${day}&memberId=alice`)
  const anomaliesBody2 = (await list.json()) as { anomalies: { id: string; memberId: string }[] }
  const anomalies = anomaliesBody2.anomalies
  expect(anomalies.length).toBeGreaterThan(0)
  const anomaly = anomalies[0]!

  const created = await asBoss('/api/team/anomalies/correct', 'POST', {
    anomalyId: anomaly.id,
    memberId: anomaly.memberId,
    kind: 'out',
    at: Date.now(),
    reason: 'anomaly correction',
  })
  expect(created.status).toBe(200)
  const body = (await created.json()) as { ok: boolean; id: string }
  expect(body.ok).toBe(true)

  const requests = await asBoss('/api/team/correction-requests')
  expect(requests.status).toBe(200)
  const rowsBody = (await requests.json()) as { requests: { id: string }[] }
  expect(rowsBody.requests.some((row) => row.id === body.id)).toBe(true)
})

test('QR branch selector keeps the selected branch across refreshes', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss, alice' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )
  await asBoss('/api/team/branches', 'PUT', {
    branches: [
      { name: 'สาขา A', lat: 13.7, lon: 100.5, radius: 100 },
      { name: 'สาขา B', lat: 13.8, lon: 100.6, radius: 100 },
    ],
  })
  const branchesBody = (await (await asBoss('/api/team/branches')).json()) as { branches: { id: string; name: string }[] }
  const branches = branchesBody.branches
  const selectedId = branches[0]!.id
  const link = await asBoss('/api/team/qr-link', 'POST', {})
  const linkBody = (await link.json()) as { key: string }
  const first = await (await app.request(`https://app.example.test/api/qr?key=${linkBody.key}&branch=${selectedId}`, {}, env)).json() as { branch: { id: string } }
  const second = await (await app.request(`https://app.example.test/api/qr?key=${linkBody.key}&branch=${selectedId}`, {}, env)).json() as { branch: { id: string } }
  expect(first.branch.id).toBe(selectedId)
  expect(second.branch.id).toBe(selectedId)
})

test('service worker does not cache partial 206 responses', async () => {
  const source = await Bun.file('public/sw.js').text()
  expect(source).toContain("response.status === 200")
  expect(source).not.toContain("if (response.ok) {")
})

test('QR display keeps a switched branch in its fetch and state', async () => {
  const source = await Bun.file('src/client/QrDisplayApp.tsx').text()
  expect(source).toContain('fetchQrForDisplay(key, selectedBranchRef.current || branchId)')
  expect(source).not.toContain('setBranch(next.branch ?? null)')
  expect(source).toContain('setBranch(selected)')
  expect(source).toContain('refreshMsRef.current = seconds * 1000')
})


test('moved menus render in DashboardApp and not ManagerApp', async () => {
  const dashboard = await Bun.file('src/client/DashboardApp.tsx').text()
  const manager = await Bun.file('src/client/ManagerApp.tsx').text()
  for (const label of ['สิทธิ์ผู้ใช้งาน', 'การแจ้งเตือนผ่าน Telegram', 'LINE Messaging API']) {
    expect(dashboard).toContain(label)
  }
  expect(dashboard).toContain('PermissionsSection')
  expect(manager).not.toContain('<PermissionsSection')
})


test('branch settings validate radius and refresh seconds', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss, alice' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )
  const badRadius = await asBoss('/api/team/branches', 'PUT', {
    branches: [{ name: 'B', lat: 1, lon: 2, radius: 0 }],
  })
  expect(badRadius.status).toBe(400)
  const badRefresh = await asBoss('/api/team/branches', 'PUT', {
    branches: [{ name: 'B', lat: 1, lon: 2, radius: 10, refreshSeconds: 0 }],
  })
  expect(badRefresh.status).toBe(400)
  const ok = await asBoss('/api/team/branches', 'PUT', {
    branches: [{ name: 'B', lat: 1, lon: 2, radius: 10, kiosk: true, refreshSeconds: 5 }],
  })
  expect(ok.status).toBe(200)
  const body = (await (await asBoss('/api/team/branches')).json()) as {
    branches: { kiosk: number; refresh_seconds: number }[]
  }
  expect(body.branches[0]!.kiosk).toBe(1)
  expect(body.branches[0]!.refresh_seconds).toBe(5)
})

test('notification test records result and health endpoint returns it', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )
  const r = await asBoss('/api/settings/telegram/test', 'POST')
  expect(r.status).toBe(400)
  const health = (await (await asBoss('/api/settings/notifications/health')).json()) as {
    telegram: { ok: boolean; error: string | null } | null
    log: { channel: string }[]
  }
  expect(health.telegram).not.toBeNull()
  expect(health.telegram!.ok).toBe(false)
  expect(health.telegram!.error).toBe('not_configured')
  expect(health.log.length).toBeGreaterThan(0)
})

test('attendance history returns own punches and filters by month', async () => {
  const asHist = (path: string) => call(path, 'histuser')
  const res = await asHist('/api/attendance/history?month=' + new Date().toISOString().slice(0, 7))
  expect(res.status).toBe(200)
  const body = (await res.json()) as { items: { id: string; kind: string; day: string }[] }
  expect(Array.isArray(body.items)).toBe(true)
  expect(body.items.length).toBeGreaterThanOrEqual(0)
  // month filter: a future month returns empty
  const empty = await asHist('/api/attendance/history?month=2099-01')
  const emptyBody = (await empty.json()) as { items: unknown[] }
  expect(emptyBody.items.length).toBe(0)
  // unauthenticated rejected
  const anon = await app.request('https://app.example.test/api/attendance/history')
  expect(anon.status).toBe(401)
})

test('attendance cleanup is manager-only and deletes old rows', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss, alice' }
  const asBoss = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'boss', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )
  // non-manager forbidden
  const asAlice = (path: string, method = 'GET', body?: unknown) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: { 'test-user': 'eve', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      bossEnv,
    )
  expect((await asAlice('/api/team/attendance/cleanup', 'POST', { months: 1 })).status).toBe(403)
  const r = await asBoss('/api/team/attendance/cleanup', 'POST', { months: 60 })
  expect(r.status).toBe(200)
  const body = (await r.json()) as { ok: boolean; deleted: number; cutoff: string }
  expect(body.ok).toBe(true)
  expect(typeof body.deleted).toBe('number')
})

test('monthly summary is manager-only and aggregates months', async () => {
  const bossEnv = { ...env, MANAGER_LINE_IDS: 'boss' }
  const asBoss = (path: string) =>
    app.request(
      `https://app.example.test${path}`,
      { headers: { 'test-user': 'boss' } },
      bossEnv,
    )
  const asEve = (path: string) =>
    app.request(
      `https://app.example.test${path}`,
      { headers: { 'test-user': 'eve' } },
      bossEnv,
    )

  expect((await asEve('/api/team/monthly-summary?months=3')).status).toBe(403)

  const month = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 7)
  const day = `${month}-15`
  await env.DB!.prepare(
    'INSERT OR REPLACE INTO employees (owner_sub, name, updated_at) VALUES (?, ?, ?)',
  )
    .bind('monthlyuser', 'Monthly User', Date.now())
    .run()
  await env.DB!.prepare(
    'INSERT INTO attendance (id, owner_sub, kind, at, day, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(crypto.randomUUID(), 'monthlyuser', 'in', Date.now(), day, Date.now())
    .run()

  const response = await asBoss('/api/team/monthly-summary?months=3')
  expect(response.status).toBe(200)
  const data = (await response.json()) as {
    months: { month: string; otMinutes: number; presentDays: number; lateDays: number; lateRate: number }[]
  }
  expect(data.months).toHaveLength(3)
  for (const entry of data.months) {
    expect(entry.month).toMatch(/^\d{4}-\d{2}$/)
    expect(entry.otMinutes).toBeGreaterThanOrEqual(0)
    expect(entry.presentDays).toBeGreaterThanOrEqual(0)
    expect(entry.lateDays).toBeGreaterThanOrEqual(0)
    expect(entry.lateRate).toBeGreaterThanOrEqual(0)
    expect(entry.lateRate).toBeLessThanOrEqual(100)
  }
  expect(data.months.reduce((sum, entry) => sum + entry.presentDays, 0)).toBeGreaterThanOrEqual(1)
})

