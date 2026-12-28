import {
  CircleCheckBig,
  FileText,
  FolderKanban,
  HardDrive,
  Image as ImageIcon,
  Link2,
  Sparkles,
  StickyNote,
  Video,
  type LucideIcon,
} from 'lucide-react'
import type { PinoraState } from '../../shared/types'
import { STORAGE_BUDGET } from '../lib/storage'
import { formatBytes } from '../lib/helpers'

type HeroProps = {
  owner: PinoraState['owner']
  boardCount: number
  itemCount: number
  completedTasks: number
  totalTasks: number
  storageBytes: number
  covers: string[]
}

const CAPABILITIES: { label: string; icon: LucideIcon }[] = [
  { label: 'ลิงก์', icon: Link2 },
  { label: 'รูปภาพ', icon: ImageIcon },
  { label: 'วิดีโอ', icon: Video },
  { label: 'ไฟล์', icon: FileText },
  { label: 'โน้ต', icon: StickyNote },
]

function greetingForNow() {
  const hour = new Date().getHours()
  if (hour < 12) return 'สวัสดีตอนเช้า'
  if (hour < 17) return 'สวัสดีตอนบ่าย'
  return 'สวัสดีตอนเย็น'
}

export function Hero({
  owner,
  boardCount,
  itemCount,
  completedTasks,
  totalTasks,
  storageBytes,
  covers,
}: HeroProps) {
  const firstName = owner.name.split(' ')[0] || owner.name
  const taskPercent = totalTasks
    ? Math.round((completedTasks / totalTasks) * 100)
    : 0
  const storagePercent = Math.min(
    100,
    Math.round((storageBytes / STORAGE_BUDGET) * 100),
  )

  return (
    <section
      aria-label="ภาพรวม Pinora"
      className="relative overflow-hidden rounded-[32px] border border-white bg-linear-to-br from-[#F1ECFF] via-white to-[#FBF4FF] p-6 shadow-[0_30px_80px_-48px_rgba(109,40,217,0.45)] sm:p-8 xl:p-9"
    >
      {/* Ambient decoration */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-28 size-80 rounded-full bg-[#C4B5FD]/45 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-32 left-1/3 size-72 rounded-full bg-[#F5D0FE]/40 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute right-[38%] top-8 hidden size-24 rotate-12 rounded-[28px] border border-white/70 bg-white/35 backdrop-blur-md xl:block"
      />

      <div className="relative grid items-center gap-8 xl:grid-cols-[1.1fr_0.9fr] xl:gap-10">
        <div>
          <span className="inline-flex items-center gap-2 rounded-full border border-white/90 bg-white/75 px-3 py-1.5 text-[11px] font-bold text-[#6D28D9] shadow-sm backdrop-blur-md">
            <Sparkles className="size-3.5 text-[#8B5CF6]" />
            Your personal second brain
          </span>

          <h1 className="mt-4 text-[30px] font-extrabold leading-[1.32] tracking-[-0.035em] text-slate-900 sm:text-[38px] xl:text-[41px]">
            เก็บทุกไอเดีย
            <br />
            <span className="bg-linear-to-r from-[#6D28D9] via-[#7C3AED] to-[#C084FC] bg-clip-text text-transparent">
              ให้หาเจอในไม่กี่วินาที
            </span>
          </h1>

          <p className="mt-4 max-w-[560px] text-[13.5px] leading-[1.85] text-slate-500 sm:text-[14px]">
            {greetingForNow()}, {firstName} 👋 เก็บลิงก์ รูปภาพ วิดีโอ ไฟล์
            และโน้ตสำคัญไว้ในบอร์ดที่สวยงาม แล้วกลับมาเจอได้ทุกเมื่อ
            ไม่ต้องส่งเก็บไว้ในแชทตัวเองอีกต่อไป
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            {CAPABILITIES.map((item) => {
              const Icon = item.icon
              return (
                <span
                  key={item.label}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/90 bg-white/65 px-3 py-1.5 text-[11.5px] font-semibold text-slate-500 backdrop-blur-md"
                >
                  <Icon className="size-3.5 text-[#8B5CF6]" />
                  {item.label}
                </span>
              )
            })}
          </div>
        </div>

        {/* Stats bento */}
        <div className="grid grid-cols-2 gap-3">
          <div className="relative col-span-2 overflow-hidden rounded-[26px] bg-linear-to-br from-[#6D28D9] via-[#7C3AED] to-[#A78BFA] p-5 text-white shadow-[0_24px_48px_-24px_rgba(109,40,217,0.85)] sm:p-6">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-10 -top-12 size-40 rounded-full bg-white/15 blur-2xl"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-14 right-8 size-28 rounded-full border border-white/20 bg-white/10"
            />

            <div className="relative flex items-start justify-between gap-3">
              <div>
                <p className="flex items-center gap-2 text-[11.5px] font-semibold text-white/75">
                  <span className="flex size-7 items-center justify-center rounded-xl bg-white/15">
                    <FolderKanban className="size-4" />
                  </span>
                  จำนวนบอร์ดที่ใช้งาน
                </p>
                <p className="mt-3 flex items-end gap-2">
                  <span className="text-[44px] font-extrabold leading-none tracking-[-0.04em] sm:text-[50px]">
                    {boardCount}
                  </span>
                  <span className="pb-1 text-[13px] font-semibold text-white/75">
                    บอร์ด
                  </span>
                </p>
              </div>

              <div className="flex -space-x-3 pr-1 pt-1" aria-hidden="true">
                {covers.length > 0 ? (
                  covers.slice(0, 3).map((cover, index) => (
                    <img
                      key={`${cover}-${index}`}
                      src={cover}
                      alt=""
                      className="size-10 rounded-2xl border-2 border-white/80 object-cover shadow-lg sm:size-11"
                    />
                  ))
                ) : (
                  <span className="flex size-11 items-center justify-center rounded-2xl border-2 border-white/70 bg-white/15 text-white">
                    <ImageIcon className="size-4" />
                  </span>
                )}
              </div>
            </div>

            <div className="relative mt-4 flex items-center gap-2 text-[11.5px] font-medium text-white/80">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 backdrop-blur-sm">
                <Sparkles className="size-3" />
                {itemCount} ไอเทมที่เก็บไว้
              </span>
              <span className="hidden sm:inline">ทุกอย่างอยู่ในที่เดียว</span>
            </div>
          </div>

          <div className="rounded-[24px] border border-white/90 bg-white/75 p-4 shadow-[0_18px_40px_-30px_rgba(76,29,149,0.45)] backdrop-blur-xl">
            <div className="flex items-center gap-2.5">
              <span className="flex size-9 items-center justify-center rounded-2xl bg-[#EDE9FE] text-[#7C3AED]">
                <HardDrive className="size-[18px]" />
              </span>
              <p className="text-[11.5px] font-semibold text-slate-500">
                พื้นที่ที่ใช้
              </p>
            </div>
            <p className="mt-3 text-[24px] font-extrabold leading-none tracking-[-0.03em] text-slate-900">
              {formatBytes(storageBytes)}
            </p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-violet-100">
              <div
                className="h-full rounded-full bg-linear-to-r from-[#7C3AED] to-[#C4B5FD] transition-[width] duration-500"
                style={{ width: `${Math.max(4, storagePercent)}%` }}
              />
            </div>
            <p className="mt-2 text-[10.5px] font-medium text-slate-400">
              จาก 5 MB ในเครื่องนี้
            </p>
          </div>

          <div className="rounded-[24px] border border-white/90 bg-white/75 p-4 shadow-[0_18px_40px_-30px_rgba(76,29,149,0.45)] backdrop-blur-xl">
            <div className="flex items-center gap-2.5">
              <span className="flex size-9 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                <CircleCheckBig className="size-[18px]" />
              </span>
              <p className="text-[11.5px] font-semibold text-slate-500">
                งานที่ทำเสร็จแล้ว
              </p>
            </div>
            <p className="mt-3 flex items-end gap-1.5">
              <span className="text-[24px] font-extrabold leading-none tracking-[-0.03em] text-slate-900">
                {completedTasks}
              </span>
              <span className="pb-0.5 text-[12px] font-semibold text-slate-400">
                / {totalTasks} งาน
              </span>
            </p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-emerald-100">
              <div
                className="h-full rounded-full bg-linear-to-r from-emerald-500 to-teal-400 transition-[width] duration-500"
                style={{ width: `${taskPercent}%` }}
              />
            </div>
            <p className="mt-2 text-[10.5px] font-medium text-slate-400">
              คิดเป็น {taskPercent}% ของงานทั้งหมด
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
