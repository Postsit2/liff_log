import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Loader2, QrCode } from 'lucide-react'
import type { QrAnnouncement } from '../shared/types'
import { fetchQrForDisplay } from './lib/api'
import { messageOf } from './lib/format'

/**
 * Full-screen QR display for another device (shop tablet or a second phone).
 * Opened from the link the manager copies on /manager: /qr?key=...
 * Needs no LINE login because the link key is the secret.
 */
export function QrDisplayApp() {
  const params = new URLSearchParams(window.location.search)
  const key = params.get('key') || ''
  const branchId = params.get('branch')
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  const [expiresAt, setExpiresAt] = useState(0)
  const [announcements, setAnnouncements] = useState<QrAnnouncement[]>([])
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [branch, setBranch] = useState<{ id?: string; name: string; lat: number; lon: number; radius: number } | null>(null)
  const lastPunchRef = useRef(0)
  const lastFailureSpeakRef = useRef(0)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    if (!key) {
      setError('ลิงก์ QR ไม่ถูกต้องหรือถูกยกเลิกแล้ว')
      return
    }
    const audio = new Audio('/success.mp3')
    audio.preload = 'auto'
    audioRef.current = audio
    const speak = (text: string) => {
      const synth = window.speechSynthesis
      if (!synth) return
      try {
        synth.cancel()
        const utter = new SpeechSynthesisUtterance(text)
        utter.lang = 'th-TH'
        const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith('th'))
        if (voice) utter.voice = voice
        synth.speak(utter)
      } catch {
        // ignore speech errors
      }
    }
    const unlock = () => {
      const a = audioRef.current
      if (a) {
        a.muted = true
        a.play()
          .then(() => {
            a.pause()
            a.currentTime = 0
            a.muted = false
          })
          .catch(() => {
            a.muted = false
          })
      }
      const synth = window.speechSynthesis
      if (synth) {
        try {
          synth.resume()
          const warmup = new SpeechSynthesisUtterance(' ')
          warmup.volume = 0
          synth.speak(warmup)
        } catch {
          // ignore
        }
      }
    }
    window.addEventListener('click', unlock, { once: true })
    window.addEventListener('touchstart', unlock, { once: true })

    let cancelled = false
    let timer = 0
    let shownToken = ''
    const refresh = async () => {
      try {
        const next = await fetchQrForDisplay(key, branchId)
        if (cancelled) return
        if (next.token !== shownToken) {
          const { default: QRCode } = await import('qrcode')
          const url = await QRCode.toDataURL(next.token, { width: 480, margin: 1 })
          if (cancelled) return
          shownToken = next.token
          setDataUrl(url)
        }
        setExpiresAt(next.expiresAt)
        setAnnouncements(next.announcements ?? [])
        setBranch(next.branch ?? null)
        const nextPunch = next.lastPunchAt ?? 0
        if (lastPunchRef.current && nextPunch > lastPunchRef.current) {
          const name = next.branch?.name ?? 'สาขา'
          if (window.speechSynthesis) {
            speak(`${name} สวัสดีค่ะ`)
          } else {
            const a = audioRef.current
            if (a) {
              a.currentTime = 0
              a.volume = 1
              a.play().catch(() => {})
            }
          }
        }
        lastPunchRef.current = nextPunch
        setError(null)
        // Poll often so the QR rotates right after an employee scans it.
        timer = window.setTimeout(refresh, 2_000)
      } catch (caught) {
        if (cancelled) return
        setError(messageOf(caught))
        const nowTs = Date.now()
        if (nowTs - lastFailureSpeakRef.current > 10_000) {
          lastFailureSpeakRef.current = nowTs
          if (window.speechSynthesis) speak('กรุณาลองใหม่อีกครั้ง')
        }
        timer = window.setTimeout(refresh, 5_000)
      }
    }
    void refresh()
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      window.clearInterval(tick)
      window.removeEventListener('click', unlock)
      window.removeEventListener('touchstart', unlock)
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
            {branch && (
              <div className="mt-4 rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 text-left">
                <p className="text-[12.5px] font-extrabold text-slate-800">{branch.name}</p>
                <p className="mt-0.5 tabular-nums text-[11px] text-slate-500">
                  {branch.lat.toFixed(5)}, {branch.lon.toFixed(5)} · {branch.radius} ม.
                </p>
              </div>
            )}
            {announcements.length > 0 && (
              <div className="mt-4 space-y-2 text-left">
                {announcements.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-emerald-100 bg-emerald-50/70 px-4 py-3"
                  >
                    <p className="whitespace-pre-line text-[13px] font-bold leading-relaxed text-emerald-900">
                      {item.text}
                    </p>
                    {item.requireAck && (
                      <p className="mt-1 text-[10.5px] font-bold text-amber-600">
                        * ต้องกดรับทราบในหน้าเว็บก่อนสแกน
                      </p>
                    )}
                  </div>
                ))}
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
