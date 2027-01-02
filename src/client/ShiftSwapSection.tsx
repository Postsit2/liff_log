import { useCallback, useEffect, useState } from 'react'
import { decideShiftSwap, getShiftSwaps, type ShiftSwap } from './lib/api'

export function ShiftSwapSection({ token, setError }: { token: string | null; setError: (e: string | null) => void }) {
  const [items, setItems] = useState<ShiftSwap[]>([])
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!token) return
    setLoading(true)
    try {
      setItems(await getShiftSwaps(token, 'pending'))
    } catch (caught) {
      setError(String(caught))
    } finally {
      setLoading(false)
    }
  }, [token, setError])

  useEffect(() => {
    void load()
  }, [load])

  const decide = useCallback(async (item: ShiftSwap, approve: boolean) => {
    if (!token || busyId) return
    setBusyId(item.id)
    try {
      await decideShiftSwap(token, item.id, approve)
      await load()
    } catch (caught) {
      setError(String(caught))
    } finally {
      setBusyId(null)
    }
  }, [token, busyId, load, setError])

  return (
    <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
      <div className="flex items-center justify-between">
        <h2 className="text-[13px] font-extrabold text-slate-800">คำขอสลับกะ</h2>
        <button type="button" onClick={() => void load()} className="text-[11px] font-bold text-slate-500 hover:underline">
          รีเฟรช
        </button>
      </div>
      {loading && <p className="mt-2 text-[11px] text-slate-400">กำลังโหลด…</p>}
      {!loading && items.length === 0 && <p className="mt-2 text-[11px] text-slate-400">ไม่มีคำขอ</p>}
      <ul className="mt-2 space-y-2">
        {items.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <span>
              {item.date} · {item.requesterSub} → {item.targetSub}
              {item.reason ? ` · ${item.reason}` : ''}
            </span>
            <span className="flex gap-1">
              <button
                type="button"
                disabled={busyId === item.id}
                onClick={() => void decide(item, true)}
                className="rounded-lg bg-emerald-500 px-2 py-0.5 text-[10px] font-bold text-white disabled:opacity-60"
              >
                อนุมัติ
              </button>
              <button
                type="button"
                disabled={busyId === item.id}
                onClick={() => void decide(item, false)}
                className="rounded-lg bg-rose-500 px-2 py-0.5 text-[10px] font-bold text-white disabled:opacity-60"
              >
                ปฏิเสธ
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}