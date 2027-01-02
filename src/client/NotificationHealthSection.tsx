export type NotificationHealthEntry = {
  id: string
  channel: string
  ok: boolean
  error: string | null
  at: number
  actor: string
}

export function NotificationHealthSection({
  health,
}: {
  health: {
    telegram: NotificationHealthEntry | null
    line: NotificationHealthEntry | null
    log: NotificationHealthEntry[]
  } | null
}) {
  return (
    <section className="mt-3 rounded-[26px] border border-white bg-white/90 p-4 shadow-[0_20px_50px_-44px_rgba(15,23,42,0.4)]">
      <h2 className="text-[13px] font-extrabold text-slate-800">บันทึกผลทดสอบการส่งข้อความ</h2>
      <p className="mt-1 text-[11px] font-medium text-slate-400">
        ผลการทดสอบล่าสุดสำหรับแต่ละช่องทาง และประวัติการทดสอบ
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {(['telegram', 'line'] as const).map((ch) => {
          const entry = ch === 'telegram' ? health?.telegram : health?.line
          return (
            <div key={ch} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11.5px]">
              <div className="font-bold text-slate-700">{ch === 'telegram' ? 'Telegram' : 'LINE'}</div>
              <div className={entry?.ok ? 'text-emerald-600' : 'text-rose-600'}>
                {entry ? (entry.ok ? 'สำเร็จ' : `ล้มเหลว: ${entry.error ?? '-'}`) : 'ยังไม่เคยทดสอบ'}
              </div>
              {entry && <div className="text-[10px] text-slate-400">{new Date(entry.at).toLocaleString('th-TH')}</div>}
            </div>
          )
        })}
      </div>
      {health?.log?.length ? (
        <ul className="mt-3 max-h-40 space-y-1 overflow-y-auto text-[10.5px] text-slate-600">
          {health.log.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-1">
              <span className="font-bold">{e.channel}</span>
              <span className={e.ok ? 'text-emerald-600' : 'text-rose-600'}>{e.ok ? 'ok' : e.error ?? 'fail'}</span>
              <span className="text-slate-400">{new Date(e.at).toLocaleString('th-TH')}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-[11px] text-slate-400">ยังไม่มีประวัติการทดสอบ</p>
      )}
    </section>
  )
}