export type BranchRow = {
  id: string
  name: string
  lat: number
  lon: number
  radius: number
  kiosk: number
  refresh_seconds: number
}

export function BranchSettingsSection({
  branches,
  setBranches,
  saving,
  message,
  error,
  onSave,
}: {
  branches: BranchRow[]
  setBranches: (next: BranchRow[]) => void
  saving: boolean
  message: string | null
  error: string | null
  onSave: () => void
}) {
  return (
    <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
      <h2 className="text-[13px] font-extrabold text-slate-800">ตั้งค่าสาขา (QR)</h2>
      <p className="mt-1 text-[11px] font-medium text-slate-400">
        โหมดคีออสก์และอัตราการรีเฟรช QR ต่อสาขา
      </p>
      {message && <p className="mt-2 text-[11.5px] font-semibold text-emerald-600">{message}</p>}
      {error && <p className="mt-2 text-[11.5px] font-semibold text-rose-600">{error}</p>}
      <div className="mt-3 space-y-2">
        {branches.length === 0 && <p className="text-[11px] text-slate-400">ยังไม่มีสาขา</p>}
        {branches.map((b, idx) => (
          <div key={b.id} className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3">
            <div className="sm:col-span-1">
              <span className="text-[11px] font-bold text-slate-500">ชื่อสาขา</span>
              <p className="mt-1 h-9 flex items-center text-[12px] font-semibold text-slate-700">{b.name}</p>
            </div>
            <div>
              <span className="text-[11px] font-bold text-slate-500">รัศมี (ม.)</span>
              <input
                type="number"
                min={1}
                value={b.radius}
                onChange={(e) => {
                  const next = [...branches]
                  next[idx] = { ...next[idx], radius: Number(e.target.value) || 0 }
                  setBranches(next)
                }}
                className="mt-1 h-9 w-full rounded-xl border border-slate-200 px-3 text-[12px]"
              />
            </div>
            <div>
              <span className="text-[11px] font-bold text-slate-500">รีเฟรช (วินาที)</span>
              <input
                type="number"
                min={1}
                value={b.refresh_seconds}
                onChange={(e) => {
                  const next = [...branches]
                  next[idx] = { ...next[idx], refresh_seconds: Number(e.target.value) || 2 }
                  setBranches(next)
                }}
                className="mt-1 h-9 w-full rounded-xl border border-slate-200 px-3 text-[12px]"
              />
            </div>
            <div className="flex items-end gap-2">
              <label className="flex items-center gap-2 text-[12px] font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(b.kiosk)}
                  onChange={(e) => {
                    const next = [...branches]
                    next[idx] = { ...next[idx], kiosk: e.target.checked ? 1 : 0 }
                    setBranches(next)
                  }}
                  className="size-4"
                />
                คีออสก์
              </label>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={onSave}
          className="h-9 rounded-xl bg-[#06C755] px-3 text-[11.5px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
        >
          {saving ? 'กำลังบันทึก…' : 'บันทึก'}
        </button>
      </div>
    </section>
  )
}