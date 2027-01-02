export function AnomalyThresholdsSection({
  travelSpeedKmh,
  setTravelSpeedKmh,
  sharedDeviceWindowMs,
  setSharedDeviceWindowMs,
  duplicateWindowMs,
  setDuplicateWindowMs,
  saving,
  message,
  error,
  onSave,
}: {
  travelSpeedKmh: string
  setTravelSpeedKmh: (v: string) => void
  sharedDeviceWindowMs: string
  setSharedDeviceWindowMs: (v: string) => void
  duplicateWindowMs: string
  setDuplicateWindowMs: (v: string) => void
  saving: boolean
  message: string | null
  error: string | null
  onSave: () => void
}) {
  return (
    <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
      <h2 className="text-[13px] font-extrabold text-slate-800">เกณฑ์ความผิดปกติ</h2>
      <p className="mt-1 text-[11px] font-medium text-slate-400">
        ตั้งค่าเกณฑ์ตรวจจับความผิดปกติในการลงเวลา
      </p>
      {message && <p className="mt-2 text-[11.5px] font-semibold text-emerald-600">{message}</p>}
      {error && <p className="mt-2 text-[11.5px] font-semibold text-rose-600">{error}</p>}
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <div>
          <span className="text-[11px] font-bold text-slate-500">ความเร็วเดินทาง (กม./ชม.)</span>
          <input
            type="number"
            min={1}
            value={travelSpeedKmh}
            onChange={(e) => setTravelSpeedKmh(e.target.value)}
            className="mt-1 h-9 w-full rounded-xl border border-slate-200 px-3 text-[12px]"
          />
        </div>
        <div>
          <span className="text-[11px] font-bold text-slate-500">อุปกรณ์ร่วม (มิลลิวินาที)</span>
          <input
            type="number"
            min={1}
            value={sharedDeviceWindowMs}
            onChange={(e) => setSharedDeviceWindowMs(e.target.value)}
            className="mt-1 h-9 w-full rounded-xl border border-slate-200 px-3 text-[12px]"
          />
        </div>
        <div>
          <span className="text-[11px] font-bold text-slate-500">ลงเวลาซ้ำ (มิลลิวินาที)</span>
          <input
            type="number"
            min={1}
            value={duplicateWindowMs}
            onChange={(e) => setDuplicateWindowMs(e.target.value)}
            className="mt-1 h-9 w-full rounded-xl border border-slate-200 px-3 text-[12px]"
          />
        </div>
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