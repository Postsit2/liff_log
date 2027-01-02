import type {
  AttendanceRecord,
  AttendanceState,
  CorrectionRequest,
  PunchKind,
  QrAnnouncement,
  QrAnnouncementView,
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

export async function getAttendanceHistory(token: string | null, month: string): Promise<AttendanceRecord[]> {
  const response = await fetch(`/api/attendance/history?month=${encodeURIComponent(month)}`, request(token))
  const data = await readJson<{ items: AttendanceRecord[] }>(response)
  return data.items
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
  coords?: { lat: number; lon: number },
  file?: File,
  noCamera?: boolean,
  qrToken?: string,
  deviceId?: string,
): Promise<AttendanceState> {
  if (file) {
    const formData = new FormData()
    formData.append('kind', kind)
    if (coords) {
      formData.append('lat', String(coords.lat))
      formData.append('lon', String(coords.lon))
    }
    if (deviceId) formData.append('deviceId', deviceId)
    formData.append('file', file)
    const response = await fetch('/api/attendance', {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: formData,
    })
    return readJson<AttendanceState>(response)
  }
  const body: {
    kind: PunchKind
    lat?: number
    lon?: number
    noCamera?: boolean
    qrToken?: string
    deviceId?: string
  } = { kind }
  if (coords) {
    body.lat = coords.lat
    body.lon = coords.lon
  }
  if (noCamera) body.noCamera = true
  if (qrToken) body.qrToken = qrToken
  if (deviceId) body.deviceId = deviceId
  const response = await fetch(
    '/api/attendance',
    request(token, { method: 'POST', body: JSON.stringify(body) }),
  )
  return readJson<AttendanceState>(response)
}

export async function getBranches(token: string | null): Promise<{ id: string; name: string; lat: number; lon: number; radius: number; kiosk: number; refresh_seconds: number }[]> {
  const response = await fetch('/api/team/branches', request(token))
  const data = await readJson<{ branches: { id: string; name: string; lat: number; lon: number; radius: number; kiosk: number; refresh_seconds: number }[] }>(response)
  return data.branches
}

export async function getRoster(token: string | null, month?: string): Promise<{ date: string; ownerSub: string; shift: string }[]> {
  const qs = month ? `?month=${encodeURIComponent(month)}` : ''
  const response = await fetch(`/api/team/roster${qs}`, request(token))
  const data = await readJson<{ items: { date: string; owner_sub: string; shift: string }[] }>(response)
  return data.items.map((i) => ({ date: i.date, ownerSub: i.owner_sub, shift: i.shift }))
}

export async function saveRoster(token: string | null, date: string, ownerSub: string, shift: string): Promise<void> {
  const response = await fetch('/api/team/roster', request(token, { method: 'POST', body: JSON.stringify({ date, ownerSub, shift }) }))
  await readJson(response)
}

export async function deleteRoster(token: string | null, date: string, ownerSub: string): Promise<void> {
  const response = await fetch('/api/team/roster', request(token, { method: 'DELETE', body: JSON.stringify({ date, ownerSub }) }))
  await readJson(response)
}

export type ShiftSwap = {
  id: string
  date: string
  requesterSub: string
  targetSub: string
  reason: string | null
  status: string
  createdAt: number
  decidedBy: string | null
  decidedAt: number | null
  decisionNote: string | null
}

export async function getShiftSwaps(token: string | null, status?: string): Promise<ShiftSwap[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : ''
  const response = await fetch(`/api/team/shift-swaps${qs}`, request(token))
  const data = await readJson<{ items: { id: string; date: string; requester_sub: string; target_sub: string; reason: string | null; status: string; created_at: number; decided_by: string | null; decided_at: number | null; decision_note: string | null }[] }>(response)
  return data.items.map((i) => ({
    id: i.id,
    date: i.date,
    requesterSub: i.requester_sub,
    targetSub: i.target_sub,
    reason: i.reason,
    status: i.status,
    createdAt: i.created_at,
    decidedBy: i.decided_by,
    decidedAt: i.decided_at,
    decisionNote: i.decision_note,
  }))
}

export async function createShiftSwap(token: string | null, date: string, targetSub: string, reason?: string): Promise<string> {
  const response = await fetch('/api/team/shift-swaps', request(token, { method: 'POST', body: JSON.stringify({ date, targetSub, reason }) }))
  const data = await readJson<{ ok: boolean; id: string }>(response)
  return data.id
}

export async function decideShiftSwap(token: string | null, id: string, approve: boolean, note?: string): Promise<void> {
  const response = await fetch(`/api/team/shift-swaps/${id}/decide`, request(token, { method: 'POST', body: JSON.stringify({ approve, note }) }))
  await readJson(response)
}

export async function getGpsSummary(token: string | null): Promise<{ id: string; name: string; radius: number; punches: number; avgDistance: number | null }[]> {
  const response = await fetch('/api/team/gps-summary', request(token))
  const data = await readJson<{ items: { id: string; name: string; radius: number; punches: number; avgDistance: number | null }[] }>(response)
  return data.items
}

export async function cleanupAttendance(token: string | null, months: number): Promise<{ deleted: number; cutoff: string }> {
  const response = await fetch('/api/team/attendance/cleanup', {
    ...request(token),
    method: 'POST',
    headers: { ...(request(token).headers ?? {}), 'Content-Type': 'application/json' },
    body: JSON.stringify({ months }),
  })
  const data = await readJson<{ deleted: number; cutoff: string }>(response)
  return data
}

export async function getAvailableMonths(token: string | null): Promise<string[]> {
  const response = await fetch('/api/team/available-months', request(token))
  const data = await readJson<{ months: string[] }>(response)
  return data.months
}

export async function saveBranches(
  token: string | null,
  branches: { id?: string; name: string; lat: number; lon: number; radius: number; kiosk?: boolean; refreshSeconds?: number }[],
): Promise<void> {
  const response = await fetch(
    '/api/team/branches',
    request(token, { method: 'PUT', body: JSON.stringify({ branches }) }),
  )
  await readJson(response)
}

export async function editAttendance(
  token: string | null,
  id: string,
  patch: { kind?: 'in' | 'out'; at?: number; note?: string | null; reason: string },
): Promise<void> {
  const response = await fetch(
    `/api/team/attendance/${id}`,
    request(token, { method: 'PUT', body: JSON.stringify(patch) }),
  )
  await readJson(response)
}

export async function getTrends(
  token: string | null,
  month: string,
): Promise<{ day: string; checkIns: number; checkOuts: number }[]> {
  const response = await fetch(`/api/team/trends?month=${encodeURIComponent(month)}`, request(token))
  const data = await readJson<{ days: { day: string; checkIns: number; checkOuts: number }[] }>(response)
  return data.days
}

export async function getMonthlySummary(
  token: string | null,
  months = 6,
): Promise<{ month: string; otMinutes: number; presentDays: number; lateDays: number; lateRate: number }[]> {
  const response = await fetch(`/api/team/monthly-summary?months=${months}`, request(token))
  const data = await readJson<{ months: { month: string; otMinutes: number; presentDays: number; lateDays: number; lateRate: number }[] }>(response)
  return data.months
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

export async function getSummaryReport(
  token: string | null,
  date: string,
  month: string,
): Promise<TeamReport> {
  const query = new URLSearchParams({ date, month })
  const response = await fetch(`/api/summary?${query}`, request(token))
  return readJson<TeamReport>(response)
}

export async function saveEmployeeShift(
  token: string | null,
  memberId: string,
  shift: string,
): Promise<void> {
  const response = await fetch(
    '/api/team/employee',
    request(token, { method: 'PUT', body: JSON.stringify({ memberId, shift }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function saveEmployeeNickname(
  token: string | null,
  memberId: string,
  nickname: string,
): Promise<void> {
  const response = await fetch(
    '/api/team/employee',
    request(token, { method: 'PUT', body: JSON.stringify({ memberId, nickname }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function saveEmployee(
  token: string | null,
  memberId: string,
  patch: { name?: string; nickname?: string; shift?: string },
): Promise<void> {
  const response = await fetch(
    '/api/team/employee',
    request(token, { method: 'PUT', body: JSON.stringify({ memberId, ...patch }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function deleteEmployee(
  token: string | null,
  memberId: string,
): Promise<void> {
  const response = await fetch(
    `/api/team/employee/${encodeURIComponent(memberId)}`,
    request(token, { method: 'DELETE' }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function getNewEmployeeCount(token: string | null): Promise<number> {
  const response = await fetch('/api/team/new-count', request(token))
  const data = await readJson<{ count: number }>(response)
  return data.count
}

export async function acknowledgeNewEmployees(token: string | null): Promise<void> {
  const response = await fetch('/api/team/new-ack', request(token, { method: 'POST' }))
  await readJson<{ ok: boolean }>(response)
}

export async function deleteAttendanceRecord(
  token: string | null,
  id: string,
): Promise<void> {
  const response = await fetch(
    `/api/team/record/${encodeURIComponent(id)}`,
    request(token, { method: 'DELETE' }),
  )
  await readJson<{ ok: boolean }>(response)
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

export async function createQrToken(
  token: string | null,
): Promise<{ token: string; expiresAt: number }> {
  const response = await fetch(
    '/api/team/qr-token',
    request(token, { method: 'POST', body: JSON.stringify({}) }),
  )
  return readJson<{ token: string; expiresAt: number }>(response)
}

export async function getQrDisplayLink(
  token: string | null,
  branchId?: string | null,
): Promise<{ url: string }> {
  const response = await fetch(
    '/api/team/qr-link',
    request(token, { method: 'POST', body: JSON.stringify(branchId ? { branchId } : {}) }),
  )
  return readJson<{ url: string }>(response)
}

export async function resetQrDisplayLink(
  token: string | null,
  branchId?: string | null,
): Promise<{ url: string }> {
  const response = await fetch(
    '/api/team/qr-link/reset',
    request(token, { method: 'POST', body: JSON.stringify(branchId ? { branchId } : {}) }),
  )
  return readJson<{ url: string }>(response)
}

/** Public feed for the QR display page (/qr?key=...); no login needed. */
export async function fetchQrForDisplay(
  key: string,
  branchId?: string | null,
): Promise<{
  token: string
  expiresAt: number
  announcements?: QrAnnouncement[]
  lastPunchAt?: number
  branch?: { id?: string; name: string; lat: number; lon: number; radius: number } | null
  branches?: { id: string; name: string; lat: number; lon: number; radius: number }[]
}> {
  const query = new URLSearchParams({ key })
  if (branchId) query.set('branch', branchId)
  const response = await fetch(`/api/qr?${query.toString()}`)
  return readJson<{
    token: string
    expiresAt: number
    announcements?: QrAnnouncement[]
    lastPunchAt?: number
    branch?: { id?: string; name: string; lat: number; lon: number; radius: number } | null
    branches?: { id: string; name: string; lat: number; lon: number; radius: number }[]
  }>(response)
}

export async function saveQrAnnouncements(
  token: string | null,
  qrAnnouncements: QrAnnouncement[],
): Promise<void> {
  const response = await fetch(
    '/api/team/settings',
    request(token, { method: 'PUT', body: JSON.stringify({ qrAnnouncements }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function ackAnnouncements(
  token: string | null,
  ids: string[],
): Promise<{ announcements: QrAnnouncementView[] }> {
  const response = await fetch(
    '/api/announcements/ack',
    request(token, { method: 'POST', body: JSON.stringify({ ids }) }),
  )
  return readJson<{ announcements: QrAnnouncementView[] }>(response)
}

export async function saveQrMode(
  token: string | null,
  qrMode: 'off' | 'on' | 'auto',
): Promise<void> {
  const response = await fetch(
    '/api/team/settings',
    request(token, { method: 'PUT', body: JSON.stringify({ qrMode }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function saveQrBranchId(
  token: string | null,
  branchId: string | null,
): Promise<void> {
  const response = await fetch(
    '/api/team/settings',
    request(token, { method: 'PUT', body: JSON.stringify({ qrBranchId: branchId }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function saveOfficeSettings(
  token: string | null,
  office: { lat: number; lon: number; radius: number },
): Promise<void> {
  const response = await fetch(
    '/api/team/settings',
    request(token, {
      method: 'PUT',
      body: JSON.stringify({
        officeLat: office.lat,
        officeLon: office.lon,
        officeRadius: office.radius,
      }),
    }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function getManagerIds(
  token: string | null,
): Promise<{ ids: string[]; viewerIds: string[]; dashboardIds: string[]; envCount: number }> {
  const response = await fetch('/api/admin/manager-ids', request(token))
  return readJson<{ ids: string[]; viewerIds: string[]; dashboardIds: string[]; envCount: number }>(
    response,
  )
}

export async function saveManagerIds(
  token: string | null,
  ids: string[],
  viewerIds?: string[],
  dashboardIds?: string[],
): Promise<{ ids: string[]; viewerIds: string[]; dashboardIds: string[] }> {
  const payload: Record<string, string[]> = { ids }
  if (viewerIds !== undefined) payload.viewerIds = viewerIds
  if (dashboardIds !== undefined) payload.dashboardIds = dashboardIds
  const response = await fetch(
    '/api/admin/manager-ids',
    request(token, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  )
  return readJson<{ ids: string[]; viewerIds: string[]; dashboardIds: string[] }>(response)
}

export type AuditEntry = {
  id: string
  actor: string
  action: string
  detail: string | null
  at: number
}

export async function getAuditLog(token: string | null): Promise<AuditEntry[]> {
  const response = await fetch('/api/team/audit', request(token))
  const body = await readJson<{ entries: AuditEntry[] }>(response)
  return body.entries
}

export type ErrorLogEntry = {
  id: string
  event: string
  path: string | null
  method: string | null
  user_id: string | null
  error_message: string | null
  error_stack: string | null
  at: number
}

export async function getErrorLog(token: string | null): Promise<ErrorLogEntry[]> {
  const response = await fetch('/api/team/error-log', request(token))
  const body = await readJson<{ entries: ErrorLogEntry[] }>(response)
  return body.entries
}

export async function requestLeave(
  token: string | null,
  day: string,
  reason?: string,
): Promise<void> {
  const response = await fetch(
    '/api/attendance/leave-request',
    request(token, { method: 'POST', body: JSON.stringify({ day, reason }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function getOwnLeaveRequests(
  token: string | null,
): Promise<
  {
    id: string
    day: string
    reason: string | null
    status: string
    created_at: number
    decision_note: string | null
  }[]
> {
  const response = await fetch('/api/attendance/leave-requests', request(token))
  return readJson(response)
}

export async function getLeaveRequests(
  token: string | null,
): Promise<
  { id: string; owner_sub: string; day: string; reason: string | null; status: string; created_at: number; decisionNote: string | null; name: string | null; picture: string | null }[]
> {
  const response = await fetch('/api/team/leave-requests', request(token))
  const body = await readJson<{ requests: any[] }>(response)
  return body.requests
}

export async function decideLeaveRequest(
  token: string | null,
  id: string,
  approve: boolean,
  note?: string,
): Promise<void> {
  const response = await fetch(
    '/api/team/leave-request/decide',
    request(token, { method: 'POST', body: JSON.stringify({ id, approve, note }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function getOwnCorrectionRequests(
  token: string | null,
): Promise<CorrectionRequest[]> {
  const response = await fetch('/api/attendance/correction-requests', request(token))
  return readJson<CorrectionRequest[]>(response)
}

export async function requestCorrection(
  token: string | null,
  input: {
    recordId?: string | null
    kind: 'in' | 'out'
    at: number
    note?: string | null
    reason: string
  },
): Promise<void> {
  const response = await fetch(
    '/api/attendance/correction-requests',
    request(token, { method: 'POST', body: JSON.stringify(input) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function getCorrectionRequests(
  token: string | null,
): Promise<CorrectionRequest[]> {
  const response = await fetch('/api/team/correction-requests', request(token))
  const body = await readJson<{ requests: CorrectionRequest[] }>(response)
  return body.requests
}

export async function decideCorrectionRequest(
  token: string | null,
  id: string,
  approve: boolean,
  note?: string,
): Promise<void> {
  const response = await fetch(
    '/api/team/correction-request/decide',
    request(token, { method: 'POST', body: JSON.stringify({ id, approve, note }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function saveLockedMonths(
  token: string | null,
  lockedMonths: string[],
): Promise<void> {
  const response = await fetch(
    '/api/team/settings',
    request(token, { method: 'PUT', body: JSON.stringify({ lockedMonths }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export type ShiftConfig = {
  key: string
  start: string
  late: number
  forcedOut: string | null
  offOnHoly: boolean
}

export async function getShiftConfigs(token: string | null): Promise<ShiftConfig[]> {
  const response = await fetch('/api/team/shifts', request(token))
  const body = await readJson<{ shifts: ShiftConfig[] }>(response)
  return body.shifts
}

export async function saveShiftConfigs(
  token: string | null,
  shifts: ShiftConfig[],
): Promise<void> {
  const response = await fetch(
    '/api/team/shifts',
    request(token, { method: 'PUT', body: JSON.stringify({ shifts }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function updateHoliday(
  token: string | null,
  oldDay: string,
  newDay: string,
  note?: string,
): Promise<void> {
  const response = await fetch(
    '/api/team/holiday',
    request(token, {
      method: 'PUT',
      body: JSON.stringify({ oldDay, newDay, note: note || null }),
    }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function getHolidays(
  token: string | null,
  month?: string,
): Promise<{ day: string; note: string | null; created_at: number }[]> {
  const query = month ? `?month=${encodeURIComponent(month)}` : ''
  const response = await fetch(`/api/team/holidays${query}`, request(token))
  const body = await readJson<{ holidays: any[] }>(response)
  return body.holidays
}

export async function saveHoliday(
  token: string | null,
  day: string,
  note?: string,
): Promise<void> {
  const response = await fetch(
    '/api/team/holiday',
    request(token, { method: 'POST', body: JSON.stringify({ day, note }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function deleteHoliday(token: string | null, day: string): Promise<void> {
  const response = await fetch(
    `/api/team/holiday/${encodeURIComponent(day)}`,
    request(token, { method: 'DELETE' }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function exportMyData(token: string | null): Promise<void> {
  const response = await fetch('/api/attendance/export', request(token))
  const body = await readJson<Record<string, unknown>>(response)
  const blob = new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `my-attendance-data-${Date.now()}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export async function deleteMyAccount(token: string | null): Promise<void> {
  const response = await fetch('/api/attendance/account', request(token, { method: 'DELETE' }))
  await readJson<{ ok: boolean }>(response)
}

export type Colleague = { name: string; picture: string | null; inAt: number | null; outAt: number | null }

export async function getTodayColleagues(token: string | null): Promise<Colleague[]> {
  const response = await fetch('/api/attendance/colleagues', request(token))
  const body = await readJson<{ colleagues: Colleague[] }>(response)
  return body.colleagues
}

export type TelegramSettings = {
  enabled: boolean
  chatId: string
  hasToken: boolean
}

export type LineSettings = {
  enabled: boolean
  hasToken: boolean
}

export async function getTelegramSettings(token: string | null): Promise<TelegramSettings> {
  const response = await fetch('/api/settings/telegram', request(token))
  return readJson<TelegramSettings>(response)
}

export async function saveTelegramSettings(
  token: string | null,
  settings: { enabled: boolean; chatId: string; botToken?: string },
): Promise<void> {
  const response = await fetch('/api/settings/telegram', request(token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  }))
  await readJson<{ ok: boolean }>(response)
}

export async function testTelegramSettings(token: string | null): Promise<void> {
  const response = await fetch('/api/settings/telegram/test', request(token, { method: 'POST' }))
  await readJson<{ ok: boolean }>(response)
}

export async function connectTelegramWebhook(token: string | null): Promise<{ url: string }> {
  const response = await fetch('/api/settings/telegram/webhook', request(token, { method: 'POST' }))
  return readJson<{ ok: boolean; url: string }>(response)
}

export async function getLineSettings(token: string | null): Promise<LineSettings> {
  const response = await fetch('/api/settings/line', request(token))
  return readJson<LineSettings>(response)
}

export async function saveLineSettings(
  token: string | null,
  settings: { enabled: boolean; token?: string },
): Promise<void> {
  const response = await fetch('/api/settings/line', request(token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: settings.enabled, token: settings.token }),
  }))
  await readJson<{ ok: boolean }>(response)
}

export async function testLineSettings(token: string | null): Promise<void> {
  const response = await fetch('/api/settings/line/test', request(token, { method: 'POST' }))
  await readJson<{ ok: boolean }>(response)
}

export type NotificationHealthEntry = {
  id: string
  channel: string
  ok: boolean
  error: string | null
  at: number
  actor: string
}

export async function getNotificationHealth(token: string | null): Promise<{
  telegram: NotificationHealthEntry | null
  line: NotificationHealthEntry | null
  log: NotificationHealthEntry[]
}> {
  const response = await fetch('/api/settings/notifications/health', request(token))
  return readJson(response)
}

export async function getAnomalyThresholds(token: string | null): Promise<{
  travelSpeedKmh: number
  sharedDeviceWindowMs: number
  duplicateWindowMs: number
}> {
  const response = await fetch('/api/settings/anomalies', request(token))
  return readJson(response)
}

export async function saveAnomalyThresholds(
  token: string | null,
  values: { travelSpeedKmh: number; sharedDeviceWindowMs: number; duplicateWindowMs: number },
): Promise<void> {
  const response = await fetch(
    '/api/settings/anomalies',
    request(token, { method: 'PUT', body: JSON.stringify(values) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function notifyDaily(token: string | null): Promise<void> {
  const response = await fetch('/api/team/notify-daily', request(token, { method: 'POST' }))
  await readJson<{ ok: boolean }>(response)
}

export type R2Backup = { key: string; size: number; uploaded: string }

export async function listR2Backups(token: string | null): Promise<R2Backup[]> {
  const response = await fetch('/api/admin/backups/r2', request(token))
  const body = await readJson<{ backups: R2Backup[] }>(response)
  return body.backups
}

export async function restoreR2Backup(token: string | null, key: string): Promise<{ attendance: number; employees: number; branches: number; settings: number }> {
  const response = await fetch(
    '/api/admin/backup/restore-r2',
    request(token, { method: 'POST', body: JSON.stringify({ key }) }),
  )
  const body = await readJson<{ ok: boolean; restored: { attendance: number; employees: number; branches: number; settings: number } }>(response)
  return body.restored
}

export type PersistedAnomaly = {
  id: string
  memberId: string
  memberName: string
  type: string
  detail: string | null
  at: number
  acknowledged: boolean
  falsePositive?: boolean
}

export async function getAnomalies(
  token: string | null,
  date: string,
  memberId?: string,
): Promise<PersistedAnomaly[]> {
  const query = new URLSearchParams({ date })
  if (memberId) query.set('memberId', memberId)
  const response = await fetch(`/api/team/anomalies?${query}`, request(token))
  const body = await readJson<{ anomalies: PersistedAnomaly[] }>(response)
  return body.anomalies
}

export async function acknowledgeAnomaly(token: string | null, id: string): Promise<void> {
  const response = await fetch(
    '/api/team/anomalies/ack',
    request(token, { method: 'POST', body: JSON.stringify({ id }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function acknowledgeAnomalies(token: string | null, ids: string[]): Promise<void> {
  if (ids.length === 0) return
  const response = await fetch(
    '/api/team/anomalies/ack',
    request(token, { method: 'POST', body: JSON.stringify({ ids }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function markAnomalyFalsePositive(token: string | null, ids: string[]): Promise<void> {
  if (ids.length === 0) return
  const response = await fetch(
    '/api/team/anomalies/false-positive',
    request(token, { method: 'POST', body: JSON.stringify({ ids }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function getVapidPublicKey(token: string | null): Promise<string> {
  const response = await fetch('/api/push/vapid-public-key', request(token))
  const body = await readJson<{ publicKey: string }>(response)
  return body.publicKey
}

export async function subscribePush(
  token: string | null,
  subscription: PushSubscription,
): Promise<void> {
  const response = await fetch(
    '/api/push/subscribe',
    request(token, { method: 'POST', body: JSON.stringify({ subscription }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function reviewPayroll(token: string | null, month: string): Promise<void> {
  const response = await fetch(
    '/api/team/payroll/review',
    request(token, { method: 'POST', body: JSON.stringify({ month }) }),
  )
  await readJson<{ ok: boolean }>(response)
}

export async function exportPayroll(
  token: string | null,
  month: string,
  format: 'csv' | 'json' = 'csv',
): Promise<{ content: string; format: string; key: string | null }> {
  const response = await fetch(
    '/api/team/payroll/export',
    request(token, { method: 'POST', body: JSON.stringify({ month, format }) }),
  )
  const body = await readJson<{ ok: boolean; content: string; format: string; key: string | null }>(response)
  return { content: body.content, format: body.format, key: body.key }
}

export async function createCorrectionFromAnomaly(
  token: string | null,
  input: {
    anomalyId?: string | null
    memberId: string
    kind: 'in' | 'out'
    at: number
    reason: string
    note?: string | null
  },
): Promise<{ id: string }> {
  const response = await fetch(
    '/api/team/anomalies/correct',
    request(token, {
      method: 'POST',
      body: JSON.stringify({
        anomalyId: input.anomalyId ?? null,
        memberId: input.memberId,
        kind: input.kind,
        at: input.at,
        reason: input.reason,
        note: input.note ?? null,
      }),
    }),
  )
  const body = await readJson<{ ok: boolean; id: string }>(response)
  return { id: body.id }
}

