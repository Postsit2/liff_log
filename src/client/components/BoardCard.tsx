import { useEffect, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  Check,
  Ellipsis,
  ExternalLink,
  ImageOff,
  Layers,
  ListChecks,
  Pencil,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import type { Board } from '../../shared/types'
import {
  ACCENTS,
  formatRelativeTime,
  getBoardImages,
  getBoardProgress,
} from '../lib/helpers'

export type BoardCardMode = 'active' | 'archived' | 'trashed'

type BoardCardProps = {
  board: Board
  index: number
  mode: BoardCardMode
  onOpen: (boardId: string) => void
  onToggleTask: (boardId: string, taskId: string) => void
  onEdit: (boardId: string) => void
  onArchive: (boardId: string) => void
  onRestore: (boardId: string) => void
  onDelete: (boardId: string) => void
  onDeleteForever: (boardId: string) => void
}

const COVER_HEIGHTS = [
  'h-[228px] sm:h-[238px]',
  'h-[258px] sm:h-[270px]',
  'h-[210px] sm:h-[220px]',
]

const CHECKLIST_LIMIT = 3

export function BoardCard({
  board,
  index,
  mode,
  onOpen,
  onToggleTask,
  onEdit,
  onArchive,
  onRestore,
  onDelete,
  onDeleteForever,
}: BoardCardProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLElement>(null)
  const accent = ACCENTS[board.accent] ?? ACCENTS.violet
  const images = getBoardImages(board)
  const { tasks, done, total, percent } = getBoardProgress(board)
  const coverHeight = COVER_HEIGHTS[index % COVER_HEIGHTS.length] ?? COVER_HEIGHTS[0]!
  const emptyBoard = board.items.length === 0

  useEffect(() => {
    if (!menuOpen) return
    const handlePointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [menuOpen])

  const runMenuAction = (action: () => void) => {
    setMenuOpen(false)
    action()
  }

  const handleRootClick = (event: React.MouseEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('button, a, input, select, textarea')) {
      return
    }
    onOpen(board.id)
  }

  return (
    <article
      ref={menuRef}
      onClick={handleRootClick}
      className={`animate-card-in group relative mb-5 cursor-pointer break-inside-avoid rounded-[28px] border border-white/90 bg-white/80 p-2.5 pb-0 shadow-[0_20px_50px_-32px_rgba(76,29,149,0.45)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:border-violet-200/90 hover:shadow-[0_30px_60px_-30px_rgba(109,40,217,0.45)] ${
        menuOpen ? 'z-20' : 'z-0'
      }`}
      style={{ animationDelay: `${Math.min(index, 8) * 55}ms` }}
    >
      {/* Cover collage */}
      <button
        type="button"
        onClick={() => onOpen(board.id)}
        className="group/cover relative block w-full overflow-hidden rounded-[22px] bg-white/70 text-left"
        aria-label={`เปิดบอร์ด ${board.title}`}
      >
        <div
          className={`grid h-full w-full gap-1.5 p-1.5 ${coverHeight} ${
            images.length >= 3
              ? 'grid-cols-3 grid-rows-2'
              : images.length === 2
                ? 'grid-cols-2 grid-rows-1'
                : 'grid-cols-1 grid-rows-1'
          }`}
        >
          {images.length === 0 ? (
            <div
              className={`relative flex h-full w-full items-center justify-center overflow-hidden rounded-[18px] bg-linear-to-br ${accent.bar}`}
            >
              <span
                aria-hidden="true"
                className="absolute -right-8 -top-10 size-36 rounded-full bg-white/20 blur-2xl"
              />
              <span
                aria-hidden="true"
                className="absolute -bottom-12 -left-8 size-32 rounded-full border border-white/25 bg-white/10"
              />
              <span className="relative flex size-14 items-center justify-center rounded-[22px] border border-white/40 bg-white/20 text-white shadow-lg backdrop-blur-md">
                <ImageOff className="size-6" />
              </span>
            </div>
          ) : (
            images.map((src, imageIndex) => (
              <div
                key={`${src.slice(0, 60)}-${imageIndex}`}
                className={`overflow-hidden bg-[#EDE9FE] ${
                  images.length >= 3
                    ? imageIndex === 0
                      ? 'col-span-2 row-span-2 rounded-[18px]'
                      : 'rounded-[16px]'
                    : 'rounded-[18px]'
                }`}
              >
                <img
                  src={src}
                  alt=""
                  draggable={false}
                  className="size-full object-cover transition-transform duration-700 ease-out group-hover/cover:scale-[1.04]"
                />
              </div>
            ))
          )}
        </div>

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[22px] bg-linear-to-t from-slate-950/35 via-transparent to-slate-950/5"
        />

        <span className="pointer-events-none absolute left-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full border border-white/70 bg-white/90 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 shadow-sm backdrop-blur-md">
          <Layers className="size-3.5 text-[#7C3AED]" />
          {board.items.length} {board.items.length === 1 ? 'item' : 'items'}
        </span>

        {mode !== 'active' && (
          <span
            className={`pointer-events-none absolute left-3 top-[50px] z-10 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[10.5px] font-bold shadow-sm backdrop-blur-md ${
              mode === 'archived'
                ? 'border-amber-200/80 bg-amber-50/95 text-amber-700'
                : 'border-rose-200/80 bg-rose-50/95 text-rose-600'
            }`}
          >
            {mode === 'archived' ? (
              <Archive className="size-3" />
            ) : (
              <Trash2 className="size-3" />
            )}
            {mode === 'archived' ? 'Archived' : 'In Trash'}
          </span>
        )}
      </button>

      {/* Card menu */}
      <button
        type="button"
        onClick={() => setMenuOpen((value) => !value)}
        className={`absolute right-5 top-5 z-30 flex size-9 items-center justify-center rounded-full border border-white/70 text-slate-600 shadow-sm backdrop-blur-md transition ${
          menuOpen
            ? 'bg-white text-[#6D28D9]'
            : 'bg-white/85 hover:bg-white hover:text-[#6D28D9]'
        }`}
        aria-label={`ตัวเลือกบอร์ด ${board.title}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
      >
        <Ellipsis className="size-[18px]" />
      </button>

      {menuOpen && (
        <div
          role="menu"
          className="animate-fade-in absolute right-5 top-[62px] z-30 w-56 overflow-hidden rounded-2xl border border-violet-100 bg-white/95 p-1.5 shadow-[0_26px_60px_-22px_rgba(76,29,149,0.5)] backdrop-blur-xl"
        >
          {mode === 'active' && (
            <>
              <MenuItem
                icon={Pencil}
                label="แก้ไขบอร์ด"
                onClick={() => runMenuAction(() => onEdit(board.id))}
              />
              <MenuItem
                icon={Archive}
                label="เก็บเข้าคลัง"
                onClick={() => runMenuAction(() => onArchive(board.id))}
              />
              <MenuItem
                icon={Trash2}
                label="ลบไปที่ Trash"
                danger
                onClick={() => runMenuAction(() => onDelete(board.id))}
              />
            </>
          )}
          {mode === 'archived' && (
            <>
              <MenuItem
                icon={ExternalLink}
                label="เปิดดูบอร์ด"
                onClick={() => runMenuAction(() => onOpen(board.id))}
              />
              <MenuItem
                icon={ArchiveRestore}
                label="ย้ายกลับ My Boards"
                onClick={() => runMenuAction(() => onRestore(board.id))}
              />
              <MenuItem
                icon={Trash2}
                label="ลบไปที่ Trash"
                danger
                onClick={() => runMenuAction(() => onDelete(board.id))}
              />
            </>
          )}
          {mode === 'trashed' && (
            <>
              <MenuItem
                icon={RotateCcw}
                label="กู้คืนบอร์ด"
                onClick={() => runMenuAction(() => onRestore(board.id))}
              />
              <MenuItem
                icon={Trash2}
                label="ลบถาวร"
                danger
                onClick={() => runMenuAction(() => onDeleteForever(board.id))}
              />
            </>
          )}
        </div>
      )}

      {/* Card body */}
      <div className="px-3 pb-4 pt-4 sm:px-3.5">
        <div className="flex items-center gap-2">
          <span className={`size-1.5 shrink-0 rounded-full ${accent.dot}`} />
          <span className="truncate text-[10.5px] font-bold uppercase tracking-[0.13em] text-slate-400">
            {board.category || 'Personal'}
          </span>
          <span className="ml-auto shrink-0 text-[10.5px] font-medium text-slate-400">
            {formatRelativeTime(board.updatedAt)}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onOpen(board.id)}
          className="mt-2 block w-full rounded-lg text-left text-[19px] font-bold leading-snug tracking-[-0.025em] text-slate-900 transition-colors hover:text-[#6D28D9]"
        >
          {board.title}
        </button>

        <p
          className={`mt-1.5 line-clamp-2 text-[12.5px] leading-[1.7] ${
            board.description ? 'text-slate-500' : 'text-slate-400'
          }`}
        >
          {board.description || 'ยังไม่มีคำอธิบาย เพิ่มรายการที่อยากเก็บไว้ในบอร์ดนี้ได้เลย'}
        </p>

        {/* Progress */}
        <div className="mt-4">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-bold uppercase tracking-[0.13em] text-slate-400">
              Progress
            </span>
            <span className="text-[11px] font-bold text-slate-600">
              {percent}%
            </span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-violet-100/80">
            <div
              className={`h-full rounded-full bg-linear-to-r ${accent.bar} transition-[width] duration-500 ease-out`}
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>

        {/* Checklist */}
        <div className="mt-4 rounded-2xl border border-violet-100/80 bg-[#FAF8FF] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-500">
              <ListChecks className="size-3.5 text-[#8B5CF6]" />
              Checklist
            </span>
            {total > 0 && (
              <span className="text-[10.5px] font-semibold text-[#7C3AED]">
                {done}/{total} เสร็จแล้ว
              </span>
            )}
          </div>

          {tasks.length > 0 ? (
            <div className="mt-2 space-y-0.5">
              {tasks.slice(0, CHECKLIST_LIMIT).map((task) => {
                const checked = Boolean(task.completed)
                return (
                  <button
                    key={task.id}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={(event) => {
                      event.stopPropagation()
                      onToggleTask(board.id, task.id)
                    }}
                    className="group/task flex w-full items-start gap-2.5 rounded-xl px-1.5 py-1.5 text-left transition hover:bg-white"
                  >
                    <span
                      className={`mt-[1px] flex size-[18px] shrink-0 items-center justify-center rounded-md border transition-all duration-200 ${
                        checked
                          ? 'border-transparent bg-linear-to-br from-[#7C3AED] to-[#9F67F5] text-white shadow-[0_4px_10px_-4px_rgba(124,58,237,0.8)]'
                          : 'border-violet-200 bg-white group-hover/task:border-[#A78BFA]'
                      }`}
                    >
                      {checked && <Check className="size-3 stroke-[3.2]" />}
                    </span>
                    <span
                      className={`text-[12.5px] leading-[1.5] transition ${
                        checked
                          ? 'text-slate-400 line-through decoration-slate-300'
                          : 'font-medium text-slate-600 group-hover/task:text-slate-800'
                      }`}
                    >
                      {task.title}
                    </span>
                  </button>
                )
              })}
              {tasks.length > CHECKLIST_LIMIT && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    onOpen(board.id)
                  }}
                  className="mt-0.5 rounded-lg px-1.5 py-1 text-[11.5px] font-semibold text-[#7C3AED] transition hover:text-[#5B21B6]"
                >
                  + อีก {tasks.length - CHECKLIST_LIMIT} งานในบอร์ดนี้
                </button>
              )}
            </div>
          ) : (
            <p className="mt-2 px-1.5 pb-0.5 text-[12px] leading-relaxed text-slate-400">
              {emptyBoard
                ? 'ยังไม่มีรายการ เปิดบอร์ดเพื่อเพิ่มงานหรือบันทึกสิ่งแรกได้เลย'
                : 'ยังไม่มีงานในบอร์ดนี้ เพิ่มงานได้จากหน้ารายละเอียดบอร์ด'}
            </p>
          )}
        </div>
      </div>
    </article>
  )
}

function MenuItem({
  icon: Icon,
  label,
  danger = false,
  onClick,
}: {
  icon: typeof Pencil
  label: string
  danger?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[12.5px] font-semibold transition ${
        danger
          ? 'text-rose-600 hover:bg-rose-50'
          : 'text-slate-600 hover:bg-violet-50 hover:text-[#6D28D9]'
      }`}
    >
      <Icon className="size-4" />
      {label}
    </button>
  )
}
