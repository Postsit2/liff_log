import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Filter,
  FolderPlus,
  Plus,
  SearchX,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react'
import type {
  Board,
  BoardItem,
  PinoraState,
  QuickFilter,
  ViewKey,
} from '../shared/types'
import { AddCard } from './components/AddCard'
import { BoardCard, type BoardCardMode } from './components/BoardCard'
import { BoardDrawer } from './components/BoardDrawer'
import { ConfirmDialog } from './components/ConfirmDialog'
import { Hero } from './components/Hero'
import { NewBoardModal, type BoardDraft } from './components/NewBoardModal'
import { QUICK_FILTERS, Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import {
  countActiveItems,
  getBoardImages,
  getTasks,
  makeId,
  TYPE_META,
} from './lib/helpers'
import { estimateStateSize, localPinoraRepository } from './lib/storage'

type ToastTone = 'success' | 'warning' | 'error'

type ToastState = {
  id: number
  message: string
  tone: ToastTone
}

type ConfirmState = {
  kind: 'trash' | 'deleteForever' | 'emptyTrash'
  boardId?: string
  title: string
  message: string
  confirmLabel: string
}

type EditorState =
  | { mode: 'create' }
  | { mode: 'edit'; boardId: string }
  | null

type EmptyStateProps = {
  icon: LucideIcon
  title: string
  description: string
  actionLabel?: string
  onAction?: () => void
}

const TOAST_STYLES: Record<
  ToastTone,
  { box: string; iconBox: string; icon: LucideIcon }
> = {
  success: {
    box: 'border-violet-100 bg-white/95 text-slate-700',
    iconBox: 'bg-[#EDE9FE] text-[#7C3AED]',
    icon: CheckCircle2,
  },
  warning: {
    box: 'border-amber-200 bg-amber-50/95 text-amber-900',
    iconBox: 'bg-amber-100 text-amber-600',
    icon: AlertTriangle,
  },
  error: {
    box: 'border-rose-200 bg-rose-50/95 text-rose-800',
    iconBox: 'bg-rose-100 text-rose-600',
    icon: AlertCircle,
  },
}

function modeOf(board: Board): BoardCardMode {
  if (board.deletedAt) return 'trashed'
  if (board.archived) return 'archived'
  return 'active'
}

function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  return (
    <div className="animate-card-in rounded-[30px] border border-white/90 bg-white/70 px-6 py-12 text-center shadow-[0_24px_60px_-40px_rgba(76,29,149,0.4)] backdrop-blur-xl sm:px-10">
      <span className="mx-auto flex size-16 items-center justify-center rounded-[24px] bg-linear-to-br from-[#EDE9FE] to-white text-[#7C3AED] shadow-[0_16px_36px_-20px_rgba(124,58,237,0.55)] ring-1 ring-violet-100">
        <Icon className="size-7" strokeWidth={1.9} />
      </span>
      <h3 className="mt-5 text-[19px] font-extrabold tracking-[-0.025em] text-slate-900">
        {title}
      </h3>
      <p className="mx-auto mt-2 max-w-[440px] text-[13px] leading-[1.85] text-slate-500">
        {description}
      </p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-linear-to-r from-[#7C3AED] to-[#9366F3] px-5 text-[13px] font-bold text-white shadow-[0_14px_30px_-12px_rgba(124,58,237,0.85)] transition-all duration-200 hover:-translate-y-0.5"
        >
          <Plus className="size-4" strokeWidth={2.6} />
          {actionLabel}
        </button>
      )}
    </div>
  )
}

export function App() {
  const [state, setState] = useState<PinoraState>(() =>
    localPinoraRepository.load(),
  )
  const [view, setView] = useState<ViewKey>('home')
  const [filter, setFilter] = useState<QuickFilter>('all')
  const [query, setQuery] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [drawerBoardId, setDrawerBoardId] = useState<string | null>(null)
  const [editor, setEditor] = useState<EditorState>(null)
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const [toast, setToast] = useState<ToastState | null>(null)
  const [persistFailed, setPersistFailed] = useState(false)

  const persistFailedRef = useRef(false)
  const toastTimer = useRef<number | null>(null)
  const searchRef: RefObject<HTMLInputElement | null> = useRef(null)

  const pushToast = useCallback((message: string, tone: ToastTone = 'success') => {
    setToast({ id: Date.now(), message, tone })
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 3600)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current)
    }
  }, [])

  /* ------------------------------ persistence ----------------------------- */

  useEffect(() => {
    try {
      localPinoraRepository.save(state)
      persistFailedRef.current = false
      setPersistFailed(false)
    } catch {
      if (!persistFailedRef.current) {
        persistFailedRef.current = true
        setPersistFailed(true)
        pushToast(
          'บันทึกในเครื่องไม่สำเร็จ — พื้นที่อาจเต็ม ลองลบรูปขนาดใหญ่ออกจากบอร์ดก่อน',
          'error',
        )
      }
    }
  }, [state, pushToast])

  /* -------------------------- derived board groups ------------------------- */

  const counts = useMemo(() => countActiveItems(state.boards), [state.boards])

  const activeBoards = useMemo(
    () => state.boards.filter((board) => !board.archived && !board.deletedAt),
    [state.boards],
  )
  const archivedBoards = useMemo(
    () =>
      state.boards
        .filter((board) => board.archived && !board.deletedAt)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [state.boards],
  )
  const trashedBoards = useMemo(
    () =>
      state.boards
        .filter((board) => Boolean(board.deletedAt))
        .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0)),
    [state.boards],
  )

  const isLibraryView = view === 'home' || view === 'boards'
  const showHero = view === 'home'
  const trimmedQuery = query.trim()
  const searchTerm = trimmedQuery.toLowerCase()

  const baseBoards =
    view === 'archive'
      ? archivedBoards
      : view === 'trash'
        ? trashedBoards
        : activeBoards

  const filteredBoards = useMemo(() => {
    return baseBoards.filter((board) => {
      if (
        isLibraryView &&
        filter !== 'all' &&
        !board.items.some((item) => item.type === filter)
      ) {
        return false
      }
      if (!searchTerm) return true

      const haystack = [
        board.title,
        board.description,
        board.category,
        ...board.items.flatMap((item) => [
          item.title,
          item.description ?? '',
          item.url ?? '',
          item.fileName ?? '',
        ]),
      ]
        .join('\n')
        .toLowerCase()
      return haystack.includes(searchTerm)
    })
  }, [baseBoards, isLibraryView, filter, searchTerm])

  const heroStats = useMemo(() => {
    const tasks = activeBoards.flatMap((board) => getTasks(board))
    const covers = activeBoards
      .map((board) => getBoardImages(board)[0])
      .filter((value): value is string => Boolean(value))
      .slice(0, 3)
    return {
      itemCount: counts.all,
      completedTasks: tasks.filter((task) => task.completed).length,
      totalTasks: tasks.length,
      covers,
    }
  }, [activeBoards, counts.all])

  const storageBytes = useMemo(() => estimateStateSize(state), [state])
  const drawerBoard = drawerBoardId
    ? state.boards.find((board) => board.id === drawerBoardId)
    : undefined
  const editingBoard =
    editor?.mode === 'edit'
      ? state.boards.find((board) => board.id === editor.boardId)
      : undefined

  /* ------------------------------- shortcuts ------------------------------- */

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault()
        setSidebarOpen(false)
        setDrawerBoardId(null)
        setEditor(null)
        setConfirm(null)
        window.setTimeout(() => {
          searchRef.current?.focus()
          searchRef.current?.select()
        }, 30)
        return
      }

      if (event.key === 'Escape') {
        if (confirm) {
          setConfirm(null)
        } else if (editor) {
          setEditor(null)
        } else if (drawerBoardId) {
          setDrawerBoardId(null)
        } else if (sidebarOpen) {
          setSidebarOpen(false)
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [confirm, editor, drawerBoardId, sidebarOpen])

  const overlayOpen = Boolean(
    sidebarOpen || drawerBoardId || editor || confirm,
  )
  useEffect(() => {
    if (!overlayOpen) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [overlayOpen])

  /* ------------------------------- navigation ------------------------------ */

  const selectView = (next: ViewKey) => {
    setView(next)
    setFilter('all')
    setQuery('')
    setSidebarOpen(false)
  }

  const selectFilter = (next: QuickFilter) => {
    setFilter(next)
    if (!isLibraryView) {
      setView('home')
      setQuery('')
    }
    setSidebarOpen(false)
  }

  const clearSearch = () => {
    setQuery('')
    window.setTimeout(() => searchRef.current?.focus(), 20)
  }

  /* ------------------------------ board actions ---------------------------- */

  const openNewBoard = () => {
    setSidebarOpen(false)
    setEditor({ mode: 'create' })
  }

  const openEditBoard = (boardId: string) => {
    setEditor({ mode: 'edit', boardId })
  }

  const handleBoardSubmit = (draft: BoardDraft) => {
    const now = Date.now()
    const cleanTitle = draft.title.trim()
    const cleanCategory = draft.category.trim() || 'Personal'

    if (editor?.mode === 'edit') {
      const boardId = editor.boardId
      setState((previous) => ({
        ...previous,
        boards: previous.boards.map((board) =>
          board.id === boardId
            ? {
                ...board,
                title: cleanTitle,
                description: draft.description.trim(),
                category: cleanCategory,
                accent: draft.accent,
                cover: draft.cover,
                updatedAt: now,
              }
            : board,
        ),
      }))
      pushToast('บันทึกการแก้ไขบอร์ดแล้ว')
    } else {
      const board: Board = {
        id: makeId(),
        title: cleanTitle,
        description: draft.description.trim(),
        category: cleanCategory,
        accent: draft.accent,
        cover: draft.cover,
        items: [],
        archived: false,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      }
      setState((previous) => ({ ...previous, boards: [board, ...previous.boards] }))
      setView('home')
      setFilter('all')
      setQuery('')
      pushToast(`สร้างบอร์ด “${cleanTitle}” แล้ว`)
    }
    setEditor(null)
  }

  const toggleTask = (boardId: string, taskId: string) => {
    const now = Date.now()
    setState((previous) => ({
      ...previous,
      boards: previous.boards.map((board) =>
        board.id === boardId
          ? {
              ...board,
              updatedAt: now,
              items: board.items.map((item) =>
                item.id === taskId && item.type === 'task'
                  ? { ...item, completed: !item.completed }
                  : item,
              ),
            }
          : board,
      ),
    }))
  }

  const addQuickItems = (
    boardId: string | null,
    items: BoardItem[],
    warnings: string[] = [],
  ) => {
    if (items.length === 0) {
      if (warnings.length > 0) pushToast(warnings[0]!, 'warning')
      return
    }

    const now = Date.now()
    const existingBoard = boardId
      ? state.boards.find(
          (board) =>
            board.id === boardId && !board.archived && !board.deletedAt,
        )
      : undefined

    setState((previous) => {
      let boards = previous.boards
      let targetId = existingBoard?.id

      if (!targetId) {
        targetId = makeId()
        const quickBoard: Board = {
          id: targetId,
          title: 'Quick Saves',
          description: 'ลิงก์ รูปภาพ วิดีโอ และไฟล์ที่บันทึกด่วนไว้ในกล่องนี้',
          category: 'Inbox · Quick Save',
          accent: 'violet',
          items: [],
          archived: false,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        }
        boards = [quickBoard, ...boards]
      }

      const destinationId = targetId
      return {
        ...previous,
        boards: boards.map((board) =>
          board.id === destinationId
            ? {
                ...board,
                items: [...board.items, ...items],
                updatedAt: now,
              }
            : board,
        ),
      }
    })

    if (warnings.length > 0) {
      pushToast(
        `${warnings[0]} · บันทึกแล้ว ${items.length} รายการ`,
        'warning',
      )
    } else if (existingBoard) {
      pushToast(`บันทึก ${items.length} รายการลง ${existingBoard.title} แล้ว`)
    } else {
      pushToast(
        `สร้างบอร์ด Quick Saves และบันทึก ${items.length} รายการแล้ว`,
      )
    }
  }

  const addSingleItem = (boardId: string, item: BoardItem) => {
    const now = Date.now()
    const boardTitle =
      state.boards.find((board) => board.id === boardId)?.title ?? 'บอร์ด'
    setState((previous) => ({
      ...previous,
      boards: previous.boards.map((board) =>
        board.id === boardId
          ? { ...board, items: [...board.items, item], updatedAt: now }
          : board,
      ),
    }))
    pushToast(`เพิ่มรายการลง ${boardTitle} แล้ว`)
  }

  const removeItem = (boardId: string, itemId: string) => {
    const now = Date.now()
    setState((previous) => ({
      ...previous,
      boards: previous.boards.map((board) =>
        board.id === boardId
          ? {
              ...board,
              items: board.items.filter((item) => item.id !== itemId),
              updatedAt: now,
            }
          : board,
      ),
    }))
    pushToast('ลบรายการออกจากบอร์ดแล้ว')
  }

  const archiveBoard = (boardId: string) => {
    const board = state.boards.find((item) => item.id === boardId)
    if (!board || board.archived || board.deletedAt) return
    const now = Date.now()
    setState((previous) => ({
      ...previous,
      boards: previous.boards.map((item) =>
        item.id === boardId
          ? { ...item, archived: true, updatedAt: now }
          : item,
      ),
    }))
    pushToast(`เก็บ “${board.title}” ไว้ใน Archive แล้ว · กู้คืนได้ทุกเมื่อ`)
  }

  const restoreBoard = (boardId: string) => {
    const board = state.boards.find((item) => item.id === boardId)
    if (!board) return
    const now = Date.now()
    setState((previous) => ({
      ...previous,
      boards: previous.boards.map((item) =>
        item.id === boardId
          ? { ...item, archived: false, deletedAt: null, updatedAt: now }
          : item,
      ),
    }))
    pushToast(`นำ “${board.title}” กลับไป My Boards แล้ว`)
  }

  const requestDeleteBoard = (boardId: string) => {
    const board = state.boards.find((item) => item.id === boardId)
    if (!board) return
    if (board.deletedAt) {
      setConfirm({
        kind: 'deleteForever',
        boardId,
        title: 'ลบบอร์ดถาวร?',
        message: `“${board.title}” และรายการทั้งหมดจะถูกลบอย่างถาวร กู้คืนไม่ได้`,
        confirmLabel: 'ลบถาวร',
      })
    } else {
      setConfirm({
        kind: 'trash',
        boardId,
        title: 'ย้ายบอร์ดไปที่ Trash?',
        message: `“${board.title}” จะถูกย้ายไป Trash และกู้คืนได้ภายหลัง`,
        confirmLabel: 'ย้ายไป Trash',
      })
    }
  }

  const requestEmptyTrash = () => {
    if (trashedBoards.length === 0) return
    setConfirm({
      kind: 'emptyTrash',
      title: 'ล้าง Trash ทั้งหมด?',
      message: `บอร์ด ${trashedBoards.length} บอร์ดใน Trash และรายการทั้งหมดจะถูกลบอย่างถาวร กู้คืนไม่ได้`,
      confirmLabel: 'ลบทั้งหมด',
    })
  }

  const handleConfirm = () => {
    const action = confirm
    if (!action) return
    setConfirm(null)
    const now = Date.now()
    const board = action.boardId
      ? state.boards.find((item) => item.id === action.boardId)
      : undefined

    if (action.kind === 'trash' && action.boardId) {
      setState((previous) => ({
        ...previous,
        boards: previous.boards.map((item) =>
          item.id === action.boardId
            ? { ...item, deletedAt: now, updatedAt: now }
            : item,
        ),
      }))
      pushToast(
        `ย้าย “${board?.title ?? 'บอร์ด'}” ไปที่ Trash แล้ว · กู้คืนได้ภายหลัง`,
      )
      return
    }

    if (action.kind === 'deleteForever' && action.boardId) {
      setState((previous) => ({
        ...previous,
        boards: previous.boards.filter(
          (item) => item.id !== action.boardId,
        ),
      }))
      if (drawerBoardId === action.boardId) setDrawerBoardId(null)
      if (editor?.mode === 'edit' && editor.boardId === action.boardId) {
        setEditor(null)
      }
      pushToast(`ลบบอร์ด “${board?.title ?? 'บอร์ด'}” อย่างถาวรแล้ว`)
      return
    }

    if (action.kind === 'emptyTrash') {
      const removedCount = state.boards.filter((item) => item.deletedAt).length
      setState((previous) => ({
        ...previous,
        boards: previous.boards.filter((item) => !item.deletedAt),
      }))
      if (drawerBoardId) {
        const openBoard = state.boards.find((item) => item.id === drawerBoardId)
        if (openBoard?.deletedAt) setDrawerBoardId(null)
      }
      pushToast(`ล้าง Trash แล้ว ${removedCount} บอร์ด`)
    }
  }

  /* -------------------------------- headings ------------------------------- */

  const showAddCard = isLibraryView && trimmedQuery.length === 0

  let sectionTitle =
    view === 'boards' ? 'My Boards' : 'บอร์ดของคุณ'
  let sectionSubtitle = `${filteredBoards.length} บอร์ด · คลิกการ์ดเพื่อเปิดดูเช็กลิสต์และรายการทั้งหมด`

  if (trimmedQuery) {
    sectionTitle = 'ผลการค้นหา'
    sectionSubtitle = `พบ ${filteredBoards.length} บอร์ด สำหรับ “${trimmedQuery}”`
  } else if (filter !== 'all') {
    sectionTitle = TYPE_META[filter].plural
    sectionSubtitle = `กำลังแสดง ${filteredBoards.length} บอร์ดที่มีรายการประเภท ${TYPE_META[filter].label}`
  }

  const archivePageSubtitle = trimmedQuery
    ? `พบ ${filteredBoards.length} บอร์ดจากคำค้นหา “${trimmedQuery}” ใน Archive`
    : 'บอร์ดที่คุณเก็บเข้าคลังจะไม่แสดงใน Home หรือ My Boards แต่ยังกลับมาใช้งานได้ทุกเมื่อ'
  const trashPageSubtitle = trimmedQuery
    ? `พบ ${filteredBoards.length} บอร์ดจากคำค้นหา “${trimmedQuery}” ใน Trash`
    : 'บอร์ดที่ถูกลบจะพักอยู่ที่นี่ก่อนลบถาวร คุณกู้คืนได้ทุกเมื่อ'

  let emptyState: EmptyStateProps
  if (trimmedQuery) {
    emptyState = {
      icon: SearchX,
      title: 'ไม่พบสิ่งที่คุณค้นหา',
      description:
        'ลองใช้คำอื่นที่สั้นลง หรือค้นหาจากชื่อลิงก์ ชื่อไฟล์ และข้อความในโน้ตก็ได้',
      actionLabel: 'ล้างคำค้นหา',
      onAction: clearSearch,
    }
  } else if (isLibraryView && filter !== 'all') {
    emptyState = {
      icon: Filter,
      title: `ยังไม่มี${TYPE_META[filter].plural}ในบอร์ดของคุณ`,
      description:
        'ลองล้างตัวกรอง หรือลากไฟล์ประเภทนี้มาวางในช่อง Add New Card เพื่อเพิ่มรายการแรกได้ทันที',
      actionLabel: 'ดูทุกรายการ',
      onAction: () => setFilter('all'),
    }
  } else if (view === 'archive') {
    emptyState = {
      icon: Archive,
      title: 'ยังไม่มีบอร์ดใน Archive',
      description:
        'เมื่อคุณเก็บบอร์ดเข้าคลัง บอร์ดนั้นจะมาอยู่ที่นี่และกลับไปที่ My Boards ได้ทุกเมื่อ',
      actionLabel: 'ไปที่ My Boards',
      onAction: () => selectView('boards'),
    }
  } else if (view === 'trash') {
    emptyState = {
      icon: Trash2,
      title: 'Trash ว่างเปล่า',
      description:
        'บอร์ดที่ถูกลบจะอยู่ที่นี่ก่อนลบถาวร คุณกู้คืนได้ตลอดเวลา และล้าง Trash ได้เมื่อมั่นใจแล้ว',
      actionLabel: 'ไปที่ My Boards',
      onAction: () => selectView('boards'),
    }
  } else {
    emptyState = {
      icon: FolderPlus,
      title: 'เริ่มต้น Second Brain ของคุณ',
      description:
        'สร้างบอร์ดแรก หรือลากลิงก์ รูปภาพ และไฟล์มาวางในช่อง Add New Card เพื่อบันทึกด่วนได้ทันที',
      actionLabel: 'สร้างบอร์ดแรก',
      onAction: openNewBoard,
    }
  }

  const toastStyle = toast ? TOAST_STYLES[toast.tone] : null
  const ToastIcon = toastStyle?.icon

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#FCFAFF] text-slate-800">
      {/* Soft ambient background */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      >
        <div className="absolute -right-32 -top-44 size-[540px] rounded-full bg-[#EDE9FE]/85 blur-3xl" />
        <div className="absolute -left-48 top-1/3 size-[440px] rounded-full bg-[#FAE8FF]/55 blur-3xl" />
        <div className="absolute -bottom-48 right-1/4 size-[400px] rounded-full bg-[#E0F2FE]/45 blur-3xl" />
      </div>

      <Sidebar
        open={sidebarOpen}
        view={view}
        filter={filter}
        counts={counts}
        activeBoardCount={activeBoards.length}
        archiveCount={archivedBoards.length}
        trashCount={trashedBoards.length}
        owner={state.owner}
        storageBytes={storageBytes}
        onClose={() => setSidebarOpen(false)}
        onNewBoard={openNewBoard}
        onSelectView={selectView}
        onSelectFilter={selectFilter}
      />

      <div className="relative z-10 lg:pl-[282px]">
        <TopBar
          query={query}
          onQueryChange={setQuery}
          inputRef={searchRef}
          onMenu={() => setSidebarOpen(true)}
          persistFailed={persistFailed}
          owner={state.owner}
        />

        <main className="mx-auto w-full max-w-[1600px] px-4 pb-12 pt-5 sm:px-6 md:px-7 lg:px-9 lg:pt-7">
          {showHero && (
            <Hero
              owner={state.owner}
              boardCount={activeBoards.length}
              itemCount={heroStats.itemCount}
              completedTasks={heroStats.completedTasks}
              totalTasks={heroStats.totalTasks}
              storageBytes={storageBytes}
              covers={heroStats.covers}
            />
          )}

          {/* Mobile / tablet quick filters */}
          {isLibraryView && (
            <div
              role="group"
              aria-label="Quick filters"
              className={`no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:hidden ${
                showHero ? 'mt-5' : 'mt-1'
              }`}
            >
              {QUICK_FILTERS.map((item) => {
                const Icon = item.icon
                const active = filter === item.key
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(item.key)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-2 text-[11.5px] font-semibold transition ${
                      active
                        ? 'border-transparent bg-linear-to-r from-[#7C3AED] to-[#9366F3] text-white shadow-[0_12px_24px_-14px_rgba(124,58,237,0.9)]'
                        : 'border-violet-100 bg-white/75 text-slate-500 hover:bg-white hover:text-slate-700'
                    }`}
                  >
                    <Icon className="size-3.5" />
                    {item.label}
                    <span
                      className={`ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-violet-50 text-[#7C3AED]'
                      }`}
                    >
                      {counts[item.key]}
                    </span>
                  </button>
                )
              })}
            </div>
          )}

          {/* Archive / Trash page heading */}
          {!isLibraryView && (
            <section
              className={`mb-6 flex flex-col gap-4 rounded-[28px] border p-5 shadow-[0_24px_60px_-44px_rgba(76,29,149,0.35)] backdrop-blur-xl sm:flex-row sm:items-center sm:justify-between sm:p-6 ${
                view === 'trash'
                  ? 'border-rose-100/80 bg-linear-to-br from-rose-50/80 via-white to-white'
                  : 'border-amber-100/80 bg-linear-to-br from-amber-50/70 via-white to-white'
              }`}
            >
              <div className="flex items-start gap-4">
                <span
                  className={`flex size-12 shrink-0 items-center justify-center rounded-2xl shadow-sm ${
                    view === 'trash'
                      ? 'bg-rose-100 text-rose-500'
                      : 'bg-amber-100 text-amber-600'
                  }`}
                >
                  {view === 'trash' ? (
                    <Trash2 className="size-5" />
                  ) : (
                    <Archive className="size-5" />
                  )}
                </span>
                <div>
                  <h1 className="text-[26px] font-extrabold tracking-[-0.03em] text-slate-900 sm:text-[30px]">
                    {view === 'trash' ? 'Trash' : 'Archive'}
                  </h1>
                  <p className="mt-1.5 max-w-[560px] text-[12.5px] leading-[1.8] text-slate-500">
                    {view === 'trash'
                      ? trashPageSubtitle
                      : archivePageSubtitle}
                  </p>
                </div>
              </div>

              {view === 'trash' && trashedBoards.length > 0 && (
                <button
                  type="button"
                  onClick={requestEmptyTrash}
                  className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl border border-rose-200 bg-white/80 px-4 text-[12.5px] font-bold text-rose-600 transition hover:bg-rose-50"
                >
                  <Trash2 className="size-4" />
                  ล้าง Trash
                </button>
              )}
            </section>
          )}

          {/* Library heading */}
          {isLibraryView && (
            <div
              className={`flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between ${
                showHero ? 'mt-4 lg:mt-8' : 'mt-5 lg:mt-1'
              }`}
            >
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-[21px] font-extrabold tracking-[-0.025em] text-slate-900 sm:text-[22px]">
                    {sectionTitle}
                  </h2>
                  <span className="rounded-full border border-violet-100 bg-white px-2.5 py-1 text-[10.5px] font-bold text-[#7C3AED] shadow-sm">
                    {filteredBoards.length}
                  </span>
                </div>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-400">
                  {sectionSubtitle}
                </p>
              </div>

              {trimmedQuery ? (
                <button
                  type="button"
                  onClick={clearSearch}
                  className="inline-flex h-9 w-fit shrink-0 items-center gap-1.5 rounded-full border border-violet-100 bg-white/80 px-3.5 text-[11.5px] font-semibold text-slate-500 transition hover:bg-white hover:text-[#6D28D9]"
                >
                  <X className="size-3.5" />
                  ล้างการค้นหา
                </button>
              ) : filter !== 'all' ? (
                <button
                  type="button"
                  onClick={() => setFilter('all')}
                  className="inline-flex h-9 w-fit shrink-0 items-center gap-1.5 rounded-full border border-violet-100 bg-white/80 px-3.5 text-[11.5px] font-semibold text-slate-500 transition hover:bg-white hover:text-[#6D28D9]"
                >
                  <X className="size-3.5" />
                  ล้างตัวกรอง
                </button>
              ) : null}
            </div>
          )}

          {/* Masonry board area */}
          <div className={isLibraryView ? 'mt-4 lg:mt-5' : 'mt-5'}>
            {filteredBoards.length > 0 ? (
              <div className="columns-1 gap-5 md:columns-2 xl:columns-3">
                {filteredBoards.map((board, index) => (
                  <BoardCard
                    key={board.id}
                    board={board}
                    index={index}
                    mode={modeOf(board)}
                    onOpen={setDrawerBoardId}
                    onToggleTask={toggleTask}
                    onEdit={openEditBoard}
                    onArchive={archiveBoard}
                    onRestore={restoreBoard}
                    onDelete={requestDeleteBoard}
                    onDeleteForever={requestDeleteBoard}
                  />
                ))}

                {showAddCard && (
                  <AddCard boards={activeBoards} onSave={addQuickItems} />
                )}
              </div>
            ) : (
              <div className="space-y-6">
                <EmptyState {...emptyState} />
                {showAddCard && (
                  <div className="mx-auto w-full max-w-[420px]">
                    <AddCard boards={activeBoards} onSave={addQuickItems} />
                  </div>
                )}
              </div>
            )}
          </div>
        </main>

        <footer className="mx-auto flex w-full max-w-[1600px] flex-col items-center justify-between gap-2 px-4 pb-8 text-center text-[11px] font-medium text-slate-400 sm:flex-row sm:px-6 sm:text-left md:px-7 lg:px-9">
          <span>
            <span className="font-extrabold tracking-[-0.02em] text-slate-500">
              Pinora
            </span>{' '}
            · Save it. Keep it. Find it.
          </span>
          <span>ข้อมูลของคุณถูกบันทึกไว้ในเบราว์เซอร์นี้โดยอัตโนมัติ</span>
        </footer>
      </div>

      {/* Board detail drawer */}
      {drawerBoard && (
        <BoardDrawer
          board={drawerBoard}
          mode={modeOf(drawerBoard)}
          onClose={() => setDrawerBoardId(null)}
          onToggleTask={toggleTask}
          onAddItem={addSingleItem}
          onRemoveItem={removeItem}
          onEdit={openEditBoard}
          onArchive={archiveBoard}
          onRestore={restoreBoard}
          onDelete={requestDeleteBoard}
          onDeleteForever={requestDeleteBoard}
        />
      )}

      {/* Create / edit board modal */}
      {editor && (editor.mode === 'create' || editingBoard) && (
        <NewBoardModal
          key={editor.mode === 'edit' ? editor.boardId : 'create'}
          mode={editor.mode}
          initial={
            editingBoard
              ? {
                  title: editingBoard.title,
                  description: editingBoard.description,
                  category: editingBoard.category,
                  accent: editingBoard.accent,
                  cover: editingBoard.cover,
                }
              : undefined
          }
          onClose={() => setEditor(null)}
          onSubmit={handleBoardSubmit}
        />
      )}

      {/* Delete confirmations */}
      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          onCancel={() => setConfirm(null)}
          onConfirm={handleConfirm}
        />
      )}

      {/* Toast */}
      {toast && toastStyle && ToastIcon && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[90] flex justify-center px-4 sm:bottom-6 sm:left-auto sm:right-6 sm:inset-x-auto sm:justify-end sm:px-0">
          <div
            key={toast.id}
            role="status"
            aria-live="polite"
            className={`animate-toast-in pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl border px-4 py-3.5 text-[12.5px] font-semibold leading-relaxed shadow-[0_26px_60px_-24px_rgba(76,29,149,0.5)] backdrop-blur-xl sm:w-auto sm:max-w-md ${toastStyle.box}`}
          >
            <span
              className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-xl ${toastStyle.iconBox}`}
            >
              <ToastIcon className="size-4" />
            </span>
            <span className="pt-0.5">{toast.message}</span>
          </div>
        </div>
      )}
    </div>
  )
}

export default App
