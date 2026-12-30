export const TZ = 'Asia/Bangkok'

export const timeFmt = new Intl.DateTimeFormat('th-TH', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: TZ,
})
export const clockFmt = new Intl.DateTimeFormat('th-TH', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
  timeZone: TZ,
})
export const longDateFmt = new Intl.DateTimeFormat('th-TH', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: TZ,
})
export const shortDateFmt = new Intl.DateTimeFormat('th-TH', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: TZ,
})
export const longDateFromKey = new Intl.DateTimeFormat('th-TH', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: TZ,
})
export const monthFmt = new Intl.DateTimeFormat('th-TH', {
  month: 'long',
  year: 'numeric',
  timeZone: TZ,
})
const dayKeyFmt = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: TZ,
})

export const clockTime = (at: number | null): string =>
  at ? timeFmt.format(new Date(at)) : '—'
export const clockNow = (at: number): string => clockFmt.format(new Date(at))
export const dayLabel = (day: string): string =>
  shortDateFmt.format(new Date(`${day}T12:00:00+07:00`))
export const dayTitle = (day: string): string =>
  longDateFromKey.format(new Date(`${day}T12:00:00+07:00`))
export const monthTitle = (month: string): string =>
  monthFmt.format(new Date(`${month}-15T12:00:00+07:00`))

/** Bangkok day key for a timestamp, e.g. "2026-12-28". */
export const todayKey = (at: number = Date.now()): string =>
  dayKeyFmt.format(new Date(at))

export function duration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes))
  if (total < 60) return `${total} น.`
  const hours = Math.floor(total / 60)
  const rest = total % 60
  return rest === 0 ? `${hours} ชม.` : `${hours} ชม. ${rest} น.`
}

/** Bangkok date-time value for <input type="datetime-local">. */
export const inputDateTime = (at: number): string =>
  new Date(at + 7 * 60 * 60 * 1000).toISOString().slice(0, 16)

/** Parses a Bangkok date-time value from <input type="datetime-local">. */
export const parseInputDateTime = (value: string): number =>
  Date.parse(`${value}:00+07:00`)

export const messageOf = (error: unknown): string =>
  error instanceof Error && error.message
    ? error.message
    : 'เกิดข้อผิดพลาด กรุณาลองอีกครั้ง'
