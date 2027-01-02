import { type FC } from 'react'

export function PermissionsSection({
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