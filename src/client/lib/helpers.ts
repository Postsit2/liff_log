import type {
  AccentKey,
  Board,
  BoardItem,
  ItemType,
} from '../../shared/types'

/* --------------------------------- accents -------------------------------- */

export const ACCENTS: Record<
  AccentKey,
  { label: string; dot: string; soft: string; bar: string; swatch: string }
> = {
  violet: {
    label: 'ม่วงลาเวนเดอร์',
    dot: 'bg-violet-500',
    soft: 'bg-violet-100 text-violet-700',
    bar: 'from-[#7C3AED] to-[#A78BFA]',
    swatch: 'bg-[#7C3AED]',
  },
  indigo: {
    label: 'คราม',
    dot: 'bg-indigo-500',
    soft: 'bg-indigo-100 text-indigo-700',
    bar: 'from-indigo-500 to-sky-400',
    swatch: 'bg-indigo-500',
  },
  rose: {
    label: 'กุหลาบ',
    dot: 'bg-rose-400',
    soft: 'bg-rose-100 text-rose-700',
    bar: 'from-rose-400 to-orange-300',
    swatch: 'bg-rose-400',
  },
  amber: {
    label: 'อำพัน',
    dot: 'bg-amber-400',
    soft: 'bg-amber-100 text-amber-700',
    bar: 'from-amber-400 to-orange-400',
    swatch: 'bg-amber-400',
  },
  sky: {
    label: 'ฟ้า',
    dot: 'bg-sky-400',
    soft: 'bg-sky-100 text-sky-700',
    bar: 'from-sky-400 to-cyan-300',
    swatch: 'bg-sky-400',
  },
  emerald: {
    label: 'มรกต',
    dot: 'bg-emerald-500',
    soft: 'bg-emerald-100 text-emerald-700',
    bar: 'from-emerald-500 to-teal-400',
    swatch: 'bg-emerald-500',
  },
}

/* ------------------------------- type labels ------------------------------ */

export const TYPE_META: Record<
  ItemType,
  { label: string; plural: string }
> = {
  image: { label: 'Image', plural: 'Images' },
  video: { label: 'Video', plural: 'Videos' },
  file: { label: 'File', plural: 'Files' },
  link: { label: 'Link', plural: 'Links' },
  task: { label: 'Task', plural: 'Tasks' },
  note: { label: 'Note', plural: 'Notes' },
}

/* -------------------------------- board math ------------------------------ */

export function getTasks(board: Board): BoardItem[] {
  return board.items.filter((item) => item.type === 'task')
}

export function getBoardProgress(board: Board) {
  const tasks = getTasks(board)
  const done = tasks.filter((task) => task.completed).length
  const total = tasks.length
  const percent = total ? Math.round((done / total) * 100) : 0
  return { tasks, done, total, percent }
}

/** Cover first, then saved images and link previews, without duplicates. */
export function getBoardImages(board: Board): string[] {
  const candidates = [
    board.cover,
    ...board.items.filter((item) => item.type === 'image').map((item) => item.image),
    ...board.items.filter((item) => item.type !== 'image').map((item) => item.image),
  ].filter((value): value is string => Boolean(value))

  return Array.from(new Set(candidates)).slice(0, 3)
}

/* --------------------------------- format --------------------------------- */

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`
  const mb = kb / 1024
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB`
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const diff = Math.max(0, now - timestamp)
  const minute = 60 * 1000
  const hour = 60 * minute
  const day = 24 * hour

  if (diff < minute) return 'เมื่อสักครู่'
  if (diff < hour) return `${Math.floor(diff / minute)} นาทีที่แล้ว`
  if (diff < day) return `${Math.floor(diff / hour)} ชม. ที่แล้ว`
  if (diff < 2 * day) return 'เมื่อวานนี้'
  if (diff < 7 * day) return `${Math.floor(diff / day)} วันที่แล้ว`
  if (diff < 30 * day) return `${Math.floor(diff / (7 * day))} สัปดาห์ที่แล้ว`
  if (diff < 365 * day) return `${Math.floor(diff / (30 * day))} เดือนที่แล้ว`
  return `${Math.floor(diff / (365 * day))} ปีที่แล้ว`
}

export function formatDate(timestamp: number): string {
  return new Intl.DateTimeFormat('th-TH', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(timestamp))
}

/* ---------------------------------- links --------------------------------- */

export function domainFromUrl(url?: string): string {
  if (!url) return ''
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url.replace(/^https?:\/\//, '').split('/')[0] ?? ''
  }
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif|svg)(\?|#|$)/i
const VIDEO_HOST = /(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|loom\.com)/i
const FILE_EXT = /\.(pdf|docx?|xlsx?|pptx?|zip|rar|txt|csv)(\?|#|$)/i

/** Turn pasted or dropped text into the most useful Pinora item type. */
export function itemFromText(raw: string, createdAt = Date.now()): BoardItem | null {
  const value = raw.replace(/\r\n/g, '\n').trim()
  if (!value) return null

  const id = makeId()
  const lines = value.split('\n')
  const firstLine = lines[0]!.trim()

  if (isHttpUrl(firstLine) && lines.length === 1) {
    const url = new URL(firstLine)
    const cleanName = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '')
    if (IMAGE_EXT.test(url.pathname)) {
      return {
        id,
        type: 'image',
        title: cleanName.replace(/[-_]/g, ' ') || domainFromUrl(firstLine),
        url: firstLine,
        image: firstLine,
        description: domainFromUrl(firstLine),
        createdAt,
      }
    }
    return {
      id,
      type: VIDEO_HOST.test(firstLine) ? 'video' : 'link',
      title: cleanName.replace(/[-_]/g, ' ') || domainFromUrl(firstLine),
      url: firstLine,
      description: domainFromUrl(firstLine),
      createdAt,
    }
  }

  // URLs inside a longer note stay as note text, never as an unchecked link.
  const title = firstLine.length > 110 ? `${firstLine.slice(0, 107)}…` : firstLine
  const description = lines.slice(1).join('\n').trim()
  return {
    id,
    type: 'note',
    title,
    description: description || undefined,
    createdAt,
  }
}

export function titleFromFileName(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^.]+$/, '')
  return withoutExt.replace(/[-_]+/g, ' ').trim() || fileName
}

export function makeId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/* ---------------------------------- files --------------------------------- */

const MAX_IMAGE_FILE = 8 * 1024 * 1024 // 8 MB before compression
const MAX_IMAGE_SIDE = 1100

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('อ่านไฟล์ไม่สำเร็จ'))
    reader.readAsDataURL(file)
  })
}

/** Resize an image in the browser so LocalStorage stays small. */
async function compressImage(file: File): Promise<{ dataUrl: string; width: number; height: number }> {
  const source = await readAsDataUrl(file)
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('ไม่สามารถเปิดรูปภาพนี้ได้'))
    img.src = source
  })

  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(image.width, image.height))
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return { dataUrl: source, width, height }

  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  context.drawImage(image, 0, 0, width, height)
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.78), width, height }
}

export type FileSaveResult = {
  item: BoardItem
  error?: string
}

/** Convert a dropped / picked file into a persistable board item. */
export async function itemFromFile(file: File): Promise<FileSaveResult> {
  const createdAt = Date.now()
  const fileName = file.name || 'Untitled'
  const base = {
    id: makeId(),
    fileName,
    fileSize: file.size,
    createdAt,
  }

  if (file.type.startsWith('image/')) {
    if (file.size > MAX_IMAGE_FILE) {
      return {
        item: { ...base, type: 'file', title: titleFromFileName(fileName) },
        error: `${fileName} มีขนาดเกิน 8 MB จึงบันทึกเป็นไฟล์แทน`,
      }
    }
    try {
      const compressed = await compressImage(file)
      return {
        item: {
          ...base,
          type: 'image',
          title: titleFromFileName(fileName),
          image: compressed.dataUrl,
          description: `${compressed.width} × ${compressed.height} px · ${formatBytes(file.size)}`,
        },
      }
    } catch {
      return {
        item: { ...base, type: 'file', title: titleFromFileName(fileName) },
        error: `ไม่สามารถแสดงตัวอย่าง ${fileName} ได้ จึงบันทึกเป็นไฟล์แทน`,
      }
    }
  }

  if (file.type.startsWith('video/')) {
    return {
      item: {
        ...base,
        type: 'video',
        title: titleFromFileName(fileName),
        description: `${formatBytes(file.size)} · ไฟล์วิดีโอ`,
      },
    }
  }

  return {
    item: {
      ...base,
      type: 'file',
      title: titleFromFileName(fileName),
      description: `${formatBytes(file.size)} · ไฟล์แนบ`,
    },
  }
}

/* -------------------------------- constants ------------------------------- */

export const COVER_OPTIONS: { src: string; label: string }[] = [
  { src: '/covers/ui.jpg', label: 'Design workspace' },
  { src: '/covers/lavender.jpg', label: 'Lavender field' },
  { src: '/covers/travel.jpg', label: 'Santorini' },
  { src: '/covers/flowers.jpg', label: 'Flowers' },
  { src: '/covers/cafes.jpg', label: 'Cafe' },
  { src: '/covers/openbook.jpg', label: 'Books' },
]

export function countActiveItems(boards: Board[]) {
  const counts: Record<ItemType | 'all', number> = {
    all: 0,
    image: 0,
    video: 0,
    file: 0,
    link: 0,
    task: 0,
    note: 0,
  }
  for (const board of boards) {
    if (board.archived || board.deletedAt) continue
    for (const item of board.items) {
      counts.all += 1
      counts[item.type] += 1
    }
  }
  return counts
}
