// Thai lunar calendar helpers, ported from ultramcu/thai_lunar.dart
// (MIT). Only the parts needed to detect Buddhist holy days (wan phra)
// are included. All arithmetic is integer.

const DAYS_IN_800_YEARS = 292207
const TIME_UNITS_IN_DAY = 800
const EPOCH_OFFSET = 373
const UC_CAPON_CONSTANT = 2611
const APOGEE_ROTATION_DAYS = 3232
const CS_JULIAN_DAY_OFFSET = 1954167

const CAL_TYPE_DAY_COUNTS: Record<string, number> = {
  A: 354,
  B: 355,
  C: 384,
  c: 384,
}

const MONTH_CUMULATIVE: Record<string, number[]> = {
  A: [0, 29, 59, 88, 118, 147, 177, 206, 236, 265, 295, 324, 354, 383],
  B: [0, 29, 59, 89, 119, 148, 178, 207, 237, 266, 296, 325, 355, 384],
  C: [0, 29, 59, 88, 118, 148, 177, 207, 236, 266, 295, 325, 354, 384],
}

const LUNAR_MONTHS = [
  0, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 8, 88, 15, 16,
]

interface LunarYear {
  year: number
  horakhun: number
  kammacapon: number
  uccapon: number
  avoman: number
  masaken: number
  tithi: number
  weekday: number
  langsak: number
  nyd: number
  nextNyd: number
  leapday: boolean
  calType: string
  caldays: number
  offset: boolean
  firstMonth: string
  firstDay: number
  offsetDays: number
}

function trunc(v: number): number {
  return v < 0 ? Math.ceil(v) : Math.floor(v)
}

function calculateYear0(year: number): LunarYear {
  const make = (y: number): LunarYear => {
    const ly = { year: y } as LunarYear
    ly.horakhun = trunc((y * DAYS_IN_800_YEARS + EPOCH_OFFSET) / TIME_UNITS_IN_DAY) + 1
    ly.kammacapon = TIME_UNITS_IN_DAY - ((y * DAYS_IN_800_YEARS + EPOCH_OFFSET) % TIME_UNITS_IN_DAY)
    ly.uccapon = (UC_CAPON_CONSTANT + ly.horakhun) % APOGEE_ROTATION_DAYS
    const avoQuot = trunc((ly.horakhun * 11 + 650) / 692)
    ly.avoman = (ly.horakhun * 11 + 650) % 692
    if (ly.avoman === 0) ly.avoman = 692
    ly.masaken = trunc((avoQuot + ly.horakhun) / 30)
    ly.tithi = (avoQuot + ly.horakhun) % 30
    if (ly.avoman === 692) ly.tithi -= 1
    ly.weekday = ly.horakhun % 7

    const horakhun1 = trunc(((y + 1) * DAYS_IN_800_YEARS + EPOCH_OFFSET) / TIME_UNITS_IN_DAY) + 1
    const quot1 = trunc((horakhun1 * 11 + 650) / 692)
    const tithi1 = (quot1 + horakhun1) % 30

    ly.langsak = ly.tithi < 1 ? 1 : ly.tithi
    let n = ly.langsak
    if (n < 6) n += 29
    ly.nyd = (ly.weekday - n + 1 + 35) % 7

    ly.leapday = ly.kammacapon <= 207

    ly.calType = 'A'
    if (ly.tithi > 24 || ly.tithi < 6) ly.calType = 'C'
    if (ly.tithi === 25 && tithi1 === 5) ly.calType = 'A'
    if ((ly.leapday && ly.avoman <= 126) || (!ly.leapday && ly.avoman <= 137)) {
      ly.calType = ly.calType !== 'C' ? 'B' : 'c'
    }

    if (ly.calType === 'A') ly.nextNyd = (ly.nyd + 4) % 7
    else if (ly.calType === 'B') ly.nextNyd = (ly.nyd + 5) % 7
    else ly.nextNyd = (ly.nyd + 6) % 7

    ly.caldays = CAL_TYPE_DAY_COUNTS[ly.calType]!
    ly.offset = false
    ly.firstMonth = ''
    ly.firstDay = 0
    ly.offsetDays = 0
    return ly
  }

  const y = [make(year - 2), make(year - 1), make(year), make(year + 1), make(year + 2)]

  for (let i = 0; i < 5; i++) {
    if (y[2].tithi === 24 && y[3].tithi === 6) {
      y[i].calType = 'C'
      y[i].nextNyd = (y[i].nextNyd + 2) % 7
    }
  }

  for (let i = 1; i <= 3; i++) {
    if (y[i].calType === 'c') {
      const j = y[i].nyd === y[i - 1].nextNyd ? 1 : -1
      y[i + j].calType = 'B'
      y[i + j].nextNyd = (y[i + j].nextNyd + 1) % 7
    }
  }

  for (let i = 1; i <= 3; i++) {
    if (y[i - 1].nextNyd !== y[i].nyd && y[i].nextNyd !== y[i + 1].nyd) {
      y[i].offset = true
      y[i].langsak += 1
      y[i].nyd = (y[i].nyd + 6) % 7
      y[i].nextNyd = (y[i].nextNyd + 6) % 7
    }
  }

  for (let i = 0; i < 5; i++) {
    if (y[i].calType === 'c') y[i].calType = 'C'
    y[i].caldays = CAL_TYPE_DAY_COUNTS[y[i].calType]!
  }

  const c = y[2]
  c.firstMonth = 'C'
  c.firstDay = c.langsak
  c.offsetDays = c.langsak
  if (c.offsetDays < 6 + (c.offset ? 1 : 0)) {
    c.firstMonth = 'V'
    c.firstDay = c.offsetDays
    c.offsetDays += 29
  }
  return c
}

function gregorianToJulianDay(year: number, month: number, day: number): number {
  let yearp: number
  let monthp: number
  if (month === 1 || month === 2) {
    yearp = year - 1
    monthp = month + 12
  } else {
    yearp = year
    monthp = month
  }
  let b: number
  if (
    year < 1582 ||
    (year === 1582 && month < 10) ||
    (year === 1582 && month === 10 && day < 15)
  ) {
    b = 0
  } else {
    const a = trunc(yearp / 100.0)
    b = 2 - a + trunc(a / 4.0)
  }
  const c = yearp < 0 ? trunc(365.25 * yearp - 0.75) : trunc(365.25 * yearp)
  const d = trunc(30.6001 * (monthp + 1))
  return b + c + d + day + 1720994.5 + 0.5 | 0
}

interface CsDate {
  year: number
  monthRaw: number
  day: number
}

function csDateFromJulianDay(jd: number): CsDate {
  const hk = jd - CS_JULIAN_DAY_OFFSET
  let year = trunc((hk * 800 - 373) / 292207)
  let days: number
  if (hk % 292207 === 95333) {
    year -= 1
    days = 365
  } else {
    const y0 = calculateYear0(year)
    days = hk - y0.horakhun
  }
  // fromYearDays
  let y0 = calculateYear0(year)
  let daysInYear = 365 + (y0.leapday ? 1 : 0)
  let yr = year
  let d = days
  while (d > daysInYear) {
    yr += 1
    d -= daysInYear
    y0 = calculateYear0(yr)
    daysInYear = 365 + (y0.leapday ? 1 : 0)
  }
  // _findDate
  const vals: Record<string, number[][]> = {
    A: [
      [383, 16], [354, 15], [324, 12], [295, 11], [265, 10], [236, 9],
      [206, 8], [177, 7], [147, 6], [118, 5], [88, 4], [59, 3], [29, 2],
    ],
    B: [
      [384, 16], [355, 15], [325, 12], [296, 11], [266, 10], [237, 9],
      [207, 8], [178, 7], [148, 6], [119, 5], [89, 4], [59, 3], [29, 2],
    ],
    C: [
      [384, 15], [354, 12], [325, 11], [295, 10], [266, 9], [236, 8],
      [207, 7], [177, 6], [148, 5], [118, 14], [88, 13], [59, 3], [29, 2],
    ],
  }
  const cal = y0.calType
  const table = vals[cal === 'c' ? 'C' : cal]!
  let month = LUNAR_MONTHS[1]!
  let dd = y0.offsetDays + d
  for (const row of table) {
    const a = row[0]!
    const b = row[1]!
    if (dd > a) {
      dd -= a
      month = LUNAR_MONTHS[b]!
      break
    }
    month = LUNAR_MONTHS[1]!
  }
  // month normalization: if month is 15/16 it stays (wrap), else normal
  return { year: yr, monthRaw: month, day: dd }
}

/** True if the given Bangkok day key (YYYY-MM-DD) is a Buddhist holy day. */
export function isWanPhra(dayKey: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey)
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (y < 1900 || y > 2050) return false
  const jd = gregorianToJulianDay(y, mo, d)
  const cs = csDateFromJulianDay(jd)
  const lunarDay = cs.day
  if (lunarDay === 8 || lunarDay === 15 || lunarDay === 23) return true
  // last day of month
  const next = csDateFromJulianDay(jd + 1)
  const isLastDay = next.monthRaw !== cs.monthRaw || next.day === 1
  return isLastDay && (lunarDay === 29 || lunarDay === 30)
}
