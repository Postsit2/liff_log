import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock,
  Coffee,
  Loader2,
  Timer,
  Users,
} from 'lucide-react'
import type {
  AttendanceStatus,
  Session,
  TeamMember,
  TeamReport,
} from '../shared/types'
import { connectLiff } from './lib/liff'
import {
  getSession,
  getTeamReport,
  saveWorkStart,
  setMemberLeave,
} from './lib/api'
import {
  clockTime,
  dayTitle,
  duration,
  messageOf,
  monthTitle,
  todayKey,
} from './lib/format'

const COLUMNS =
  'grid-cols-[1.7fr_0.85fr_1fr] sm:grid-cols-[1.45fr_0.6fr_0.6fr_0.95fr_0.8fr_0.9fr]'

const STATUS_META: Record<
  AttendanceStatus,
  { label: string; className: string; active: string }
> = {
  'on-time': {
    label: 'ตรงเวลา',
    className: 'bg-emerald-50 text-emerald-600',
    active: 'bg-emerald-100 text-emerald-700',
  },
  late: {
    label: 'มาสาย',
    className: 'bg-amber-50 text-amber-600',
    active: 'bg-amber-100 text-amber-700',
  },
  absent: {
    label: 'ขาด',
    className: 'bg-rose-50 text-rose-600',
    active: 'bg-rose-100 text-rose-700',
  },
  leave: {
    label: 'ลา',
    className: 'bg-sky-50 text-sky-600',
    active: 'bg-sky-100 text-sky-700',
  },
  off: {
    label: 'วันหยุด',
    className: 'bg-slate-100 text-slate-400',
    active: 'bg-slate-100 text-slate-400',
  },
  pending: {
    label: 'ยังไม่ลงเวลา',
    className: 'bg-slate-100 text-slate-500',
    active: 'bg-slate-200 text-slate-600',
  },
}

function StatusPill({
  status,
  clickable,
  busy,
  onClick,
}: {
  status: AttendanceStatus
  clickable: boolean
  busy: boolean
  onClick?: () => void
}) {
  const meta = STATUS_META[status]
  const base =
    'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold'
  if (!clickable) {
    return <span className={`${base} ${meta.className}`}>{meta.label}</span>
  }
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      title={status === 'leave' ? 'คลิกเพื่อยกเลิกการลา' : 'คลิกเพื่อบันทึกว่าลา'}
      className={`${base} ${meta.active} transition hover:brightness-95 disabled:opacity-60`}
    >
      {busy ? <Loader2 className="size-2.5 animate-spin" /> : null}
      {meta.label}
    </button>
  )
}

function MemberRow({
  member,
  now,
  busy,
  onToggleLeave,
}: {
  member: TeamMember
  now: number
  busy: boolean
  onToggleLeave: (member: TeamMember) => void
}) {
  const openMinutes = member.day.openSince
    ? Math.max(0, (now - member.day.openSince) / 60_000)
    : 0
  const working = Boolean(member.day.openSince)
  const isEmpty = member.day.records.length === 0
  const clickable = isEmpty && ['absent', 'pending', 'leave'].includes(member.status)

  const pill = (
    <StatusPill
      status={member.status}
      clickable={clickable}
      busy={busy}
      onClick={() => onToggleLeave(member)}
    />
  )

  return (
    <li
      className={`grid ${COLUMNS} items-center gap-2 border-t border-slate-100 px-4 py-3`}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <p
            className={`truncate text-[12.5px] font-bold ${
              isEmpty ? 'text-slate-500' : 'text-slate-800'
            }`}
          >
            {member.name}
          </p>
          {working && (
            <span className="shrink-0 rounded-full bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-600">
              ทำงานอยู่
            </span>
          )}
        </div>
        <p className="mt-1 text-[10.5px] font-medium text-slate-400 tabular-nums sm:hidden">
          {isEmpty
            ? 'ยังไม่ลงเวลา'
            : `เข้า ${clockTime(member.day.inAt)} · ออก ${working ? '—' : clockTime(member.day.outAt)}`}
        </p>
      </div>
      <span className="hidden text-[11.5px] font-semibold text-slate-600 tabular-nums sm:block">
        {clockTime(member.day.inAt)}
      </span>
      <span className="hidden text-[11.5px] font-semibold text-slate-600 tabular-nums sm:block">
        {working ? '—' : clockTime(member.day.outAt)}
      </span>
      <span className="hidden sm:block">{pill}</span>
      <span className="text-right text-[12px] font-extrabold text-slate-800 tabular-nums">
        {duration(member.day.minutes + openMinutes)}
      </span>
      <span className="text-right text-[12px] font-extrabold text-[#05A34A] tabular-nums">
        {duration(member.month.minutes + openMinutes)}
      </span>
      <span className="sm:hidden">{pill}</span>
    </li>
  )
}

function SummaryCard({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string
  value: string
  icon: typeof Users
  tone: string
}) {
  return (
    <div className="rounded-2xl border border-slate-100 bg-white/85 px-3 py-3">
      <span className={`flex size-8 items-center justify-center rounded-xl ${tone}`}>
        <Icon className="size-4" strokeWidth={2.2} />
      </span>
      <p className="mt-2 text-[10.5px] font-semibold text-slate-400">{label}</p>
      <p className="mt-0.5 text-[14px] font-extrabold text-slate-900 tabular-nums">{value}</p>
    </div>
  )
}

export function ManagerApp() {
  const [token, setToken] = useState<string | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [report, setReport] = useState<TeamReport | null>(null)
  const [booting, setBooting] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [date, setDate] = useState(() => todayKey())
  const [month, setMonth] = useState(() => todayKey().slice(0, 7))
  const [workStart, setWorkStart] = useState('09:00')
  const [savingStart, setSavingStart] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    let cancelled = false
    const boot = async () => {
      let idToken: string | null = null
      try {
        const liff = await connectLiff()
        if (liff) idToken = liff.idToken
      } catch {
        // The server decides the mode when LIFF is unavailable.
      }
      try {
        const current = await getSession(idToken)
        if (cancelled) return
        setToken(idToken)
        setSession(current)
      } catch (caught) {
        if (!cancelled) setError(messageOf(caught))
      } finally {
        if (!cancelled) setBooting(false)
      }
    }
    void boot()
    return () => {
      cancelled = true
    }
  }, [])

  const load = useCallback(async () => {
    if (!session?.user || !session.canManage) return
    setLoading(true)
    setError(null)
    try {
      const next = await getTeamReport(token, date, month)
      setReport(next)
      setWorkStart(next.workStart)
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setLoading(false)
    }
  }, [session, token, date, month])

  useEffect(() => {
    if (booting) return
    void load()
  }, [booting, load])

  const changeDate = useCallback((next: string) => {
    if (!next) return
    setDate(next)
    setMonth(next.slice(0, 7))
  }, [])

  const changeWorkStart = useCallback(
    (value: string) => {
      if (!value) return
      setWorkStart(value)
      setSavingStart(true)
      saveWorkStart(token, value)
        .then(() => load())
        .catch((caught) => setError(messageOf(caught)))
        .finally(() => setSavingStart(false))
    },
    [token, load],
  )

  const toggleLeave = useCallback(
    async (member: TeamMember) => {
      if (busyId) return
      setBusyId(member.id)
      setError(null)
      try {
        await setMemberLeave(token, {
          memberId: member.id,
          day: date,
          leave: member.status !== 'leave',
        })
        await load()
      } catch (caught) {
        setError(messageOf(caught))
      } finally {
        setBusyId(null)
      }
    },
    [busyId, date, token, load],
  )

  const liveOpenMinutes = useMemo(() => {
    if (!report) return 0
    return report.members.reduce(
      (sum, member) =>
        sum + (member.day.openSince ? Math.max(0, (now - member.day.openSince) / 60_000) : 0),
      0,
    )
  }, [report, now])

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#F5FAF7] text-slate-800">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="absolute -top-40 left-1/2 size-[600px] -translate-x-1/2 rounded-full bg-[#D9F8E7]/70 blur-3xl" />
        <div className="absolute -bottom-52 -left-32 size-[420px] rounded-full bg-[#E0F2FE]/50 blur-3xl" />
      </div>

      <div className="relative z-10 mx-auto w-full max-w-[820px] px-4 pb-12 pt-5 sm:px-6 sm:pt-7">
        <a
          href="/"
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/80 px-3 py-1.5 text-[11.5px] font-bold text-slate-500 transition hover:text-slate-800"
        >
          <ArrowLeft className="size-3.5" />
          กลับหน้าลงเวลา
        </a>

        <header className="mt-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[24px] font-extrabold tracking-[-0.03em] text-slate-900 sm:text-[28px]">
              ภาพรวมทีม
            </h1>
            <p className="mt-1 text-[12px] font-medium text-slate-500">
              สถานะการเข้างานรายวัน และชั่วโมงรวมทั้งเดือน
            </p>
          </div>
          {report?.mode === 'preview' && (
            <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[10.5px] font-bold text-amber-600">
              โหมดทดลอง · ข้อมูลตัวอย่าง
            </span>
          )}
        </header>

        {booting ? (
          <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-slate-400">
            <Loader2 className="size-7 animate-spin text-[#06C755]" />
            <p className="text-[13px] font-semibold">กำลังโหลดข้อมูล…</p>
          </div>
        ) : !session?.user ? (
          <section className="mt-6 rounded-[26px] border border-white bg-white/90 px-6 py-10 text-center shadow-[0_26px_60px_-48px_rgba(15,23,42,0.4)]">
            <AlertCircle className="mx-auto size-7 text-slate-300" />
            <p className="mt-3 text-[14px] font-extrabold text-slate-800">
              {session?.mode === 'setup' ? 'ยังไม่ได้ตั้งค่า LINE Login' : 'กรุณาเข้าสู่ระบบ'}
            </p>
            <p className="mx-auto mt-1.5 max-w-[380px] text-[12px] leading-[1.8] text-slate-500">
              เปิดหน้านี้จากแอป LINE เพื่อยืนยันตัวตนก่อนดูข้อมูลทีม
            </p>
          </section>
        ) : !session.canManage ? (
          <section className="mt-6 rounded-[26px] border border-white bg-white/90 px-6 py-10 text-center shadow-[0_26px_60px_-48px_rgba(15,23,42,0.4)]">
            <AlertCircle className="mx-auto size-7 text-amber-400" />
            <p className="mt-3 text-[14px] font-extrabold text-slate-800">
              หน้านี้สำหรับหัวหน้าทีมเท่านั้น
            </p>
            <p className="mx-auto mt-1.5 max-w-[380px] text-[12px] leading-[1.8] text-slate-500">
              ให้ผู้ดูแลระบบเพิ่ม LINE user id ของคุณในค่า MANAGER_LINE_IDS ก่อน
            </p>
            <p className="mx-auto mt-3 w-fit max-w-full rounded-xl bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-500">
              <span className="text-slate-400">LINE user id: </span>
              <span className="break-all text-slate-700 select-all">{session.user.id}</span>
            </p>
          </section>
        ) : (
          <>
            <section className="mt-4 rounded-[24px] border border-white bg-white/85 p-3.5 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)] backdrop-blur-xl">
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[10.5px] font-bold text-slate-400">วันที่ดูรายงาน</span>
                  <input
                    type="date"
                    value={date}
                    onChange={(event) => changeDate(event.target.value)}
                    className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10.5px] font-bold text-slate-400">เดือนที่รวมยอด</span>
                  <input
                    type="month"
                    value={month}
                    onChange={(event) => setMonth(event.target.value)}
                    className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="flex items-center gap-1 text-[10.5px] font-bold text-slate-400">
                    เวลาเข้างานมาตรฐาน
                    {savingStart && <Loader2 className="size-2.5 animate-spin" />}
                  </span>
                  <input
                    type="time"
                    value={workStart}
                    onChange={(event) => changeWorkStart(event.target.value)}
                    className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                  />
                </label>
                <p className="ml-auto flex items-center gap-1.5 pb-2 text-[11px] font-semibold text-slate-400">
                  <CalendarDays className="size-3.5" />
                  {dayTitle(date)}
                </p>
              </div>
            </section>

            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <SummaryCard
                label="พนักงานทั้งหมด"
                value={`${report?.totals.staff ?? 0} คน`}
                icon={Users}
                tone="bg-slate-100 text-slate-500"
              />
              <SummaryCard
                label="มาแล้ววันนี้"
                value={`${report?.totals.present ?? 0} คน`}
                icon={CheckCircle2}
                tone="bg-emerald-50 text-emerald-600"
              />
              <SummaryCard
                label="มาสาย"
                value={`${report?.totals.late ?? 0} คน`}
                icon={Clock}
                tone="bg-amber-50 text-amber-600"
              />
              <SummaryCard
                label="ขาด"
                value={`${report?.totals.absent ?? 0} คน`}
                icon={AlertCircle}
                tone="bg-rose-50 text-rose-600"
              />
              <SummaryCard
                label="ลา"
                value={`${report?.totals.leave ?? 0} คน`}
                icon={Coffee}
                tone="bg-sky-50 text-sky-600"
              />
              <SummaryCard
                label="ชั่วโมงวันนี้"
                value={duration((report?.totals.dayMinutes ?? 0) + liveOpenMinutes)}
                icon={CalendarDays}
                tone="bg-indigo-50 text-indigo-600"
              />
              <SummaryCard
                label={`รวมเดือน ${monthTitle(month)}`}
                value={duration((report?.totals.monthMinutes ?? 0) + liveOpenMinutes)}
                icon={Timer}
                tone="bg-violet-50 text-violet-600"
              />
            </div>

            {error && (
              <p className="mt-3 flex items-start gap-2 rounded-2xl border border-rose-100 bg-rose-50 px-4 py-3 text-[12px] font-semibold text-rose-600">
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                {error}
              </p>
            )}

            <section className="mt-3 overflow-hidden rounded-[26px] border border-white bg-white/90 shadow-[0_24px_55px_-46px_rgba(15,23,42,0.45)]">
              <div
                className={`grid ${COLUMNS} items-center gap-2 bg-slate-50/80 px-4 py-2.5 text-[10px] font-bold uppercase tracking-wide text-slate-400`}
              >
                <span>พนักงาน</span>
                <span className="hidden sm:block">เข้างาน</span>
                <span className="hidden sm:block">ออกงาน</span>
                <span className="hidden sm:block">สถานะ</span>
                <span className="text-right">ชม.วันนี้</span>
                <span className="text-right">ชม.เดือนนี้</span>
              </div>

              {report && report.members.length > 0 ? (
                <ul>
                  {report.members.map((member) => (
                    <MemberRow
                      key={member.id}
                      member={member}
                      now={now}
                      busy={busyId === member.id}
                      onToggleLeave={toggleLeave}
                    />
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-10 text-center text-[12px] font-semibold text-slate-400">
                  {loading ? 'กำลังโหลด…' : 'ยังไม่มีข้อมูลพนักงาน'}
                </p>
              )}
            </section>

            <p className="mt-3 text-center text-[10.5px] font-medium leading-relaxed text-slate-400">
              นับว่ามาสายเมื่อลงเวลาเข้างานหลัง {workStart} น. · คลิกที่สถานะ “ขาด” หรือ
              “ยังไม่ลงเวลา” เพื่อบันทึกว่าลา (คลิกอีกครั้งเพื่อยกเลิก)
              <br />
              ชั่วโมงรวมคิดเฉพาะรอบที่ลงเวลาออกงานแล้ว · รอบที่ยังทำงานอยู่แสดงแบบเรียลไทม์
            </p>
          </>
        )}
      </div>
    </div>
  )
}

export default ManagerApp
