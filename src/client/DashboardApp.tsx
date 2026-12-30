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
import type { ErrorLogEntry, ShiftConfig } from './lib/api'
import {
  deleteAttendanceRecord,
  decideLeaveRequest,
  getAuditLog,
  getErrorLog,
  getHolidays,
  getShiftConfigs,
  saveShiftConfigs,
  updateHoliday,
  getLeaveRequests,
  getSession,
  getTeamReport,
  notifyDaily,
  saveEmployeeShift,
  saveEmployeeNickname,
  saveEmployee as saveEmployeeApi,
  deleteEmployee as deleteEmployeeApi,
  getNewEmployeeCount,
  getManagerIds,
  saveManagerIds,
  acknowledgeNewEmployees,
  deleteHoliday,
  saveHoliday,
  saveOfficeSettings,
  getBranches,
  saveBranches,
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
import { downloadReportPdf } from './lib/pdf'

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

const SHIFT_LABELS: Record<string, string> = {
  standard: 'มาตรฐาน',
  back: 'หลังร้าน',
  cashier_am: 'แคชเชียร์เช้า',
  cashier_pm: 'แคชเชียร์บ่าย',
  cleaner: 'แม่บ้าน',
  manager: 'ผู้จัดการ',
  owner: 'เจ้าของ/ผู้ดูแล',
}

function shiftTimeRange(shift: string | null, workStart: string): string | null {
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

function MemberRow({
  member,
  now,
  workStart,
  busy,
  busyDeleteId,
  busyEmployeeId,
  onToggleLeave,
  onDeleteRecord,
  onSaveEmployee,
  onDeleteEmployee,
}: {
  member: TeamMember
  now: number
  workStart: string
  busy: boolean
  busyDeleteId: string | null
  busyEmployeeId: string | null
  onToggleLeave: (member: TeamMember) => void
  onDeleteRecord: (id: string) => void
  onSaveEmployee: (member: TeamMember, patch: { name?: string; nickname?: string; shift?: string }) => void
  onDeleteEmployee: (member: TeamMember) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editName, setEditName] = useState(member.name)
  const [editNickname, setEditNickname] = useState(member.nickname ?? '')
  const [editShift, setEditShift] = useState(member.shift ?? 'standard')
  const [copiedId, setCopiedId] = useState<string | null>(null)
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
    <>
    <li
      className={`grid ${COLUMNS} items-center gap-2 border-t border-slate-100 px-4 py-3`}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {member.picture ? (
            <img
              src={member.picture}
              alt={member.name}
              className="size-8 shrink-0 rounded-xl object-cover ring-1 ring-slate-100"
            />
          ) : (
            <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[11px] font-extrabold text-slate-500">
              {member.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <p
              className={`truncate text-[12.5px] font-bold ${
                isEmpty ? 'text-slate-500' : 'text-slate-800'
              }`}
            >
              {member.nickname ? `${member.name} (${member.nickname})` : member.name}
            </p>
          {working && (
            <span className="shrink-0 rounded-full bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-600">
              ทำงานอยู่
            </span>
          )}
          </div>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5">
          <p className="truncate text-[9.5px] font-medium text-slate-400 select-all">
            {member.id}
          </p>
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(member.id)
                setCopiedId(member.id)
                window.setTimeout(() => setCopiedId(null), 1500)
              } catch {
                window.prompt('คัดลอก LINE ID นี้', member.id)
              }
            }}
            className="shrink-0 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[9px] font-bold text-slate-500 transition hover:bg-slate-100"
          >
            {copiedId === member.id ? 'คัดลอกแล้ว' : 'คัดลอก'}
          </button>
        </div>
        {editing ? (
          <div className="mt-1 space-y-1.5">
            <input
              type="text"
              value={editName}
              onChange={(event) => setEditName(event.target.value)}
              placeholder="ชื่อ"
              className="h-7 w-full rounded-lg border border-slate-200 bg-white px-1.5 text-[10px] font-semibold text-slate-600 outline-none focus:border-[#06C755]"
            />
            <input
              type="text"
              value={editNickname}
              onChange={(event) => setEditNickname(event.target.value)}
              placeholder="ชื่อเล่น"
              className="h-7 w-full rounded-lg border border-slate-200 bg-white px-1.5 text-[10px] font-semibold text-slate-600 outline-none focus:border-[#06C755]"
            />
            <select
              value={editShift}
              onChange={(event) => setEditShift(event.target.value as any)}
              className="h-7 w-full rounded-lg border border-slate-200 bg-white px-1.5 text-[10px] font-semibold text-slate-600 outline-none focus:border-[#06C755]"
            >
              {Object.entries(SHIFT_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onSaveEmployee(member, {
                    name: editName.trim() || member.name,
                    nickname: editNickname.trim(),
                    shift: editShift,
                  })
                  setEditing(false)
                }}
                disabled={busyEmployeeId === member.id}
                className="h-7 rounded-lg bg-[#06C755] px-2 text-[10px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
              >
                {busyEmployeeId === member.id ? '...' : 'บันทึก'}
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[10px] font-semibold text-slate-500 transition hover:bg-slate-100"
              >
                ยกเลิก
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {member.nickname && (
              <p className="text-[10px] font-semibold text-slate-500">
                ชื่อเล่น: {member.nickname}
              </p>
            )}
            <span className="text-[10px] font-semibold text-slate-600">
              {SHIFT_LABELS[member.shift ?? 'standard'] ?? member.shift}
            </span>
            {shiftTimeRange(member.shift, workStart) && (
              <span className="text-[9px] font-semibold text-slate-400 tabular-nums">
                ({shiftTimeRange(member.shift, workStart)})
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setEditName(member.name)
                setEditNickname(member.nickname ?? '')
                setEditShift(member.shift ?? 'standard')
                setEditing(true)
              }}
              className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[10px] font-semibold text-slate-500 transition hover:bg-slate-100"
            >
              แก้ไข
            </button>
            <button
              type="button"
              onClick={() => onDeleteEmployee(member)}
              disabled={busyEmployeeId === member.id}
              className="h-7 rounded-lg border border-rose-200 bg-rose-50 px-2 text-[10px] font-bold text-rose-600 transition hover:bg-rose-100 disabled:opacity-60"
            >
              {busyEmployeeId === member.id ? '...' : 'ลบ'}
            </button>
            {member.day.records.length > 0 && (
              <button
                type="button"
                onClick={() => setExpanded((value) => !value)}
                className="h-7 rounded-lg border border-slate-200 bg-white px-1.5 text-[10px] font-semibold text-slate-500 transition hover:bg-slate-100"
              >
                {expanded ? 'ซ่อน' : 'รายการ'}
              </button>
            )}
          </div>
        )}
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
    {expanded && member.day.records.length > 0 && (
      <li className="border-t border-slate-100 bg-slate-50/60 px-4 py-2">
        <ul className="space-y-1.5">
          {member.day.records.map((record) => (
            <li
              key={record.id}
              className="flex items-center justify-between gap-2 text-[11px] text-slate-600"
            >
              <span className="font-semibold">
                {record.kind === 'in' ? 'เข้า' : 'ออก'} · {clockTime(record.at)}
                {record.photoKey && (
                  <a
                    href={`/api/attendance/selfie-image?key=${encodeURIComponent(record.photoKey)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="ml-2 inline-block"
                  >
                    <img
                      src={`/api/attendance/selfie-image?key=${encodeURIComponent(record.photoKey)}`}
                      alt="selfie"
                      className="size-6 rounded-md object-cover ring-1 ring-slate-200"
                    />
                  </a>
                )}
              </span>
              <button
                type="button"
                onClick={() => onDeleteRecord(record.id)}
                disabled={busyDeleteId === record.id}
                className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-600 transition hover:bg-rose-100 disabled:opacity-60"
              >
                {busyDeleteId === record.id ? '…' : 'ลบ'}
              </button>
            </li>
          ))}
        </ul>
      </li>
    )}
  </>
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

function LeaveRequestsSection({
  requests,
  onApprove,
  onReject,
}: {
  requests: {
    id: string
    owner_sub: string
    day: string
    reason: string | null
    status: string
    created_at: number
    decisionNote: string | null
    name: string | null
    picture: string | null
  }[]
  onApprove: (id: string) => void
  onReject: (id: string) => void
}) {
  return (
    <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
      <h2 className="text-[13px] font-extrabold text-slate-800">คำขอลา</h2>
      {requests.length === 0 ? (
        <p className="mt-2 text-[11px] text-slate-400">ไม่มีคำขอ</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
              <span className="flex items-center gap-2">
                {r.picture ? (
                  <img src={r.picture} alt={r.name ?? r.owner_sub} className="size-6 shrink-0 rounded-lg object-cover ring-1 ring-slate-100" />
                ) : (
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[9px] font-extrabold text-slate-500">
                    {(r.name ?? r.owner_sub).slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span>
                  {r.name ?? r.owner_sub} · {r.day} {r.reason ? `· ${r.reason}` : ''}
                  {r.status === 'approved' && (
                    <span className="ml-1 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold text-emerald-600">
                      อนุมัติแล้ว
                    </span>
                  )}
                  {r.status === 'rejected' && (
                    <span className="ml-1 rounded-full bg-rose-50 px-1.5 py-0.5 text-[9px] font-bold text-rose-600">
                      ไม่อนุมัติ
                    </span>
                  )}
                  {r.status === 'pending' && (
                    <span className="ml-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold text-amber-600">
                      รออนุมัติ
                    </span>
                  )}
                  {r.status === 'rejected' && r.decisionNote && (
                    <span className="block text-[10px] text-rose-500">
                      เหตุผล: {r.decisionNote}
                    </span>
                  )}
                </span>
              </span>
              {r.status === 'pending' && (
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => onApprove(r.id)}
                    className="rounded-lg bg-emerald-500 px-2 py-0.5 text-[10px] font-bold text-white"
                  >
                    อนุมัติ
                  </button>
                  <button
                    type="button"
                    onClick={() => onReject(r.id)}
                    className="rounded-lg bg-rose-500 px-2 py-0.5 text-[10px] font-bold text-white"
                  >
                    ปฏิเสธ
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function HolidaysSection({
  holidays,
  holidayInput,
  holidayNote,
  setHolidayInput,
  setHolidayNote,
  onSave,
  onDelete,
  onUpdate,
  onNotify,
  notifying,
}: {
  holidays: { day: string; note: string | null }[]
  holidayInput: string
  holidayNote: string
  setHolidayInput: (v: string) => void
  setHolidayNote: (v: string) => void
  onSave: () => void
  onDelete: (day: string) => void
  onUpdate: (oldDay: string, newDay: string, note: string) => Promise<void>
  onNotify: () => void
  notifying: boolean
}) {
  const [editingDay, setEditingDay] = useState<string | null>(null)
  const [editDay, setEditDay] = useState('')
  const [editNote, setEditNote] = useState('')
  return (
    <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[13px] font-extrabold text-slate-800">วันหยุด (รายเดือน)</h2>
        <button
          type="button"
          disabled={notifying}
          onClick={onNotify}
          className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
        >
          {notifying ? 'กำลังส่ง…' : 'ส่งแจ้งเตือนตอนนี้'}
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <input
          type="date"
          value={holidayInput}
          onChange={(event) => setHolidayInput(event.target.value)}
          className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
        />
        <input
          type="text"
          value={holidayNote}
          onChange={(event) => setHolidayNote(event.target.value)}
          placeholder="หมายเหตุ"
          className="h-9 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
        />
        <button
          type="button"
          onClick={onSave}
          className="h-9 rounded-xl bg-[#06C755] px-3 text-[11px] font-bold text-white transition hover:bg-[#05b34c]"
        >
          เพิ่ม
        </button>
      </div>
      {holidays.length > 0 && (
        <ul className="mt-2 space-y-1">
          {holidays.map((h) =>
            editingDay === h.day ? (
              <li key={h.day} className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                <input
                  type="date"
                  value={editDay}
                  onChange={(event) => setEditDay(event.target.value)}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                />
                <input
                  type="text"
                  value={editNote}
                  onChange={(event) => setEditNote(event.target.value)}
                  placeholder="หมายเหตุ"
                  className="h-8 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!editDay) return
                    await onUpdate(h.day, editDay, editNote)
                    setEditingDay(null)
                  }}
                  className="rounded-lg bg-[#06C755] px-2 py-1 text-[10px] font-bold text-white"
                >
                  บันทึก
                </button>
                <button
                  type="button"
                  onClick={() => setEditingDay(null)}
                  className="rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-bold text-slate-600"
                >
                  ยกเลิก
                </button>
              </li>
            ) : (
              <li key={h.day} className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                <span>
                  {h.day} {h.note ? `· ${h.note}` : ''}
                </span>
                <span className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDay(h.day)
                      setEditDay(h.day)
                      setEditNote(h.note ?? '')
                    }}
                    className="text-sky-600 hover:underline"
                  >
                    แก้ไข
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(h.day)}
                    className="text-rose-600 hover:underline"
                  >
                    ลบ
                  </button>
                </span>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  )
}

function AnomalySection({ report }: { report: TeamReport | null }) {
  return (
    <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
      <h2 className="text-[13px] font-extrabold text-slate-800">ความผิดปกติวันนี้</h2>
      <p className="mt-1 text-[11px] text-slate-500">
        มาสาย: {report?.members.filter((m) => m.status === 'late').map((m) => m.name).join(', ') || '-'}
      </p>
      <p className="mt-1 text-[11px] text-slate-500">
        ขาด: {report?.members.filter((m) => m.status === 'absent').map((m) => m.name).join(', ') || '-'}
      </p>
      <p className="mt-1 text-[11px] text-slate-500">
        OT เดือนนี้: {duration(report?.totals.monthOtMinutes ?? 0)}
      </p>
    </section>
  )
}

export function DashboardApp() {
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
  const [officeLat, setOfficeLat] = useState('')
  const [officeLon, setOfficeLon] = useState('')
  const [officeRadius, setOfficeRadius] = useState('100')
  const [savingOffice, setSavingOffice] = useState(false)
  const [branches, setBranches] = useState<
    { id?: string; name: string; lat: number; lon: number; radius: number }[]
  >([])
  const [savingBranches, setSavingBranches] = useState(false)
  const [branchName, setBranchName] = useState('')
  const [branchLat, setBranchLat] = useState('')
  const [branchLon, setBranchLon] = useState('')
  const [branchRadius, setBranchRadius] = useState('100')
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null)
  const [managerIds, setManagerIds] = useState<string[]>([])
  const [managerEnvCount, setManagerEnvCount] = useState(0)
  const [managerIdInput, setManagerIdInput] = useState('')
  const [savingManagers, setSavingManagers] = useState(false)
  const [audit, setAudit] = useState<
    { id: string; actor: string; action: string; detail: string | null; at: number }[]
  >([])
  const [errorLog, setErrorLog] = useState<ErrorLogEntry[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [busyShiftId, setBusyShiftId] = useState<string | null>(null)
  const [busyNicknameId, setBusyNicknameId] = useState<string | null>(null)
  const [busyDeleteId, setBusyDeleteId] = useState<string | null>(null)
  const [busyEmployeeId, setBusyEmployeeId] = useState<string | null>(null)
  const [notifying, setNotifying] = useState(false)
  const [holidays, setHolidays] = useState<{ day: string; note: string | null }[]>([])
  const [shiftConfigs, setShiftConfigs] = useState<ShiftConfig[]>([])
  const [editingHoliday, setEditingHoliday] = useState<string | null>(null)
  const [editingHolidayDay, setEditingHolidayDay] = useState('')
  const [editingHolidayNote, setEditingHolidayNote] = useState('')
  const [savingShifts, setSavingShifts] = useState(false)
  const [leaveRequests, setLeaveRequests] = useState<
    {
      id: string
      owner_sub: string
      day: string
      reason: string | null
      status: string
      created_at: number
      decisionNote: string | null
      name: string | null
      picture: string | null
    }[]
  >([])
  const [holidayInput, setHolidayInput] = useState('')
  const [holidayNote, setHolidayNote] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [showPdfPreview, setShowPdfPreview] = useState(false)
  const [showMonthlySummary, setShowMonthlySummary] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)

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
      void acknowledgeNewEmployees(token).catch(() => {})
      setOfficeLat(next.office.lat === null ? '' : String(next.office.lat))
      setOfficeLon(next.office.lon === null ? '' : String(next.office.lon))
      setOfficeRadius(next.office.radius === null ? '100' : String(next.office.radius))
      try {
        setBranches(await getBranches(token))
      } catch {
        // ignore
      }
      try {
        setAudit(await getAuditLog(token))
      } catch {
        // ignore
      }
      try {
        setErrorLog(await getErrorLog(token))
      } catch {
        // ignore
      }
      try {
        const managers = await getManagerIds(token)
        setManagerIds(managers.ids)
        setManagerEnvCount(managers.envCount)
      } catch {
        // ignore
      }
      try {
        setHolidays(await getHolidays(token, month))
      } catch {
        // ignore
      }
      try {
        setShiftConfigs(await getShiftConfigs(token))
      } catch {
        // ignore
      }
      try {
        setLeaveRequests(await getLeaveRequests(token))
      } catch {
        // ignore
      }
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

  const saveOffice = useCallback(() => {
    const lat = Number(officeLat)
    const lon = Number(officeLon)
    const radius = Number(officeRadius)
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(radius)) {
      setError('พิกัดหรือรัศมีไม่ถูกต้อง')
      return
    }
    setSavingOffice(true)
    setError(null)
    saveOfficeSettings(token, { lat, lon, radius })
      .then(() => load())
      .catch((caught) => setError(messageOf(caught)))
      .finally(() => setSavingOffice(false))
  }, [officeLat, officeLon, officeRadius, token, load])

  const saveManagers = useCallback(
    async (next: string[]) => {
      setSavingManagers(true)
      setError(null)
      try {
        const saved = await saveManagerIds(token, next)
        setManagerIds(saved.ids)
      } catch (caught) {
        setError(messageOf(caught))
      } finally {
        setSavingManagers(false)
      }
    },
    [token],
  )

  const addManagerIds = useCallback(() => {
    const idList = managerIdInput
      .split(/[\s,]+/)
      .map((value) => value.trim())
      .filter(Boolean)
    if (!idList.length) return
    const next = [...managerIds]
    for (const id of idList) if (!next.includes(id)) next.push(id)
    setManagerIdInput('')
    void saveManagers(next)
  }, [managerIdInput, managerIds, saveManagers])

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

  const changeShift = useCallback(
    async (member: TeamMember, shift: string) => {
      if (busyShiftId) return
      setBusyShiftId(member.id)
      setError(null)
      try {
        await saveEmployeeShift(token, member.id, shift)
        await load()
      } catch (caught) {
        setError(messageOf(caught))
      } finally {
        setBusyShiftId(null)
      }
    },
    [busyShiftId, token, load],
  )

  const changeNickname = useCallback(
    async (member: TeamMember, nickname: string) => {
      if (busyNicknameId) return
      setBusyNicknameId(member.id)
      setError(null)
      try {
        await saveEmployeeNickname(token, member.id, nickname)
        await load()
      } catch (caught) {
        setError(messageOf(caught))
      } finally {
        setBusyNicknameId(null)
      }
    },
    [busyNicknameId, token, load],
  )

  const deleteRecord = useCallback(
    async (id: string) => {
      if (busyDeleteId) return
      setBusyDeleteId(id)
      setError(null)
      try {
        await deleteAttendanceRecord(token, id)
        await load()
      } catch (caught) {
        setError(messageOf(caught))
      } finally {
        setBusyDeleteId(null)
      }
    },
    [busyDeleteId, token, load],
  )

  const saveEmployee = useCallback(
    async (member: TeamMember, patch: { name?: string; nickname?: string; shift?: string }) => {
      if (busyEmployeeId) return
      setBusyEmployeeId(member.id)
      setError(null)
      try {
        await saveEmployeeApi(token, member.id, patch)
        await load()
      } catch (caught) {
        setError(messageOf(caught))
      } finally {
        setBusyEmployeeId(null)
      }
    },
    [busyEmployeeId, token, load],
  )

  const deleteEmployee = useCallback(
    async (member: TeamMember) => {
      if (!window.confirm(`ลบพนักงาน ${member.name} ใช่หรือไม่?`)) return
      if (busyEmployeeId) return
      setBusyEmployeeId(member.id)
      setError(null)
      try {
        await deleteEmployeeApi(token, member.id)
        await load()
      } catch (caught) {
        setError(messageOf(caught))
      } finally {
        setBusyEmployeeId(null)
      }
    },
    [busyEmployeeId, token, load],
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
              แดชบอร์ดผู้ดูแล
            </h1>
            <p className="mt-1 text-[12px] font-medium text-slate-500">
              ตั้งค่าระบบ วันหยุด กะ และพิกัดออฟฟิศ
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
              ให้ผู้ดูแลระบบเพิ่ม LINE user id ของคุณในเมนู "ผู้จัดการ (LINE ID)" ในหน้า /dashboard ก่อน
            </p>
            <p className="mx-auto mt-3 w-fit max-w-full rounded-xl bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-500">
              <span className="text-slate-400">LINE user id: </span>
              <span className="break-all text-slate-700 select-all">{session.user.id}</span>
            </p>
          </section>
        ) : (
          <>
            {report && (
              <section className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-2xl border border-white bg-white/90 p-3 shadow-[0_12px_30px_-28px_rgba(15,23,42,0.4)]">
                  <p className="text-[10px] font-bold text-slate-400">พนักงานทั้งหมด</p>
                  <p className="mt-1 text-[20px] font-extrabold text-slate-900">{report.members.length}</p>
                </div>
                <div className="rounded-2xl border border-white bg-white/90 p-3 shadow-[0_12px_30px_-28px_rgba(15,23,42,0.4)]">
                  <p className="text-[10px] font-bold text-slate-400">ลงเวลาแล้ว</p>
                  <p className="mt-1 text-[20px] font-extrabold text-emerald-600">
                    {report.members.filter((m) => m.day.inAt).length}
                  </p>
                </div>
                <div className="rounded-2xl border border-white bg-white/90 p-3 shadow-[0_12px_30px_-28px_rgba(15,23,42,0.4)]">
                  <p className="text-[10px] font-bold text-slate-400">มาสาย</p>
                  <p className="mt-1 text-[20px] font-extrabold text-amber-600">
                    {report.members.filter((m) => m.status === 'late').length}
                  </p>
                </div>
                <div className="rounded-2xl border border-white bg-white/90 p-3 shadow-[0_12px_30px_-28px_rgba(15,23,42,0.4)]">
                  <p className="text-[10px] font-bold text-slate-400">ขาด/ยังไม่ลง</p>
                  <p className="mt-1 text-[20px] font-extrabold text-rose-600">
                    {report.members.filter((m) => m.status === 'absent' || m.status === 'pending').length}
                  </p>
                </div>
              </section>
            )}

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

              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-4">
                <label className="flex flex-col gap-1">
                  <span className="text-[10.5px] font-bold text-slate-400">พิกัดออฟฟิศ (lat)</span>
                  <input
                    type="text"
                    value={officeLat}
                    onChange={(event) => setOfficeLat(event.target.value)}
                    placeholder="13.7563"
                    className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10.5px] font-bold text-slate-400">พิกัดออฟฟิศ (lon)</span>
                  <input
                    type="text"
                    value={officeLon}
                    onChange={(event) => setOfficeLon(event.target.value)}
                    placeholder="100.5018"
                    className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10.5px] font-bold text-slate-400">รัศมี (เมตร)</span>
                  <input
                    type="number"
                    value={officeRadius}
                    onChange={(event) => setOfficeRadius(event.target.value)}
                    className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                  />
                </label>
                <div className="flex items-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!navigator.geolocation) {
                        setError('อุปกรณ์นี้ไม่รองรับ GPS')
                        return
                      }
                      navigator.geolocation.getCurrentPosition(
                        (pos) => {
                          setOfficeLat(String(pos.coords.latitude))
                          setOfficeLon(String(pos.coords.longitude))
                        },
                        () => setError('ไม่สามารถดึงพิกัดได้'),
                        { enableHighAccuracy: true, timeout: 10000 },
                      )
                    }}
                    className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-bold text-slate-600 transition hover:bg-slate-100"
                  >
                    ดึง GPS
                  </button>
                  <button
                    type="button"
                    onClick={saveOffice}
                    disabled={savingOffice}
                    className="h-10 flex-1 rounded-xl bg-[#06C755] px-3 text-[12px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
                  >
                    {savingOffice ? 'กำลังบันทึก…' : 'บันทึกพิกัด'}
                  </button>
                </div>
              </div>
            </section>

            <div className="mt-4">
              <button
                type="button"
                onClick={() => setShowAdvanced((value) => !value)}
                className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-2 text-[12px] font-bold text-slate-600 transition hover:bg-slate-50"
              >
                {showAdvanced ? 'ซ่อนการตั้งค่าขั้นสูง' : 'แสดงการตั้งค่าขั้นสูง'}
              </button>
            </div>

            {showAdvanced && (
              <>
            <section className="mt-4 rounded-[24px] border border-white bg-white/85 p-3.5 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)] backdrop-blur-xl">
              <h2 className="text-[12.5px] font-extrabold text-slate-700">สาขา</h2>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-5">
                <input
                  type="text"
                  value={branchName}
                  onChange={(event) => setBranchName(event.target.value)}
                  placeholder="ชื่อสาขา"
                  className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                />
                <input
                  type="text"
                  value={branchLat}
                  onChange={(event) => setBranchLat(event.target.value)}
                  placeholder="lat"
                  className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                />
                <input
                  type="text"
                  value={branchLon}
                  onChange={(event) => setBranchLon(event.target.value)}
                  placeholder="lon"
                  className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                />
                <input
                  type="number"
                  value={branchRadius}
                  onChange={(event) => setBranchRadius(event.target.value)}
                  placeholder="รัศมี"
                  className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!navigator.geolocation) {
                        setError('อุปกรณ์นี้ไม่รองรับ GPS')
                        return
                      }
                      navigator.geolocation.getCurrentPosition(
                        (pos) => {
                          setBranchLat(String(pos.coords.latitude))
                          setBranchLon(String(pos.coords.longitude))
                        },
                        () => setError('ไม่สามารถดึงพิกัดได้'),
                        { enableHighAccuracy: true, timeout: 10000 },
                      )
                    }}
                    className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[11px] font-bold text-slate-600 transition hover:bg-slate-100"
                  >
                    GPS
                  </button>
                  <button
                    type="button"
                    disabled={savingBranches}
                    onClick={async () => {
                      const lat = Number(branchLat)
                      const lon = Number(branchLon)
                      const radius = Number(branchRadius)
                      if (!branchName.trim() || !Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(radius)) {
                        setError('ข้อมูลสาขาไม่ถูกต้อง')
                        return
                      }
                      setSavingBranches(true)
                      setError(null)
                      try {
                        const next = editingBranchId
                          ? branches.map((item) =>
                              item.id === editingBranchId
                                ? { ...item, name: branchName.trim(), lat, lon, radius }
                                : item,
                            )
                          : [
                              ...branches,
                              { name: branchName.trim(), lat, lon, radius },
                            ]
                        await saveBranches(token, next)
                        setBranches(next)
                        setBranchName('')
                        setBranchLat('')
                        setBranchLon('')
                        setBranchRadius('100')
                        setEditingBranchId(null)
                        await load()
                      } catch (caught) {
                        setError(messageOf(caught))
                      } finally {
                        setSavingBranches(false)
                      }
                    }}
                    className="h-10 flex-1 rounded-xl bg-[#06C755] px-3 text-[11px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
                  >
                    {savingBranches ? 'กำลังบันทึก…' : editingBranchId ? 'บันทึกแก้ไข' : 'เพิ่มสาขา'}
                  </button>
                </div>
              </div>
              {branches.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {branches.map((branch) => (
                    <li
                      key={branch.id ?? branch.name}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2"
                    >
                      <div className="text-[11.5px] text-slate-600">
                        <span className="font-bold text-slate-800">{branch.name}</span>
                        <span className="ml-2 tabular-nums">
                          {branch.lat.toFixed(5)}, {branch.lon.toFixed(5)} · {branch.radius} ม.
                        </span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBranchId(branch.id ?? null)
                            setBranchName(branch.name)
                            setBranchLat(String(branch.lat))
                            setBranchLon(String(branch.lon))
                            setBranchRadius(String(branch.radius))
                          }}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 transition hover:bg-slate-100"
                        >
                          แก้ไข
                        </button>
                        <button
                          type="button"
                          disabled={savingBranches}
                          onClick={async () => {
                            if (!window.confirm(`ลบสาขา ${branch.name}?`)) return
                            setSavingBranches(true)
                            setError(null)
                            try {
                              const next = branches.filter((item) => item.id !== branch.id)
                              await saveBranches(token, next)
                              setBranches(next)
                              await load()
                            } catch (caught) {
                              setError(messageOf(caught))
                            } finally {
                              setSavingBranches(false)
                            }
                          }}
                          className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-600 transition hover:bg-rose-100 disabled:opacity-60"
                        >
                          ลบ
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="mt-4 rounded-[24px] border border-white bg-white/85 p-3.5 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)] backdrop-blur-xl">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[12.5px] font-extrabold text-slate-700">
                    ผู้จัดการ (LINE ID)
                  </h2>
                  <p className="mt-0.5 text-[10.5px] font-medium leading-relaxed text-slate-400">
                    เพิ่ม LINE user id ของพนักงานที่จะให้สิทธิ์ดูและจัดการทีม (หน้า /manager และ /dashboard) มีผลทันทีไม่ต้อง deploy ใหม่
                  </p>
                </div>
                {savingManagers && <Loader2 className="size-4 animate-spin text-slate-300" />}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {managerIds.length === 0 ? (
                  <span className="text-[11px] font-medium text-slate-400">
                    ยังไม่มีผู้จัดการที่เพิ่มจากหน้านี้
                  </span>
                ) : (
                  managerIds.map((id) => (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 py-1 pl-2.5 pr-1 text-[11px] font-bold text-emerald-700"
                    >
                      {id}
                      <button
                        type="button"
                        disabled={savingManagers}
                        aria-label={`ลบ ${id}`}
                        onClick={() => {
                          if (!window.confirm(`ลบผู้จัดการ ${id} ?`)) return
                          void saveManagers(managerIds.filter((item) => item !== id))
                        }}
                        className="flex size-4 items-center justify-center rounded-full bg-emerald-200/70 text-[10px] font-extrabold text-emerald-800"
                      >
                        ×
                      </button>
                    </span>
                  ))
                )}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={managerIdInput}
                  onChange={(event) => setManagerIdInput(event.target.value)}
                  placeholder="วาง LINE user id เช่น U1234abcd..."
                  className="h-10 min-w-[200px] flex-1 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                />
                <button
                  type="button"
                  disabled={savingManagers || !managerIdInput.trim()}
                  onClick={addManagerIds}
                  className="h-10 rounded-xl bg-[#06C755] px-4 text-[12px] font-extrabold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
                >
                  เพิ่มผู้จัดการ
                </button>
              </div>
              {managerEnvCount > 0 && (
                <p className="mt-2 text-[10.5px] font-medium text-slate-400">
                  มีผู้จัดการจากค่าตั้งระบบ (MANAGER_LINE_IDS) อีก {managerEnvCount} คน ซึ่งแก้ไขจากหน้านี้ไม่ได้
                </p>
              )}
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
                      workStart={report?.workStart ?? workStart}
                      busy={busyId === member.id}
                      busyDeleteId={busyDeleteId}
                      busyEmployeeId={busyEmployeeId}
                      onToggleLeave={toggleLeave}
                      onDeleteRecord={deleteRecord}
                      onSaveEmployee={saveEmployee}
                      onDeleteEmployee={deleteEmployee}
                    />
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-10 text-center text-[12px] font-semibold text-slate-400">
                  {loading ? 'กำลังโหลด…' : 'ยังไม่มีข้อมูลพนักงาน'}
                </p>
              )}
            </section>

            <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[13px] font-extrabold text-slate-800">เวลาเข้า-ออกของแต่ละกะ</h2>
                <button
                  type="button"
                  disabled={savingShifts}
                  onClick={async () => {
                    setSavingShifts(true)
                    setError(null)
                    try {
                      await saveShiftConfigs(token, shiftConfigs)
                    } catch (caught) {
                      setError(messageOf(caught))
                    } finally {
                      setSavingShifts(false)
                    }
                  }}
                  className="rounded-xl bg-[#06C755] px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
                >
                  {savingShifts ? 'กำลังบันทึก…' : 'บันทึก'}
                </button>
              </div>
              <div className="mt-3 space-y-2">
                {shiftConfigs.map((shift, index) => (
                  <div key={shift.key} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-100 bg-slate-50 p-3 sm:grid-cols-4">
                    <div className="text-[12px] font-bold text-slate-700">
                      {SHIFT_LABELS[shift.key] ?? shift.key}
                    </div>
                    <label className="flex flex-col gap-1">
                      <span className="text-[10px] font-bold text-slate-400">เวลาเข้า</span>
                      <input
                        type="time"
                        value={shift.start}
                        onChange={(event) => {
                          const next = [...shiftConfigs]
                          next[index] = { ...shift, start: event.target.value }
                          setShiftConfigs(next)
                        }}
                        className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[10px] font-bold text-slate-400">เวลาออก (ว่าง = ไม่จำกัด)</span>
                      <input
                        type="time"
                        value={shift.forcedOut ?? ''}
                        onChange={(event) => {
                          const next = [...shiftConfigs]
                          next[index] = { ...shift, forcedOut: event.target.value || null }
                          setShiftConfigs(next)
                        }}
                        className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                      />
                    </label>
                    <label className="flex items-center gap-2 pt-5">
                      <input
                        type="checkbox"
                        checked={shift.offOnHoly}
                        onChange={(event) => {
                          const next = [...shiftConfigs]
                          next[index] = { ...shift, offOnHoly: event.target.checked }
                          setShiftConfigs(next)
                        }}
                        className="size-4"
                      />
                      <span className="text-[11px] font-semibold text-slate-600">หยุดวันพระ</span>
                    </label>
                  </div>
                ))}
              </div>
            </section>

            <HolidaysSection
              holidays={holidays}
              holidayInput={holidayInput}
              holidayNote={holidayNote}
              setHolidayInput={setHolidayInput}
              setHolidayNote={setHolidayNote}
              onSave={async () => {
                if (!holidayInput) return
                try {
                  await saveHoliday(token, holidayInput, holidayNote || undefined)
                  setHolidayInput('')
                  setHolidayNote('')
                  setHolidays(await getHolidays(token, month))
                } catch (caught) {
                  setError(messageOf(caught))
                }
              }}
              onDelete={async (day) => {
                try {
                  await deleteHoliday(token, day)
                  setHolidays(await getHolidays(token, month))
                } catch (caught) {
                  setError(messageOf(caught))
                }
              }}
              onUpdate={async (oldDay, newDay, note) => {
                try {
                  await updateHoliday(token, oldDay, newDay, note || undefined)
                  setHolidays(await getHolidays(token, month))
                } catch (caught) {
                  setError(messageOf(caught))
                }
              }}
              onNotify={async () => {
                setNotifying(true)
                try {
                  await notifyDaily(token)
                  window.alert('ส่งแจ้งเตือนประจำวันแล้ว')
                } catch (caught) {
                  setError(messageOf(caught))
                } finally {
                  setNotifying(false)
                }
              }}
              notifying={notifying}
            />
                <button
                  type="button"
                  disabled={notifying}
                  onClick={async () => {
                    setNotifying(true)
                    try {
                      await notifyDaily(token)
                      window.alert('ส่งแจ้งเตือนประจำวันแล้ว')
                    } catch (caught) {
                      setError(messageOf(caught))
                    } finally {
                      setNotifying(false)
                    }
                  }}
            />

            <LeaveRequestsSection
              requests={leaveRequests.filter((r) => r.day.startsWith(month))}
              onApprove={async (id) => {
                try {
                  await decideLeaveRequest(token, id, true)
                  setLeaveRequests(await getLeaveRequests(token))
                  await load()
                } catch (caught) {
                  setError(messageOf(caught))
                }
              }}
              onReject={async (id) => {
                const reason = window.prompt('เหตุผลที่ไม่อนุมัติ')
                if (reason === null) return
                try {
                  await decideLeaveRequest(token, id, false, reason || undefined)
                  setLeaveRequests(await getLeaveRequests(token))
                } catch (caught) {
                  setError(messageOf(caught))
                }
              }}
            />

            <AnomalySection report={report} />

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!report) return
                  setShowPdfPreview(true)
                }}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-600 transition hover:bg-slate-50"
              >
                ดาวน์โหลด PDF
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!report) return
                  setShowMonthlySummary(true)
                }}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-600 transition hover:bg-slate-50"
              >
                สรุปรายเดือน
              </button>
            </div>

            <p className="mt-3 text-center text-[10.5px] font-medium leading-relaxed text-slate-400">
              นับว่ามาสายเมื่อลงเวลาเข้างานหลัง {workStart} น. · คลิกที่สถานะ “ขาด” หรือ
              “ยังไม่ลงเวลา” เพื่อบันทึกว่าลา (คลิกอีกครั้งเพื่อยกเลิก)
              <br />
              ชั่วโมงรวมคิดเฉพาะรอบที่ลงเวลาออกงานแล้ว · รอบที่ยังทำงานอยู่แสดงแบบเรียลไทม์
            </p>

            {audit.length > 0 && (
              <section className="mt-4 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
                <h2 className="text-[13px] font-extrabold text-slate-800">บันทึกกิจกรรมล่าสุด</h2>
                <ul className="mt-2 space-y-1.5">
                  {audit.slice(0, 15).map((entry) => (
                    <li
                      key={entry.id}
                      className="flex items-center justify-between gap-2 text-[11px] text-slate-500"
                    >
                      <span className="font-semibold text-slate-700">{entry.action}</span>
                      <span className="tabular-nums">
                        {new Date(entry.at).toLocaleString('th-TH')}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="mt-4 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
              <h2 className="text-[13px] font-extrabold text-slate-800">บันทึกข้อผิดพลาด (500)</h2>
              {errorLog.length === 0 ? (
                <p className="mt-2 text-[11px] text-slate-400">ไม่พบข้อผิดพลาด</p>
              ) : (
                <ul className="mt-2 space-y-3">
                  {errorLog.map((entry) => (
                    <li key={entry.id} className="rounded-xl border border-rose-100 bg-rose-50/60 p-3 text-[11px] text-slate-600">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-rose-700">{entry.event}</span>
                        <span className="tabular-nums text-slate-400">
                          {new Date(entry.at).toLocaleString('th-TH')}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-500">
                        {entry.method ?? '-'} {entry.path ?? '-'}
                        {entry.user_id ? ` · ${entry.user_id}` : ''}
                      </p>
                      {entry.error_message && (
                        <p className="mt-1 font-semibold text-rose-600">{entry.error_message}</p>
                      )}
                      {entry.error_stack && (
                        <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-900/90 p-2 text-[10px] text-slate-100">
                          {entry.error_stack}
                        </pre>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
              </>
            )}
          </>
        )}
      </div>
    {showPdfPreview && report && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="w-full max-w-md rounded-2xl bg-white p-4 shadow-xl">
          <h3 className="text-[14px] font-extrabold text-slate-800">ตัวอย่างก่อนดาวน์โหลด PDF</h3>
          <ul className="mt-3 max-h-64 space-y-2 overflow-y-auto">
            {report.members.map((m) => (
              <li key={m.id} className="rounded-xl bg-slate-50 px-3 py-2 text-[11.5px] text-slate-600">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800">{m.name}</span>
                  <button
                    type="button"
                    onClick={() => downloadReportPdf(report, [m])}
                    className="rounded-lg bg-[#06C755] px-2 py-0.5 text-[10px] font-bold text-white"
                  >
                    ดาวน์โหลด
                  </button>
                </div>
                <div className="mt-1 text-[10.5px] text-slate-500">
                  เข้า {m.day.inAt ? new Date(m.day.inAt).toLocaleTimeString('th-TH') : '-'} · ออก{' '}
                  {m.day.outAt ? new Date(m.day.outAt).toLocaleTimeString('th-TH') : '-'} · วันนี้{' '}
                  {m.day.minutes} นาที · เดือนนี้ {m.month.minutes} นาที · {m.status}
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => downloadReportPdf(report)}
              className="rounded-xl bg-[#06C755] px-3 py-1.5 text-[11px] font-bold text-white"
            >
              ดาวน์โหลดทั้งหมด
            </button>
            <button
              type="button"
              onClick={() => setShowPdfPreview(false)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-600"
            >
              ปิด
            </button>
          </div>
        </div>
      </div>
    )}
    {showMonthlySummary && report && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="w-full max-w-3xl rounded-2xl bg-white p-4 shadow-xl">
          <div className="flex items-center justify-between">
            <h3 className="text-[14px] font-extrabold text-slate-800">สรุปรายเดือน {report.month}</h3>
            <button
              type="button"
              onClick={() => setShowMonthlySummary(false)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600"
            >
              ปิด
            </button>
          </div>
          <div className="mt-3 max-h-[70vh] space-y-4 overflow-y-auto">
            {report.members.map((m) => {
              const counts = { total: 0, onTime: 0, late: 0, leave: 0, absent: 0, off: 0 }
              for (const d of m.monthDays) {
                if (d.status === 'on-time') { counts.total++; counts.onTime++ }
                else if (d.status === 'late') { counts.total++; counts.late++ }
                else if (d.status === 'leave') { counts.leave++ }
                else if (d.status === 'absent') { counts.absent++ }
                else if (d.status === 'off') { counts.off++ }
              }
              return (
                <div key={m.id} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {m.picture ? (
                        <img src={m.picture} alt={m.name} className="size-8 shrink-0 rounded-xl object-cover ring-1 ring-slate-100" />
                      ) : (
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[11px] font-extrabold text-slate-500">
                          {m.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <div>
                        <div className="text-[12px] font-extrabold text-slate-800">{m.name}</div>
                        <div className="text-[9.5px] font-medium text-slate-400 select-all">{m.id}</div>
                        <div className="text-[10.5px] text-slate-500">{SHIFT_LABELS[m.shift ?? 'standard'] ?? m.shift}</div>
                        {shiftTimeRange(m.shift, report?.workStart ?? workStart) && (
                          <div className="text-[9px] text-slate-400 tabular-nums">
                            ({shiftTimeRange(m.shift, report?.workStart ?? workStart)})
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="text-[10.5px] text-slate-500">
                      รวม {counts.total} · ตรง {counts.onTime} · สาย {counts.late} · ลา {counts.leave} · ขาด {counts.absent} · ปรับแก้ไข {m.adjustments} ครั้ง
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {m.monthDays.map((d) => {
                      const color =
                        d.status === 'on-time'
                          ? 'bg-emerald-100 text-emerald-700'
                          : d.status === 'late'
                            ? 'bg-amber-100 text-amber-700'
                            : d.status === 'leave'
                              ? 'bg-sky-100 text-sky-700'
                              : d.status === 'absent'
                                ? 'bg-rose-100 text-rose-700'
                                : 'bg-slate-200 text-slate-500'
                      const label =
                        d.status === 'on-time'
                          ? 'ตรง'
                          : d.status === 'late'
                            ? 'สาย'
                            : d.status === 'leave'
                              ? 'ลา'
                              : d.status === 'absent'
                                ? 'ขาด'
                                : d.status === 'off'
                                  ? 'หยุด'
                                  : '-'
                      return (
                        <span
                          key={d.day}
                          title={`${d.day}: ${label}${d.minutes ? ` (${d.minutes} นาที)` : ''}`}
                          className={`inline-flex h-6 w-6 items-center justify-center rounded-md text-[9px] font-bold ${color}`}
                        >
                          {Number(d.day.slice(8))}
                        </span>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    )}
    </div>
  )
}

export default DashboardApp
