import {
  Archive,
  Bookmark,
  CircleCheckBig,
  FileText,
  HardDrive,
  Home,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  Plus,
  Trash2,
  Video,
  X,
  type LucideIcon,
} from 'lucide-react'
import type {
  PinoraState,
  QuickFilter,
  ViewKey,
} from '../../shared/types'
import { STORAGE_BUDGET } from '../lib/storage'
import { ACCENTS, formatBytes } from '../lib/helpers'

type SidebarProps = {
  open: boolean
  view: ViewKey
  filter: QuickFilter
  counts: Record<QuickFilter, number>
  activeBoardCount: number
  archiveCount: number
  trashCount: number
  owner: PinoraState['owner']
  storageBytes: number
  onClose: () => void
  onNewBoard: () => void
  onSelectView: (view: ViewKey) => void
  onSelectFilter: (filter: QuickFilter) => void
}

type NavItem = {
  key: ViewKey
  label: string
  icon: LucideIcon
  count?: number
}

type FilterItem = {
  key: Exclude<QuickFilter, 'note'>
  label: string
  icon: LucideIcon
}

export const QUICK_FILTERS: FilterItem[] = [
  { key: 'all', label: 'All Items', icon: LayoutGrid },
  { key: 'image', label: 'Images', icon: ImageIcon },
  { key: 'video', label: 'Videos', icon: Video },
  { key: 'file', label: 'Files', icon: FileText },
  { key: 'link', label: 'Links', icon: Link2 },
  { key: 'task', label: 'Tasks', icon: CircleCheckBig },
]

export function Sidebar({
  open,
  view,
  filter,
  counts,
  activeBoardCount,
  archiveCount,
  trashCount,
  owner,
  storageBytes,
  onClose,
  onNewBoard,
  onSelectView,
  onSelectFilter,
}: SidebarProps) {
  const navItems: NavItem[] = [
    { key: 'home', label: 'Home', icon: Home },
    {
      key: 'boards',
      label: 'My Boards',
      icon: LayoutGrid,
      count: activeBoardCount,
    },
    { key: 'archive', label: 'Archive', icon: Archive, count: archiveCount },
    { key: 'trash', label: 'Trash', icon: Trash2, count: trashCount },
  ]

  const usagePercent = Math.min(
    100,
    Math.round((storageBytes / STORAGE_BUDGET) * 100),
  )

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-slate-900/30 backdrop-blur-sm transition-opacity duration-300 lg:hidden ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />

      <aside
        aria-label="Pinora navigation"
        className={`fixed inset-y-0 left-0 z-50 flex w-[282px] flex-col border-r border-white/80 bg-white/85 shadow-[18px_0_60px_-40px_rgba(76,29,149,0.35)] backdrop-blur-2xl transition-transform duration-300 ease-out lg:translate-x-0 lg:shadow-none ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand */}
        <div className="flex items-center justify-between px-5 pb-1 pt-6">
          <a
            href="/"
            onClick={(event) => {
              event.preventDefault()
              onSelectView('home')
            }}
            className="flex items-center gap-3 rounded-2xl"
            aria-label="Pinora — ไปที่ Home"
          >
            <span className="relative flex size-11 items-center justify-center rounded-2xl bg-linear-to-br from-[#7C3AED] to-[#A78BFA] text-white shadow-[0_10px_24px_-8px_rgba(124,58,237,0.7)]">
              <Bookmark className="size-5 fill-white" strokeWidth={1.8} />
              <span className="absolute -right-1 -top-1 size-3 rounded-full border-2 border-white bg-amber-300" />
            </span>
            <span>
              <span className="block text-[23px] font-extrabold leading-none tracking-[-0.045em] text-slate-900">
                Pinora
              </span>
              <span className="mt-1.5 block text-[10.5px] font-medium tracking-[0.01em] text-slate-400">
                Save it. Keep it. Find it.
              </span>
            </span>
          </a>
          <button
            type="button"
            onClick={onClose}
            className="flex size-9 items-center justify-center rounded-xl text-slate-400 transition hover:bg-violet-50 hover:text-slate-700 lg:hidden"
            aria-label="ปิดเมนู"
          >
            <X className="size-5" />
          </button>
        </div>

        <div className="px-5 pt-5">
          <button
            type="button"
            onClick={onNewBoard}
            className="group flex h-12 w-full items-center justify-center gap-2.5 rounded-2xl bg-linear-to-r from-[#7C3AED] to-[#9366F3] text-[13.5px] font-bold text-white shadow-[0_14px_30px_-12px_rgba(124,58,237,0.8)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_18px_34px_-12px_rgba(124,58,237,0.9)] active:translate-y-0"
          >
            <span className="flex size-6 items-center justify-center rounded-full bg-white/20 transition group-hover:rotate-90">
              <Plus className="size-4" strokeWidth={2.6} />
            </span>
            New Board
          </button>
        </div>

        <div className="sidebar-scroll flex-1 overflow-y-auto px-4 pb-4 pt-6">
          <p className="px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
            Menu
          </p>
          <nav className="mt-2 space-y-1" aria-label="Main menu">
            {navItems.map((item) => {
              const active = view === item.key
              const Icon = item.icon
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelectView(item.key)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex w-full items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-[13.5px] font-semibold transition-all duration-200 ${
                    active
                      ? 'bg-[#EDE9FE] text-[#6D28D9] shadow-[inset_0_0_0_1px_rgba(124,58,237,0.08)]'
                      : 'text-slate-500 hover:bg-violet-50/70 hover:text-slate-800'
                  }`}
                >
                  <Icon
                    className={`size-[18px] shrink-0 ${
                      active ? 'text-[#7C3AED]' : 'text-slate-400'
                    }`}
                    strokeWidth={active ? 2.3 : 2}
                  />
                  <span className="flex-1">{item.label}</span>
                  {typeof item.count === 'number' && (
                    <span
                      className={`min-w-6 rounded-full px-1.5 py-0.5 text-center text-[10.5px] font-bold ${
                        active
                          ? 'bg-white text-[#6D28D9] shadow-sm'
                          : 'bg-slate-100/80 text-slate-500'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>

          <div className="mx-3 my-5 h-px bg-linear-to-r from-transparent via-violet-100 to-transparent" />

          <p className="px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
            Quick Filters
          </p>
          <div className="mt-2 space-y-1" role="group" aria-label="Quick filters">
            {QUICK_FILTERS.map((item) => {
              const active =
                filter === item.key && (view === 'home' || view === 'boards')
              const Icon = item.icon
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelectFilter(item.key)}
                  aria-pressed={active}
                  className={`flex w-full items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-[13px] font-medium transition-all duration-200 ${
                    active
                      ? 'bg-white text-[#6D28D9] shadow-[0_10px_26px_-18px_rgba(124,58,237,0.6),inset_0_0_0_1px_rgba(124,58,237,0.16)]'
                      : 'text-slate-500 hover:bg-violet-50/70 hover:text-slate-800'
                  }`}
                >
                  <span
                    className={`flex size-7 shrink-0 items-center justify-center rounded-xl transition ${
                      active
                        ? 'bg-[#EDE9FE] text-[#7C3AED]'
                        : 'bg-slate-50 text-slate-400'
                    }`}
                  >
                    <Icon className="size-3.5" strokeWidth={2.2} />
                  </span>
                  <span className="flex-1">{item.label}</span>
                  <span
                    className={`min-w-6 rounded-full px-1.5 py-0.5 text-center text-[10.5px] font-bold ${
                      active
                        ? 'bg-[#EDE9FE] text-[#6D28D9]'
                        : 'text-slate-400'
                    }`}
                  >
                    {counts[item.key]}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Local-first storage summary + profile */}
        <div className="space-y-3 border-t border-violet-100/70 bg-white/50 p-4">
          <div className="rounded-2xl border border-violet-100/80 bg-linear-to-br from-[#F5F3FF] via-white to-white p-3.5">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-xl bg-white text-[#7C3AED] shadow-sm">
                <HardDrive className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[11.5px] font-bold text-slate-700">
                  พื้นที่ในเครื่อง
                </p>
                <p className="text-[10.5px] text-slate-400">
                  {formatBytes(storageBytes)} จาก 5 MB
                </p>
              </div>
              <span className="text-[10.5px] font-bold text-[#7C3AED]">
                {usagePercent}%
              </span>
            </div>
            <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-violet-100">
              <div
                className="h-full rounded-full bg-linear-to-r from-[#7C3AED] to-[#C4B5FD] transition-[width] duration-500"
                style={{ width: `${Math.max(3, usagePercent)}%` }}
              />
            </div>
          </div>

          <div className="flex items-center gap-3 px-1">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-linear-to-br from-[#7C3AED] via-[#9B6DF4] to-[#E9D5FF] text-[15px] font-bold text-white shadow-[0_10px_20px_-10px_rgba(124,58,237,0.8)]">
              {owner.initials}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12.5px] font-bold text-slate-800">
                {owner.name}
              </p>
              <p className="truncate text-[10.5px] text-slate-400">
                Personal workspace
              </p>
            </div>
            <span
              className={`size-2 rounded-full ${ACCENTS.violet.dot}`}
              title="บันทึกอัตโนมัติ"
            />
          </div>
        </div>
      </aside>
    </>
  )
}
