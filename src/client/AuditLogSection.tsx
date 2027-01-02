import { getAuditLog, getGpsSummary } from './lib/api'
import type { AuditEntry } from './lib/api'

type GpsSummary = { id: string; name: string; radius: number; punches: number; avgDistance: number | null }

type Props = {
  token: string | null
  audit: AuditEntry[]
  setAudit: (v: AuditEntry[]) => void
  gpsSummary: GpsSummary[]
  setGpsSummary: (v: GpsSummary[]) => void
  setError: (v: string | null) => void
}

export function AuditLogSection({ token, audit, setAudit, gpsSummary, setGpsSummary, setError }: Props) {
  return (
    <div className="mt-4 space-y-2">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={async () => {
            if (!token) return
            try {
              setAudit(await getAuditLog(token))
            } catch {
              setError('โหลด audit log ไม่สำเร็จ')
            }
          }}
          className="inline-flex h-8 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-[11px] font-bold text-slate-600"
        >
          โหลด Audit Log
        </button>
        <button
          type="button"
          onClick={async () => {
            if (!token) return
            try {
              setGpsSummary(await getGpsSummary(token))
            } catch {
              setError('โหลด GPS summary ไม่สำเร็จ')
            }
          }}
          className="inline-flex h-8 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-[11px] font-bold text-slate-600"
        >
          โหลด GPS Heatmap
        </button>
      </div>
      {audit.length > 0 && (
        <div className="max-h-48 overflow-auto rounded-xl border border-slate-100 bg-slate-50 p-2 text-[11px]">
          {audit.map((a) => (
            <div key={a.id} className="border-b border-slate-200 py-1 last:border-0">
              <span className="font-bold">{a.action}</span> · {a.actor} · {a.detail ?? '-'} · {new Date(a.at).toLocaleString('th-TH')}
            </div>
          ))}
        </div>
      )}
      {gpsSummary.length > 0 && (
        <table className="w-full text-[11px]">
          <thead>
            <tr>
              <th className="text-left">สาขา</th>
              <th>รัศมี</th>
              <th>จำนวน punch</th>
              <th>ระยะเฉลี่ย</th>
            </tr>
          </thead>
          <tbody>
            {gpsSummary.map((g) => (
              <tr key={g.id}>
                <td>{g.name}</td>
                <td className="text-center">{g.radius} ม.</td>
                <td className="text-center">{g.punches}</td>
                <td className="text-center">{g.avgDistance !== null ? `${g.avgDistance} ม.` : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
