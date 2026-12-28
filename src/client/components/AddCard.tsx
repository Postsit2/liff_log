import {
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react'
import {
  ChevronDown,
  Paperclip,
  Plus,
  Sparkles,
  Upload,
} from 'lucide-react'
import type { Board, BoardItem } from '../../shared/types'
import { itemFromFile, itemFromText } from '../lib/helpers'

type AddCardProps = {
  boards: Board[]
  onSave: (boardId: string | null, items: BoardItem[], warnings?: string[]) => void
}

const MAX_FILES = 8

export function AddCard({ boards, onSave }: AddCardProps) {
  const [dragging, setDragging] = useState(false)
  const [text, setText] = useState('')
  const [targetId, setTargetId] = useState('')
  const [busy, setBusy] = useState(false)
  const dragDepth = useRef(0)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const selectedId = boards.some((board) => board.id === targetId)
    ? targetId
    : (boards[0]?.id ?? '')

  const saveFiles = async (incoming: File[]) => {
    if (incoming.length === 0 || busy) return
    setBusy(true)
    try {
      const chosen = incoming.slice(0, MAX_FILES)
      const results = await Promise.all(chosen.map((file) => itemFromFile(file)))
      const warnings = results.flatMap((result) =>
        result.error ? [result.error] : [],
      )
      if (incoming.length > MAX_FILES) {
        warnings.push(`บันทึกได้สูงสุด ${MAX_FILES} ไฟล์ต่อครั้ง`)
      }
      onSave(
        selectedId || null,
        results.map((result) => result.item),
        warnings,
      )
    } catch {
      onSave(selectedId || null, [], [
        'บันทึกไฟล์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
      ])
    } finally {
      setBusy(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const saveText = (raw: string) => {
    const item = itemFromText(raw)
    if (!item) return
    onSave(selectedId || null, [item])
    setText('')
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    saveText(text)
  }

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      saveText(text)
    }
  }

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const clipboard = event.clipboardData
    const files: File[] = []

    for (const file of Array.from(clipboard.files ?? [])) files.push(file)
    if (files.length === 0) {
      for (const entry of Array.from(clipboard.items ?? [])) {
        if (entry.kind !== 'file') continue
        const file = entry.getAsFile()
        if (file) files.push(file)
      }
    }

    const images = files.filter((file) => file.type.startsWith('image/'))
    if (images.length > 0) {
      event.preventDefault()
      void saveFiles(images)
    }
  }

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    dragDepth.current += 1
    setDragging(true)
  }

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragging(false)
  }

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)

    const files = Array.from(event.dataTransfer.files ?? [])
    if (files.length > 0) {
      void saveFiles(files)
      return
    }

    const uriLine = event.dataTransfer
      .getData('text/uri-list')
      .split(/\r?\n/)
      .find((line) => line.trim() && !line.startsWith('#'))
    const raw = uriLine || event.dataTransfer.getData('text/plain')
    const item = itemFromText(raw)
    if (item) onSave(selectedId || null, [item])
  }

  return (
    <article
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      aria-busy={busy}
      className={`animate-card-in relative mb-5 break-inside-avoid overflow-hidden rounded-[28px] border-2 border-dashed p-5 backdrop-blur-xl transition-all duration-300 sm:p-6 ${
        dragging
          ? 'scale-[1.015] border-[#7C3AED] bg-[#F5F3FF] shadow-[0_30px_60px_-28px_rgba(124,58,237,0.55)]'
          : 'border-violet-200/90 bg-white/65 shadow-[0_20px_50px_-36px_rgba(76,29,149,0.4)] hover:border-violet-300 hover:bg-white/80'
      }`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-14 -top-16 size-44 rounded-full bg-[#DDD6FE]/50 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-20 -left-16 size-44 rounded-full bg-[#F5D0FE]/35 blur-3xl"
      />

      <div className="relative">
        <div className="flex items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-linear-to-br from-[#7C3AED] to-[#B08CF8] text-white shadow-[0_12px_24px_-10px_rgba(124,58,237,0.8)]">
            <Plus className="size-5" strokeWidth={2.6} />
          </span>
          <div className="min-w-0">
            <h3 className="whitespace-nowrap text-[18px] font-bold leading-tight tracking-[-0.025em] text-slate-900">
              Add New Card
            </h3>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <p className="text-[11.5px] font-medium text-slate-400">
                บันทึกด่วนได้จากทุกที่
              </p>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-violet-100 bg-[#EDE9FE]/80 px-2 py-1 text-[9.5px] font-bold text-[#6D28D9]">
                <Sparkles className="size-2.5" />
                Universal Save
              </span>
            </div>
          </div>
        </div>

        <p className="mt-4 text-[13px] leading-[1.75] text-slate-500">
          ลากลิงก์ รูปภาพ วิดีโอ หรือไฟล์มาวางที่นี่
          <br />
          <span className="text-slate-400">หรือพิมพ์ลิงก์ ข้อความ หรือโน้ตที่อยากจำไว้</span>
        </p>

        {/* Drop zone */}
        <div
          className={`mt-4 flex flex-col items-center justify-center rounded-2xl border border-dashed px-4 py-5 text-center transition-all duration-200 ${
            dragging
              ? 'border-[#7C3AED] bg-white/85'
              : 'border-violet-200 bg-white/55'
          }`}
        >
          <span
            className={`flex size-11 items-center justify-center rounded-2xl transition ${
              dragging
                ? 'scale-110 bg-[#7C3AED] text-white shadow-lg'
                : 'bg-[#EDE9FE] text-[#7C3AED]'
            }`}
          >
            <Upload className="size-5" strokeWidth={2.2} />
          </span>
          <p className="mt-2.5 text-[12.5px] font-bold text-slate-700">
            {dragging
              ? 'ปล่อยตรงนี้เพื่อบันทึกทันที!'
              : 'ลากไฟล์หรือลิงก์มาวางตรงนี้'}
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
            รองรับรูปภาพ วิดีโอ PDF และเอกสารทั่วไป
          </p>
        </div>

        <form onSubmit={handleSubmit}>
          <label htmlFor="quick-save-text" className="sr-only">
            วางลิงก์หรือข้อความที่ต้องการบันทึก
          </label>
          <textarea
            id="quick-save-text"
            rows={2}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={handleTextareaKeyDown}
            onPaste={handlePaste}
            placeholder="หรือวางลิงก์ / ข้อความที่อยากเก็บไว้…"
            className="mt-3 w-full resize-none rounded-2xl border border-violet-100 bg-white/85 px-4 py-3 text-[12.5px] leading-[1.7] text-slate-700 shadow-inner shadow-violet-50 outline-none transition placeholder:text-slate-400 focus:border-[#B79CF8] focus:bg-white focus:ring-4 focus:ring-violet-100"
          />

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl px-1.5 py-1 text-[11.5px] font-semibold text-[#6D28D9] transition hover:text-[#4C1D95] disabled:cursor-default disabled:opacity-50"
            >
              <Paperclip className="size-3.5" />
              {busy ? 'กำลังบันทึก…' : 'เลือกไฟล์จากเครื่อง'}
            </button>
            <span className="text-[10.5px] font-medium text-slate-400">
              Enter เพื่อบันทึก · Shift + Enter ขึ้นบรรทัดใหม่
            </span>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? [])
              void saveFiles(files)
            }}
          />

          <div className="mt-4 flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <label
                htmlFor="quick-save-board"
                className="mb-1.5 block text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-400"
              >
                บันทึกลงบอร์ด
              </label>
              <div className="relative">
                <select
                  id="quick-save-board"
                  value={selectedId}
                  onChange={(event) => setTargetId(event.target.value)}
                  className="h-11 w-full appearance-none truncate rounded-xl border border-violet-100 bg-white/90 pl-3 pr-8 text-[12.5px] font-semibold text-slate-600 outline-none transition focus:border-[#B79CF8] focus:ring-4 focus:ring-violet-100"
                >
                  {boards.length === 0 && (
                    <option value="">สร้างบอร์ด Quick Saves ให้อัตโนมัติ</option>
                  )}
                  {boards.map((board) => (
                    <option key={board.id} value={board.id}>
                      {board.title}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy || !text.trim()}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-linear-to-r from-[#7C3AED] to-[#9366F3] px-4 text-[12.5px] font-bold text-white shadow-[0_12px_26px_-12px_rgba(124,58,237,0.85)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_30px_-12px_rgba(124,58,237,0.9)] disabled:cursor-default disabled:opacity-45 disabled:shadow-none disabled:hover:translate-y-0"
            >
              <Plus className="size-4" strokeWidth={2.6} />
              บันทึกทันที
            </button>
          </div>
        </form>
      </div>
    </article>
  )
}
