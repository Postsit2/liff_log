import { useEffect, useState } from 'react'
import { getBranches, saveBranches } from './lib/api'

type Branch = { id?: string; name: string; lat: number; lon: number; radius: number }

export function BranchManager({ token, onError }: { token: string; onError?: (message: string) => void }) {
  const [branches, setBranches] = useState<Branch[]>([])
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('')
  const [lat, setLat] = useState('')
  const [lon, setLon] = useState('')
  const [radius, setRadius] = useState('100')
  const [editingId, setEditingId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getBranches(token)
      .then((items) => {
        if (!cancelled) setBranches(items)
      })
      .catch(() => {
        // ignore
      })
    return () => {
      cancelled = true
    }
  }, [token])

  const resetForm = () => {
    setName('')
    setLat('')
    setLon('')
    setRadius('100')
    setEditingId(null)
  }

  const save = async () => {
    const latNum = Number(lat)
    const lonNum = Number(lon)
    const radiusNum = Number(radius)
    if (!name.trim() || !Number.isFinite(latNum) || !Number.isFinite(lonNum) || !Number.isFinite(radiusNum)) {
      onError?.('ข้อมูลสาขาไม่ถูกต้อง')
      return
    }
    setSaving(true)
    try {
      const next = editingId
        ? branches.map((item) =>
            item.id === editingId ? { ...item, name: name.trim(), lat: latNum, lon: lonNum, radius: radiusNum } : item,
          )
        : [...branches, { name: name.trim(), lat: latNum, lon: lonNum, radius: radiusNum }]
      await saveBranches(token, next)
      setBranches(next)
      resetForm()
    } catch (caught) {
      onError?.(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (branch: Branch) => {
    if (!window.confirm(`ลบสาขา ${branch.name}?`)) return
    setSaving(true)
    try {
      const next = branches.filter((item) => item.id !== branch.id)
      await saveBranches(token, next)
      setBranches(next)
    } catch (caught) {
      onError?.(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setSaving(false)
    }
  }

  const useGps = () => {
    if (!navigator.geolocation) {
      onError?.('อุปกรณ์นี้ไม่รองรับ GPS')
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(String(pos.coords.latitude))
        setLon(String(pos.coords.longitude))
      },
      () => onError?.('ไม่สามารถดึงพิกัดได้'),
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  return (
    <section className="mt-4 rounded-[24px] border border-white bg-white/85 p-3.5 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)] backdrop-blur-xl">
      <h2 className="text-[12.5px] font-extrabold text-slate-700">สาขา</h2>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-5">
        <input
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="ชื่อสาขา"
          className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
        />
        <input
          type="text"
          value={lat}
          onChange={(event) => setLat(event.target.value)}
          placeholder="lat"
          className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
        />
        <input
          type="text"
          value={lon}
          onChange={(event) => setLon(event.target.value)}
          placeholder="lon"
          className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
        />
        <input
          type="number"
          value={radius}
          onChange={(event) => setRadius(event.target.value)}
          placeholder="รัศมี"
          className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
        />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={useGps}
            className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[11px] font-bold text-slate-600 transition hover:bg-slate-100"
          >
            GPS
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void save()}
            className="h-10 flex-1 rounded-xl bg-[#06C755] px-3 text-[11px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
          >
            {saving ? 'กำลังบันทึก…' : editingId ? 'บันทึกแก้ไข' : 'เพิ่มสาขา'}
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
                    setEditingId(branch.id ?? null)
                    setName(branch.name)
                    setLat(String(branch.lat))
                    setLon(String(branch.lon))
                    setRadius(String(branch.radius))
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 transition hover:bg-slate-100"
                >
                  แก้ไข
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void remove(branch)}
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
  )
}
