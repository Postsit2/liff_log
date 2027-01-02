import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Clock,
  Coffee,
  FileText,
  Loader2,
  LogIn,
  LogOut,
  QrCode,
  Settings,
  Timer,
  Users,
  X,
} from 'lucide-react'
import type {
  AttendanceRecord,
  AttendanceState,
  CorrectionRequest,
  DaySummary,
  PunchKind,
  Session,
} from '../shared/types'
import { connectLiff, scanQrWithLine, type LiffProfile } from './lib/liff'
import { ackAnnouncements, createShiftSwap, deleteMyAccount, exportMyData, getAttendance, getAttendanceHistory, getNewEmployeeCount, getOwnCorrectionRequests, getOwnLeaveRequests, getSession, getTodayColleagues, punch, requestCorrection, requestLeave, type Colleague } from './lib/api'
import { parseQueue, processOfflineQueue, stringifyQueue } from './lib/offlineQueue'
import { APP_VERSION } from '../shared/version'
import {
  clockNow,
  clockTime,
  dayLabel,
  duration,
  inputDateTime,
  longDateFmt,
  messageOf,
  parseInputDateTime,
  todayKey,
} from './lib/format'

type StatProps = {
  label: string
  value: string
  icon: typeof Clock
  tone: 'in' | 'out' | 'total'
}

const SHIFT_LABELS: Record<string, string> = {
  standard: 'มาตรฐาน',
  back: 'หลังร้าน',
  cashier_am: 'แคชเชียร์เช้า',
  cashier_pm: 'แคชเชียร์บ่าย',
  cleaner: 'แม่บ้าน',
  manager: 'ผู้จัดการ',
  owner: 'เจ้าของ/ผู้ดูแล',
}

const STAT_TONES: Record<StatProps['tone'], string> = {
  in: 'bg-emerald-50 text-emerald-600',
  out: 'bg-sky-50 text-sky-600',
  total: 'bg-violet-50 text-violet-600',
}

function Stat({ label, value, icon: Icon, tone }: StatProps) {
  return (
    <div className="rounded-2xl border border-slate-100 bg-white/80 px-3 py-3 text-center">
      <span
        className={`mx-auto flex size-8 items-center justify-center rounded-xl ${STAT_TONES[tone]}`}
      >
        <Icon className="size-4" strokeWidth={2.2} />
      </span>
      <p className="mt-2 text-[11px] font-semibold text-slate-400">{label}</p>
      <p className="mt-0.5 text-[14px] font-extrabold tracking-[-0.01em] text-slate-800 tabular-nums">
        {value}
      </p>
    </div>
  )
}

function cameraErrorMessage(caught: unknown): string {
  const name = caught instanceof Error ? caught.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError')
    return 'ไม่ได้รับอนุญาตให้ใช้กล้อง กรุณาเปิดสิทธิ์กล้องให้ LINE ในการตั้งค่ามือถือ แล้วกด "ลองใหม่"'
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError')
    return 'ไม่พบกล้องบนอุปกรณ์นี้ กรุณาใช้มือถือที่เปิดหน้านี้ในแอป LINE'
  if (name === 'NotReadableError' || name === 'TrackStartError')
    return 'กล้องถูกใช้งานโดยแอปอื่น กรุณาปิดแอปนั้นแล้วกด "ลองใหม่"'
  return 'เปิดกล้องไม่ได้ กรุณากด "ลองใหม่" หรือเปิดหน้านี้ในแอป LINE'
}

function QrScanner({
  announcements,
  onScan,
  onClose,
}: {
  announcements: string[]
  onScan: (text: string) => void
  onClose: () => void
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const stopped = useRef(false)
  const jsQRRef = useRef<any>(null)
  const onScanRef = useRef(onScan)
  const onCloseRef = useRef(onClose)
  onScanRef.current = onScan
  onCloseRef.current = onClose

  useEffect(() => {
    void import('jsqr').then((module) => {
      jsQRRef.current = module.default
    })
    let stream: MediaStream | null = null
    let frame = 0
    let done = false
    stopped.current = false
    setCameraError(null)
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })

    const tick = () => {
      if (done || stopped.current) return
      const video = videoRef.current
      if (video && video.readyState >= 2 && video.videoWidth > 0 && context) {
        const scale = Math.min(1, 640 / video.videoWidth)
        canvas.width = Math.round(video.videoWidth * scale)
        canvas.height = Math.round(video.videoHeight * scale)
        context.drawImage(video, 0, 0, canvas.width, canvas.height)
        const image = context.getImageData(0, 0, canvas.width, canvas.height)
        const jsQR = jsQRRef.current
        const result = jsQR
          ? jsQR(image.data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })
          : null
        if (result?.data) {
          done = true
          onScanRef.current(result.data.trim())
          return
        }
      }
      frame = window.requestAnimationFrame(tick)
    }

    const startCamera = async () => {
      try {
        if (!window.isSecureContext) {
          setCameraError('ต้องเปิดหน้านี้ผ่าน https เท่านั้นจึงจะใช้กล้องได้')
          return
        }
        if (!navigator.mediaDevices?.getUserMedia) {
          setCameraError(
            'เบราว์เซอร์นี้ไม่รองรับการสแกน QR ด้วยกล้อง กรุณาเปิดหน้านี้ในแอป LINE',
          )
          return
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        })
        if (stopped.current) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          await videoRef.current.play().catch(() => {})
        }
        frame = window.requestAnimationFrame(tick)
      } catch (caught) {
        if (!stopped.current) setCameraError(cameraErrorMessage(caught))
      }
    }

    const start = async () => {
      // In the LINE app, use LINE's own QR scanner. It works on iOS and
      // Android even when the web view blocks camera access.
      try {
        const native = await scanQrWithLine()
        if (stopped.current) return
        if (native) {
          done = true
          onScanRef.current(native.trim())
          return
        }
      } catch {
        // User closed the LINE scanner: go back to the page.
        if (!stopped.current) onCloseRef.current()
        return
      }
      await startCamera()
    }
    void start()
    return () => {
      stopped.current = true
      window.cancelAnimationFrame(frame)
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [attempt])

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/80 p-4">
      <div className="relative w-full max-w-sm overflow-hidden rounded-3xl bg-black">
        <video
          ref={videoRef}
          playsInline
          muted
          className="aspect-square w-full object-cover"
        />
        <div className="pointer-events-none absolute inset-8 rounded-2xl border-2 border-white/80 shadow-[0_0_0_999px_rgba(0,0,0,0.35)]" />
        <button
          type="button"
          onClick={onClose}
          aria-label="ปิด"
          className="absolute right-3 top-3 flex size-9 items-center justify-center rounded-full bg-black/60 text-white"
        >
          <X className="size-4" />
        </button>
      </div>
      {cameraError ? (
        <div className="mt-4 w-full max-w-sm rounded-2xl bg-rose-50 px-4 py-3 text-center">
          <p className="flex items-start gap-2 text-left text-[12px] font-semibold text-rose-600">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            {cameraError}
          </p>
          <button
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
            className="mt-3 inline-flex h-9 items-center justify-center rounded-xl bg-[#06C755] px-4 text-[12px] font-extrabold text-white"
          >
            ลองใหม่
          </button>
        </div>
      ) : (
        <>
          {announcements.length > 0 && (
            <div className="mt-4 w-full max-w-sm space-y-2">
              {announcements.map((text, index) => (
                <div key={index} className="rounded-2xl bg-emerald-50/95 px-4 py-3">
                  <p className="max-h-28 overflow-y-auto whitespace-pre-line text-left text-[12.5px] font-bold leading-relaxed text-emerald-900">
                    {text}
                  </p>
                </div>
              ))}
            </div>
          )}
          <p className="mt-4 text-center text-[12.5px] font-bold text-white">
            ส่อง QR จากหน้าจอผู้จัดการให้อยู่ในกรอบ
          </p>
        </>
      )}
      <button
        type="button"
        onClick={onClose}
        className="mt-3 text-[12px] font-bold text-white/80 underline"
      >
        ยกเลิก
      </button>
    </div>
  )
}

function HistoryRow({ entry, today }: { entry: DaySummary; today: string }) {
  const open = Boolean(entry.openSince)
  const past = entry.day < today
  const anomaly = past
    ? open
      ? 'ลืมลงเวลาออก'
      : entry.inAt === null && entry.records.some((record) => record.kind === 'out')
        ? 'ไม่พบเวลาเข้า'
        : null
    : null
  return (
    <li className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-white/80 px-4 py-3">
      <div className="min-w-0">
        <p className="truncate text-[13px] font-bold text-slate-800">
          {dayLabel(entry.day)}
        </p>
        <p className="mt-0.5 text-[11.5px] font-medium text-slate-400 tabular-nums">
          เข้า {clockTime(entry.inAt)} · ออก {open ? 'ยังไม่ออกงาน' : clockTime(entry.outAt)}
        </p>
        {anomaly && (
          <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-600">
            <AlertCircle className="size-3" /> {anomaly}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span
          className={`rounded-full px-2.5 py-1 text-[11.5px] font-bold tabular-nums ${
            anomaly
              ? 'bg-amber-50 text-amber-600'
              : entry.minutes > 0
                ? 'bg-emerald-50 text-emerald-600'
                : 'bg-slate-100 text-slate-400'
          }`}
        >
          {entry.minutes > 0 ? duration(entry.minutes) : open ? 'ยังไม่ออกงาน' : '—'}
        </span>
        {entry.otMinutes > 0 && (
          <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-600 tabular-nums">
            OT {duration(entry.otMinutes)}
          </span>
        )}
      </div>
    </li>
  )
}

export function App() {
  const [token, setToken] = useState<string | null>(null)
  const [profile, setProfile] = useState<LiffProfile | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [state, setState] = useState<AttendanceState | null>(null)
  const [insideGeofence, setInsideGeofence] = useState<boolean | null>(null)
  const autoOutDone = useRef(false)
  const autoOutTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [newEmployeeCount, setNewEmployeeCount] = useState(0)
  const [colleagues, setColleagues] = useState<Colleague[]>([])

  const locationsKey = useMemo(
    () => JSON.stringify(state?.locations ?? []),
    [state?.locations],
  )
  const locationsRef = useRef(state?.locations ?? [])
  useEffect(() => {
    locationsRef.current = state?.locations ?? []
  }, [locationsKey, state?.locations])
  useEffect(() => {
    const locations = locationsRef.current
    if (!locations || locations.length === 0) {
      setInsideGeofence(null)
      return
    }
    if (!navigator.geolocation) {
      setInsideGeofence(null)
      return
    }
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const allowed = locationsRef.current
        if (!allowed || allowed.length === 0) {
          setInsideGeofence(null)
          return
        }
        const { latitude, longitude } = pos.coords
        const ok = allowed.some((loc) => {
          const R = 6371000
          const toRad = Math.PI / 180
          const dLat = (loc.lat - latitude) * toRad
          const dLon = (loc.lon - longitude) * toRad
          const a =
            Math.sin(dLat / 2) ** 2 +
            Math.cos(latitude * toRad) *
              Math.cos(loc.lat * toRad) *
              Math.sin(dLon / 2) ** 2
          const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
          return R * c <= loc.radius
        })
        setInsideGeofence(ok)
      },
      () => setInsideGeofence(null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    )
    return () => navigator.geolocation.clearWatch(watchId)
  }, [locationsKey])

  useEffect(() => {
    if (!session?.canManage) return
    const loadCount = async () => {
      try {
        setNewEmployeeCount(await getNewEmployeeCount(token))
      } catch {
        // ignore
      }
    }
    void loadCount()
    const timer = window.setInterval(loadCount, 30000)
    return () => window.clearInterval(timer)
  }, [session, token])
  const [booting, setBooting] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState<PunchKind | null>(null)
  const [leaveDay, setLeaveDay] = useState('')
  const [leaveReason, setLeaveReason] = useState('')
  const [leaveSending, setLeaveSending] = useState(false)
  const [myLeaveRequests, setMyLeaveRequests] = useState<
    { id: string; day: string; reason: string | null; status: string; created_at: number; decision_note: string | null }[]
  >([])
  const [myCorrections, setMyCorrections] = useState<CorrectionRequest[]>([])
  const [historyMonth, setHistoryMonth] = useState(() => new Date().toISOString().slice(0, 7))
  const [historyItems, setHistoryItems] = useState<AttendanceRecord[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)

  useEffect(() => {
    if (!token) return
    let cancelled = false
    setHistoryLoading(true)
    getAttendanceHistory(token, historyMonth)
      .then((items) => { if (!cancelled) setHistoryItems(items) })
      .catch(() => { if (!cancelled) setHistoryItems([]) })
      .finally(() => { if (!cancelled) setHistoryLoading(false) })
    return () => { cancelled = true }
  }, [token, historyMonth])
  const [corrRecordId, setCorrRecordId] = useState('')
  const [corrKind, setCorrKind] = useState<PunchKind>('out')
  const [corrAt, setCorrAt] = useState(() => inputDateTime(Date.now()))
  const [corrNote, setCorrNote] = useState('')
  const [corrReason, setCorrReason] = useState('')
  const [corrSending, setCorrSending] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  // A ref lock stops double taps from sending two punches at once.
  const busy = useRef(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [autoPrompt, setAutoPrompt] = useState<PunchKind | null>(null)
  const [autoSuccess, setAutoSuccess] = useState(false)
  const [loginBusy, setLoginBusy] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [compactMode, setCompactMode] = useState(
    () => localStorage.getItem('checkin:compactMode') === '1',
  )
  useEffect(() => {
    localStorage.setItem('checkin:compactMode', compactMode ? '1' : '0')
  }, [compactMode])
  const autoAttempted = useRef(false)
  const deviceId = useMemo(() => {
    let id = localStorage.getItem('deviceId')
    if (!id) {
      id = crypto.randomUUID()
      localStorage.setItem('deviceId', id)
    }
    return id
  }, [])

  useEffect(() => {
    if (!autoSuccess) return
    const timer = window.setTimeout(() => setAutoSuccess(false), 3000)
    return () => window.clearTimeout(timer)
  }, [autoSuccess])

  const [queuedCount, setQueuedCount] = useState(0)
  const [pdpaBusy, setPdpaBusy] = useState<'export' | 'delete' | null>(null)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  useEffect(() => {
    if (localStorage.getItem('freebuff-info-accepted') !== '1') setInfoOpen(true)
  }, [])
  const acceptInfo = () => {
    localStorage.setItem('freebuff-info-accepted', '1')
    setInfoOpen(false)
  }
  const [buildStatus, setBuildStatus] = useState<string | null>(null)
  const checkBuild = async () => {
    setBuildStatus('กำลังตรวจสอบ…')
    try {
      const response = await fetch('/api/health', { cache: 'no-store' })
      const data = (await response.json().catch(() => null)) as { version?: string } | null
      if (data?.version && data.version !== APP_VERSION) {
        setBuildStatus('เวอร์ชันไม่ตรง กำลังโหลดใหม่…')
        window.location.reload()
        return
      }
      setBuildStatus('เป็นเวอร์ชันล่าสุดแล้ว')
    } catch {
      setBuildStatus('ตรวจสอบไม่ได้')
    }
  }
  const refreshQueuedCount = useCallback(() => {
    const raw = localStorage.getItem('offlinePunchQueue')
    setQueuedCount(parseQueue(raw).length)
  }, [])

  const refreshColleagues = useCallback(async () => {
    if (!token || !state?.user) return
    try {
      setColleagues(await getTodayColleagues(token))
    } catch {
      // ignore
    }
  }, [token, state?.user])

  const syncOfflineQueue = useCallback(async () => {
    if (!token || !state?.user) return
    const raw = localStorage.getItem('offlinePunchQueue')
    const queue = parseQueue(raw)
    if (queue.length === 0) {
      if (raw) localStorage.removeItem('offlinePunchQueue')
      setQueuedCount(0)
      return
    }
    const now = Date.now()
    const { remaining, synced, dropped } = await processOfflineQueue(
      queue,
      async (item) => {
        const next = await punch(
          token,
          item.kind,
          item.coords,
          undefined,
          item.noCamera,
          item.qrToken,
          item.deviceId,
        )
        setState(next)
        return next
      },
      now,
    )
    if (remaining.length === 0) localStorage.removeItem('offlinePunchQueue')
    else localStorage.setItem('offlinePunchQueue', stringifyQueue(remaining))
    setQueuedCount(remaining.length)
    if (dropped > 0)
      setNotice('รายการออฟไลน์บางรายการไม่สามารถซิงก์ได้ (สถานะเปลี่ยนแล้ว)')
    if (synced > 0) setNotice(`ซิงก์ลงเวลาออฟไลน์สำเร็จ ${synced} รายการ`)
  }, [token, state?.user])

  useEffect(() => {
    void syncOfflineQueue()
    void refreshColleagues()
    refreshQueuedCount()
    const onOnline = () => {
      void syncOfflineQueue()
      void refreshColleagues()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void syncOfflineQueue()
        void refreshColleagues()
      }
    }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [syncOfflineQueue, refreshColleagues, refreshQueuedCount])

  useEffect(() => {
    const audio = new Audio('/success.mp3')
    audio.preload = 'auto'
    audioRef.current = audio
    const unlock = () => {
      const a = audioRef.current
      if (!a) return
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
    // Try to unlock autoplay on load; browsers may block this, so also
    // keep the pointerdown listener as a fallback.
    unlock()
    window.addEventListener('pointerdown', unlock, { once: true })
    return () => window.removeEventListener('pointerdown', unlock)
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    let cancelled = false

    const boot = async () => {
      let idToken: string | null = null
      try {
        const liff = await connectLiff()
        if (liff) {
          idToken = liff.idToken
          if (!cancelled) setProfile(liff.profile)
        } else if (!cancelled) {
          setProfile(null)
        }
      } catch (caught) {
        if (!cancelled) setError(messageOf(caught))
      }
      try {
        const current = await getSession(idToken)
        if (cancelled) return
        setToken(idToken)
        setSession(current)
        if (current.user) {
          setState(await getAttendance(idToken))
          if (!cancelled) setBooting(false)
          void (async () => {
            if (cancelled) return
            try {
              setColleagues(await getTodayColleagues(idToken))
            } catch {
              setColleagues([])
            }
            try {
              setMyLeaveRequests(await getOwnLeaveRequests(idToken))
            } catch {
              // ignore
            }
            try {
              setMyCorrections(await getOwnCorrectionRequests(idToken))
            } catch {
              // ignore
            }
          })()
        } else {
          setProfile(null)
          setState(null)
          setColleagues([])
          setMyLeaveRequests([])
          setMyCorrections([])
        }
      } catch (caught) {
        if (!cancelled) setError(messageOf(caught))
      } finally {
        if (!cancelled) setBooting(false)
      }
    }

    void boot()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 4000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const handlePunch = useCallback(
    async (kind: PunchKind, file?: File, noCamera?: boolean, qrToken?: string) => {
      if (!state?.user || busy.current) return
      busy.current = true
      setPending(kind)
      setError(null)
      let coords: { lat: number; lon: number } | undefined
      try {
        if (kind === 'in' && 'geolocation' in navigator) {
          try {
            const position = await new Promise<GeolocationPosition>((resolve, reject) =>
              navigator.geolocation.getCurrentPosition(resolve, reject, {
                enableHighAccuracy: true,
                timeout: 8000,
              }),
            )
            coords = {
              lat: position.coords.latitude,
              lon: position.coords.longitude,
            }
          } catch {
            // Server decides whether GPS is required.
          }
        }
        const next = await punch(token, kind, coords, file, noCamera, qrToken, deviceId)
        setState(next)
        try {
          setColleagues(await getTodayColleagues(token))
        } catch {
          // ignore
        }
        setNotice(
          kind === 'in'
            ? `ลงเวลาเข้างานแล้ว · ${clockTime(Date.now())}`
            : `ลงเวลาออกงานแล้ว · ขอบคุณสำหรับวันนี้`,
        )
        const audio = audioRef.current
        if (audio) {
          audio.currentTime = 0
          audio.volume = 1
          audio.play().catch(() => {})
        }
        try {
          navigator.vibrate?.(200)
        } catch {
          // ignore
        }

      } catch (caught) {
        const isNetwork = !navigator.onLine || caught instanceof TypeError
        if (isNetwork && !file) {
          const queue = JSON.parse(
            localStorage.getItem('offlinePunchQueue') || '[]',
          ) as {
            kind: PunchKind
            coords?: { lat: number; lon: number }
            noCamera?: boolean
            qrToken?: string
            deviceId?: string
            queuedAt: number
            attempts?: number
          }[]

          queue.push({
            kind,
            noCamera,
            qrToken,
            deviceId,
            coords,
            queuedAt: Date.now(),
            attempts: 0,
          })
          localStorage.setItem('offlinePunchQueue', JSON.stringify(queue))
          refreshQueuedCount()
          setNotice('บันทึกออฟไลน์แล้ว จะซิงก์เมื่อออนไลน์')
        } else {
          setError(messageOf(caught))
        }
      } finally {
        busy.current = false
        setPending(null)
      }
    },
    [state?.user, token],
  )

  const handleLogin = async () => {
    setLoginBusy(true)
    setError(null)
    try {
      const liff = await connectLiff()
      if (liff) {
        window.location.reload()
        return
      }
      setError('ไม่สามารถเข้าสู่ระบบได้ กรุณาลองใหม่')
    } catch (caught) {
      setError(messageOf(caught))
      setLoginBusy(false)
    }
  }

  useEffect(() => {
    if (autoAttempted.current) return
    if (!state?.user) return
    const params = new URLSearchParams(window.location.search)
    if (params.get('auto') !== '1') return
    autoAttempted.current = true

    const today = state.today
    if (!today?.inAt) {
      if (state.qrRequired) {
        setNotice('กรุณากดปุ่มสแกน QR เพื่อลงเวลาเข้างาน')
        return
      }
      void (async () => {
        await handlePunch('in', undefined, true)
        setAutoSuccess(true)
      })()
    } else if (!today.outAt) {
      void (async () => {
        await handlePunch('out', undefined, false)
        setAutoSuccess(true)
      })()
    } else {
      setNotice('ลงเวลาครบแล้วสำหรับวันนี้')
    }
  }, [state])

  const today = state?.today ?? null
  const isWorking = Boolean(today?.openSince)

  // Auto clock-out when leaving the allowed GPS area for a sustained period.
  // A short trip outside does not end the workday; only 30s of continuous
  // outside time triggers the automatic clock-out.
  useEffect(() => {
    if (autoOutTimer.current) {
      clearTimeout(autoOutTimer.current)
      autoOutTimer.current = null
    }
    if (!isWorking || insideGeofence !== false) {
      if (insideGeofence === true) autoOutDone.current = false
      return
    }
    if (autoOutDone.current) return
    autoOutTimer.current = setTimeout(() => {
      if (autoOutDone.current) return
      autoOutDone.current = true
      void handlePunch('out')
    }, 30000)
    return () => {
      if (autoOutTimer.current) {
        clearTimeout(autoOutTimer.current)
        autoOutTimer.current = null
      }
    }
  }, [isWorking, insideGeofence, handlePunch])
  const announcements = state?.announcements ?? []
  const pendingAck =
    announcements.find((item) => item.requireAck && !item.acked) ?? null
  const notices = announcements.filter((item) => !item.requireAck)
  const [ackBusy, setAckBusy] = useState(false)
  const elapsedMinutes =
    today?.openSince ? Math.max(0, (now - today.openSince) / 60_000) : 0
  const todayMinutes = (today?.minutes ?? 0) + elapsedMinutes

  const weekMinutes = useMemo(() => {
    if (!state) return 0
    return state.days
      .slice(0, 7)
      .reduce((sum, entry) => sum + entry.minutes, 0)
  }, [state])
  const weekDays = state ? state.days.slice(0, 7).filter((day) => day.minutes > 0).length : 0
  const currentMonth = todayKey().slice(0, 7)
  const monthDays = state
    ? state.days.filter((d) => d.day.startsWith(currentMonth) && d.minutes > 0).length
    : 0
  const monthMinutes = state
    ? state.days
        .filter((d) => d.day.startsWith(currentMonth))
        .reduce((sum, d) => sum + d.minutes, 0)
    : 0
  const monthOtMinutes = state
    ? state.days
        .filter((d) => d.day.startsWith(currentMonth))
        .reduce((sum, d) => sum + d.otMinutes, 0)
    : 0
  const history = state ? state.days.filter((entry) => entry.day !== today?.day) : []
  const punchCounts = state
    ? state.days.reduce(
        (acc, entry) => {
          for (const record of entry.records) {
            if (record.kind === 'in') acc.in += 1
            else acc.out += 1
          }
          return acc
        },
        { in: 0, out: 0 },
      )
    : { in: 0, out: 0 }
  const todayKeyValue = todayKey()
  const anomalyCount = history.filter(
    (entry) =>
      entry.day < todayKeyValue &&
      (entry.openSince || (entry.inAt === null && entry.records.some((r) => r.kind === 'out'))),
  ).length
  const correctionRecords = useMemo(
    () =>
      state
        ? state.days
            .flatMap((entry) =>
              entry.records.map((record) => ({ ...record, day: entry.day })),
            )
            .sort((a, b) => b.at - a.at)
        : [],
    [state],
  )
  const corrMonthLocked = Boolean(
    state?.lockedMonths?.includes(corrAt.slice(0, 7)),
  )

  const displayName = state?.user.name ?? session?.user?.name ?? 'พนักงาน'
  const avatar = profile?.pictureUrl ?? state?.user.picture ?? null
  const mode = state?.mode ?? session?.mode ?? 'setup'

  const modeBadge =
    mode === 'line' ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#E7F9EF] px-2.5 py-1 text-[10.5px] font-bold text-[#05A34A]">
        <CheckCircle2 className="size-3" /> เชื่อม LINE แล้ว
      </span>
    ) : mode === 'preview' ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[10.5px] font-bold text-amber-600">
        โหมดทดลอง
      </span>
    ) : null

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#F5FAF7] text-slate-800">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="absolute -top-40 left-1/2 size-[600px] -translate-x-1/2 rounded-full bg-[#D9F8E7]/75 blur-3xl" />
        <div className="absolute -bottom-52 -right-32 size-[420px] rounded-full bg-[#E0F2FE]/55 blur-3xl" />
        <div className="absolute -left-36 top-1/3 size-[360px] rounded-full bg-[#EDE9FE]/55 blur-3xl" />
      </div>

      <div className="relative z-10 mx-auto w-full max-w-[540px] px-4 pb-12 pt-6 sm:px-6 sm:pt-8">
        {booting ? (
          <div className="flex min-h-[70vh] flex-col items-center justify-center gap-3 text-slate-400">
            <Loader2 className="size-7 animate-spin text-[#06C755]" />
            <p className="text-[13px] font-semibold">กำลังเชื่อมต่อ LINE…</p>
          </div>
        ) : !state ? (
          <section className="animate-card-in rounded-[30px] border border-white bg-white/90 px-6 py-12 text-center shadow-[0_30px_70px_-50px_rgba(15,23,42,0.45)] backdrop-blur-xl">
            <span className="mx-auto flex size-16 items-center justify-center rounded-[24px] bg-[#E7F9EF] text-[#05A34A]">
              <CalendarDays className="size-7" strokeWidth={1.9} />
            </span>
            <h1 className="mt-5 text-[20px] font-extrabold tracking-[-0.02em] text-slate-900">
              {mode === 'setup' ? 'ยังไม่ได้ตั้งค่า LINE Login' : 'กรุณาเข้าสู่ระบบ'}
            </h1>
            <p className="mx-auto mt-2 max-w-[420px] text-[13px] leading-[1.85] text-slate-500">
              {mode === 'setup'
                ? 'เซิร์ฟเวอร์ยังไม่มีค่า LINE_LOGIN_CHANNEL_ID และหน้าบ้านยังไม่มีค่า VITE_LIFF_ID ตั้งค่าทั้งสองค่าแล้วระบบจะเปิดให้พนักงานลงเวลาผ่าน LINE ได้ทันที'
                : 'หน้านี้ต้องเปิดจากแอป LINE (LINE Official Account ที่ผูก LIFF ไว้) เพื่อยืนยันตัวตนก่อนลงเวลา'}
            </p>
            {error && (
              <p className="mx-auto mt-4 flex max-w-[420px] items-start gap-2 rounded-2xl bg-rose-50 px-4 py-3 text-left text-[12px] font-semibold text-rose-600">
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                {error}
              </p>
            )}
            {mode === 'line' && (
              <>
                <p className="mx-auto mt-3 max-w-[420px] text-[11px] leading-[1.7] text-slate-400">
                  ถ้าล็อกอินแล้วขึ้น 401 ให้ตรวจสอบ:
                  1) LINE Console → LIFF → app → Scope เปิด `profile` และ `openid`
                  2) Endpoint URL ตรงกับโดเมนที่ deploy แล้ว
                  3) LIFF app Status เป็น Published
                  4) Worker secret `LINE_LOGIN_CHANNEL_ID` ตรงกับ Channel ID ของ LIFF channel
                  5) ค่า `VITE_LIFF_ID` ตรงกับ LIFF ID ที่ใช้เปิดหน้า (รูปแบบ ChannelID-ตัวอักษร)
                </p>
                <button
                  type="button"
                  onClick={handleLogin}
                  disabled={loginBusy}
                  className="mt-5 inline-flex items-center justify-center gap-2 rounded-2xl bg-[#06C755] px-5 py-3 text-[14px] font-bold text-white shadow-[0_12px_30px_-18px_rgba(6,199,85,0.7)] transition hover:bg-[#05A34A] disabled:opacity-60"
                >
                  {loginBusy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : null}
                  เข้าสู่ระบบด้วย LINE
                </button>
              </>
            )}
            {import.meta.env.VITE_LIFF_ID && (
              <a
                href={`https://liff.line.me/${import.meta.env.VITE_LIFF_ID}`}
                className="mt-4 inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[#06C755] px-5 text-[12.5px] font-bold text-white transition hover:bg-[#05b34c]"
              >
                เปิดใน LINE
              </a>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-5 text-[12.5px] font-bold text-slate-600 transition hover:bg-slate-50"
            >
              ลองอีกครั้ง
            </button>
          </section>
        ) : (
          <div className="space-y-4">
            {/* Profile */}
            <header className="animate-card-in flex items-center gap-3 rounded-[24px] border border-white bg-white/85 p-3.5 shadow-[0_20px_50px_-40px_rgba(15,23,42,0.4)] backdrop-blur-xl">
              {avatar ? (
                <img
                  src={avatar}
                  alt={displayName}
                  className="size-11 shrink-0 rounded-2xl object-cover ring-1 ring-slate-100"
                />
              ) : (
                <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#E7F9EF] text-[15px] font-extrabold text-[#05A34A]">
                  {displayName.slice(0, 1).toUpperCase()}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-extrabold tracking-[-0.01em] text-slate-900">
                  {displayName}
                </p>
                <div className="mt-1 flex items-center gap-1.5">{modeBadge}</div>
                {state?.user?.id && (
                  <p className="mt-1 truncate text-[9.5px] font-medium text-slate-400 select-all">
                    LINE: {state.user.id}
                  </p>
                )}
                {state?.shift && (
                  <p className="mt-0.5 text-[9.5px] font-semibold text-slate-500">
                    กะ: {SHIFT_LABELS[state.shift] ?? state.shift}
                  </p>
                )}
                {state?.rosterShift && (
                  <p className="mt-0.5 text-[9.5px] font-semibold text-[#06A34A]">
                    โรสเตอร์วันนี้: {SHIFT_LABELS[state.rosterShift] ?? state.rosterShift}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setCompactMode((value) => !value)}
                className="shrink-0 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[10.5px] font-bold text-slate-600 transition hover:bg-slate-50"
                title="แสดง/ซ่อนส่วนเสริม"
              >
                <Settings className="mr-1 inline size-3.5" />
                แสดง/ซ่อน
              </button>
              <p className="shrink-0 text-right text-[10.5px] font-semibold text-slate-400">
                ลงเวลา
                <br />
                เข้า–ออกงาน
              </p>
            </header>

            {/* Clock + punch */}
            <section className="animate-card-in relative overflow-hidden rounded-[30px] border border-white bg-gradient-to-b from-white to-[#F2FBF6] px-5 pb-6 pt-7 text-center shadow-[0_30px_70px_-46px_rgba(15,23,42,0.5)]">
              <p className="text-[12px] font-semibold text-slate-400">
                {longDateFmt.format(new Date(now))}
              </p>
              <p className="mt-2 text-[52px] font-extrabold leading-none tracking-[-0.045em] text-slate-900 tabular-nums">
                {clockNow(now)}
              </p>

              <div className="mt-3 flex justify-center">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-bold ${
                    isWorking
                      ? 'bg-amber-50 text-amber-600'
                      : today?.outAt
                        ? 'bg-emerald-50 text-emerald-600'
                        : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  <span
                    className={`size-1.5 rounded-full ${
                      isWorking ? 'animate-pulse bg-amber-500' : 'bg-current'
                    }`}
                  />
                  {isWorking
                    ? `กำลังทำงาน · ${duration(elapsedMinutes)}`
                    : today?.outAt
                      ? 'ลงเวลาออกงานแล้ว'
                      : 'ยังไม่ลงเวลาเข้างาน'}
                </span>
              </div>

              {!isWorking && notices.length > 0 && (
                <div className="mx-auto mb-4 max-w-[330px] space-y-2">
                  {notices.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-2xl border border-emerald-100 bg-emerald-50/80 px-4 py-3"
                    >
                      <p className="max-h-32 overflow-y-auto whitespace-pre-line text-left text-[12.5px] font-bold leading-relaxed text-emerald-900">
                        {item.text}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {insideGeofence === false && (
                <p className="mx-auto mb-3 max-w-[330px] rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2 text-center text-[12px] font-bold text-amber-700">
                  {isWorking
                    ? 'คุณอยู่นอกพื้นที่อนุญาต — กรุณาลงเวลาออกงาน'
                    : 'คุณอยู่นอกพื้นที่อนุญาต — ลงเวลาเข้างานไม่ได้'}
                </p>
              )}

              <div className="mt-6 flex justify-center">
                {isWorking ? (
                  <button
                    type="button"
                    onClick={() => void handlePunch('out')}
                    disabled={pending !== null}
                    className="group inline-flex h-14 w-full max-w-[330px] items-center justify-center gap-2.5 rounded-[20px] bg-gradient-to-r from-slate-800 to-slate-700 text-[14.5px] font-extrabold text-white shadow-[0_20px_40px_-20px_rgba(15,23,42,0.75)] transition active:scale-[0.985] disabled:opacity-60"
                  >
                    {pending === 'out' ? (
                      <Loader2 className="size-5 animate-spin" />
                    ) : (
                      <LogOut className="size-5" />
                    )}
                    ลงเวลาออกงาน
                  </button>
                ) : (
                  <>
                  <button
                    type="button"
                    onClick={() => {
                      if (pendingAck) return
                      if (state?.qrRequired) {
                        setError(null)
                        setScannerOpen(true)
                        return
                      }
                      void handlePunch('in', undefined, true)
                    }}
                    className="inline-flex h-14 w-full max-w-[330px] items-center justify-center gap-2.5 rounded-[20px] bg-gradient-to-r from-[#08D964] to-[#04A845] text-[14.5px] font-extrabold text-white shadow-[0_22px_44px_-20px_rgba(4,168,69,0.9)] transition active:scale-[0.985] disabled:opacity-60"
                    disabled={pending !== null || insideGeofence === false}
                    title={insideGeofence === false ? 'อยู่นอกพื้นที่อนุญาต' : undefined}
                  >
                    {pending === 'in' ? (
                      <Loader2 className="size-5 animate-spin" />
                    ) : state?.qrRequired ? (
                      <QrCode className="size-5" />
                    ) : (
                      <LogIn className="size-5" />
                    )}
                    {state?.qrRequired ? 'สแกน QR เพื่อลงเวลาเข้างาน' : 'ลงเวลาเข้างาน'}
                  </button>
                  </>
                )}

              </div>

              <div className="mt-5 flex flex-col items-center gap-1.5">
                {avatar ? (
                  <img
                    src={avatar}
                    alt={displayName}
                    className="size-12 rounded-full object-cover ring-2 ring-white shadow-md"
                  />
                ) : (
                  <span className="flex size-12 items-center justify-center rounded-full bg-[#E7F9EF] text-[15px] font-extrabold text-[#05A34A] ring-2 ring-white shadow-md">
                    {displayName.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <p className="text-[12px] font-bold text-slate-600">{displayName}</p>
              </div>

              {colleagues.length > 0 && (
                <div className="mt-5">
                  <p className="mb-2 text-center text-[11px] font-bold text-slate-500">
                    มาทำงานแล้ว {colleagues.length} คน
                  </p>
                  <div className="flex flex-wrap justify-center gap-3">
                    {colleagues.map((colleague, index) => (
                      <div key={`${colleague.name}-${index}`} className="flex flex-col items-center gap-1">
                        {colleague.picture ? (
                          <img
                            src={colleague.picture}
                            alt={colleague.name}
                            className="size-10 rounded-full object-cover ring-2 ring-white shadow-sm"
                          />
                        ) : (
                          <span className="flex size-10 items-center justify-center rounded-full bg-slate-100 text-[12px] font-extrabold text-slate-500 ring-2 ring-white shadow-sm">
                            {colleague.name.slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        <span className="max-w-[56px] truncate text-[9.5px] font-semibold text-slate-500">
                          {colleague.name}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {(session?.canViewTeam || session?.canManage) && (
              <div className="flex gap-2">
                {session?.canViewTeam && (
                  <a
                    href="/manager"
                    className="relative flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white/80 text-[12.5px] font-bold text-slate-600 transition hover:bg-white hover:text-slate-900"
                  >
                    <Users className="size-4" />
                    ดูเวลาทั้งทีม
                    {newEmployeeCount > 0 && (
                      <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-extrabold text-white">
                        {newEmployeeCount}
                      </span>
                    )}
                  </a>
                )}
                {session?.user && (
                  <a
                    href="/summary"
                    className="flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white/80 text-[12.5px] font-bold text-slate-600 transition hover:bg-white hover:text-slate-900"
                  >
                    <FileText className="size-4" />
                    สรุปรายละเอียด
                  </a>
                )}
                {session?.canDashboard && (
                  <a
                    href="/dashboard"
                    className="flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white/80 text-[12.5px] font-bold text-slate-600 transition hover:bg-white hover:text-slate-900"
                  >
                    <CalendarDays className="size-4" />
                    แดชบอร์ด
                  </a>
                )}
              </div>
            )}

            {queuedCount > 0 && (
              <div className="rounded-2xl border border-amber-100 bg-amber-50 px-4 py-2 text-[12px] font-semibold text-amber-700">
                รายการลงเวลาออฟไลน์ที่รอซิงก์: {queuedCount}
              </div>
            )}

            {(notice || error) && (
              <div
                role="status"
                className={`animate-toast-in flex items-start gap-2 rounded-2xl border px-4 py-3 text-[12.5px] font-semibold ${
                  error
                    ? 'border-rose-100 bg-rose-50 text-rose-600'
                    : 'border-emerald-100 bg-emerald-50 text-emerald-700'
                }`}
              >
                {error ? (
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                ) : (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                )}
                {error ?? notice}
              </div>
            )}

            {!compactMode && (
              <>
            {/* Today */}
            <section className="animate-card-in rounded-[26px] border border-white bg-white/85 p-4 shadow-[0_22px_55px_-44px_rgba(15,23,42,0.45)] backdrop-blur-xl">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-[13px] font-extrabold text-slate-800">วันนี้</h2>
                <span className="text-[10.5px] font-semibold text-slate-400">
                  {today?.records.length ?? 0} ครั้งที่ลงเวลา
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Stat
                  label="เข้างาน"
                  value={clockTime(today?.inAt ?? null)}
                  icon={LogIn}
                  tone="in"
                />
                <Stat
                  label="ออกงาน"
                  value={isWorking ? 'ทำงานอยู่' : clockTime(today?.outAt ?? null)}
                  icon={Clock}
                  tone="out"
                />
                <Stat label="รวมวันนี้" value={duration(todayMinutes)} icon={Timer} tone="total" />
              </div>

              <div className="mt-3 flex items-center justify-between rounded-2xl bg-slate-50/80 px-4 py-3">
                <span className="flex items-center gap-2 text-[11.5px] font-bold text-slate-500">
                  <CalendarDays className="size-4 text-slate-400" />
                  สัปดาห์นี้ · {weekDays} วัน
                </span>
                <span className="text-[13px] font-extrabold text-slate-800 tabular-nums">
                  {duration(weekMinutes + elapsedMinutes)}
                </span>
              </div>
            </section>

            {/* Monthly summary */}
            <section className="animate-card-in rounded-[26px] border border-white bg-white/85 p-4 shadow-[0_22px_55px_-44px_rgba(15,23,42,0.45)] backdrop-blur-xl">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-[13px] font-extrabold text-slate-800">สรุปรายเดือน</h2>
                <span className="text-[10.5px] font-semibold text-slate-400">{currentMonth}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-2xl bg-slate-50/80 px-3 py-2.5">
                  <p className="text-[10.5px] font-semibold text-slate-400">วันทำงาน</p>
                  <p className="mt-0.5 text-[14px] font-extrabold text-slate-800 tabular-nums">
                    {monthDays} วัน
                  </p>
                </div>
                <div className="rounded-2xl bg-slate-50/80 px-3 py-2.5">
                  <p className="text-[10.5px] font-semibold text-slate-400">รวมชั่วโมง</p>
                  <p className="mt-0.5 text-[14px] font-extrabold text-slate-800 tabular-nums">
                    {duration(monthMinutes)}
                  </p>
                </div>
                <div className="rounded-2xl bg-violet-50/80 px-3 py-2.5">
                  <p className="text-[10.5px] font-semibold text-violet-400">OT</p>
                  <p className="mt-0.5 text-[14px] font-extrabold text-violet-700 tabular-nums">
                    {duration(monthOtMinutes)}
                  </p>
                </div>
              </div>
            </section>

            {/* Leave request */}
            <section className="animate-card-in rounded-[26px] border border-white bg-white/85 p-4 shadow-[0_22px_55px_-44px_rgba(15,23,42,0.45)] backdrop-blur-xl">
              <h2 className="text-[13px] font-extrabold text-slate-800">ขอลา</h2>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <input
                  type="date"
                  value={leaveDay}
                  onChange={(event) => setLeaveDay(event.target.value)}
                  className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                />
                <input
                  type="text"
                  value={leaveReason}
                  onChange={(event) => setLeaveReason(event.target.value)}
                  placeholder="เหตุผล (ไม่บังคับ)"
                  className="h-9 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                />
                <button
                  type="button"
                  disabled={leaveSending || !leaveDay}
                  onClick={async () => {
                    setLeaveSending(true)
                    try {
                      await requestLeave(token, leaveDay, leaveReason || undefined)
                      setNotice('ส่งคำขอลาแล้ว')
                      setLeaveDay('')
                      setLeaveReason('')
                      try {
                        setMyLeaveRequests(await getOwnLeaveRequests(token))
                      } catch {
                        // ignore
                      }
                    } catch (caught) {
                      setError(messageOf(caught))
                    } finally {
                      setLeaveSending(false)
                    }
                  }}
                  className="h-9 rounded-xl bg-[#06C755] px-3 text-[11px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
                >
                  {leaveSending ? 'กำลังส่ง…' : 'ส่งคำขอลา'}
                </button>
              </div>
              {myLeaveRequests.filter((r) => r.day.startsWith(todayKey().slice(0, 7))).length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {myLeaveRequests
                    .filter((r) => r.day.startsWith(todayKey().slice(0, 7)))
                    .map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50/80 px-3 py-2 text-[11.5px] text-slate-600">
                      <span>
                        {r.day} {r.reason ? `· ${r.reason}` : ''}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          r.status === 'approved'
                            ? 'bg-emerald-50 text-emerald-600'
                            : r.status === 'rejected'
                              ? 'bg-rose-50 text-rose-600'
                              : 'bg-amber-50 text-amber-600'
                        }`}
                      >
                        {r.status === 'approved'
                          ? 'อนุมัติแล้ว'
                          : r.status === 'rejected'
                            ? 'ไม่อนุมัติ'
                            : 'รออนุมัติ'}
                      </span>
                      {r.status === 'rejected' && r.decision_note && (
                        <span className="block text-[10px] text-rose-500">
                          เหตุผล: {r.decision_note}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Correction request */}
            <section className="animate-card-in rounded-[26px] border border-white bg-white/85 p-4 shadow-[0_22px_55px_-44px_rgba(15,23,42,0.45)] backdrop-blur-xl">
              <h2 className="text-[13px] font-extrabold text-slate-800">แจ้งแก้เวลาลงเวลา</h2>
              <p className="mt-1 text-[11px] font-medium text-slate-400">
                เลือกรายการเดิมเพื่อขอแก้ หรือเพิ่มเวลาใหม่หากลืมลงเวลา หัวหน้าจะเป็นผู้อนุมัติ
              </p>
              <div className="mt-3 space-y-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[10.5px] font-bold text-slate-400">รายการลงเวลา</span>
                  <select
                    value={corrRecordId}
                    onChange={(event) => {
                      const id = event.target.value
                      setCorrRecordId(id)
                      const record = correctionRecords.find((item) => item.id === id)
                      if (record) {
                        setCorrKind(record.kind)
                        setCorrAt(inputDateTime(record.at))
                        setCorrNote(record.note ?? '')
                      }
                    }}
                    className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                  >
                    <option value="">เพิ่มเวลาใหม่ (ลืมลงเวลา)</option>
                    {correctionRecords.map((record) => (
                      <option key={record.id} value={record.id}>
                        {dayLabel(record.day)} · {record.kind === 'in' ? 'เข้า' : 'ออก'} {clockTime(record.at)}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[10.5px] font-bold text-slate-400">ประเภท</span>
                    <select
                      value={corrKind}
                      onChange={(event) => setCorrKind(event.target.value as PunchKind)}
                      className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                    >
                      <option value="in">เข้า</option>
                      <option value="out">ออก</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10.5px] font-bold text-slate-400">เวลาที่ถูกต้อง (เวลาไทย)</span>
                    <input
                      type="datetime-local"
                      value={corrAt}
                      onChange={(event) => setCorrAt(event.target.value)}
                      className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={corrNote}
                    onChange={(event) => setCorrNote(event.target.value)}
                    placeholder="หมายเหตุ (ไม่บังคับ)"
                    className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                  />
                  <input
                    type="text"
                    value={corrReason}
                    onChange={(event) => setCorrReason(event.target.value)}
                    placeholder="เหตุผล (จำเป็น)"
                    className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 outline-none focus:border-[#06C755]"
                  />
                </div>
                {corrMonthLocked && (
                  <p className="rounded-xl bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-700">
                    เดือนนี้ถูกล็อกแล้ว ไม่สามารถส่งคำขอแก้เวลาได้
                  </p>
                )}
                <button
                  type="button"
                  disabled={corrSending || !corrAt || !corrReason.trim() || corrMonthLocked}
                  onClick={async () => {
                    const at = parseInputDateTime(corrAt)
                    if (!Number.isFinite(at)) {
                      setError('เวลาไม่ถูกต้อง')
                      return
                    }
                    setCorrSending(true)
                    setError(null)
                    try {
                      await requestCorrection(token, {
                        recordId: corrRecordId || null,
                        kind: corrKind,
                        at,
                        note: corrNote.trim() || null,
                        reason: corrReason.trim(),
                      })
                      setNotice('ส่งคำขอแก้เวลาแล้ว รอหัวหน้าอนุมัติ')
                      setCorrRecordId('')
                      setCorrKind('out')
                      setCorrAt(inputDateTime(Date.now()))
                      setCorrNote('')
                      setCorrReason('')
                      try {
                        setMyCorrections(await getOwnCorrectionRequests(token))
                      } catch {
                        // ignore
                      }
                    } catch (caught) {
                      setError(messageOf(caught))
                    } finally {
                      setCorrSending(false)
                    }
                  }}
                  className="h-9 w-full rounded-xl bg-[#06C755] px-3 text-[11.5px] font-bold text-white transition hover:bg-[#05b34c] disabled:opacity-60"
                >
                  {corrSending ? 'กำลังส่ง…' : 'ส่งคำขอแก้เวลา'}
                </button>
              </div>
              {myCorrections.length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {myCorrections.slice(0, 10).map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-slate-50/80 px-3 py-2 text-[11px] text-slate-600"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-slate-700">
                          {dayLabel(item.day)} · {item.kind === 'in' ? 'เข้า' : 'ออก'} {clockTime(item.at)}
                        </span>
                        <span className="block truncate text-[10px] text-slate-400">{item.reason}</span>
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          item.status === 'approved'
                            ? 'bg-emerald-50 text-emerald-600'
                            : item.status === 'rejected'
                              ? 'bg-rose-50 text-rose-600'
                              : 'bg-amber-50 text-amber-600'
                        }`}
                      >
                        {item.status === 'approved'
                          ? 'อนุมัติแล้ว'
                          : item.status === 'rejected'
                            ? 'ไม่อนุมัติ'
                            : 'รออนุมัติ'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* History */}
            <section className="animate-card-in rounded-[26px] border border-white bg-white/85 p-4 shadow-[0_22px_55px_-44px_rgba(15,23,42,0.45)] backdrop-blur-xl">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-[13px] font-extrabold text-slate-800">ประวัติการลงเวลา</h2>
                <span className="text-[10.5px] font-semibold text-slate-400">
                  {anomalyCount > 0
                    ? `ต้องตรวจสอบ ${anomalyCount} วัน`
                    : `เข้างาน ${punchCounts.in} · ออกงาน ${punchCounts.out}`}
                </span>
              </div>
              {history.length > 0 ? (
                <ul className="space-y-2">
                  {history.slice(0, 30).map((entry) => (
                    <HistoryRow key={entry.day} entry={entry} today={todayKeyValue} />
                  ))}
                </ul>
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-200 px-4 py-8 text-center">
                  <Coffee className="mx-auto size-6 text-slate-300" />
                  <p className="mt-2 text-[12px] font-semibold text-slate-400">
                    ยังไม่มีประวัติก่อนหน้านี้
                  </p>
                </div>
              )}
            </section>

            {/* Self-service monthly history */}
            <section className="animate-card-in rounded-[26px] border border-white bg-white/85 p-4 shadow-[0_22px_55px_-44px_rgba(15,23,42,0.45)] backdrop-blur-xl">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-[13px] font-extrabold text-slate-800">ประวัติรายเดือน</h2>
                <input
                  type="month"
                  value={historyMonth}
                  onChange={(e) => setHistoryMonth(e.target.value)}
                  className="h-8 rounded-xl border border-slate-200 bg-white px-2 text-[11.5px] font-semibold"
                />
              </div>
              {historyLoading ? (
                <p className="text-[11.5px] text-slate-400">กำลังโหลด…</p>
              ) : historyItems.length > 0 ? (
                <ul className="space-y-1.5">
                  {historyItems.map((it) => (
                    <li key={it.id} className="flex items-center justify-between rounded-xl bg-slate-50/80 px-3 py-2 text-[11.5px]">
                      <span className="font-semibold text-slate-700">{it.day}</span>
                      <span className="text-slate-500">{it.kind === 'in' ? 'เข้า' : 'ออก'} {new Date(it.at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11.5px] text-slate-400">ไม่มีข้อมูลในเดือนนี้</p>
              )}
            </section>
              </>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                disabled={pdpaBusy !== null}
                onClick={async () => {
                  setPdpaBusy('export')
                  setError(null)
                  try {
                    await exportMyData(token)
                    setNotice('ดาวน์โหลดข้อมูลของคุณแล้ว')
                  } catch (caught) {
                    setError(messageOf(caught))
                  } finally {
                    setPdpaBusy(null)
                  }
                }}
                className="flex h-10 flex-1 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white/80 text-[12px] font-bold text-slate-600 transition hover:bg-white hover:text-slate-900 disabled:opacity-60"
              >
                {pdpaBusy === 'export' ? <Loader2 className="size-4 animate-spin" /> : null}
                ดาวน์โหลดข้อมูลของฉัน
              </button>
              <button
                type="button"
                disabled={pdpaBusy !== null}
                onClick={() => setDeleteConfirmOpen(true)}
                className="flex h-10 flex-1 items-center justify-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 text-[12px] font-bold text-rose-600 transition hover:bg-rose-100 disabled:opacity-60"
              >
                {pdpaBusy === 'delete' ? <Loader2 className="size-4 animate-spin" /> : null}
                ลบบัญชีของฉัน
              </button>
            </div>

            <p className="pb-2 text-center text-[10.5px] font-medium leading-relaxed text-slate-400">
              เวลาทั้งหมดคิดตามเขตเวลา Asia/Bangkok · บันทึกในระบบขององค์กร
              <span className="mt-0.5 block text-slate-300">เวอร์ชัน {APP_VERSION}</span>
              <div className="mt-1 flex flex-col items-center gap-1">
                <button
                  type="button"
                  onClick={() => setInfoOpen(true)}
                  className="text-[10px] font-semibold text-slate-400 underline underline-offset-2 hover:text-slate-600"
                >
                  การเก็บข้อมูลและการพัฒนาร่วมกับ Freebuff
                </button>
                <button
                  type="button"
                  onClick={() => void checkBuild()}
                  className="text-[10px] font-semibold text-slate-400 underline underline-offset-2 hover:text-slate-600"
                >
                  เช็คบิวด์
                </button>
              </div>
              {buildStatus && (
                <span className="mt-1 block text-[10px] font-semibold text-slate-400">{buildStatus}</span>
              )}
            </p>
          </div>
        )}
      </div>
    {deleteConfirmOpen && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
        <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-xl">
          <p className="text-center text-[14.5px] font-extrabold text-slate-800">
            ยืนยันการลบบัญชี
          </p>
          <div className="mt-3 rounded-2xl border border-rose-100 bg-rose-50/80 px-4 py-3 text-[12.5px] font-bold leading-relaxed text-rose-800">
            ลบแล้วไม่สามารถกู้คืนได้ทุกกรณี และมีผลต่อเงินเดือน
          </div>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => setDeleteConfirmOpen(false)}
              className="flex h-11 flex-1 items-center justify-center rounded-2xl border border-slate-200 bg-white text-[13px] font-bold text-slate-600"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              disabled={pdpaBusy !== null}
              onClick={async () => {
                setPdpaBusy('delete')
                setError(null)
                try {
                  await deleteMyAccount(token)
                  setDeleteConfirmOpen(false)
                  window.location.reload()
                } catch (caught) {
                  setError(messageOf(caught))
                  setPdpaBusy(null)
                }
              }}
              className="flex h-11 flex-1 items-center justify-center rounded-2xl bg-rose-600 text-[13px] font-extrabold text-white disabled:opacity-60"
            >
              {pdpaBusy === 'delete' ? 'กำลังลบ…' : 'ยืนยันลบ'}
            </button>
          </div>
        </div>
      </div>
    )}

    {scannerOpen && (
      <QrScanner
        announcements={notices.map((item) => item.text)}
        onClose={() => setScannerOpen(false)}
        onScan={(text) => {
          setScannerOpen(false)
          void handlePunch('in', undefined, true, text)
        }}
      />
    )}
    {pendingAck && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
        <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-xl">
          <p className="text-center text-[14.5px] font-extrabold text-slate-800">
            ประกาศก่อนลงเวลา
          </p>
          <div className="mt-3 rounded-2xl border border-emerald-100 bg-emerald-50/80 px-4 py-3">
            <p className="max-h-56 overflow-y-auto whitespace-pre-line text-[13px] font-bold leading-relaxed text-emerald-900">
              {pendingAck.text}
            </p>
          </div>
          <p className="mt-2 text-center text-[11px] font-semibold text-slate-500">
กรุณากดรับทราบประกาศก่อนดำเนินการต่อ
          </p>
          <button
            type="button"
            disabled={ackBusy}
            onClick={async () => {
              setAckBusy(true)
              setError(null)
              try {
                const next = await ackAnnouncements(token, [pendingAck.id])
                setState((previous) =>
                  previous ? { ...previous, announcements: next.announcements } : previous,
                )
              } catch (caught) {
                setError(messageOf(caught))
              } finally {
                setAckBusy(false)
              }
            }}
            className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#06C755] text-[13.5px] font-extrabold text-white disabled:opacity-60"
          >
            {ackBusy && <Loader2 className="size-4 animate-spin" />}
            รับทราบ
          </button>
        </div>
      </div>
    )}
    {autoSuccess && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-xl">
          <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
            <CheckCircle2 className="size-8" />
          </div>
          <p className="mt-3 text-[16px] font-extrabold text-slate-800">ลงเวลาสำเร็จแล้ว</p>
          <p className="mt-1 text-[12px] text-slate-500">คุณลงเวลาเข้า/ออกงานเรียบร้อยแล้ว</p>
          <button
            type="button"
            onClick={() => setAutoSuccess(false)}
            className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-2xl bg-[#06C755] text-[13px] font-extrabold text-white transition hover:bg-[#05b34c]"
          >
            ปิด
          </button>
        </div>
      </div>
    )}
    {autoPrompt && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="w-full max-w-sm rounded-2xl bg-white p-5 text-center shadow-xl">
          <p className="text-[14px] font-extrabold text-slate-800">แตะเพื่อลงเวลาและเปิดเสียง</p>
          <p className="mt-1 text-[12px] text-slate-500">การแตะครั้งนี้จะเปิดเสียงยืนยันบนมือถือ</p>
          <button
            type="button"
            onClick={async () => {
              const audio = audioRef.current
              if (audio) {
                audio.muted = true
                try {
                  await audio.play()
                  audio.pause()
                  audio.currentTime = 0
                  audio.muted = false
                } catch {
                  audio.muted = false
                }
              }
              const kind = autoPrompt
              setAutoPrompt(null)
              await handlePunch(kind, undefined, kind === 'in')
              setAutoSuccess(true)
            }}
            className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-2xl bg-[#06C755] text-[13px] font-extrabold text-white transition hover:bg-[#05b34c]"
          >
            แตะเพื่อลงเวลา
          </button>
        </div>
      </div>
    )}
    {infoOpen && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
        <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-xl">
          <p className="text-center text-[15px] font-extrabold text-slate-800">
            การเก็บข้อมูลและการพัฒนาร่วมกับ Freebuff
          </p>
          <div className="mt-3 space-y-2 rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 text-[12.5px] leading-relaxed text-slate-600">
            <p>แอปนี้พัฒนาร่วมกับ Freebuff เพื่อบันทึกเวลาทำงานของพนักงาน</p>
            <p>เราเก็บข้อมูลที่จำเป็น เช่น บัญชี LINE, เวลาเข้า-ออก, รูปถ่ายลงเวลา (ถ้ามี), สาขา/กะ, การลา และคำขอแก้ไขเวลา</p>
            <p>ข้อมูลใช้เพื่อบันทึกการเข้างาน รายงาน ตรวจสอบ และแจ้งเตือนภายในองค์กร</p>
            <p>เราไม่ขายข้อมูล และเก็บในระบบขององค์กร/Cloudflare ผู้ใช้สามารถดาวน์โหลดหรือลบบัญชีได้จากหน้านี้</p>
            <p>การใช้งานต่อถือว่าคุณยอมรับข้อความนี้</p>
          </div>
          <div className="mt-4 flex gap-2">
            {localStorage.getItem('freebuff-info-accepted') === '1' && (
              <button
                type="button"
                onClick={() => setInfoOpen(false)}
                className="flex h-11 flex-1 items-center justify-center rounded-2xl border border-slate-200 bg-white text-[13px] font-bold text-slate-600"
              >
                ปิด
              </button>
            )}
            <button
              type="button"
              onClick={acceptInfo}
              className="flex h-11 flex-1 items-center justify-center rounded-2xl bg-[#06C755] text-[13px] font-extrabold text-white transition hover:bg-[#05b34c]"
            >
              ยอมรับ
            </button>
          </div>
        </div>
      </div>
    )}
    </div>
  )
}

export default App
