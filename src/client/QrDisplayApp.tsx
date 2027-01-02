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
  const [branch, setBranch] = useState<{ id?: string; name: string; lat: number; lon: number; radius: number; kiosk?: number; refresh_seconds?: number } | null>(null)
  const [branches, setBranches] = useState<{ id: string; name: string; lat: number; lon: number; radius: number; kiosk?: number; refresh_seconds?: number }[]>([])
  const [selectedBranchId, setSelectedBranchId] = useState<string>('')
  const selectedBranchRef = useRef<string>(branchId || '')
  useEffect(() => {
    selectedBranchRef.current = selectedBranchId
  }, [selectedBranchId])
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'checking' | 'ok' | 'fail'>('idle')
  const [gpsDistance, setGpsDistance] = useState<number | null>(null)
  const [lastRefreshAt, setLastRefreshAt] = useState(0)
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true))
  const lastPunchRef = useRef(0)
  const lastFailureSpeakRef = useRef(0)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const wakeLockRef = useRef<any>(null)
  const [kiosk, setKiosk] = useState(false)
  const [showLineQr, setShowLineQr] = useState(false)
  const [lineQrDataUrl, setLineQrDataUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!showLineQr || lineQrDataUrl) return
    let cancelled = false
    import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL('https://lin.ee/VCi6rr5', { width: 256, margin: 1 }))
      .then((url) => {
        if (!cancelled) setLineQrDataUrl(url)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [showLineQr, lineQrDataUrl])

  const refreshMsRef = useRef(2000)
  useEffect(() => {
    if (!branches.length || !selectedBranchId) return
    const selected = branches.find((item) => item.id === selectedBranchId)
    if (!selected) return
    setBranch(selected)
    const seconds = typeof selected.refresh_seconds === 'number' && selected.refresh_seconds > 0 ? selected.refresh_seconds : 2
    refreshMsRef.current = seconds * 1000
    if (selected.kiosk) setKiosk(true)
  }, [selectedBranchId, branches])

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
        const next = await fetchQrForDisplay(key, selectedBranchRef.current || branchId)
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
        setBranches(next.branches ?? [])
        if (!selectedBranchId) {
          const initial = next.branch?.id ?? (next.branches?.[0]?.id ?? '')
          setSelectedBranchId(initial)
          selectedBranchRef.current = initial
        }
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
        setLastRefreshAt(Date.now())
        // Poll often so the QR rotates right after an employee scans it.
        timer = window.setTimeout(refresh, refreshMsRef.current)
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

  const toggleKiosk = async () => {
    if (kiosk) {
      try {
        await document.exitFullscreen()
      } catch {
        // ignore fullscreen errors
      }
      try {
        await wakeLockRef.current?.release()
      } catch {
        // ignore wake lock errors
      }
      wakeLockRef.current = null
      setKiosk(false)
      return
    }
    let enteredFullscreen = false
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen()
        enteredFullscreen = true
      }
    } catch {
      // Fullscreen may be blocked; fall back to wake lock only.
    }
    if (!enteredFullscreen) {
      try {
        if ('wakeLock' in navigator) {
          wakeLockRef.current = await (navigator as any).wakeLock.request('screen')
        }
      } catch {
        // Wake Lock may be unavailable or blocked.
      }
      setKiosk(true)
    }
  }

  useEffect(() => {
    const handleFullscreenChange = async () => {
      const isFullscreen = Boolean(document.fullscreenElement)
      setKiosk(isFullscreen)
      if (isFullscreen) {
        if (!wakeLockRef.current && 'wakeLock' in navigator) {
          try {
            wakeLockRef.current = await (navigator as any).wakeLock.request('screen')
          } catch {
            // ignore wake lock errors
          }
        }
      } else {
        try {
          await wakeLockRef.current?.release()
        } catch {
          // ignore wake lock errors
        }
        wakeLockRef.current = null
      }
    }
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange)
  }, [])

  useEffect(() => {
    if (!kiosk) return
    const handleVisibility = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        if ('wakeLock' in navigator) {
          wakeLockRef.current = await (navigator as any).wakeLock.request('screen')
        }
      } catch {
        // ignore wake lock errors
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [kiosk])

  useEffect(() => {
    return () => {
      try {
        wakeLockRef.current?.release()
      } catch {
        // ignore wake lock errors
      }
    }
  }, [])

  useEffect(() => {
    const updateOnline = () => setIsOnline(navigator.onLine)
    window.addEventListener('online', updateOnline)
    window.addEventListener('offline', updateOnline)
    return () => {
      window.removeEventListener('online', updateOnline)
      window.removeEventListener('offline', updateOnline)
    }
  }, [])

  const remaining = Math.max(0, Math.ceil((expiresAt - now) / 1000))

  const haversine = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371000
    const toRad = (v: number) => (v * Math.PI) / 180
    const dLat = toRad(lat2 - lat1)
    const dLon = toRad(lon2 - lon1)
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
    return 2 * R * Math.asin(Math.sqrt(a))
  }

  const checkLocation = () => {
    if (!branch) return
    setGpsStatus('checking')
    setGpsDistance(null)
    if (!navigator.geolocation) {
      setGpsStatus('fail')
      return
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const distance = haversine(
          position.coords.latitude,
          position.coords.longitude,
          branch.lat,
          branch.lon,
        )
        setGpsDistance(distance)
        setGpsStatus(distance <= branch.radius ? 'ok' : 'fail')
      },
      () => {
        setGpsStatus('fail')
        setGpsDistance(null)
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    )
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F5FAF7] p-4 text-slate-800">
      <section className="w-full max-w-md rounded-[30px] border border-white bg-white/90 p-6 text-center shadow-[0_30px_70px_-50px_rgba(15,23,42,0.45)]">
        <h1 className="flex items-center justify-center gap-2 text-[18px] font-extrabold text-slate-900">
          <QrCode className="size-5 text-[#06A34A]" />
          QR สำหรับพนักงานลงเวลา
        </h1>
        {branch && (
          <p className="mt-1 text-[13px] font-extrabold text-[#06A34A]">{branch.name}</p>
        )}
        <button
          type="button"
          onClick={toggleKiosk}
          className="mt-2 inline-flex h-8 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-[11px] font-bold text-slate-600 transition hover:bg-slate-50"
        >
          {kiosk ? 'ออกจากโหมดคีออสก์' : 'เปิดโหมดคีออสก์ (เต็มจอ + กันหลับ)'}
        </button>
        <button
          type="button"
          onClick={() => setShowLineQr(true)}
          className="mt-2 ml-2 inline-flex h-8 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-[11px] font-bold text-slate-600 transition hover:bg-slate-50"
        >
          แสดง QR LINE
        </button>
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
                {branches.length > 1 && (
                  <label className="mb-2 block">
                    <span className="text-[11px] font-bold text-slate-500">เลือกสาขา</span>
                    <select
                      value={selectedBranchId}
                      onChange={(event) => {
                        setSelectedBranchId(event.target.value)
                        setGpsStatus('idle')
                        setGpsDistance(null)
                      }}
                      className="mt-1 h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700"
                    >
                      {branches.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <p className="text-[12.5px] font-extrabold text-slate-800">{branch.name}</p>
                <p className="mt-0.5 tabular-nums text-[11px] text-slate-500">
                  {branch.lat.toFixed(5)}, {branch.lon.toFixed(5)} · {branch.radius} ม.
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={checkLocation}
                    disabled={gpsStatus === 'checking'}
                    className="h-9 rounded-xl bg-[#06C755] px-3 text-[11.5px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
                  >
                    {gpsStatus === 'checking' ? 'กำลังตรวจสอบ…' : 'ตรวจสอบตำแหน่ง'}
                  </button>
                  {gpsStatus === 'ok' && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
                      <span className="size-2 rounded-full bg-emerald-500" />
                      ตำแหน่งถูกต้อง
                      {gpsDistance !== null && ` (${Math.round(gpsDistance)} ม.)`}
                    </span>
                  )}
                  {gpsStatus === 'fail' && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-700">
                      <span className="size-2 rounded-full bg-rose-500" />
                      ตำแหน่งไม่ตรง
                      {gpsDistance !== null && ` (${Math.round(gpsDistance)} ม.)`}
                    </span>
                  )}
                </div>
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
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-slate-100 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-500">
              <span className={`inline-flex items-center gap-1 ${isOnline ? 'text-emerald-600' : 'text-rose-600'}`}>
                <span className={`size-2 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                {isOnline ? 'ออนไลน์' : 'ออฟไลน์'}
              </span>
              <span className="text-slate-300">·</span>
              <span>
                อัปเดตล่าสุด: {lastRefreshAt ? new Date(lastRefreshAt).toLocaleTimeString('th-TH') : '-'}
              </span>
            </div>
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
      {showLineQr && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setShowLineQr(false)}
        >
          <div
            className="w-full max-w-xs rounded-3xl bg-white p-5 text-center shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 className="flex items-center justify-center gap-2 text-[15px] font-extrabold text-slate-800">
              <QrCode className="size-5 text-[#06C755]" />
              QR เพิ่มเพื่อน LINE
            </h3>
            <div className="mx-auto mt-4 flex size-56 items-center justify-center rounded-2xl border border-slate-100 bg-white">
              {lineQrDataUrl ? (
                <img src={lineQrDataUrl} alt="QR LINE" className="size-52" />
              ) : (
                <Loader2 className="size-6 animate-spin text-slate-300" />
              )}
            </div>
            <p className="mt-3 break-all text-[10.5px] font-medium text-slate-500 select-all">
              https://lin.ee/VCi6rr5
            </p>
            <button
              type="button"
              onClick={() => setShowLineQr(false)}
              className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-2xl bg-slate-800 text-[13px] font-extrabold text-white"
            >
              ปิด
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default QrDisplayApp
