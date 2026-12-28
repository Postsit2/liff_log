import { useState, type FormEvent } from 'react'
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronDown,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Link2,
  ListChecks,
  LockKeyhole,
  Pencil,
  Plus,
  RotateCcw,
  StickyNote,
  Trash2,
  Video,
  X,
  type LucideIcon,
} from 'lucide-react'
import type { Board, BoardItem, ItemType } from '../../shared/types'
import {
  ACCENTS,
  domainFromUrl,
  formatBytes,
  formatRelativeTime,
  getBoardImages,
  getBoardProgress,
  isHttpUrl,
  makeId,
} from '../lib/helpers'
import type { BoardCardMode } from './BoardCard'

type BoardDrawerProps = {
  board: Board
  mode: BoardCardMode
  onClose: () => void
  onToggleTask: (boardId: string, taskId: string) => void
  onAddItem: (boardId: string, item: BoardItem) => void
  onRemoveItem: (boardId: string, itemId: string) => void
  onEdit: (boardId: string) => void
  onArchive: (boardId: string) => void
  onRestore: (boardId: string) => void
  onDelete: (boardId: string) => void
  onDeleteForever: (boardId: string) => void
}

const TYPE_ICONS: Record<ItemType, LucideIcon> = {
  image: ImageIcon,
  video: Video,
  file: FileText,
  link: Link2,
  task: ListChecks,
  note: StickyNote,
}

const ADD_TYPES: { value: ItemType; label: string }[] = [
  { value: 'task', label: 'งาน (Task)' },
  { value: 'note', label: 'โน้ต (Note)' },
  { value: 'link', label: 'ลิงก์ (Link)' },
  { value: 'image', label: 'รูปภาพจาก URL' },
  { value: 'video', label: 'วิดีโอ (URL)' },
]

const ACTION_BASE =
  'inline-flex h-10 items-center justify-center gap-2 rounded-xl border px-3.5 text-[12px] font-semibold transition-all duration-200'

function AddPlaceholder(type: ItemType) {
  switch (type) {
    case 'task':
      return 'เช่น ส่งงานก่อนวันศุกร์'
    case 'link':
      return 'เช่น บทความที่อยากกลับมาอ่าน'
    case 'image':
      return 'เช่น Moodboard หน้า Home'
    case 'video':
      return 'เช่น วิดีโอสอนที่อยากดูซ้ำ'
    default:
      return 'หัวข้อโน้ตที่อยากจำ'
  }
}

export function BoardDrawer({
  board,
  mode,
  onClose,
  onToggleTask,
  onAddItem,
  onRemoveItem,
  onEdit,
  onArchive,
  onRestore,
  onDelete,
  onDeleteForever,
}: BoardDrawerProps) {
  const accent = ACCENTS[board.accent] ?? ACCENTS.violet
  const cover = getBoardImages(board)[0]
  const { tasks, done, total, percent } = getBoardProgress(board)
  const otherItems = board.items.filter((item) => item.type !== 'task')
  const canEdit = mode !== 'trashed'

  const [showAdd, setShowAdd] = useState(false)
  const [type, setType] = useState<ItemType>('task')
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  const needsUrl = type === 'link' || type === 'image' || type === 'video'

  const resetForm = () => {
    setType('task')
    setTitle('')
    setUrl('')
    setNote('')
    setError('')
  }

  const handleAddSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const cleanTitle = title.trim()
    const cleanUrl = url.trim()
    const cleanNote = note.trim()

    if (!cleanTitle && !(type === 'note' && cleanNote)) {
      setError('กรุณาใส่ชื่อรายการก่อนเพิ่ม')
      return
    }
    if (needsUrl && !isHttpUrl(cleanUrl)) {
      setError('กรุณาใส่ลิงก์ที่ขึ้นต้นด้วย http:// หรือ https://')
      return
    }

    const now = Date.now()
    const firstLine = cleanNote.split('\n')[0] ?? ''
    const item: BoardItem = {
      id: makeId(),
      type,
      title:
        cleanTitle ||
        (firstLine.length > 90 ? `${firstLine.slice(0, 87)}…` : firstLine),
      createdAt: now,
      ...(cleanNote ? { description: cleanNote } : {}),
      ...(needsUrl ? { url: cleanUrl } : {}),
      ...(type === 'image' ? { image: cleanUrl } : {}),
      ...(type === 'task' ? { completed: false } : {}),
    }

    onAddItem(board.id, item)
    resetForm()
    setShowAdd(false)
  }

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className="animate-fade-in fixed inset-0 z-[60] bg-slate-900/35 backdrop-blur-sm"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="board-drawer-title"
        className="animate-drawer-in fixed inset-y-0 right-0 z-[65] flex w-full max-w-full flex-col overflow-hidden border-l border-white/80 bg-white/95 shadow-[-28px_0_80px_-34px_rgba(76,29,149,0.5)] backdrop-blur-2xl sm:max-w-[560px] sm:rounded-l-[32px]"
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 z-20 flex size-10 items-center justify-center rounded-full border border-white/60 bg-white/85 text-slate-600 shadow-sm backdrop-blur-md transition hover:bg-white hover:text-[#6D28D9]"
          aria-label="ปิดรายละเอียดบอร์ด"
        >
          <X className="size-5" />
        </button>

        <div className="sidebar-scroll flex-1 overflow-y-auto overscroll-contain">
          {/* Cover header */}
          <div
            className={`relative flex h-[244px] shrink-0 flex-col justify-end overflow-hidden bg-linear-to-br ${accent.bar} p-6`}
          >
            {cover && (
              <img
                src={cover}
                alt=""
                className="absolute inset-0 size-full object-cover"
              />
            )}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-linear-to-t from-slate-950/85 via-slate-900/40 to-slate-900/5"
            />

            {mode !== 'active' && (
              <span
                className={`absolute left-5 top-5 z-10 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold shadow-sm backdrop-blur-md ${
                  mode === 'archived'
                    ? 'border-amber-200/80 bg-amber-50/95 text-amber-700'
                    : 'border-rose-200/80 bg-rose-50/95 text-rose-600'
                }`}
              >
                {mode === 'archived' ? (
                  <Archive className="size-3.5" />
                ) : (
                  <Trash2 className="size-3.5" />
                )}
                {mode === 'archived' ? 'Archived' : 'In Trash'}
              </span>
            )}

            <div className="relative">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/15 px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.13em] text-white backdrop-blur-md">
                <span className={`size-1.5 rounded-full ${accent.dot}`} />
                {board.category || 'Personal'}
              </span>
              <h2
                id="board-drawer-title"
                className="mt-3 pr-4 text-[27px] font-extrabold leading-tight tracking-[-0.03em] text-white drop-shadow-sm"
              >
                {board.title}
              </h2>
            </div>
          </div>

          <div className="p-5 sm:p-6">
            <p
              className={`text-[13px] leading-[1.8] ${
                board.description ? 'text-slate-500' : 'text-slate-400'
              }`}
            >
              {board.description ||
                'ยังไม่มีคำอธิบายสำหรับบอร์ดนี้ — กดแก้ไขบอร์ดเพื่อเพิ่มคำอธิบายได้เลย'}
            </p>

            {/* Actions */}
            <div className="mt-5 flex flex-wrap gap-2">
              {mode === 'active' && (
                <>
                  <button
                    type="button"
                    onClick={() => onEdit(board.id)}
                    className={`${ACTION_BASE} border-violet-100 bg-white text-slate-600 hover:border-violet-200 hover:bg-violet-50 hover:text-[#6D28D9]`}
                  >
                    <Pencil className="size-3.5" />
                    แก้ไขบอร์ด
                  </button>
                  <button
                    type="button"
                    onClick={() => onArchive(board.id)}
                    className={`${ACTION_BASE} border-violet-100 bg-white text-slate-600 hover:border-amber-200 hover:bg-amber-50 hover:text-amber-700`}
                  >
                    <Archive className="size-3.5" />
                    เก็บเข้าคลัง
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(board.id)}
                    className={`${ACTION_BASE} border-rose-100 bg-white text-rose-500 hover:border-rose-200 hover:bg-rose-50`}
                  >
                    <Trash2 className="size-3.5" />
                    ลบไปที่ Trash
                  </button>
                </>
              )}
              {mode === 'archived' && (
                <>
                  <button
                    type="button"
                    onClick={() => onRestore(board.id)}
                    className={`${ACTION_BASE} border-transparent bg-linear-to-r from-[#7C3AED] to-[#9366F3] text-white shadow-[0_12px_26px_-12px_rgba(124,58,237,0.85)] hover:-translate-y-0.5`}
                  >
                    <ArchiveRestore className="size-3.5" />
                    ย้ายกลับ My Boards
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(board.id)}
                    className={`${ACTION_BASE} border-rose-100 bg-white text-rose-500 hover:border-rose-200 hover:bg-rose-50`}
                  >
                    <Trash2 className="size-3.5" />
                    ลบไปที่ Trash
                  </button>
                </>
              )}
              {mode === 'trashed' && (
                <>
                  <button
                    type="button"
                    onClick={() => onRestore(board.id)}
                    className={`${ACTION_BASE} border-transparent bg-linear-to-r from-[#7C3AED] to-[#9366F3] px-4 text-white shadow-[0_12px_26px_-12px_rgba(124,58,237,0.85)] hover:-translate-y-0.5`}
                  >
                    <RotateCcw className="size-3.5" />
                    กู้คืนบอร์ด
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteForever(board.id)}
                    className={`${ACTION_BASE} border-rose-200 bg-rose-50 px-4 text-rose-600 hover:bg-rose-100`}
                  >
                    <Trash2 className="size-3.5" />
                    ลบถาวร
                  </button>
                </>
              )}
            </div>

            {/* Progress */}
            <div className="mt-5 rounded-2xl border border-violet-100/80 bg-linear-to-br from-[#F8F6FF] to-white p-4">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[12px] font-bold text-slate-700">
                  ความคืบหน้าของ Checklist
                </span>
                <span className="text-[13px] font-extrabold text-[#7C3AED]">
                  {percent}%
                </span>
              </div>
              <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-violet-100">
                <div
                  className={`h-full rounded-full bg-linear-to-r ${accent.bar} transition-[width] duration-500`}
                  style={{ width: `${percent}%` }}
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-medium text-slate-400">
                <span>
                  <span className="font-bold text-slate-600">{done}</span> จาก{' '}
                  {total} งานเสร็จแล้ว
                </span>
                <span aria-hidden="true">·</span>
                <span>{board.items.length} รายการ</span>
                <span aria-hidden="true">·</span>
                <span>อัปเดต {formatRelativeTime(board.updatedAt)}</span>
              </div>
            </div>

            {!canEdit && (
              <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-rose-100 bg-rose-50/60 px-4 py-3 text-[12px] leading-relaxed text-rose-700">
                <LockKeyhole className="mt-0.5 size-4 shrink-0" />
                บอร์ดนี้อยู่ใน Trash จึงยังแก้ไขไม่ได้ — กด “กู้คืนบอร์ด”
                เพื่อกลับไปติ๊ก Checklist หรือเพิ่มรายการอีกครั้ง
              </div>
            )}

            {/* Add item */}
            {canEdit && (
              <div className="mt-6">
                {!showAdd ? (
                  <button
                    type="button"
                    onClick={() => setShowAdd(true)}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-violet-200 bg-[#FAF8FF] text-[13px] font-bold text-[#6D28D9] transition hover:border-violet-300 hover:bg-[#F3EEFF]"
                  >
                    <span className="flex size-6 items-center justify-center rounded-full bg-[#EDE9FE]">
                      <Plus className="size-4" strokeWidth={2.6} />
                    </span>
                    เพิ่มรายการในบอร์ดนี้
                  </button>
                ) : (
                  <form
                    onSubmit={handleAddSubmit}
                    className="animate-card-in rounded-2xl border border-violet-100 bg-[#FAF8FF] p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-[12.5px] font-bold text-slate-700">
                        เพิ่มรายการใหม่
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setShowAdd(false)
                          resetForm()
                        }}
                        className="rounded-lg px-2 py-1 text-[11.5px] font-semibold text-slate-400 transition hover:text-slate-600"
                      >
                        ยกเลิก
                      </button>
                    </div>

                    <div className="mt-3 grid gap-2.5 sm:grid-cols-[150px_1fr]">
                      <div className="relative">
                        <label htmlFor="add-item-type" className="sr-only">
                          ประเภทรายการ
                        </label>
                        <select
                          id="add-item-type"
                          value={type}
                          onChange={(event) => {
                            setType(event.target.value as ItemType)
                            setError('')
                          }}
                          className="h-11 w-full appearance-none rounded-xl border border-violet-100 bg-white pl-3 pr-8 text-[12.5px] font-semibold text-slate-600 outline-none focus:border-[#B79CF8] focus:ring-2 focus:ring-violet-100"
                        >
                          {ADD_TYPES.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                        <ChevronDown
                          className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-slate-400"
                          aria-hidden="true"
                        />
                      </div>
                      <div>
                        <label htmlFor="add-item-title" className="sr-only">
                          ชื่อรายการ
                        </label>
                        <input
                          id="add-item-title"
                          type="text"
                          value={title}
                          maxLength={120}
                          onChange={(event) => {
                            setTitle(event.target.value)
                            if (error) setError('')
                          }}
                          placeholder={AddPlaceholder(type)}
                          className="h-11 w-full rounded-xl border border-violet-100 bg-white px-3 text-[12.5px] font-medium text-slate-700 outline-none transition placeholder:text-slate-400 focus:border-[#B79CF8] focus:ring-2 focus:ring-violet-100"
                        />
                      </div>
                    </div>

                    {needsUrl && (
                      <div className="mt-2.5">
                        <label htmlFor="add-item-url" className="sr-only">
                          ลิงก์
                        </label>
                        <input
                          id="add-item-url"
                          type="url"
                          value={url}
                          onChange={(event) => {
                            setUrl(event.target.value)
                            if (error) setError('')
                          }}
                          placeholder="https://…"
                          className="h-11 w-full rounded-xl border border-violet-100 bg-white px-3 text-[12.5px] font-medium text-slate-700 outline-none transition placeholder:text-slate-400 focus:border-[#B79CF8] focus:ring-2 focus:ring-violet-100"
                        />
                      </div>
                    )}

                    <div className="mt-2.5">
                      <label htmlFor="add-item-note" className="sr-only">
                        รายละเอียดเพิ่มเติม
                      </label>
                      <textarea
                        id="add-item-note"
                        rows={2}
                        value={note}
                        maxLength={400}
                        onChange={(event) => {
                          setNote(event.target.value)
                          if (error) setError('')
                        }}
                        placeholder={
                          type === 'note'
                            ? 'เขียนโน้ตที่อยากเก็บไว้ (ถ้าไม่ใส่ชื่อ จะใช้ข้อความนี้เป็นชื่อโน้ต)'
                            : 'รายละเอียดเพิ่มเติม (ไม่บังคับ)'
                        }
                        className="w-full resize-none rounded-xl border border-violet-100 bg-white px-3 py-2.5 text-[12.5px] leading-relaxed text-slate-700 outline-none transition placeholder:text-slate-400 focus:border-[#B79CF8] focus:ring-2 focus:ring-violet-100"
                      />
                    </div>

                    {error && (
                      <p role="alert" className="mt-2 text-[11.5px] font-semibold text-rose-500">
                        {error}
                      </p>
                    )}

                    <button
                      type="submit"
                      className="mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-linear-to-r from-[#7C3AED] to-[#9366F3] px-4 text-[12.5px] font-bold text-white shadow-[0_12px_24px_-12px_rgba(124,58,237,0.85)] transition hover:-translate-y-0.5"
                    >
                      <Plus className="size-4" strokeWidth={2.6} />
                      เพิ่มลงบอร์ด
                    </button>
                  </form>
                )}
              </div>
            )}

            {board.items.length === 0 ? (
              <div className="mt-6 rounded-2xl border border-dashed border-violet-200 bg-[#FAF8FF] px-5 py-8 text-center">
                <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-white text-[#8B5CF6] shadow-sm">
                  <Plus className="size-5" />
                </span>
                <p className="mt-3 text-[13.5px] font-bold text-slate-700">
                  บอร์ดนี้ยังว่างอยู่
                </p>
                <p className="mx-auto mt-1.5 max-w-[300px] text-[12px] leading-relaxed text-slate-400">
                  {canEdit
                    ? 'กด “เพิ่มรายการในบอร์ดนี้” เพื่อเริ่มเก็บลิงก์ รูปภาพ งาน หรือโน้ตแรก'
                    : 'กู้คืนบอร์ดก่อน เพื่อเพิ่มรายการใหม่ได้อีกครั้ง'}
                </p>
              </div>
            ) : (
              <>
                {/* Checklist */}
                <div className="mt-7 flex items-center justify-between gap-3">
                  <h3 className="flex items-center gap-2 text-[14px] font-extrabold tracking-[-0.015em] text-slate-900">
                    <span className="flex size-7 items-center justify-center rounded-xl bg-[#EDE9FE] text-[#7C3AED]">
                      <ListChecks className="size-4" />
                    </span>
                    Checklist
                  </h3>
                  <span className="rounded-full border border-violet-100 bg-[#FAF8FF] px-2.5 py-1 text-[10.5px] font-bold text-[#6D28D9]">
                    {done}/{total} เสร็จแล้ว
                  </span>
                </div>

                {tasks.length === 0 ? (
                  <p className="mt-3 rounded-2xl border border-dashed border-violet-100 px-4 py-4 text-center text-[12px] text-slate-400">
                    ยังไม่มีงานในบอร์ดนี้
                  </p>
                ) : (
                  <div className="mt-3 space-y-1.5">
                    {tasks.map((task) => {
                      const checked = Boolean(task.completed)
                      return (
                        <div
                          key={task.id}
                          className="group flex items-start gap-3 rounded-2xl border border-violet-100/70 bg-white/75 px-3 py-3 transition hover:border-violet-200 hover:bg-white"
                        >
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            disabled={!canEdit}
                            onClick={() => onToggleTask(board.id, task.id)}
                            aria-label={
                              checked
                                ? `ทำเครื่องหมายว่ายังไม่เสร็จ: ${task.title}`
                                : `ทำเครื่องหมายว่าเสร็จแล้ว: ${task.title}`
                            }
                            className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-lg border transition-all duration-200 disabled:cursor-default ${
                              checked
                                ? 'border-transparent bg-linear-to-br from-[#7C3AED] to-[#9F67F5] text-white shadow-[0_4px_10px_-4px_rgba(124,58,237,0.8)]'
                                : 'border-violet-200 bg-white enabled:hover:border-[#A78BFA]'
                            }`}
                          >
                            {checked && <Check className="size-3.5 stroke-[3.2]" />}
                          </button>
                          <div className="min-w-0 flex-1">
                            <p
                              className={`text-[13px] leading-[1.55] ${
                                checked
                                  ? 'text-slate-400 line-through decoration-slate-300'
                                  : 'font-semibold text-slate-700'
                              }`}
                            >
                              {task.title}
                            </p>
                            {task.description && (
                              <p className="mt-1 text-[11.5px] leading-relaxed text-slate-400">
                                {task.description}
                              </p>
                            )}
                          </div>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => onRemoveItem(board.id, task.id)}
                              className="flex size-8 shrink-0 items-center justify-center rounded-lg text-slate-300 opacity-70 transition hover:bg-rose-50 hover:text-rose-500 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                              aria-label={`ลบงาน ${task.title}`}
                              title="ลบงานนี้"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                {/* Other saved items */}
                {otherItems.length > 0 && (
                  <>
                    <div className="mt-7 flex items-center justify-between gap-3">
                      <h3 className="flex items-center gap-2 text-[14px] font-extrabold tracking-[-0.015em] text-slate-900">
                        <span className="flex size-7 items-center justify-center rounded-xl bg-[#EDE9FE] text-[#7C3AED]">
                          <StickyNote className="size-4" />
                        </span>
                        รายการที่บันทึกไว้
                      </h3>
                      <span className="rounded-full border border-violet-100 bg-[#FAF8FF] px-2.5 py-1 text-[10.5px] font-bold text-[#6D28D9]">
                        {otherItems.length} รายการ
                      </span>
                    </div>

                    <div className="mt-3 space-y-2">
                      {otherItems.map((item) => {
                        const Icon = TYPE_ICONS[item.type]
                        const external = item.url && isHttpUrl(item.url)
                        const meta =
                          item.type === 'file'
                            ? [item.fileName, item.fileSize ? formatBytes(item.fileSize) : null]
                                .filter(Boolean)
                                .join(' · ')
                            : item.type === 'link' || item.type === 'video'
                              ? domainFromUrl(item.url) || 'ลิงก์'
                              : item.type === 'image'
                                ? 'รูปภาพ'
                                : 'โน้ต'

                        const thumb =
                          item.image ? (
                            <img
                              src={item.image}
                              alt=""
                              loading="lazy"
                              className="size-full object-cover"
                            />
                          ) : (
                            <Icon className="size-5" />
                          )

                        return (
                          <div
                            key={item.id}
                            className="group flex items-start gap-3 rounded-2xl border border-violet-100/70 bg-white/75 p-3 transition hover:border-violet-200 hover:bg-white"
                          >
                            {external && item.type !== 'image' ? (
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#EDE9FE] text-[#7C3AED]"
                                aria-label={`เปิดลิงก์ ${item.title}`}
                              >
                                {thumb}
                              </a>
                            ) : (
                              <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#EDE9FE] text-[#7C3AED]">
                                {thumb}
                              </span>
                            )}

                            <div className="min-w-0 flex-1">
                              <p className="text-[13px] font-bold leading-snug text-slate-800">
                                {external && item.type !== 'image' ? (
                                  <a
                                    href={item.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-start gap-1 underline-offset-2 transition hover:text-[#6D28D9] hover:underline"
                                  >
                                    {item.title}
                                    <ExternalLink className="mt-0.5 size-3 shrink-0" />
                                  </a>
                                ) : (
                                  item.title
                                )}
                              </p>
                              <p className="mt-1 truncate text-[10.5px] font-semibold text-slate-400">
                                {meta}
                              </p>
                              {item.description && (
                                <p className="mt-1.5 line-clamp-2 whitespace-pre-line text-[11.5px] leading-[1.65] text-slate-500">
                                  {item.description}
                                </p>
                              )}
                            </div>

                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => onRemoveItem(board.id, item.id)}
                                className="flex size-8 shrink-0 items-center justify-center rounded-lg text-slate-300 opacity-70 transition hover:bg-rose-50 hover:text-rose-500 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                                aria-label={`ลบรายการ ${item.title}`}
                                title="ลบรายการนี้"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
              </>
            )}

            <p className="mt-8 flex items-center justify-center gap-1.5 text-center text-[10.5px] font-medium text-slate-400">
              <LockKeyhole className="size-3" />
              การเปลี่ยนแปลงในบอร์ดนี้ถูกบันทึกในเครื่องคุณอัตโนมัติ
            </p>
          </div>
        </div>
      </aside>
    </>
  )
}
