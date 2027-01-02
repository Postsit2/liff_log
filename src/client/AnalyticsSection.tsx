import type { TeamReport } from '../shared/types'

type MonthlyPoint = {
  month: string
  otMinutes: number
  presentDays: number
  lateDays: number
  lateRate: number
}

type Props = {
  report: TeamReport | null
  monthly?: MonthlyPoint[]
}

type DayAgg = { present: number; late: number; onTime: number; absent: number; leave: number }

export function AnalyticsSection({ report, monthly }: Props) {
  if (!report) return null
  const members = report.members ?? []

  const dayMap = new Map<string, DayAgg>()
  for (const member of members) {
    for (const d of member.monthDays ?? []) {
      const entry = dayMap.get(d.day) ?? { present: 0, late: 0, onTime: 0, absent: 0, leave: 0 }
      if (d.inAt != null) entry.present += 1
      if (d.status === 'late') entry.late += 1
      if (d.status === 'on-time') entry.onTime += 1
      if (d.status === 'absent') entry.absent += 1
      if (d.status === 'leave') entry.leave += 1
      dayMap.set(d.day, entry)
    }
  }

  const days = [...dayMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  const presentDays = days.reduce((sum, [, v]) => sum + v.present, 0)
  const lateDays = days.reduce((sum, [, v]) => sum + v.late, 0)
  const absentDays = days.reduce((sum, [, v]) => sum + v.absent, 0)
  const onTimeDays = days.reduce((sum, [, v]) => sum + v.onTime, 0)
  const totalMinutes = members.reduce((sum, m) => sum + (m.month?.minutes ?? 0), 0)
  const otMinutes = members.reduce((sum, m) => sum + (m.month?.otMinutes ?? 0), 0)
  const lateRate = presentDays > 0 ? Math.round((lateDays / presentDays) * 100) : 0
  const maxPresent = Math.max(1, ...days.map(([, v]) => v.present))

  const hours = (minutes: number) => (minutes / 60).toFixed(1)

  const monthLabel = (month: string) => month.slice(5)

  const otMax = Math.max(1, ...(monthly ?? []).map((m) => m.otMinutes))
  const rateMax = 100

  return (
    <section className="mt-4 rounded-[24px] border border-white bg-white/85 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)] backdrop-blur-xl">
      <h2 className="mb-3 text-[13px] font-extrabold text-slate-800">Analytics</h2>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl bg-slate-50/80 px-3 py-2">
          <div className="text-[10.5px] font-bold text-slate-400">พนักงาน</div>
          <div className="text-[18px] font-extrabold text-slate-800">{members.length}</div>
        </div>
        <div className="rounded-xl bg-slate-50/80 px-3 py-2">
          <div className="text-[10.5px] font-bold text-slate-400">วันที่มาทำงาน</div>
          <div className="text-[18px] font-extrabold text-slate-800">{presentDays}</div>
        </div>
        <div className="rounded-xl bg-slate-50/80 px-3 py-2">
          <div className="text-[10.5px] font-bold text-slate-400">วันที่มาสาย</div>
          <div className="text-[18px] font-extrabold text-rose-600">{lateDays}</div>
        </div>
        <div className="rounded-xl bg-slate-50/80 px-3 py-2">
          <div className="text-[10.5px] font-bold text-slate-400">วันที่ขาดงาน</div>
          <div className="text-[18px] font-extrabold text-slate-800">{absentDays}</div>
        </div>
        <div className="rounded-xl bg-slate-50/80 px-3 py-2">
          <div className="text-[10.5px] font-bold text-slate-400">ชั่วโมงรวม</div>
          <div className="text-[18px] font-extrabold text-slate-800">{hours(totalMinutes)}</div>
        </div>
        <div className="rounded-xl bg-slate-50/80 px-3 py-2">
          <div className="text-[10.5px] font-bold text-slate-400">ชั่วโมง OT</div>
          <div className="text-[18px] font-extrabold text-amber-600">{hours(otMinutes)}</div>
        </div>
        <div className="rounded-xl bg-slate-50/80 px-3 py-2">
          <div className="text-[10.5px] font-bold text-slate-400">ตรงเวลา</div>
          <div className="text-[18px] font-extrabold text-emerald-600">{onTimeDays}</div>
        </div>
        <div className="rounded-xl bg-slate-50/80 px-3 py-2">
          <div className="text-[10.5px] font-bold text-slate-400">อัตราสาย</div>
          <div className="text-[18px] font-extrabold text-rose-600">{lateRate}%</div>
        </div>
      </div>

      {days.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <div className="flex items-end gap-1" style={{ minWidth: days.length * 24 }}>
            {days.map(([day, value]) => {
              const height = Math.max(4, Math.round((value.present / maxPresent) * 72))
              const lateHeight = value.present > 0 ? Math.round((value.late / value.present) * height) : 0
              return (
                <div key={day} className="flex w-5 flex-col items-center gap-1" title={`${day}: มา ${value.present}, สาย ${value.late}`}>
                  <div className="relative w-4 rounded-t bg-emerald-400" style={{ height }}>
                    <div className="absolute bottom-0 w-4 rounded-t bg-rose-400" style={{ height: lateHeight }} />
                  </div>
                  <span className="text-[8px] font-semibold text-slate-400">{Number(day.slice(8))}</span>
                </div>
              )
            })}
          </div>
          <div className="mt-2 flex items-center gap-3 text-[10.5px] text-slate-400">
            <span className="flex items-center gap-1"><span className="inline-block size-2 rounded bg-emerald-400" />มาทำงาน</span>
            <span className="flex items-center gap-1"><span className="inline-block size-2 rounded bg-rose-400" />มาสาย</span>
          </div>
        </div>
      )}

      {monthly && monthly.length > 0 && (
        <div className="mt-5 space-y-4">
          <h3 className="text-[11.5px] font-extrabold text-slate-700">แนวโน้มหลายเดือน (OT และอัตราสาย)</h3>

          <div>
            <p className="mb-1 text-[10.5px] font-bold text-slate-400">ชั่วโมง OT ต่อเดือน</p>
            <div className="flex items-end gap-2" style={{ minWidth: monthly.length * 40 }}>
              {monthly.map((m) => {
                const height = Math.max(4, Math.round((m.otMinutes / otMax) * 60))
                return (
                  <div key={m.month} className="flex w-8 flex-col items-center gap-1" title={`${m.month}: OT ${hours(m.otMinutes)} ชม.`}>
                    <div className="w-6 rounded-t bg-amber-400" style={{ height }} />
                    <span className="text-[8px] font-semibold text-slate-400">{monthLabel(m.month)}</span>
                  </div>
                )
              })}
            </div>
          </div>

          <div>
            <p className="mb-1 text-[10.5px] font-bold text-slate-400">อัตราสาย (%) ต่อเดือน</p>
            <div className="flex items-end gap-2" style={{ minWidth: monthly.length * 40 }}>
              {monthly.map((m) => {
                const height = Math.max(4, Math.round((m.lateRate / rateMax) * 60))
                return (
                  <div key={m.month} className="flex w-8 flex-col items-center gap-1" title={`${m.month}: สาย ${m.lateRate}%`}>
                    <div className="w-6 rounded-t bg-rose-400" style={{ height }} />
                    <span className="text-[8px] font-semibold text-slate-400">{monthLabel(m.month)}</span>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[10.5px] text-slate-600">
              <thead>
                <tr className="border-b border-slate-100 text-left font-bold text-slate-400">
                  <th className="py-1 pr-2">เดือน</th>
                  <th className="py-1 pr-2">OT (ชม.)</th>
                  <th className="py-1 pr-2">มาทำงาน (วัน)</th>
                  <th className="py-1 pr-2">มาสาย (วัน)</th>
                  <th className="py-1">อัตราสาย</th>
                </tr>
              </thead>
              <tbody>
                {monthly.map((m) => (
                  <tr key={m.month} className="border-b border-slate-50">
                    <td className="py-1 pr-2 font-semibold">{m.month}</td>
                    <td className="py-1 pr-2">{hours(m.otMinutes)}</td>
                    <td className="py-1 pr-2">{m.presentDays}</td>
                    <td className="py-1 pr-2">{m.lateDays}</td>
                    <td className="py-1">{m.lateRate}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}
