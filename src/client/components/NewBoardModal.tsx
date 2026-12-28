import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, ImageOff, Pencil, Plus, X } from 'lucide-react'
import type { AccentKey } from '../../shared/types'
import { ACCENT_KEYS } from '../data/mock'
import { ACCENTS, COVER_OPTIONS } from '../lib/helpers'

export type BoardDraft = {
  title: string
  description: string
  category: string
  accent: AccentKey
  cover?: string
}

type NewBoardModalProps = {
  mode: 'create' | 'edit'
  initial?: Partial<BoardDraft>
  onClose: () => void
  onSubmit: (draft: BoardDraft) => void
}

const INPUT_CLASS =
  'w-full rounded-2xl border border-violet-100 bg-[#FCFAFF] px-4 py-3 text-[13px] font-medium text-slate-700 outline-none transition placeholder:text-slate-400 focus:border-[#B79CF8] focus:bg-white focus:ring-4 focus:ring-violet-100'

const LABEL_CLASS = 'mb-1.5 block text-[11.5px] font-bold text-slate-600'

export function NewBoardModal({
  mode,
  initial,
  onClose,
  onSubmit,
}: NewBoardModalProps) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [category, setCategory] = useState(initial?.category ?? '')
  const [accent, setAccent] = useState<AccentKey>(initial?.accent ?? 'violet')
  const [cover, setCover] = useState(initial?.cover ?? '/covers/lavender.jpg')
  const [error, setError] = useState('')
  const titleRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const cleanTitle = title.trim()
    if (!cleanTitle) {
      setError('กรุณาตั้งชื่อบอร์ดก่อนบันทึก')
      titleRef.current?.focus()
      return
    }
    onSubmit({
      title: cleanTitle,
      description: description.trim(),
      category: category.trim(),
      accent,
      cover: cover || undefined,
    })
  }

  const coverLabel =
    COVER_OPTIONS.find((option) => option.src === cover)?.label ??
    'ไล่สีตามโทนที่เลือก'

  return (
    <div
      className="animate-fade-in fixed inset-0 z-[70] flex items-end justify-center bg-slate-900/35 p-0 backdrop-blur-sm sm:items-center sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="board-editor-title"
        className="sidebar-scroll max-h-[92vh] w-full max-w-[560px] overflow-y-auto rounded-t-[32px] border border-white/90 bg-white/95 p-6 shadow-[0_36px_90px_-30px_rgba(76,29,149,0.55)] backdrop-blur-2xl sm:rounded-[32px] sm:p-7"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-linear-to-br from-[#7C3AED] to-[#B08CF8] text-white shadow-[0_12px_24px_-10px_rgba(124,58,237,0.8)]">
              {mode === 'edit' ? (
                <Pencil className="size-[18px]" />
              ) : (
                <Plus className="size-5" strokeWidth={2.6} />
              )}
            </span>
            <div>
              <h2
                id="board-editor-title"
                className="text-[21px] font-extrabold tracking-[-0.03em] text-slate-900"
              >
                {mode === 'edit' ? 'แก้ไขบอร์ด' : 'สร้างบอร์ดใหม่'}
              </h2>
              <p className="mt-1 text-[12px] text-slate-400">
                {mode === 'edit'
                  ? 'เปลี่ยนชื่อ คำอธิบาย ปก และโทนสีของบอร์ด'
                  : 'ตั้งชื่อบอร์ดแล้วเลือกปกที่ชอบได้เลย'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex size-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-violet-50 hover:text-slate-700"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="size-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-5">
          <div>
            <label htmlFor="board-title" className={LABEL_CLASS}>
              ชื่อบอร์ด <span className="text-rose-500">*</span>
            </label>
            <input
              ref={titleRef}
              id="board-title"
              type="text"
              value={title}
              maxLength={50}
              onChange={(event) => {
                setTitle(event.target.value)
                if (error) setError('')
              }}
              placeholder="เช่น Work Project, Travel Bucket List"
              className={INPUT_CLASS}
              aria-invalid={Boolean(error)}
            />
            <div className="mt-1.5 flex items-center justify-between gap-3">
              {error ? (
                <p role="alert" className="text-[11.5px] font-semibold text-rose-500">
                  {error}
                </p>
              ) : (
                <span />
              )}
              <span className="text-[10.5px] font-medium text-slate-400">
                {title.length}/50
              </span>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-[1.2fr_0.8fr]">
            <div>
              <label htmlFor="board-description" className={LABEL_CLASS}>
                คำอธิบายสั้น ๆ
              </label>
              <textarea
                id="board-description"
                rows={2}
                value={description}
                maxLength={140}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="บอร์ดนี้ใช้เก็บอะไรบ้าง"
                className={`${INPUT_CLASS} resize-none leading-relaxed`}
              />
            </div>
            <div>
              <label htmlFor="board-category" className={LABEL_CLASS}>
                หมวดหมู่
              </label>
              <input
                id="board-category"
                type="text"
                value={category}
                maxLength={28}
                onChange={(event) => setCategory(event.target.value)}
                placeholder="เช่น Personal · Ideas"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <span className={LABEL_CLASS}>โทนสีบอร์ด</span>
              <span className="text-[10.5px] font-semibold text-slate-400">
                {ACCENTS[accent].label}
              </span>
            </div>
            <div className="flex flex-wrap gap-2.5" role="group" aria-label="เลือกโทนสี">
              {ACCENT_KEYS.map((key) => {
                const selected = accent === key
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setAccent(key)}
                    aria-label={ACCENTS[key].label}
                    aria-pressed={selected}
                    title={ACCENTS[key].label}
                    className={`flex size-9 items-center justify-center rounded-full transition-all duration-200 ${
                      ACCENTS[key].swatch
                    } ${
                      selected
                        ? 'scale-110 ring-2 ring-[#7C3AED] ring-offset-2'
                        : 'hover:scale-105'
                    }`}
                  >
                    {selected && <Check className="size-4 stroke-[3] text-white" />}
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <span className={LABEL_CLASS}>ภาพปกบอร์ด</span>
              <span className="text-[10.5px] font-semibold text-slate-400">
                {coverLabel}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2.5" role="group" aria-label="เลือกภาพปก">
              <button
                type="button"
                onClick={() => setCover('')}
                aria-pressed={!cover}
                aria-label="ไม่มีภาพปก ใช้ไล่สีตามโทน"
                title="ไม่มีภาพปก"
                className={`relative flex aspect-[4/3] flex-col items-center justify-center gap-1 overflow-hidden rounded-2xl bg-linear-to-br from-[#EDE9FE] to-[#FAF5FF] text-[#7C3AED] transition ${
                  !cover
                    ? 'ring-2 ring-[#7C3AED] ring-offset-2'
                    : 'ring-1 ring-violet-100 hover:ring-violet-300'
                }`}
              >
                <ImageOff className="size-4" />
                <span className="text-[9.5px] font-bold">ไม่มีปก</span>
              </button>
              {COVER_OPTIONS.map((option) => {
                const selected = cover === option.src
                return (
                  <button
                    key={option.src}
                    type="button"
                    onClick={() => setCover(option.src)}
                    aria-label={`ใช้ภาพปก ${option.label}`}
                    aria-pressed={selected}
                    title={option.label}
                    className={`relative aspect-[4/3] overflow-hidden rounded-2xl transition ${
                      selected
                        ? 'ring-2 ring-[#7C3AED] ring-offset-2'
                        : 'ring-1 ring-violet-100 hover:ring-violet-300'
                    }`}
                  >
                    <img
                      src={option.src}
                      alt=""
                      loading="lazy"
                      className="size-full object-cover"
                    />
                    {selected && (
                      <span className="absolute inset-0 flex items-center justify-center bg-[#6D28D9]/30">
                        <span className="flex size-6 items-center justify-center rounded-full bg-white text-[#6D28D9] shadow">
                          <Check className="size-3.5 stroke-[3]" />
                        </span>
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2.5 border-t border-violet-100/80 pt-5 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-11 items-center justify-center rounded-2xl border border-violet-100 bg-white px-5 text-[13px] font-semibold text-slate-600 transition hover:bg-violet-50"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-linear-to-r from-[#7C3AED] to-[#9366F3] px-6 text-[13px] font-bold text-white shadow-[0_14px_30px_-12px_rgba(124,58,237,0.85)] transition-all duration-200 hover:-translate-y-0.5 disabled:opacity-50"
            >
              {mode === 'edit' ? (
                <>
                  <Check className="size-4" strokeWidth={2.6} />
                  บันทึกการแก้ไข
                </>
              ) : (
                <>
                  <Plus className="size-4" strokeWidth={2.6} />
                  สร้างบอร์ด
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
