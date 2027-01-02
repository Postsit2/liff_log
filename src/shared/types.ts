/* -------------------------------------------------------------------------- */
/*                        Time check-in data model                            */
/* -------------------------------------------------------------------------- */

export type AttendanceUser = {
  /** LINE user id (or the local preview id during development). */
  id: string
  name: string
  picture?: string
}

export type PunchKind = 'in' | 'out'

export type AttendanceRecord = {
  id: string
  kind: PunchKind
  /** Unix time in milliseconds. */
  at: number
  /** Bangkok day key, e.g. "2026-12-28". */
  day: string
  note?: string
  photoKey?: string
}

export type DaySummary = {
  day: string
  inAt: number | null
  outAt: number | null
  /** Completed minutes for the day (open sessions excluded). */
  minutes: number
  /** Overtime minutes beyond the shift's forced clock-out time. */
  otMinutes: number
  /** Start of a session that is still open, or null. */
  openSince: number | null
  records: AttendanceRecord[]
}

export type AttendanceState = {
  user: AttendanceUser
  mode: IdentityMode
  /** Shift / position key assigned to this employee, if any. */
  shift?: ShiftKey | null
  /** Scheduled shift for today from the roster, if any. */
  rosterShift?: ShiftKey | null
  today: DaySummary
  /** Newest day first. Includes today when it has records. */
  days: DaySummary[]
  /** True when check-in now needs a QR scan from a manager. */
  qrRequired?: boolean
  /** Allowed check-in locations (office/branches). */
  locations?: { lat: number; lon: number; radius: number }[]
  /** QR check-in mode setting: off, on, or auto (skip QR before 06:00). */
  qrMode?: QrMode
  /** Announcements shown on the check-in page; requireAck ones need a tap first. */
  announcements?: QrAnnouncementView[]
  /** Months (YYYY-MM) locked by a manager. Time changes are blocked. */
  lockedMonths?: string[]
}

export type CorrectionRequest = {
  id: string
  recordId: string | null
  day: string
  kind: PunchKind
  at: number
  note: string | null
  reason: string
  status: 'pending' | 'approved' | 'rejected'
  createdAt: number
  decisionNote: string | null
  name?: string | null
  picture?: string | null
  oldKind?: string | null
  oldAt?: number | null
  oldNote?: string | null
}

export type QrAnnouncement = { id: string; text: string; requireAck: boolean; updatedAt: number; expiresAt: number | null }
export type QrAnnouncementView = QrAnnouncement & { acked: boolean }

export type QrMode = 'off' | 'on' | 'auto'

export type IdentityMode = 'line' | 'preview' | 'setup'

export type Session = {
  user: AttendanceUser | null
  mode: IdentityMode
  database: boolean
  /** True when the current user may open the team page. */
  canManage: boolean
  /** True when the current user may open the team attendance view. */
  canViewTeam: boolean
  /** True when the current user may open the admin /dashboard page. */
  canDashboard: boolean
  debug?: {
    managerIdsCount: number
    isInManagerList: boolean
    dbShift: string | null
    ownerFallback?: boolean
  }
}

/* -------------------------------------------------------------------------- */
/*                              Manager report                                */
/* -------------------------------------------------------------------------- */

/**
 * Status of a member on the selected day.
 * - on-time: punched in at or before the work start time
 * - late: punched in after the work start time
 * - absent: a past working day without a punch and without leave
 * - leave: marked as leave
 * - off: weekend
 * - pending: today or a future day without a punch yet
 */
export type AttendanceStatus =
  | 'on-time'
  | 'late'
  | 'absent'
  | 'leave'
  | 'off'
  | 'pending'

export type ShiftKey =
  | 'standard'
  | 'back'
  | 'cashier_am'
  | 'cashier_pm'
  | 'cleaner'
  | 'manager'
  | 'owner'

export type TeamMember = {
  id: string
  name: string
  nickname?: string
  picture?: string
  /** Shift / position key assigned to this member. */
  shift: ShiftKey | null
  /** Summary of the selected day (empty when the member did not punch). */
  day: DaySummary
  month: {
    minutes: number
    otMinutes: number
    /** Days in the month with at least one punch. */
    days: number
  }
  /** Per-day status for the whole month. */
  monthDays: { day: string; status: AttendanceStatus; minutes: number; inAt: number | null; outAt: number | null }[]
  /** Number of manual record deletions for this member in the month. */
  adjustments: number
  /** Anomalies persisted for this member on the selected day. */
  anomalies?: { type: string; detail: string | null; at: number }[]
  status: AttendanceStatus
}

export type TeamReport = {
  date: string
  month: string
  mode: IdentityMode
  /** Standard work start time in HH:MM (Bangkok), e.g. "09:00". */
  workStart: string
  qrMode?: QrMode
  /** Branch id selected for the QR display page (null = first/office). */
  qrBranchId?: string | null
  /** Announcements shown under the QR on the display page. */
  qrAnnouncements?: QrAnnouncement[]
  office: { lat: number | null; lon: number | null; radius: number | null }
  lockedMonths?: string[]
  reviewedMonths?: string[]
  members: TeamMember[]
  totals: {
    staff: number
    /** Members who punched at least once on the selected day. */
    present: number
    onTime: number
    late: number
    absent: number
    leave: number
    dayMinutes: number
    monthMinutes: number
    monthOtMinutes: number
  }
  /** Persisted anomaly events on the selected day. */
  anomalies?: { memberId: string; type: string; detail: string | null; at: number }[]
}
