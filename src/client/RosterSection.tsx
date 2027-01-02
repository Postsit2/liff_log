import { useState } from 'react'
import { saveRoster, deleteRoster, getRoster } from './lib/api'
import type { ShiftConfig } from './lib/api'
import type { TeamReport } from '../shared/types'

type RosterItem = { date: string; ownerSub: string; shift: string }

type Props = {
  token: string | null
  report: TeamReport | null
  shifts: ShiftConfig[]
  month: string
  rosterDate: string
  setRosterDate: (v: string) => void
  rosterEmployee: string
  setRosterEmployee: (v: string) => void
  rosterShift: string
  setRosterShift: (v: string) => void
  rosterList: RosterItem[]
  setRosterList: (v: RosterItem[]) => void
  setError: (v: string | null) => void
}

export function RosterSection({
  token,
  report,
  shifts,
  month,
  rosterDate,
  setRosterDate,
  rosterEmployee,
  setRosterEmployee,
  rosterShift,
  setRosterShift,
  rosterList,
  setRosterList,
  setError,
}: Props) {
  return (
    <div className="mt-4 space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-[10.5px] font-bold text-slate-400">วันที่ (โรสเตอร์)</span>
          <input type="date" value={rosterDate} onChange={(e) => setRosterDate(e.target.value)} className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10.5px] font-bold text-slate-400">พนักงาน</span>
          <select value={rosterEmployee} onChange={(e) => setRosterEmployee(e.target.value)} className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold">
            <option value="">เลือก</option>
            {report?.members.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10.5px] font-bold text-slate-400">กะ</span>
          <select value={rosterShift} onChange={(e) => setRosterShift(e.target.value)} className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold">
            <option value="">เลือก</option>
            {shifts.map((s) => (
              <option key={s.key} value={s.key}>{s.key} ({s.start})</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={!rosterEmployee || !rosterShift}
          onClick={async () => {
            if (!token || !rosterEmployee || !rosterShift) return
            try {
              await saveRoster(token, rosterDate, rosterEmployee, rosterShift)
              setError(null)
              setRosterEmployee('')
              setRosterShift('')
              try {
                setRosterList(await getRoster(token, month))
              } catch {
                // ignore refresh failure
              }
            } catch {
              setError?.('บันทึกโรสเตอร์ไม่สำเร็จ')
            }
          }}
          className="inline-flex h-10 items-center justify-center rounded-xl bg-[#06C755] px-3 text-[12px] font-bold text-white disabled:opacity-50"
        >
          บันทึกโรสเตอร์
        </button>
      </div>
      <div className="space-y-2">
        <button
          type="button"
          onClick={async () => {
            if (!token) return
            try {
              setRosterList(await getRoster(token, month))
            } catch {
              setError('โหลดรายการโรสเตอร์ไม่สำเร็จ')
            }
          }}
          className="inline-flex h-8 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-[11px] font-bold text-slate-600"
        >
          โหลดรายการ
        </button>
        {rosterList.length > 0 && (
          <ul className="space-y-1">
            {rosterList.map((item) => (
              <li key={item.date + item.ownerSub} className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-[11.5px]">
                <span>{item.date} · {report?.members.find((m) => m.id === item.ownerSub)?.name ?? item.ownerSub} · {item.shift}</span>
                <button
                  type="button"
                  onClick={async () => {
                    if (!token) return
                    if (!window.confirm('ยืนยันลบรายการโรสเตอร์นี้?')) return
                    try {
                      await deleteRoster(token, item.date, item.ownerSub)
                      setRosterList(rosterList.filter((x) => !(x.date === item.date && x.ownerSub === item.ownerSub)))
                    } catch {
                      setError('ลบไม่สำเร็จ')
                    }
                  }}
                  className="text-rose-600 font-bold"
                >
                  ลบ
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
