import { useCallback, useEffect, useMemo, useState } from 'react'
import { APP_VERSION } from '../shared/version'
import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock,
  Coffee,
  Loader2,
  QrCode,
  Timer,
  Users,
} from 'lucide-react'
import type {
  AttendanceStatus,
  CorrectionRequest,
  QrAnnouncement,
  Session,
  TeamMember,
  TeamReport,
  AttendanceRecord,
} from '../shared/types'
import { connectLiff } from './lib/liff'
import type { ShiftConfig } from './lib/api'
import {
  deleteAttendanceRecord,
  decideLeaveRequest,
  getAuditLog,
  getHolidays,
  getShiftConfigs,
  saveShiftConfigs,
  updateHoliday,
  getLeaveRequests,
  getCorrectionRequests,
  decideCorrectionRequest,
  saveLockedMonths,
  getManagerIds,
  saveManagerIds,
  getSession,
  getTeamReport,
  getBranches,
  saveBranches,
  editAttendance,
  getTrends,
  notifyDaily,
  saveEmployeeShift,
  saveEmployeeNickname,
  saveEmployee as saveEmployeeApi,
  deleteEmployee as deleteEmployeeApi,
  getNewEmployeeCount,
  acknowledgeNewEmployees,
  deleteHoliday,
  saveHoliday,
  saveOfficeSettings,
  saveWorkStart,
  saveQrMode,
  saveQrAnnouncements,
  saveQrBranchId,
  createQrToken,
  getQrDisplayLink,
  resetQrDisplayLink,
  setMemberLeave,
  getTelegramSettings,
  saveTelegramSettings,
  testTelegramSettings,
  connectTelegramWebhook,
  getLineSettings,
  saveLineSettings,
  testLineSettings,
  listR2Backups,
  restoreR2Backup,
  getAnomalies,
  acknowledgeAnomaly,
  acknowledgeAnomalies,
  createCorrectionFromAnomaly,
  type PersistedAnomaly,
  type TelegramSettings,
  type LineSettings,
  type R2Backup,
} from './lib/api'
import {
  clockTime,
  dayTitle,
  duration,
  inputDateTime,
  messageOf,
  monthTitle,
  parseInputDateTime,
  todayKey,
} from './lib/format'
import { downloadReportPdf } from './lib/pdf'

const COLUMNS =
  'grid-cols-[1.7fr_0.85fr_1fr] sm:grid-cols-[1.45fr_0.6fr_0.6fr_0.95fr_0.8fr_0.9fr]'

const splitLineIds = (value: string): string[] =>
  value
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean)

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
  canManage,
  canEdit,
  canDelete,
  onToggleLeave,
  onDeleteRecord,
  onEditRecord,
  onSaveEmployee,
  onDeleteEmployee,
}: {
  member: TeamMember
  now: number
  workStart: string
  busy: boolean
  busyDeleteId: string | null
  busyEmployeeId: string | null
  canManage: boolean
  canEdit: boolean
  canDelete: boolean
  onToggleLeave: (member: TeamMember) => void
  onDeleteRecord: (id: string) => void
  onEditRecord: (record: AttendanceRecord) => void
  onSaveEmployee: (member: TeamMember, patch: { name?: string; nickname?: string; shift?: string }) => void
  onDeleteEmployee: (member: TeamMember) => void
}) {
  const [editing, setEditing] = useState(false)
  const [editName, setEditName] = useState(member.name)
  const [editNickname, setEditNickname] = useState(member.nickname ?? '')
  const [editShift, setEditShift] = useState(member.shift ?? 'standard')
  const [expanded, setExpanded] = useState(false)
  const openMinutes = member.day.openSince
    ? Math.max(0, (now - member.day.openSince) / 60_000)
    : 0
  const working = Boolean(member.day.openSince)
  const isEmpty = member.day.records.length === 0
  const clickable = canManage && isEmpty && ['absent', 'pending', 'leave'].includes(member.status)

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
        <p className="mt-0.5 truncate text-[9.5px] font-medium text-slate-400 select-all">
          {member.id}
        </p>
        {canEdit && editing ? (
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
        ) : canEdit ? (
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {member.nickname && (
              <p className="text-[10px] font-semibold text-slate-500">
                ชื่อเล่น: {member.nickname}
              </p>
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
            {canDelete && (
              <button
                type="button"
                onClick={() => onDeleteEmployee(member)}
                disabled={busyEmployeeId === member.id}
                className="h-7 rounded-lg border border-rose-200 bg-rose-50 px-2 text-[10px] font-bold text-rose-600 transition hover:bg-rose-100 disabled:opacity-60"
              >
                {busyEmployeeId === member.id ? '...' : 'ลบ'}
              </button>
            )}
          </div>
        ) : (
        member.nickname && (
        <p className="mt-1 text-[10px] font-semibold text-slate-500">
          ชื่อเล่น: {member.nickname}
        </p>
        )
        )}
        <div className="mt-1 flex items-center gap-1.5">
          <span className="text-[10px] font-semibold text-slate-600">
            {SHIFT_LABELS[member.shift ?? 'standard'] ?? member.shift}
          </span>
          {shiftTimeRange(member.shift, workStart) && (
            <span className="text-[9px] font-semibold text-slate-400 tabular-nums">
              ({shiftTimeRange(member.shift, workStart)})
            </span>
          )}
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
              {canManage && (
              <>
              <button
                type="button"
                onClick={() => onEditRecord(record)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 transition hover:bg-slate-100"
              >
                แก้ไข
              </button>
              <button
                type="button"
                onClick={() => onDeleteRecord(record.id)}
                disabled={busyDeleteId === record.id}
                className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-600 transition hover:bg-rose-100 disabled:opacity-60"
              >
                {busyDeleteId === record.id ? '…' : 'ลบ'}
              </button>
              </>
              )}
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

function PermissionsSection({
  managerIds,
  viewerIds,
  dashboardIds,
  canEditDashboard,
  envCount,
  managerInput,
  viewerInput,
  dashboardInput,
  setManagerInput,
  setViewerInput,
  setDashboardInput,
  saving,
  onAddManager,
  onAddViewer,
  onAddDashboard,
  onRemoveManager,
  onRemoveViewer,
  onRemoveDashboard,
}: {
  managerIds: string[]
  viewerIds: string[]
  dashboardIds: string[]
  canEditDashboard: boolean
  envCount: number
  managerInput: string
  viewerInput: string
  dashboardInput: string
  setManagerInput: (value: string) => void
  setViewerInput: (value: string) => void
  setDashboardInput: (value: string) => void
  saving: boolean
  onAddManager: () => void
  onAddViewer: () => void
  onAddDashboard: () => void
  onRemoveManager: (id: string) => void
  onRemoveViewer: (id: string) => void
  onRemoveDashboard: (id: string) => void
}) {
  const list = (
    ids: string[],
    tone: 'manager' | 'viewer',
    onRemove: (id: string) => void,
    emptyText: string,
  ) =>
    ids.length === 0 ? (
      <p className="mt-2 rounded-xl border border-dashed border-slate-200 px-3 py-3 text-[11px] text-slate-400">
        {emptyText}
      </p>
    ) : (
      <ul className="mt-2 space-y-1.5">
        {ids.map((id) => (
          <li
            key={id}
            className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-600"
          >
            <span className="min-w-0 break-all">{id}</span>
            <button
              type="button"
              disabled={saving}
              onClick={() => onRemove(id)}
              className={
                tone === 'manager'
                  ? 'shrink-0 rounded-lg border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-600 disabled:opacity-50'
                  : 'shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-500 disabled:opacity-50'
              }
            >
              ลบ
            </button>
          </li>
        ))}
      </ul>
    )

  return (
    <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
      <h2 className="text-[13px] font-extrabold text-slate-800">สิทธิ์ผู้ใช้งาน (LINE ID)</h2>
      <p className="mt-1 text-[11px] font-medium text-slate-400">
        กำหนดสิทธิ์ด้วย LINE ID แทนกะ: ผู้จัดการดูและจัดการหน้า /manager ได้ (ไม่เห็น /dashboard) · ผู้ดูดูหน้า /manager อย่างเดียว · ผู้ดูแลแดชบอร์ดเข้า /dashboard ได้ มีผลทันทีไม่ต้อง deploy ใหม่
      </p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-100 bg-white p-3">
          <h3 className="text-[12px] font-extrabold text-slate-700">ผู้จัดการ (จัดการหน้า /manager)</h3>
          {list(managerIds, 'manager', onRemoveManager, 'ยังไม่มีผู้จัดการที่เพิ่มจากหน้านี้')}
          <div className="mt-2 flex gap-2">
            <input
              type="text"
              value={managerInput}
              onChange={(event) => setManagerInput(event.target.value)}
              placeholder="LINE user id (ขึ้นต้นด้วย U)"
              className="h-9 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
            />
            <button
              type="button"
              disabled={saving || !managerInput.trim()}
              onClick={onAddManager}
              className="h-9 shrink-0 rounded-xl bg-[#06C755] px-3 text-[11px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
            >
              {saving ? '…' : 'เพิ่ม'}
            </button>
          </div>
          {envCount > 0 && (
            <p className="mt-2 text-[10.5px] font-medium text-slate-400">
              มีผู้จัดการจากค่าตั้งระบบ (MANAGER_LINE_IDS) อีก {envCount} คน
            </p>
          )}
        </div>
        <div className="rounded-2xl border border-slate-100 bg-white p-3">
          <h3 className="text-[12px] font-extrabold text-slate-700">ผู้ดู (ดูอย่างเดียว)</h3>
          {list(viewerIds, 'viewer', onRemoveViewer, 'ยังไม่มีผู้ดู')}
          <div className="mt-2 flex gap-2">
            <input
              type="text"
              value={viewerInput}
              onChange={(event) => setViewerInput(event.target.value)}
              placeholder="LINE user id (ขึ้นต้นด้วย U)"
              className="h-9 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
            />
            <button
              type="button"
              disabled={saving || !viewerInput.trim()}
              onClick={onAddViewer}
              className="h-9 shrink-0 rounded-xl bg-slate-700 px-3 text-[11px] font-bold text-white transition hover:bg-slate-800 disabled:opacity-60"
            >
              {saving ? '…' : 'เพิ่ม'}
            </button>
          </div>
        </div>
        {canEditDashboard && (
          <div className="rounded-2xl border border-slate-100 bg-white p-3 sm:col-span-2">
            <h3 className="text-[12px] font-extrabold text-slate-700">ผู้ดูแลแดชบอร์ด (เข้า /dashboard ได้)</h3>
            {list(dashboardIds, 'viewer', onRemoveDashboard, 'ยังไม่มีผู้ดูแลแดชบอร์ด')}
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                value={dashboardInput}
                onChange={(event) => setDashboardInput(event.target.value)}
                placeholder="LINE user id (ขึ้นต้นด้วย U)"
                className="h-9 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
              />
              <button
                type="button"
                disabled={saving || !dashboardInput.trim()}
                onClick={onAddDashboard}
                className="h-9 shrink-0 rounded-xl bg-[#06C755] px-3 text-[11px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
              >
                {saving ? '…' : 'เพิ่ม'}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

function CorrectionRequestsSection({
  requests,
  locked,
  onApprove,
  onReject,
}: {
  requests: CorrectionRequest[]
  locked: boolean
  onApprove: (id: string) => void
  onReject: (id: string) => void
}) {
  return (
    <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
      <h2 className="text-[13px] font-extrabold text-slate-800">คำขอแก้เวลาลงเวลา</h2>
      {requests.length === 0 ? (
        <p className="mt-2 text-[11px] text-slate-400">ไม่มีคำขอ</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
              <span className="flex items-center gap-2">
                {r.picture ? (
                  <img src={r.picture} alt={r.name ?? r.id} className="size-6 shrink-0 rounded-lg object-cover ring-1 ring-slate-100" />
                ) : (
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[9px] font-extrabold text-slate-500">
                    {(r.name ?? r.id).slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span>
                  <span className="font-bold text-slate-700">{r.name ?? r.id}</span> · {r.day}{' '}
                  {r.recordId && r.oldAt ? (
                    <span className="tabular-nums">
                      {r.oldKind === 'in' ? 'เข้า' : 'ออก'} {clockTime(r.oldAt)} → {r.kind === 'in' ? 'เข้า' : 'ออก'} {clockTime(r.at)}
                    </span>
                  ) : (
                    <span className="tabular-nums">
                      เพิ่ม{r.kind === 'in' ? 'เวลาเข้า' : 'เวลาออก'} {clockTime(r.at)}
                    </span>
                  )}
                  {r.reason && <span className="block text-[10px] text-slate-500">เหตุผล: {r.reason}</span>}
                  {r.status === 'approved' && (
                    <span className="ml-1 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold text-emerald-600">อนุมัติแล้ว</span>
                  )}
                  {r.status === 'rejected' && (
                    <span className="ml-1 rounded-full bg-rose-50 px-1.5 py-0.5 text-[9px] font-bold text-rose-600">ไม่อนุมัติ</span>
                  )}
                  {r.status === 'pending' && (
                    <span className="ml-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold text-amber-600">รออนุมัติ</span>
                  )}
                  {r.status === 'rejected' && r.decisionNote && (
                    <span className="block text-[10px] text-rose-500">เหตุผล: {r.decisionNote}</span>
                  )}
                </span>
              </span>
              {r.status === 'pending' && (
                <div className="flex gap-1">
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => onApprove(r.id)}
                    className="rounded-lg bg-emerald-500 px-2 py-0.5 text-[10px] font-bold text-white disabled:opacity-50"
                  >
                    อนุมัติ
                  </button>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => onReject(r.id)}
                    className="rounded-lg bg-rose-500 px-2 py-0.5 text-[10px] font-bold text-white disabled:opacity-50"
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
  const anomalyLabels: Record<string, string> = {
    duplicate_punch: 'ลงเวลาซ้ำ',
    suspicious_travel: 'เดินทางเป็นไปไม่ได้',
    shared_device: 'ใช้อุปกรณ์ร่วม',
  }
  const anomalyLines =
    report?.members.flatMap((member) =>
      (member.anomalies ?? []).map((item) => `${member.name}: ${anomalyLabels[item.type] ?? item.type}`),
    ) ?? []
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
        ความผิดปกติ: {anomalyLines.join(', ') || '-'}
      </p>
      <p className="mt-1 text-[11px] text-slate-500">
        OT เดือนนี้: {duration(report?.totals.monthOtMinutes ?? 0)}
      </p>
    </section>
  )
}

function QrPanel({
  token,
  announcements,
  onClose,
}: {
  token: string | null
  announcements: QrAnnouncement[]
  onClose: () => void
}) {
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  const [expiresAt, setExpiresAt] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [link, setLink] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [resettingLink, setResettingLink] = useState(false)

  useEffect(() => {
    let cancelled = false
    getQrDisplayLink(token)
      .then((result) => {
        if (!cancelled) setLink(result.url)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [token])

  useEffect(() => {
    let cancelled = false
    let timer = 0
    let shownToken = ''
    const refresh = async () => {
      try {
        const next = await createQrToken(token)
        if (cancelled) return
        if (next.token !== shownToken) {
          const { default: QRCode } = await import('qrcode')
          const url = await QRCode.toDataURL(next.token, { width: 320, margin: 1 })
          if (cancelled) return
          shownToken = next.token
          setDataUrl(url)
        }
        setExpiresAt(next.expiresAt)
        setError(null)
        // Poll often so the QR rotates right after an employee scans it.
        timer = window.setTimeout(refresh, 2_000)
      } catch (caught) {
        if (cancelled) return
        setError(messageOf(caught))
        timer = window.setTimeout(refresh, 5_000)
      }
    }
    void refresh()
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      window.clearInterval(tick)
    }
  }, [token])

  const remaining = Math.max(0, Math.ceil((expiresAt - now) / 1000))

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-sm rounded-3xl bg-white p-5 text-center shadow-xl">
        <h3 className="flex items-center justify-center gap-2 text-[15px] font-extrabold text-slate-800">
          <QrCode className="size-5 text-[#06A34A]" />
          QR สำหรับพนักงานลงเวลา
        </h3>
        <div className="mx-auto mt-4 flex size-64 items-center justify-center rounded-2xl border border-slate-100 bg-white">
          {dataUrl ? (
            <img src={dataUrl} alt="QR ลงเวลา" className="size-60" />
          ) : (
            <Loader2 className="size-6 animate-spin text-slate-300" />
          )}
        </div>
        {announcements.length > 0 && (
          <div className="mt-3 space-y-2 text-left">
            {announcements.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl border border-emerald-100 bg-emerald-50/70 px-3 py-2"
              >
                <p className="max-h-28 overflow-y-auto whitespace-pre-line text-[12px] font-bold leading-relaxed text-emerald-900">
                  {item.text}
                </p>
                {item.requireAck && (
                  <p className="mt-1 text-[10px] font-bold text-amber-600">
                    * ต้องกดรับทราบในหน้าเว็บก่อนสแกน
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-[12px] font-semibold text-slate-500">
          ให้พนักงานเปิดหน้าเว็บ → กดปุ่มสแกน QR
        </p>
        <p className="mt-1 text-[12px] font-bold text-slate-700 tabular-nums">
          รหัสเปลี่ยนใน {remaining} วินาที
        </p>
        {error && (
          <p className="mt-2 text-[11.5px] font-semibold text-rose-600">{error}</p>
        )}
        {link && (
          <div className="mt-4 rounded-2xl bg-slate-50 p-3 text-left">
            <p className="text-[11px] font-bold text-slate-500">
              ผู้จัดการไม่อยู่ที่ร้าน? ส่งลิงก์นี้ให้เครื่องอื่น (เช่น แท็บเล็ตที่ร้าน) เปิดค้างไว้ได้เลย
            </p>
            <p className="mt-1.5 break-all text-[10px] font-medium text-slate-500 select-all">
              {link}
            </p>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link)
                  setCopied(true)
                  window.setTimeout(() => setCopied(false), 2000)
                } catch {
                  window.prompt('คัดลอกลิงก์นี้', link)
                }
              }}
              className="mt-2 inline-flex h-8 w-full items-center justify-center rounded-xl bg-[#06C755] text-[11.5px] font-extrabold text-white"
            >
              {copied ? 'คัดลอกลิงก์แล้ว' : 'คัดลอกลิงก์ QR'}
            </button>
            <button
              type="button"
              disabled={resettingLink}
              onClick={async () => {
                if (!window.confirm('สร้างลิงก์ใหม่? ลิงก์เดิมและเครื่องที่เปิดค้างไว้จะใช้ไม่ได้ทันที'))
                  return
                setResettingLink(true)
                try {
                  const result = await resetQrDisplayLink(token)
                  setLink(result.url)
                  setCopied(false)
                } catch (caught) {
                  setError(messageOf(caught))
                } finally {
                  setResettingLink(false)
                }
              }}
              className="mt-1.5 inline-flex h-8 w-full items-center justify-center rounded-xl border border-slate-200 bg-white text-[11px] font-bold text-slate-600 disabled:opacity-60"
            >
              {resettingLink ? 'กำลังสร้างลิงก์ใหม่…' : 'ยกเลิกลิงก์เดิม / สร้างลิงก์ใหม่'}
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={onClose}
          className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-2xl bg-slate-800 text-[13px] font-extrabold text-white"
        >
          ปิด
        </button>
      </div>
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
  const [officeLat, setOfficeLat] = useState('')
  const [officeLon, setOfficeLon] = useState('')
  const [officeRadius, setOfficeRadius] = useState('100')
  const [savingOffice, setSavingOffice] = useState(false)
  const [qrMode, setQrMode] = useState<'off' | 'on' | 'auto'>('off')
  const [savingQr, setSavingQr] = useState(false)
  const [qrAnnouncements, setQrAnnouncements] = useState<QrAnnouncement[]>([])
  const [savingAnnouncement, setSavingAnnouncement] = useState(false)
  const [branches, setBranches] = useState<{ id?: string; name: string; lat: number; lon: number; radius: number }[]>([])
  const [qrBranchId, setQrBranchId] = useState<string>('')
  const [savingQrBranch, setSavingQrBranch] = useState(false)
  const [showQr, setShowQr] = useState(false)
  const [audit, setAudit] = useState<
    { id: string; actor: string; action: string; detail: string | null; at: number }[]
  >([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [busyShiftId, setBusyShiftId] = useState<string | null>(null)
  const [busyNicknameId, setBusyNicknameId] = useState<string | null>(null)
  const [busyDeleteId, setBusyDeleteId] = useState<string | null>(null)
  const [trendMonth, setTrendMonth] = useState(month)
  const [trendDays, setTrendDays] = useState<{ day: string; checkIns: number; checkOuts: number }[]>([])
  const [loadingTrends, setLoadingTrends] = useState(false)
  const [editingRecord, setEditingRecord] = useState<AttendanceRecord | null>(null)
  const [editKind, setEditKind] = useState<'in' | 'out'>('in')
  const [editAt, setEditAt] = useState('')
  const [editNote, setEditNote] = useState('')
  const [editReason, setEditReason] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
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
  const [corrections, setCorrections] = useState<CorrectionRequest[]>([])
  const [savingLock, setSavingLock] = useState(false)
  const [managerIds, setManagerIds] = useState<string[]>([])
  const [telegramEnabled, setTelegramEnabled] = useState(false)
  const [telegramChatId, setTelegramChatId] = useState('')
  const [telegramBotToken, setTelegramBotToken] = useState('')
  const [telegramHasToken, setTelegramHasToken] = useState(false)
  const [savingTelegram, setSavingTelegram] = useState(false)
  const [lineEnabled, setLineEnabled] = useState(true)
  const [lineToken, setLineToken] = useState('')
  const [lineHasToken, setLineHasToken] = useState(false)
  const [savingLine, setSavingLine] = useState(false)
  const [lineMessage, setLineMessage] = useState<string | null>(null)
  const [r2Backups, setR2Backups] = useState<R2Backup[]>([])
  const [loadingR2Backups, setLoadingR2Backups] = useState(false)
  const [restoringR2Key, setRestoringR2Key] = useState<string | null>(null)
  const [backupMessage, setBackupMessage] = useState<string | null>(null)
  const [anomalyRows, setAnomalyRows] = useState<PersistedAnomaly[]>([])
  const [loadingAnomalies, setLoadingAnomalies] = useState(false)
  const [anomalyMemberFilter, setAnomalyMemberFilter] = useState('')
  const [anomalyMessage, setAnomalyMessage] = useState<string | null>(null)
  const [correctingAnomalyId, setCorrectingAnomalyId] = useState<string | null>(null)
  const [correctKind, setCorrectKind] = useState<'in' | 'out'>('in')
  const [correctAt, setCorrectAt] = useState('')
  const [correctReason, setCorrectReason] = useState('')
  const [savingCorrection, setSavingCorrection] = useState(false)
  const [telegramMessage, setTelegramMessage] = useState<string | null>(null)
  const [webhookMessage, setWebhookMessage] = useState<string | null>(null)
  const [connectingWebhook, setConnectingWebhook] = useState(false)
  const [viewerIds, setViewerIds] = useState<string[]>([])
  const [dashboardIds, setDashboardIds] = useState<string[]>([])
  const [managerEnvCount, setManagerEnvCount] = useState(0)
  const [managerInput, setManagerInput] = useState('')
  const [viewerInput, setViewerInput] = useState('')
  const [dashboardInput, setDashboardInput] = useState('')
  const [savingPermissions, setSavingPermissions] = useState(false)
  const [holidayInput, setHolidayInput] = useState('')
  const [holidayNote, setHolidayNote] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [showPdfPreview, setShowPdfPreview] = useState(false)
  const [showMonthlySummary, setShowMonthlySummary] = useState(false)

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
    if (!session?.user || !session.canViewTeam) return
    setLoading(true)
    setError(null)
    try {
      const next = await getTeamReport(token, date, month)
      setReport(next)
      setWorkStart(next.workStart)
      setQrMode(next.qrMode ?? 'off')
      setQrAnnouncements(next.qrAnnouncements ?? [])
      setQrBranchId(next.qrBranchId ?? '')
      if (session?.canManage) {
        getBranches(token)
          .then((items) => setBranches(items))
          .catch(() => {})
      }
      if (session.canManage) {
        void acknowledgeNewEmployees(token).catch(() => {})
        setOfficeLat(next.office.lat === null ? '' : String(next.office.lat))
        setOfficeLon(next.office.lon === null ? '' : String(next.office.lon))
        setOfficeRadius(next.office.radius === null ? '100' : String(next.office.radius))
        try {
          setAudit(await getAuditLog(token))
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
        try {
          setCorrections(await getCorrectionRequests(token))
        } catch {
          // ignore
        }
        try {
          const access = await getManagerIds(token)
          setManagerIds(access.ids)
          setViewerIds(access.viewerIds ?? [])
          setDashboardIds(access.dashboardIds ?? [])
          setManagerEnvCount(access.envCount)
        } catch {
          // ignore
        }
        try {
          const telegram = await getTelegramSettings(token)
          setTelegramEnabled(telegram.enabled)
          setTelegramChatId(telegram.chatId)
          setTelegramHasToken(telegram.hasToken)
        } catch {
          // ignore
        }
        try {
          const line = await getLineSettings(token)
          setLineEnabled(line.enabled)
          setLineHasToken(line.hasToken)
        } catch {
          // ignore
        }
      }
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setLoading(false)
    }
  }, [session, token, date, month])

  const loadAnomalies = useCallback(async () => {
    if (!token || !session?.canManage) return
    setLoadingAnomalies(true)
    setAnomalyMessage(null)
    try {
      setAnomalyRows(await getAnomalies(token, date, anomalyMemberFilter || undefined))
    } catch (caught) {
      setAnomalyMessage(messageOf(caught))
    } finally {
      setLoadingAnomalies(false)
    }
  }, [token, session, date, anomalyMemberFilter])

  useEffect(() => {
    if (booting) return
    void load()
  }, [booting, load])

  useEffect(() => {
    if (booting || !session?.canManage) return
    void loadAnomalies()
  }, [booting, session, loadAnomalies])

  const acknowledgeAnomalyItem = useCallback(
    async (id: string) => {
      if (!token) return
      setBusyId(id)
      setAnomalyMessage(null)
      try {
        await acknowledgeAnomaly(token, id)
        setAnomalyRows((rows) =>
          rows.map((row) => (row.id === id ? { ...row, acknowledged: true } : row)),
        )
      } catch (caught) {
        setAnomalyMessage(messageOf(caught))
      } finally {
        setBusyId(null)
      }
    },
    [token],
  )

  const acknowledgeAllAnomalies = useCallback(async () => {
    if (!token) return
    const ids = anomalyRows.filter((row) => !row.acknowledged).map((row) => row.id)
    if (ids.length === 0) return
    setBusyId('all')
    setAnomalyMessage(null)
    try {
      await acknowledgeAnomalies(token, ids)
      setAnomalyRows((rows) =>
        rows.map((row) => (ids.includes(row.id) ? { ...row, acknowledged: true } : row)),
      )
    } catch (caught) {
      setAnomalyMessage(messageOf(caught))
    } finally {
      setBusyId(null)
    }
  }, [token, anomalyRows])

  const startCorrection = useCallback((item: PersistedAnomaly) => {
    setCorrectingAnomalyId(item.id)
    setCorrectKind('in')
    setCorrectAt(inputDateTime(item.at))
    setCorrectReason(item.type)
  }, [])

  const submitCorrection = useCallback(async (item: PersistedAnomaly) => {
    if (!token) return
    const at = parseInputDateTime(correctAt)
    if (!at) {
      setAnomalyMessage('เวลาไม่ถูกต้อง')
      return
    }
    if (!correctReason.trim()) {
      setAnomalyMessage('กรุณาระบุเหตุผล')
      return
    }
    setSavingCorrection(true)
    setAnomalyMessage(null)
    try {
      await createCorrectionFromAnomaly(token, {
        anomalyId: item.id,
        memberId: item.memberId,
        kind: correctKind,
        at,
        reason: correctReason.trim(),
      })
      setCorrections(await getCorrectionRequests(token))
      setCorrectingAnomalyId(null)
      setAnomalyMessage('สร้างคำขอแก้เวลาแล้ว')
    } catch (caught) {
      setAnomalyMessage(messageOf(caught))
    } finally {
      setSavingCorrection(false)
    }
  }, [token, correctAt, correctKind, correctReason])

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

  const changeQrMode = useCallback(
    (value: 'off' | 'on' | 'auto') => {
      setQrMode(value)
      setSavingQr(true)
      setError(null)
      saveQrMode(token, value)
        .then(() => load())
        .catch((caught) => setError(messageOf(caught)))
        .finally(() => setSavingQr(false))
    },
    [token, load],
  )

  const changeQrBranch = useCallback(
    (value: string) => {
      setQrBranchId(value)
      setSavingQrBranch(true)
      setError(null)
      saveQrBranchId(token, value || null)
        .then(() => load())
        .catch((caught) => setError(messageOf(caught)))
        .finally(() => setSavingQrBranch(false))
    },
    [token, load],
  )

  const saveAnnouncement = useCallback(() => {
    setSavingAnnouncement(true)
    setError(null)
    saveQrAnnouncements(
      token,
      qrAnnouncements.filter((item) => item.text.trim()),
    )
      .then(() => load())
      .catch((caught) => setError(messageOf(caught)))
      .finally(() => setSavingAnnouncement(false))
  }, [token, qrAnnouncements, load])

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

  const loadTrends = useCallback(async () => {
    setLoadingTrends(true)
    setError(null)
    try {
      setTrendDays(await getTrends(token, trendMonth))
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setLoadingTrends(false)
    }
  }, [token, trendMonth])

  const monthLocked = Boolean(report?.lockedMonths?.includes(month))

  const toggleMonthLock = useCallback(async () => {
    if (savingLock) return
    if (
      !monthLocked &&
      !window.confirm(`ล็อกงวดเดือน ${monthTitle(month)}? หลังล็อกจะแก้ไขหรือลบเวลาในเดือนนี้ไม่ได้`)
    )
      return
    setSavingLock(true)
    setError(null)
    try {
      const current = report?.lockedMonths ?? []
      const next = monthLocked
        ? current.filter((item) => item !== month)
        : [...current, month]
      await saveLockedMonths(token, next)
      await load()
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setSavingLock(false)
    }
  }, [savingLock, monthLocked, report, month, token, load])

  const savePermissions = useCallback(
    async (nextManagers: string[], nextViewers: string[], nextDashboard?: string[]) => {
      if (savingPermissions) return
      setSavingPermissions(true)
      setError(null)
      try {
        const saved = await saveManagerIds(token, nextManagers, nextViewers, nextDashboard)
        setManagerIds(saved.ids)
        setViewerIds(saved.viewerIds ?? nextViewers)
        setDashboardIds(saved.dashboardIds ?? dashboardIds)
        setManagerInput('')
        setViewerInput('')
        setDashboardInput('')
        await load()
      } catch (caught) {
        setError(messageOf(caught))
      } finally {
        setSavingPermissions(false)
      }
    },
    [savingPermissions, token, load, dashboardIds],
  )

  const addManager = useCallback(() => {
    const ids = splitLineIds(managerInput)
    if (!ids.length) return
    void savePermissions([...new Set([...managerIds, ...ids])], viewerIds, dashboardIds)
  }, [managerInput, managerIds, viewerIds, dashboardIds, savePermissions])

  const addViewer = useCallback(() => {
    const ids = splitLineIds(viewerInput)
    if (!ids.length) return
    void savePermissions(managerIds, [...new Set([...viewerIds, ...ids])], dashboardIds)
  }, [viewerInput, managerIds, viewerIds, dashboardIds, savePermissions])

  const addDashboard = useCallback(() => {
    const ids = splitLineIds(dashboardInput)
    if (!ids.length) return
    void savePermissions(managerIds, viewerIds, [...new Set([...dashboardIds, ...ids])])
  }, [dashboardInput, managerIds, viewerIds, dashboardIds, savePermissions])

  const saveTelegram = useCallback(async () => {
    if (savingTelegram) return
    setSavingTelegram(true)
    setTelegramMessage(null)
    setError(null)
    try {
      await saveTelegramSettings(token, {
        enabled: telegramEnabled,
        chatId: telegramChatId,
        botToken: telegramBotToken || undefined,
      })
      if (telegramBotToken) setTelegramHasToken(true)
      setTelegramBotToken('')
      setTelegramMessage('บันทึกการตั้งค่า Telegram แล้ว')
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setSavingTelegram(false)
    }
  }, [savingTelegram, token, telegramEnabled, telegramChatId, telegramBotToken])

  const saveLine = useCallback(async () => {
    if (savingLine) return
    setSavingLine(true)
    setLineMessage(null)
    setError(null)
    try {
      await saveLineSettings(token, {
        enabled: lineEnabled,
        token: lineToken || undefined,
      })
      if (lineToken) setLineHasToken(true)
      setLineToken('')
      setLineMessage('บันทึกการตั้งค่า LINE API แล้ว')
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setSavingLine(false)
    }
  }, [savingLine, token, lineEnabled, lineToken])

  const testLine = useCallback(async () => {
    setLineMessage(null)
    setError(null)
    try {
      await testLineSettings(token)
      setLineMessage('ส่งข้อความทดสอบ LINE สำเร็จ')
    } catch (caught) {
      setError(messageOf(caught))
    }
  }, [token])

  const testTelegram = useCallback(async () => {
    setTelegramMessage(null)
    setError(null)
    try {
      await testTelegramSettings(token)
      setTelegramMessage('ส่งข้อความทดสอบไปยัง Telegram แล้ว')
    } catch (caught) {
      setError(messageOf(caught))
    }
  }, [token])

  const connectWebhook = useCallback(async () => {
    setConnectingWebhook(true)
    setWebhookMessage(null)
    setError(null)
    try {
      const result = await connectTelegramWebhook(token)
      setWebhookMessage(`เชื่อมต่อ Webhook แล้ว: ${result.url}`)
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setConnectingWebhook(false)
    }
  }, [token])

  const openEditRecord = useCallback((record: AttendanceRecord) => {
    setEditingRecord(record)
    setEditKind(record.kind === 'out' ? 'out' : 'in')
    setEditAt(inputDateTime(record.at))
    setEditNote(record.note ?? '')
    setEditReason('')
    setError(null)
  }, [])

  const closeEditRecord = useCallback(() => {
    setEditingRecord(null)
    setSavingEdit(false)
  }, [])

  const saveEditRecord = useCallback(async () => {
    if (!editingRecord) return
    const reason = editReason.trim()
    if (!reason) {
      setError('กรุณาระบุเหตุผล')
      return
    }
    const at = parseInputDateTime(editAt)
    if (!Number.isFinite(at)) {
      setError('เวลาไม่ถูกต้อง')
      return
    }
    setSavingEdit(true)
    setError(null)
    try {
      await editAttendance(token, editingRecord.id, {
        kind: editKind,
        at,
        note: editNote.trim() || null,
        reason,
      })
      setEditingRecord(null)
      await load()
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setSavingEdit(false)
    }
  }, [editingRecord, editKind, editAt, editNote, editReason, token, load])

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

  const loadR2Backups = async () => {
    if (!token) return
    setLoadingR2Backups(true)
    setBackupMessage(null)
    try {
      setR2Backups(await listR2Backups(token))
    } catch (caught) {
      setBackupMessage(messageOf(caught))
    } finally {
      setLoadingR2Backups(false)
    }
  }

  const restoreR2 = async (key: string) => {
    if (!token) return
    if (!window.confirm('กู้คืนข้อมูลจากไฟล์สำรองนี้?')) return
    setRestoringR2Key(key)
    setBackupMessage(null)
    try {
      const restored = await restoreR2Backup(token, key)
      setBackupMessage(
        `กู้คืนแล้ว: attendance ${restored.attendance}, employees ${restored.employees}, branches ${restored.branches}, settings ${restored.settings}`,
      )
      await load()
    } catch (caught) {
      setBackupMessage(messageOf(caught))
    } finally {
      setRestoringR2Key(null)
    }
  }

  const isDashboard = window.location.pathname.endsWith('/dashboard')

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
              {isDashboard ? 'แดชบอร์ดผู้ดูแล' : 'ภาพรวมทีม'}
            </h1>
            <p className="mt-1 text-[12px] font-medium text-slate-500">
              {isDashboard
                ? 'ตั้งค่าระบบ วันหยุด กะ และพิกัดออฟฟิศ'
                : 'สถานะการเข้างานรายวัน และชั่วโมงรวมทั้งเดือน'}
              <span className="ml-1 text-slate-300">· v{APP_VERSION}</span>
            </p>
          </div>
          <a
            href="/summary"
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11.5px] font-bold text-slate-600 transition hover:bg-slate-50"
          >
            สรุปรายละเอียด
          </a>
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
        ) : !session.canViewTeam ? (
          <section className="mt-6 rounded-[26px] border border-white bg-white/90 px-6 py-10 text-center shadow-[0_26px_60px_-48px_rgba(15,23,42,0.4)]">
            <AlertCircle className="mx-auto size-7 text-amber-400" />
            <p className="mt-3 text-[14px] font-extrabold text-slate-800">
              หน้านี้สำหรับผู้จัดการและผู้ดูเท่านั้น
            </p>
            <p className="mx-auto mt-1.5 max-w-[380px] text-[12px] leading-[1.8] text-slate-500">
              ให้ผู้ดูแลระบบเพิ่ม LINE user id ของคุณในหัวข้อ "สิทธิ์ผู้ใช้งาน (LINE ID)" ที่หน้า /manager เป็น "ผู้จัดการ" หรือ "ผู้ดู" ก่อน (เพิ่ม/ลบรายชื่อผู้ดูแลแดชบอร์ดก็ทำได้ที่นี่เช่นกัน)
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
                <button
                  type="button"
                  disabled={!report}
                  onClick={() => {
                    if (!report) return
                    const escape = (value: string) =>
                      `"${String(value).replace(/"/g, '""')}"`
                    const lines = [
                      ['ชื่อ', 'เข้า', 'ออก', 'นาทีวันนี้', 'นาทีเดือนนี้', 'สถานะ'].join(','),
                    ]
                    for (const member of report.members) {
                      lines.push(
                        [
                          escape(member.name),
                          escape(member.day.inAt ? new Date(member.day.inAt).toLocaleString('th-TH') : '-'),
                          escape(member.day.outAt ? new Date(member.day.outAt).toLocaleString('th-TH') : '-'),
                          member.day.minutes,
                          member.month.minutes,
                          escape(member.status),
                        ].join(','),
                      )
                    }
                    const blob = new Blob(['\uFEFF' + lines.join('\n')], {
                      type: 'text/csv;charset=utf-8',
                    })
                    const url = URL.createObjectURL(blob)
                    const link = document.createElement('a')
                    link.href = url
                    link.download = `attendance-${date}.csv`
                    link.click()
                    URL.revokeObjectURL(url)
                  }}
                  className="inline-flex h-10 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  ดาวน์โหลด CSV
                </button>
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

            {session?.canManage && (
              <section className="mt-3 rounded-[24px] border border-white bg-white/85 p-3.5 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)] backdrop-blur-xl">
                <div className="flex flex-wrap items-end gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="flex items-center gap-1 text-[10.5px] font-bold text-slate-400">
                      สแกน QR ก่อนลงเวลาเข้างาน
                      {savingQr && <Loader2 className="size-2.5 animate-spin" />}
                    </span>
                    <select
                      value={qrMode}
                      onChange={(event) =>
                        changeQrMode(event.target.value as 'off' | 'on' | 'auto')
                      }
                      className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                    >
                      <option value="off">ปิด — ไม่ต้องสแกน</option>
                      <option value="on">เปิด — ต้องสแกนทุกครั้ง</option>
                      <option value="auto">อัตโนมัติ — ก่อน 06:00 ไม่ต้องสแกน (ต้องอยู่ในพื้นที่)</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="flex items-center gap-1 text-[10.5px] font-bold text-slate-400">
                      สาขาสำหรับหน้า /qr
                      {savingQrBranch && <Loader2 className="size-2.5 animate-spin" />}
                    </span>
                    <select
                      value={qrBranchId}
                      onChange={(event) => changeQrBranch(event.target.value)}
                      className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                    >
                      <option value="">สาขาแรก (ค่าเริ่มต้น)</option>
                      {branches.map((branch) => (
                        <option key={branch.id ?? branch.name} value={branch.id ?? ''}>
                          {branch.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowQr(true)}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#06C755] px-4 text-[12.5px] font-extrabold text-white transition hover:bg-[#05b34c]"
                  >
                    <QrCode className="size-4" />
                    แสดง QR ลงเวลา
                  </button>
                </div>
                <p className="mt-2 text-[10.5px] font-medium leading-relaxed text-slate-400">
                  โหมดอัตโนมัติ: ถ้าลงเวลาก่อน 06:00 น. ไม่ต้องสแกน QR แต่ต้องเปิด GPS และอยู่ในรัศมีออฟฟิศ (ต้องตั้งพิกัดออฟฟิศไว้)
                </p>
                <div className="mt-3 border-t border-slate-100 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-bold text-slate-400">
                      ประกาศใต้ QR (แสดงในหน้าต่าง QR, หน้า /qr และหน้าลงเวลาของพนักงาน)
                    </span>
                    <button
                      type="button"
                      disabled={qrAnnouncements.length >= 10}
                      onClick={() =>
                        setQrAnnouncements((items) => [
                          ...items,
                          { id: crypto.randomUUID(), text: '', requireAck: false, updatedAt: Date.now(), expiresAt: null },
                        ])
                      }
                      className="shrink-0 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-extrabold text-emerald-700 disabled:opacity-50"
                    >
                      + เพิ่มประกาศ
                    </button>
                  </div>
                  {qrAnnouncements.length === 0 && (
                    <p className="mt-2 text-[11px] font-medium text-slate-400">ยังไม่มีประกาศ</p>
                  )}
                  {qrAnnouncements.map((item, index) => (
                    <div
                      key={item.id}
                      className="mt-2 rounded-xl border border-slate-200 bg-white p-2"
                    >
                      <textarea
                        value={item.text}
                        onChange={(event) =>
                          setQrAnnouncements((items) =>
                            items.map((entry) =>
                              entry.id === item.id
                                ? { ...entry, text: event.target.value }
                                : entry,
                            ),
                          )
                        }
                        maxLength={500}
                        rows={2}
                        placeholder="เช่น วันนี้ตรวจนับสินค้า 10:00 น. อย่าลืมลงเวลาออกงาน"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                      />
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                          <input
                            type="checkbox"
                            checked={item.requireAck}
                            onChange={(event) =>
                              setQrAnnouncements((items) =>
                                items.map((entry) =>
                                  entry.id === item.id
                                    ? { ...entry, requireAck: event.target.checked }
                                    : entry,
                                ),
                              )
                            }
                            className="size-3.5 accent-[#06C755]"
                          />
                          ต้องกดรับทราบก่อนสแกน
                        </label>
                        <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                          หมดอายุ:
                          <input
                            type="datetime-local"
                            value={
                              item.expiresAt
                                ? new Date(item.expiresAt - new Date().getTimezoneOffset() * 60000)
                                    .toISOString()
                                    .slice(0, 16)
                                : ''
                            }
                            onChange={(event) => {
                              const value = event.target.value
                              setQrAnnouncements((items) =>
                                items.map((entry) =>
                                  entry.id === item.id
                                    ? {
                                        ...entry,
                                        expiresAt: value
                                          ? new Date(value).getTime()
                                          : null,
                                      }
                                    : entry,
                                ),
                              )
                            }}
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
                          />
                        </label>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-medium text-slate-400 tabular-nums">
                            {index + 1} · {item.text.length}/500
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setQrAnnouncements((items) =>
                                items.filter((entry) => entry.id !== item.id),
                              )
                            }
                            className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[10.5px] font-bold text-rose-600"
                          >
                            ลบ
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={saveAnnouncement}
                      disabled={savingAnnouncement}
                      className="inline-flex h-9 items-center justify-center gap-2 rounded-xl bg-[#06C755] px-4 text-[12px] font-extrabold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
                    >
                      {savingAnnouncement && <Loader2 className="size-3 animate-spin" />}
                      บันทึกประกาศ
                    </button>
                  </div>
                </div>
              </section>
            )}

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

            <section className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
              <div>
                <h2 className="text-[13px] font-extrabold text-slate-800">
                  งวดเดือน {monthTitle(month)}{' '}
                  {monthLocked ? (
                    <span className="ml-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-600">ล็อกแล้ว</span>
                  ) : (
                    <span className="ml-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-600">เปิดอยู่</span>
                  )}
                </h2>
                <p className="mt-1 text-[11px] font-medium text-slate-400">
                  เมื่อล็อกแล้วจะแก้ไข/ลบเวลา ลงเวลา เปลี่นสถานะลา หรืออนุมัติคำขอในเดือนนี้ไม่ได้
                </p>
              </div>
              <button
                type="button"
                disabled={savingLock}
                onClick={() => void toggleMonthLock()}
                className={`h-9 rounded-xl px-3 text-[11.5px] font-bold text-white transition disabled:opacity-60 ${
                  monthLocked ? 'bg-slate-700 hover:bg-slate-800' : 'bg-rose-500 hover:bg-rose-600'
                }`}
              >
                {savingLock ? 'กำลังบันทึก…' : monthLocked ? 'ปลดล็อกเดือนนี้' : 'ล็อกเดือนนี้'}
              </button>
            </section>

            {session?.canManage && (
              <PermissionsSection
                managerIds={managerIds}
                viewerIds={viewerIds}
                dashboardIds={dashboardIds}
                canEditDashboard={Boolean(session?.canDashboard)}
                envCount={managerEnvCount}
                managerInput={managerInput}
                viewerInput={viewerInput}
                dashboardInput={dashboardInput}
                setManagerInput={setManagerInput}
                setViewerInput={setViewerInput}
                setDashboardInput={setDashboardInput}
                saving={savingPermissions}
                onAddManager={addManager}
                onAddViewer={addViewer}
                onAddDashboard={addDashboard}
                onRemoveManager={(id) =>
                  void savePermissions(
                    managerIds.filter((item) => item !== id),
                    viewerIds,
                    dashboardIds,
                  )
                }
                onRemoveViewer={(id) =>
                  void savePermissions(
                    managerIds,
                    viewerIds.filter((item) => item !== id),
                    dashboardIds,
                  )
                }
                onRemoveDashboard={(id) =>
                  void savePermissions(managerIds, viewerIds, dashboardIds.filter((item) => item !== id))
                }
              />
            )}

            {session?.canManage && (
              <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
                <h2 className="text-[13px] font-extrabold text-slate-800">การแจ้งเตือนผ่าน Telegram</h2>
                <p className="mt-1 text-[11px] font-medium text-slate-400">
                  เก็บการเข้าสู่ระบบด้วย LINE ไว้เหมือนเดิม แต่ส่งข้อความหลังบ้าน (สรุปประจำวัน/แจ้งเตือนข้อผิดพลาด) ไปยัง Telegram ได้
                </p>
                <label className="mt-3 flex items-center gap-2 text-[12px] font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={telegramEnabled}
                    onChange={(event) => setTelegramEnabled(event.target.checked)}
                    className="size-4"
                  />
                  เปิดใช้งาน Telegram
                </label>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="text-[11px] font-bold text-slate-500">Chat ID</span>
                    <input
                      value={telegramChatId}
                      onChange={(event) => setTelegramChatId(event.target.value)}
                      placeholder="-1001234567890"
                      className="mt-1 h-9 w-full rounded-xl border border-slate-200 px-3 text-[12px]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-bold text-slate-500">
                      Bot token {telegramHasToken ? '(มีอยู่แล้ว)' : ''}
                    </span>
                    <input
                      type="password"
                      value={telegramBotToken}
                      onChange={(event) => setTelegramBotToken(event.target.value)}
                      placeholder={telegramHasToken ? 'เว้นว่างเพื่อเก็บค่าเดิม' : '123456:ABC...'}
                      className="mt-1 h-9 w-full rounded-xl border border-slate-200 px-3 text-[12px]"
                    />
                  </label>
                </div>
                {telegramMessage && (
                  <p className="mt-2 text-[11.5px] font-semibold text-emerald-600">{telegramMessage}</p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={savingTelegram}
                    onClick={() => void saveTelegram()}
                    className="h-9 rounded-xl bg-[#06C755] px-3 text-[11.5px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
                  >
                    {savingTelegram ? 'กำลังบันทึก…' : 'บันทึก'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void testTelegram()}
                    className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-bold text-slate-700 transition hover:bg-slate-50"
                  >
                    ทดสอบส่งข้อความ
                  </button>
                  <button
                    type="button"
                    disabled={connectingWebhook}
                    onClick={() => void connectWebhook()}
                    className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                  >
                    {connectingWebhook ? 'กำลังเชื่อมต่อ…' : 'ทำให้เป็นบอท (Webhook)'}
                  </button>
                </div>
                {webhookMessage && (
                  <p className="mt-2 text-[11.5px] font-semibold text-emerald-600">{webhookMessage}</p>
                )}
              </section>
            )}

            {session?.canManage && (
              <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
                <h2 className="text-[13px] font-extrabold text-slate-800">LINE Messaging API</h2>
                <p className="mt-1 text-[11px] font-medium text-slate-400">
                  ใช้ส่งการแจ้งเตือนผ่าน LINE (สรุปรายวัน, การอนุมัติคำขอ, แจ้งเตือนข้อผิดพลาด)
                </p>
                <label className="mt-3 flex items-center gap-2 text-[12px] font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={lineEnabled}
                    onChange={(event) => setLineEnabled(event.target.checked)}
                    className="size-4"
                  />
                  เปิดใช้งาน LINE API
                </label>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="block sm:col-span-2">
                    <span className="text-[11px] font-bold text-slate-500">
                      Channel access token {lineHasToken ? '(มีอยู่แล้ว)' : ''}
                    </span>
                    <input
                      type="password"
                      value={lineToken}
                      onChange={(event) => setLineToken(event.target.value)}
                      placeholder={lineHasToken ? 'เว้นว่างเพื่อเก็บค่าเดิม' : 'Channel access token'}
                      className="mt-1 h-9 w-full rounded-xl border border-slate-200 px-3 text-[12px]"
                    />
                  </label>
                </div>
                {lineMessage && (
                  <p className="mt-2 text-[11.5px] font-semibold text-emerald-600">{lineMessage}</p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={savingLine}
                    onClick={() => void saveLine()}
                    className="h-9 rounded-xl bg-[#06C755] px-3 text-[11.5px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
                  >
                    {savingLine ? 'กำลังบันทึก…' : 'บันทึก'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void testLine()}
                    className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-bold text-slate-700 transition hover:bg-slate-50"
                  >
                    ทดสอบส่งข้อความ
                  </button>
                </div>
              </section>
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
                      canManage={Boolean(session?.canManage)}
                      canEdit={Boolean(session?.canViewTeam)}
                      canDelete={Boolean(session?.canManage)}
                      onToggleLeave={toggleLeave}
                      onDeleteRecord={deleteRecord}
                      onEditRecord={openEditRecord}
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

            <CorrectionRequestsSection
              requests={corrections.filter(
                (r) => r.day.startsWith(month) || r.status === 'pending',
              )}
              locked={monthLocked}
              onApprove={async (id) => {
                try {
                  await decideCorrectionRequest(token, id, true)
                  setCorrections(await getCorrectionRequests(token))
                  await load()
                } catch (caught) {
                  setError(messageOf(caught))
                }
              }}
              onReject={async (id) => {
                const reason = window.prompt('เหตุผลที่ไม่อนุมัติ')
                if (reason === null) return
                try {
                  await decideCorrectionRequest(token, id, false, reason || undefined)
                  setCorrections(await getCorrectionRequests(token))
                } catch (caught) {
                  setError(messageOf(caught))
                }
              }}
            />

            <AnomalySection report={report} />

            <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[13px] font-extrabold text-slate-800">ความผิดปกติที่บันทึก</h2>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void loadAnomalies()}
                    disabled={loadingAnomalies}
                    className="inline-flex h-9 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
                  >
                    {loadingAnomalies ? 'กำลังโหลด…' : 'โหลดรายการ'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void acknowledgeAllAnomalies()}
                    disabled={busyId === 'all' || anomalyRows.every((row) => row.acknowledged)}
                    className="inline-flex h-9 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
                  >
                    {busyId === 'all' ? 'กำลัง...' : 'รับทั้งหมด'}
                  </button>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <select
                  value={anomalyMemberFilter}
                  onChange={(event) => setAnomalyMemberFilter(event.target.value)}
                  className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-semibold text-slate-600"
                >
                  <option value="">ทุกสมาชิก</option>
                  {report?.members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </select>
                <span className="text-[11px] text-slate-500">วันที่: {date}</span>
              </div>
              {anomalyMessage && (
                <p className="mt-2 text-[11.5px] font-semibold text-rose-600">{anomalyMessage}</p>
              )}
              {anomalyRows.length === 0 ? (
                <p className="mt-2 text-[11px] text-slate-500">ไม่พบความผิดปกติ</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {anomalyRows.map((item) => {
                    const labels: Record<string, string> = {
                      duplicate_punch: 'ลงเวลาซ้ำ',
                      suspicious_travel: 'เดินทางเป็นไปไม่ได้',
                      shared_device: 'ใช้อุปกรณ์ร่วม',
                    }
                    return (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="text-[11.5px] font-bold text-slate-700">
                            {item.memberName} · {labels[item.type] ?? item.type}
                          </p>
                          <p className="text-[10.5px] text-slate-500">
                            {new Date(item.at).toLocaleString('th-TH')}
                            {item.detail ? ` · ${item.detail}` : ''}
                          </p>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => startCorrection(item)}
                            className="inline-flex h-8 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-[11px] font-bold text-slate-600 transition hover:bg-slate-50"
                          >
                            สร้างคำขอแก้เวลา
                          </button>
                          {item.acknowledged ? (
                            <span className="text-[11px] font-bold text-emerald-600">รับทราบแล้ว</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void acknowledgeAnomalyItem(item.id)}
                              disabled={busyId === item.id}
                              className="inline-flex h-8 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-[11px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
                            >
                              {busyId === item.id ? 'กำลัง...' : 'รับทราบ'}
                            </button>
                          )}
                        </div>
                        {correctingAnomalyId === item.id && (
                          <div className="mt-2 w-full space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                            <div className="flex gap-2">
                              <select
                                value={correctKind}
                                onChange={(event) => setCorrectKind(event.target.value as 'in' | 'out')}
                                className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-semibold text-slate-600"
                              >
                                <option value="in">เข้างาน</option>
                                <option value="out">ออกงาน</option>
                              </select>
                              <input
                                type="datetime-local"
                                value={correctAt}
                                onChange={(event) => setCorrectAt(event.target.value)}
                                className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-semibold text-slate-600"
                              />
                            </div>
                            <input
                              value={correctReason}
                              onChange={(event) => setCorrectReason(event.target.value)}
                              placeholder="เหตุผล"
                              className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-semibold text-slate-600"
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => void submitCorrection(item)}
                                disabled={savingCorrection}
                                className="inline-flex h-8 items-center justify-center rounded-xl bg-slate-800 px-3 text-[11px] font-bold text-white disabled:opacity-60"
                              >
                                {savingCorrection ? 'กำลัง...' : 'บันทึก'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setCorrectingAnomalyId(null)}
                                className="inline-flex h-8 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-[11px] font-bold text-slate-600"
                              >
                                ยกเลิก
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[13px] font-extrabold text-slate-800">สำรองข้อมูล (R2)</h2>
                <button
                  type="button"
                  onClick={() => void loadR2Backups()}
                  disabled={loadingR2Backups}
                  className="inline-flex h-9 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
                >
                  {loadingR2Backups ? 'กำลังโหลด…' : 'โหลดรายการ'}
                </button>
              </div>
              {backupMessage && (
                <p className="mt-2 text-[11.5px] font-semibold text-slate-600">{backupMessage}</p>
              )}
              {r2Backups.length === 0 ? (
                <p className="mt-2 text-[11px] text-slate-500">ยังไม่มีไฟล์สำรองใน R2</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {r2Backups.map((item) => (
                    <li
                      key={item.key}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[11.5px] font-bold text-slate-700">{item.key}</p>
                        <p className="text-[10.5px] text-slate-500">
                          {new Date(item.uploaded).toLocaleString('th-TH')} · {item.size} bytes
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void restoreR2(item.key)}
                        disabled={restoringR2Key === item.key}
                        className="inline-flex h-8 items-center justify-center rounded-lg bg-amber-500 px-3 text-[11px] font-bold text-white transition hover:bg-amber-600 disabled:opacity-60"
                      >
                        {restoringR2Key === item.key ? 'กำลังกู้คืน…' : 'กู้คืน'}
                      </button>
                    </li>
                  ))}
                </ul>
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
    <section className="mt-4 rounded-[24px] border border-white bg-white/85 p-3.5 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)] backdrop-blur-xl">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[10.5px] font-bold text-slate-400">เดือนแนวโน้ม</span>
          <input
            type="month"
            value={trendMonth}
            onChange={(event) => setTrendMonth(event.target.value)}
            className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
          />
        </label>
        <button
          type="button"
          onClick={() => void loadTrends()}
          disabled={loadingTrends}
          className="inline-flex h-10 items-center justify-center rounded-xl bg-[#06C755] px-3 text-[12px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
        >
          {loadingTrends ? 'กำลังโหลด…' : 'โหลดแนวโน้ม'}
        </button>
      </div>
      {trendDays.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <div className="flex items-end gap-1" style={{ minWidth: trendDays.length * 28 }}>
            {trendDays.map((day) => {
              const max = Math.max(1, ...trendDays.map((item) => item.checkIns))
              const height = Math.max(4, Math.round((day.checkIns / max) * 80))
              return (
                <div key={day.day} className="flex w-6 flex-col items-center gap-1">
                  <div
                    className="w-4 rounded-t bg-[#06C755]"
                    style={{ height }}
                    title={`${day.day}: เข้า ${day.checkIns}, ออก ${day.checkOuts}`}
                  />
                  <span className="text-[8px] font-semibold text-slate-400">
                    {Number(day.day.slice(8))}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </section>

    {showQr && (
      <QrPanel
        token={token}
        announcements={qrAnnouncements.filter((item) => item.text.trim())}
        onClose={() => setShowQr(false)}
      />
    )}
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
    {editingRecord && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="w-full max-w-md rounded-2xl bg-white p-4 shadow-xl">
          <h3 className="text-[14px] font-extrabold text-slate-800">แก้ไขเวลาลงงาน</h3>
          <div className="mt-3 space-y-3">
            <label className="flex flex-col gap-1">
              <span className="text-[10.5px] font-bold text-slate-400">ประเภท</span>
              <select
                value={editKind}
                onChange={(event) => setEditKind(event.target.value as 'in' | 'out')}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
              >
                <option value="in">เข้า</option>
                <option value="out">ออก</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10.5px] font-bold text-slate-400">เวลา (local)</span>
              <input
                type="datetime-local"
                value={editAt}
                onChange={(event) => setEditAt(event.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10.5px] font-bold text-slate-400">หมายเหตุ</span>
              <input
                type="text"
                value={editNote}
                onChange={(event) => setEditNote(event.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10.5px] font-bold text-slate-400">เหตุผล</span>
              <input
                type="text"
                value={editReason}
                onChange={(event) => setEditReason(event.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
              />
            </label>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={closeEditRecord}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-600"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={() => void saveEditRecord()}
              disabled={savingEdit}
              className="rounded-xl bg-[#06C755] px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-60"
            >
              {savingEdit ? 'กำลังบันทึก…' : 'บันทึก'}
            </button>
          </div>
        </div>
      </div>
    )}
    </div>
  )
}

export default ManagerApp
