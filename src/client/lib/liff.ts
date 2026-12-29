export type LiffProfile = {
  userId: string
  displayName: string
  pictureUrl?: string
}

export type LiffSession = {
  profile: LiffProfile
  idToken: string
}

type LiffSdk = {
  init(options: { liffId: string; withLoginOnExternalBrowser?: boolean }): Promise<void>
  isInClient?(): boolean
  getProfile(): Promise<LiffProfile>
  getIDToken(): string | null
}

declare global {
  interface Window {
    liff?: LiffSdk
  }
}

const LIFF_ID = ((import.meta.env.VITE_LIFF_ID as string | undefined)?.trim() || '2013465452-8Pr1w2Me')

function loadSdk(): Promise<LiffSdk> {
  if (window.liff) return Promise.resolve(window.liff)
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://static.line-scdn.net/liff/edge/2/sdk.js'
    script.async = true
    script.onload = () =>
      window.liff ? resolve(window.liff) : reject(new Error('LIFF SDK ไม่พร้อมใช้งาน'))
    script.onerror = () => reject(new Error('โหลด LINE LIFF SDK ไม่สำเร็จ'))
    document.head.appendChild(script)
  })
}

let pending: Promise<LiffSession | null> | null = null

async function connect(): Promise<LiffSession | null> {
  if (!LIFF_ID) return null
  const sdk = await loadSdk()
  await sdk.init({ liffId: LIFF_ID, withLoginOnExternalBrowser: true })
  const inClient = sdk.isInClient?.() ?? false
  const idToken = sdk.getIDToken()

  // In an external browser, redirect through the LIFF URL so LINE can attach
  // the login credentials automatically.
  if (!idToken && !inClient && LIFF_ID) {
    window.location.replace(`https://liff.line.me/${LIFF_ID}${window.location.search}`)
    return null
  }
  if (!idToken) return null

  const profile = await sdk.getProfile()
  return { profile, idToken }
}

export function connectLiff(): Promise<LiffSession | null> {
  if (pending) return pending
  const promise = connect().catch((error: unknown) => {
    pending = null
    throw error
  })
  // Allow another attempt when login did not complete.
  promise.then((result) => {
    if (!result) pending = null
  })
  pending = promise
  return promise
}
