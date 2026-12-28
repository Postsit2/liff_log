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
}

export type DaySummary = {
  day: string
  inAt: number | null
  outAt: number | null
  /** Completed minutes for the day (open sessions excluded). */
  minutes: number
  /** Start of a session that is still open, or null. */
  openSince: number | null
  records: AttendanceRecord[]
}

export type AttendanceState = {
  user: AttendanceUser
  mode: IdentityMode
  today: DaySummary
  /** Newest day first. Includes today when it has records. */
  days: DaySummary[]
}

export type IdentityMode = 'line' | 'preview' | 'setup'

export type Session = {
  user: AttendanceUser | null
  mode: IdentityMode
  database: boolean
  /** True when the current user may open the team page. */
  canManage: boolean
}

/* -------------------------------------------------------------------------- */
/*                              Manager report                                */
/* -------------------------------------------------------------------------- */

export type TeamMember = {
  id: string
  name: string
  picture?: string
  /** Summary of the selected day (empty when the member did not punch). */
  day: DaySummary
  month: {
    minutes: number
    /** Days in the month with at least one punch. */
    days: number
  }
}

export type TeamReport = {
  date: string
  month: string
  mode: IdentityMode
  members: TeamMember[]
  totals: {
    staff: number
    present: number
    dayMinutes: number
    monthMinutes: number
  }
}
