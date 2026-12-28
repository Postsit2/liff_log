export type Note = {
  id: string
  content: string
  createdAt: number
  updatedAt: number
}
export type Session = {
  user: { sub: string; name?: string; email?: string } | null
  mode: 'local' | 'freebuff' | 'setup'
  database: boolean
}

/* -------------------------------------------------------------------------- */
/*                              Pinora data model                             */
/* -------------------------------------------------------------------------- */

export type ItemType = 'image' | 'video' | 'file' | 'link' | 'task' | 'note'

export type AccentKey =
  | 'violet'
  | 'indigo'
  | 'rose'
  | 'amber'
  | 'sky'
  | 'emerald'

export type BoardItem = {
  id: string
  type: ItemType
  title: string
  description?: string
  url?: string
  /** Image URL or a resized data URL saved from an upload / paste. */
  image?: string
  fileName?: string
  fileSize?: number
  completed?: boolean
  createdAt: number
}

export type Board = {
  id: string
  title: string
  description: string
  category: string
  accent: AccentKey
  cover?: string
  items: BoardItem[]
  archived: boolean
  deletedAt: number | null
  createdAt: number
  updatedAt: number
}

export type PinoraState = {
  version: 1
  owner: {
    name: string
    email: string
    initials: string
  }
  boards: Board[]
}

export type ViewKey = 'home' | 'boards' | 'archive' | 'trash'
export type QuickFilter = 'all' | ItemType
