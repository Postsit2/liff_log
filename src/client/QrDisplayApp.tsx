import { useEffect, useState } from 'react'
import { AlertCircle, Loader2, QrCode } from 'lucide-react'
import QRCode from 'qrcode'
import { fetchQrForDisplay } from './lib/api'
import { messageOf } from './lib/format'

/**
 * Full-screen QR display for another device (shop tablet or a second phone).
 * Opened from the link the manager copies on /manager: /qr?key=...
 * Needs no LINE login because the link key is the secret.
 */
export function QrDisplayApp() {
  const key = new URLSearchParams(window.location.search).get('key') || ''
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  const [expiresAt, setExpiresAt] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!key) {
      setError('ลิงก์ QR ไม่ถูกต้องหรือถูกยกเลิกแล้ว')
      return
    }
    let cancelled = false
    let timer = 0
    const refresh = async () => {
      try {
        const next = await fetchQrForDisplay(key)
        const url = await QRCode.toDataURL(next.token, { width: 480, margin: 1 })
        if (cancelled) return
        setDataUrl(url)
        setExpiresAt(next.expiresAt)
        setAnnouncement(next.announcement ?? '')
        setError(null)
        timer = window.setTimeout(refresh, 45_000)
      } catch (caught) {
        if (cancelled) return
        setError(messageOf(caught))
        timer = window.setTimeout(refresh, 10_000)
      }
    }
    void refresh()
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      window.clearInterval(tick)
    }
  }, [key])

  const remaining = Math.max(0, Math.ceil((expiresAt - now) / 1000))

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F5FAF7] p-4 text-slate-800">
      <section className="w-full max-w-md rounded-[30px] border border-white bg-white/90 p-6 text-center shadow-[0_30px_70px_-50px_rgba(15,23,42,0.45)]">
        <h1 className="flex items-center justify-center gap-2 text-[18px] font-extrabold text-slate-900">
          <QrCode className="size-5 text-[#06A34A]" />
          QR สำหรับพนักงานลงเวลา
        </h1>
        {error ? (
          <div className="mt-5 rounded-2xl bg-rose-50 px-4 py-3 text-left">
            <p className="flex items-start gap-2 text-[12.5px] font-semibold text-rose-600">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              {error}
            </p>
            <p className="mt-2 text-[11px] text-rose-500">
              ขอลิงก์ใหม่จากผู้จัดการที่หน้า /manager → แสดง QR ลงเวลา
            </p>
          </div>
        ) : (
          <>
            <div className="mx-auto mt-5 flex size-72 max-w-full items-center justify-center rounded-3xl border border-slate-100 bg-white">
              {dataUrl ? (
                <img src={dataUrl} alt="QR ลงเวลา" className="size-64 max-w-full" />
              ) : (
                <Loader2 className="size-7 animate-spin text-slate-300" />
              )}
            </div>
            {announcement && (
              <div className="mt-4 rounded-2xl border border-emerald-100 bg-emerald-50/70 px-4 py-3 text-left">
                <p className="whitespace-pre-line text-[13px] font-bold leading-relaxed text-emerald-900">
                  {announcement}
                </p>
              </div>
            )}
            <p className="mt-3 text-[12.5px] font-semibold text-slate-500">
              ให้พนักงานเปิดหน้าเว็บ → กดปุ่มสแกน QR
            </p>
            <p className="mt-1 text-[12px] font-bold text-slate-700 tabular-nums">
              รหัสเปลี่ยนใน {remaining} วินาที
            </p>
            <p className="mt-3 text-[10.5px] font-medium leading-relaxed text-slate-400">
              หน้านี้เปิดค้างไว้ได้ ระบบจะเปลี่ยนรหัส QR ให้เองทุกนาที
            </p>
          </>
        )}
      </section>
    </div>
  )
}

export default QrDisplayApp
