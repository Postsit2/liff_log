import type { RefObject } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Menu,
  Search,
  X,
} from 'lucide-react'
import type { PinoraState } from '../../shared/types'

type TopBarProps = {
  query: string
  onQueryChange: (value: string) => void
  inputRef: RefObject<HTMLInputElement | null>
  onMenu: () => void
  persistFailed: boolean
  owner: PinoraState['owner']
}

export function TopBar({
  query,
  onQueryChange,
  inputRef,
  onMenu,
  persistFailed,
  owner,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 flex h-[76px] items-center gap-3 border-b border-white/70 bg-white/65 px-4 backdrop-blur-2xl md:px-7 lg:px-9">
      <button
        type="button"
        onClick={onMenu}
        className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-violet-100 bg-white/80 text-slate-600 shadow-sm transition hover:bg-violet-50 hover:text-[#6D28D9] lg:hidden"
        aria-label="เปิดเมนู"
      >
        <Menu className="size-5" />
      </button>

      <div className="relative mx-auto w-full max-w-[640px] lg:mx-0">
        <Search
          className="pointer-events-none absolute left-4 top-1/2 size-[18px] -translate-y-1/2 text-[#8B5CF6]"
          strokeWidth={2.2}
        />
        <input
          ref={inputRef}
          type="text"
          role="searchbox"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              onQueryChange('')
              event.currentTarget.blur()
            }
          }}
          placeholder="ค้นหาบอร์ด ลิงก์ โน้ต และไฟล์…"
          aria-label="ค้นหาทุกอย่างที่คุณเก็บไว้"
          autoComplete="off"
          spellCheck={false}
          className="h-12 w-full rounded-2xl border border-violet-100/90 bg-white/85 pl-11 pr-11 text-[13.5px] font-medium text-slate-700 shadow-[0_10px_30px_-22px_rgba(76,29,149,0.45)] outline-none transition placeholder:text-slate-400 focus:border-[#B79CF8] focus:bg-white focus:ring-4 focus:ring-violet-100 sm:pr-24"
        />
        {query ? (
          <button
            type="button"
            onClick={() => {
              onQueryChange('')
              inputRef.current?.focus()
            }}
            className="absolute right-2.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-xl text-slate-400 transition hover:bg-violet-50 hover:text-[#6D28D9]"
            aria-label="ล้างคำค้นหา"
          >
            <X className="size-4" />
          </button>
        ) : (
          <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 items-center gap-1 rounded-lg border border-violet-100 bg-[#FAF8FF] px-2 py-1 text-[10px] font-semibold text-slate-400 sm:flex">
            Ctrl <span className="text-[9px] text-slate-300">+</span> K
          </kbd>
        )}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2.5">
        <span
          className={`hidden items-center gap-2 rounded-full border px-3 py-2 text-[11.5px] font-semibold sm:flex ${
            persistFailed
              ? 'border-amber-200 bg-amber-50 text-amber-700'
              : 'border-violet-100 bg-white/80 text-slate-500'
          }`}
          title={
            persistFailed
              ? 'พื้นที่จัดเก็บในเบราว์เซอร์เต็มหรือไม่พร้อมใช้งาน'
              : 'ทุกการเปลี่ยนแปลงถูกบันทึกในเครื่องนี้อัตโนมัติ'
          }
        >
          {persistFailed ? (
            <AlertCircle className="size-3.5 text-amber-500" />
          ) : (
            <CheckCircle2 className="size-3.5 text-emerald-500" />
          )}
          {persistFailed ? 'บันทึกไม่สำเร็จ' : 'บันทึกอัตโนมัติ'}
        </span>

        <span
          className="flex size-10 items-center justify-center rounded-2xl bg-linear-to-br from-[#7C3AED] via-[#9B6DF4] to-[#E9D5FF] text-[14px] font-bold text-white shadow-[0_10px_20px_-10px_rgba(124,58,237,0.8)]"
          title={owner.name}
          aria-label={`โปรไฟล์ ${owner.name}`}
        >
          {owner.initials}
        </span>
      </div>
    </header>
  )
}
