import type {
  AttendanceState,
  PunchKind,
  Session,
  TeamReport,
} from '../../shared/types'

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

type ErrorBody = { error?: string }

function request(token: string | null, init?: RequestInit): RequestInit {
  return {
    ...init,
    headers: {
      ...init?.headers,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
  }
}

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as (T & ErrorBody) | null
  if (!response.ok) {
    throw new ApiError(body?.error || 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้', response.status)
  }
  if (!body) throw new ApiError('เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง', 500)
  return body
}

export async function getSession(token: string | null): Promise<Session> {
  const response = await fetch('/api/session', request(token))
  return readJson<Session>(response)
}

export async function getAttendance(token: string | null): Promise<AttendanceState> {
  const response = await fetch('/api/attendance', request(token))
  return readJson<AttendanceState>(response)
}

export async function punch(
  token: string | null,
  kind: PunchKind,
): Promise<AttendanceState> {
  const response = await fetch(
    '/api/attendance',
    request(token, { method: 'POST', body: JSON.stringify({ kind }) }),
  )
  return readJson<AttendanceState>(response)
}

export async function getTeamReport(
  token: string | null,
  date: string,
  month: string,
): Promise<TeamReport> {
  const query = new URLSearchParams({ date, month })
  const response = await fetch(`/api/team?${query}`, request(token))
  return readJson<TeamReport>(response)
}

export async function setMemberLeave(
  token: string | null,
  input: { memberId: string; day: string; leave: boolean },
): Promise<void> {
  const response = await fetch(
    '/api/team/leave',
    request(token, { method: 'POST', body: JSON.stringify(input) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function saveWorkStart(
  token: string | null,
  workStart: string,
): Promise<void> {
  const response = await fetch(
    '/api/team/settings',
    request(token, { method: 'PUT', body: JSON.stringify({ workStart }) }),
  )
  await readJson<{ ok: boolean }>(response)
}
