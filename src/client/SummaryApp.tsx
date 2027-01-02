import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TeamMember, TeamReport } from '../shared/types'
import { APP_VERSION } from '../shared/version'
import { connectLiff } from './lib/liff'
import { getSession, getSummaryReport } from './lib/api'
import { downloadReportPdf } from './lib/pdf'
import {
  clockTime,
  dayTitle,
  duration,
  monthTitle,
  todayKey,
} from './lib/format'

const SHIFT_LABELS: Record<string, string> = {
  standard: 'มาตรฐาน',
  back: 'หลังร้าน',
  cashier_am: 'แคชเชียร์เช้า',
  cashier_pm: 'แคชเชียร์บ่าย',
  cleaner: 'แม่บ้าน',
  manager: 'ผู้จัดการ',
  owner: 'เจ้าของ/ผู้ดูแล',
}

function shiftRange(shift: string | null, workStart: string): string | null {
  const key = shift ?? 'standard'
  if (key === 'owner') return null
  const fixed: Record<string, { start: string; forcedOut: string | null }> = {
    back: { start: '05:30', forcedOut: '12:00' },
    cashier_am: { start: '05:30', forcedOut: '16:00' },
    cashier_pm: { start: '10:00', forcedOut: '20:00' },
    cleaner: { start: '10:00', forcedOut: '16:00' },
    manager: { start: '05:00', forcedOut: '20:00' },
  }
  if (key === 'standard') return `${workStart} -`
  const cfg = fixed[key]
  if (!cfg) return null
  return cfg.forcedOut ? `${cfg.start} - ${cfg.forcedOut}` : `${cfg.start} -`
}

export function SummaryApp() {
  const [token, setToken] = useState<string | null>(null)
  const [booting, setBooting] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [canView, setCanView] = useState(false)
  const [canViewTeam, setCanViewTeam] = useState(false)
  const [report, setReport] = useState<TeamReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [date, setDate] = useState(() => new URLSearchParams(window.location.search).get('date') || todayKey())
  const [month, setMonth] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('month') || (params.get('date') || todayKey()).slice(0, 7)
  })
  const [view, setView] = useState<'individual' | 'group'>(() =>
    new URLSearchParams(window.location.search).get('view') === 'group' ? 'group' : 'individual',
  )
  const [selectedId, setSelectedId] = useState<string | null>(
    () => new URLSearchParams(window.location.search).get('id'),
  )
  const [shareMsg, setShareMsg] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const boot = async () => {
      let idToken: string | null = null
      try {
        const liff = await connectLiff()
        if (liff) idToken = liff.idToken
      } catch {
        // ignore
      }
      try {
        const session = await getSession(idToken)
        if (cancelled) return
        setToken(idToken)
        setCanView(Boolean(session.user))
        setCanViewTeam(Boolean(session.canViewTeam || session.canManage || session.canDashboard))
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : String(caught))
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
    if (!canView) return
    setLoading(true)
    setError(null)
    try {
      const next = await getSummaryReport(token, date, month)
      setReport(next)
      setSelectedId((prev) => prev ?? next.members[0]?.id ?? null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setLoading(false)
    }
  }, [canView, token, date, month])

  useEffect(() => {
    if (booting) return
    void load()
  }, [booting, load])

  const changeDate = useCallback((next: string) => {
    if (!next) return
    setDate(next)
    setMonth(next.slice(0, 7))
  }, [])

  const selectedMember = useMemo(
    () => report?.members.find((m) => m.id === selectedId) ?? null,
    [report, selectedId],
  )

  const handlePrint = useCallback(() => {
    try {
      window.print()
    } catch (e) {
      console.error('print failed', e)
    }
  }, [])

  const handleShare = useCallback(async () => {
    try {
      const url = new URL(window.location.href)
      url.searchParams.set('date', date)
      url.searchParams.set('month', month)
      url.searchParams.set('view', view)
      if (selectedId) url.searchParams.set('id', selectedId)
      const link = url.toString()
      if (navigator.share) {
        await navigator.share({ title: 'สรุปรายละเอียดพนักงาน', url: link })
        setShareMsg('แชร์ลิงก์แล้ว')
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(link)
        setShareMsg('คัดลอกลิงก์แล้ว')
      } else {
        setShareMsg('คัดลอกไม่สำเร็จ')
      }
    } catch (e) {
      console.error('share failed', e)
      setShareMsg('คัดลอกไม่สำเร็จ')
    } finally {
      window.setTimeout(() => setShareMsg(null), 2000)
    }
  }, [date, month, view, selectedId])

  const handlePdf = useCallback(() => {
    try {
      if (!report) return
      const members =
        view === 'group'
          ? report.members
          : selectedMember
          ? [selectedMember]
          : report.members
      downloadReportPdf(report, members)
    } catch (e) {
      console.error('pdf failed', e)
    }
  }, [report, view, selectedMember])

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center text-slate-500">
        กำลังโหลด…
      </div>
    )
  }

  if (!canView) {
    return (
      <div className="flex min-h-screen items-center justify-center text-slate-500">
        ไม่มีสิทธิ์ดูหน้านี้
      </div>
    )
  }

  return (
    <>
      <style>{`
        @media print {
          @page { size: A5; margin: 8mm; }
          .no-print { display: none !important; }
          .print-card { page-break-after: always; break-after: page; }
          body { background: #fff; }
        }
      `}</style>
      <div className="min-h-screen bg-slate-50 p-4">
        <div className="no-print mx-auto mb-4 flex max-w-5xl flex-wrap items-center gap-2">
          <a
            href="/"
            className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-bold text-slate-600 flex items-center"
          >
            ← หน้าหลัก
          </a>
          <h1 className="text-[18px] font-extrabold text-slate-800">สรุปรายละเอียดพนักงาน</h1>
          <span className="text-[11px] text-slate-400">v{APP_VERSION}</span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={date}
              onChange={(e) => changeDate(e.target.value)}
              className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold"
            />
            {canViewTeam && (
              <div className="flex rounded-xl border border-slate-200 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => setView('individual')}
                  className={`rounded-lg px-3 py-1.5 text-[11.5px] font-bold ${view === 'individual' ? 'bg-[#06C755] text-white' : 'text-slate-600'}`}
                >
                  รายบุคคล
                </button>
                <button
                  type="button"
                  onClick={() => setView('group')}
                  className={`rounded-lg px-3 py-1.5 text-[11.5px] font-bold ${view === 'group' ? 'bg-[#06C755] text-white' : 'text-slate-600'}`}
                >
                  กลุ่ม (A5)
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={handlePrint}
              className="h-9 rounded-xl bg-slate-800 px-3 text-[11.5px] font-bold text-white"
            >
              พิมพ์
            </button>
            <button
              type="button"
              onClick={handlePdf}
              className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-bold text-slate-600"
            >
              ดาวน์โหลด PDF
            </button>
            <button
              type="button"
              onClick={handleShare}
              className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-bold text-slate-600"
            >
              แชร์ลิงก์
            </button>
          </div>
        </div>

        {error && (
          <div className="no-print mx-auto mb-3 max-w-5xl rounded-xl bg-rose-50 px-3 py-2 text-[12px] font-semibold text-rose-600">
            {error}
          </div>
        )}
        {shareMsg && (
          <div className="no-print mx-auto mb-3 max-w-5xl rounded-xl bg-emerald-50 px-3 py-2 text-[12px] font-semibold text-emerald-600">
            {shareMsg}
          </div>
        )}
        {loading && (
          <div className="no-print mx-auto max-w-5xl text-[12px] text-slate-400">กำลังโหลด…</div>
        )}

        {report && view === 'individual' && (
          <div className="mx-auto max-w-5xl">
            {canViewTeam && report.members.length > 1 && (
              <div className="no-print mb-3 flex flex-wrap gap-1.5">
                {report.members.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedId(m.id)}
                    className={`rounded-xl px-3 py-1.5 text-[11.5px] font-bold ${
                      selectedId === m.id
                        ? 'bg-[#06C755] text-white'
                        : 'border border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
            )}
            {selectedMember && <TimeCard member={selectedMember} report={report} />}
          </div>
        )}

        {report && view === 'group' && canViewTeam && (
          <div className="mx-auto flex max-w-5xl flex-col items-center gap-4">
            {report.members.map((m) => (
              <div key={m.id} className="print-card w-full max-w-[420px]">
                <A5Card member={m} report={report} />
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}

function TimeCard({ member, report }: { member: TeamMember; report: TeamReport }) {
  const sr = shiftRange(member.shift, report.workStart)
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="border-b border-slate-100 pb-3">
        <p className="text-[16px] font-extrabold text-slate-800">{member.name}</p>
        <p className="text-[11px] text-slate-400">
          {member.id} · กะ: {SHIFT_LABELS[member.shift ?? 'standard'] ?? member.shift}
          {sr ? ` (${sr})` : ''}
        </p>
        <p className="text-[11px] text-slate-400">
          เดือน {monthTitle(report.month)} · วันทำงาน {member.month.days} วัน · รวม{' '}
          {duration(member.month.minutes)} · OT {duration(member.month.otMinutes)}
        </p>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="min-w-[360px] w-full whitespace-nowrap text-[11px]">
          <thead>
            <tr className="border-b border-slate-100 text-slate-500">
              <th className="py-1 text-left font-bold">วัน</th>
              <th className="py-1 text-left font-bold">เข้า</th>
              <th className="py-1 text-left font-bold">ออก</th>
              <th className="py-1 text-right font-bold">นาที</th>

              <th className="py-1 text-left font-bold">สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {member.monthDays.map((d) => (
              <tr key={d.day} className={`border-b border-slate-50 ${d.status === 'late' ? 'font-bold text-rose-600' : ''}`}>
                <td className={`py-1 font-semibold ${d.status === 'late' ? 'text-rose-600' : 'text-slate-700'}`}>{dayTitle(d.day)}</td>
                <td className={`py-1 tabular-nums ${d.status === 'late' ? 'text-rose-600' : 'text-slate-600'}`}>{clockTime(d.inAt)}</td>
                <td className={`py-1 tabular-nums ${d.status === 'late' ? 'text-rose-600' : 'text-slate-600'}`}>{clockTime(d.outAt)}</td>
                <td className={`py-1 text-right tabular-nums ${d.status === 'late' ? 'text-rose-600' : 'text-slate-600'}`}>{d.minutes}</td>
                <td
                  className={`py-1 ${
                    d.status === 'late' ? 'font-bold text-rose-600' : 'text-slate-500'
                  }`}
                >
                  {d.status === 'on-time'
                    ? 'ตรงเวลา'
                    : d.status === 'late'
                      ? 'สาย'
                      : d.status === 'absent'
                        ? 'ขาด'
                        : d.status === 'leave'
                          ? 'ลา'
                          : d.status === 'off'
                            ? 'หยุด'
                            : 'ยังไม่ลง'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap gap-3 text-[11px] font-bold text-slate-600">
        <span>รวมนาที: {member.month.minutes}</span>
        <span>OT: {member.month.otMinutes}</span>
        <span>วันที่ลง: {member.month.days}</span>
      </div>
    </div>
  )
}

function A5Card({ member, report }: { member: TeamMember; report: TeamReport }) {
  const sr = shiftRange(member.shift, report.workStart)
  return (
    <div className="print-card rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-2 border-b border-slate-100 pb-2">
        <p className="text-[14px] font-extrabold text-slate-800">
          รายงานทีม · {report.date}
        </p>
        <p className="text-[10px] text-slate-500">
          เดือน {report.month} · {member.name}
        </p>
      </div>
      <p className="text-[12px] font-extrabold text-slate-800">
        {member.name} ({member.id})
      </p>
      <p className="mb-2 text-[10px] text-slate-500">
        กะ: {SHIFT_LABELS[member.shift ?? 'standard'] ?? member.shift}
        {sr ? ` (${sr})` : ''}
      </p>
      <ul className="space-y-0.5 text-[10.5px] text-slate-700">
        <li>เข้างาน: {member.day.inAt ? new Date(member.day.inAt).toLocaleString('th-TH') : '-'}</li>
        <li>ออกงาน: {member.day.outAt ? new Date(member.day.outAt).toLocaleString('th-TH') : '-'}</li>
        <li>นาทีวันนี้: {member.day.minutes} · OT วันนี้: {member.day.otMinutes}</li>
        <li>นาทีเดือนนี้: {member.month.minutes} · OT เดือนนี้: {member.month.otMinutes}</li>
        <li className={member.status === 'late' ? 'font-bold text-rose-600' : ''}>สถานะ: {member.status === 'late' ? 'สาย' : member.status}</li>
      </ul>
      {member.day.records.length > 0 && (
        <div className="mt-2">
          <p className="text-[10.5px] font-bold text-slate-700">รายการลงเวลา</p>
          <ul className="mt-1 space-y-0.5 text-[10px] text-slate-600">
            {member.day.records.map((r) => (
              <li key={r.id}>
                {r.kind === 'in' ? 'เข้า' : 'ออก'} · {new Date(r.at).toLocaleString('th-TH')}
                {r.photoKey ? ' · มีรูป' : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-2 text-[9px] text-slate-400">v{APP_VERSION}</p>
    </div>
  )
}
