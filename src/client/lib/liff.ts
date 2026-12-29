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
  isLoggedIn(): boolean
  login(options?: { scope?: string; redirectUri?: string }): void
  logout?(): void
  getProfile(): Promise<LiffProfile>
  getIDToken(): string | null
}

declare global {
  interface Window {
    liff?: LiffSdk
  }
}

const LIFF_ID = (import.meta.env.VITE_LIFF_ID as string | undefined)?.trim()

/** True when a LIFF id was set at build time. */
export const hasLiffId = Boolean(LIFF_ID)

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
  const inClient = typeof sdk.isInClient === 'function' ? sdk.isInClient() : false

  // External browser: make sure we redirect to LINE login when needed.
  if (!inClient && !sdk.isLoggedIn()) {
    console.warn('[LIFF] not logged in in external browser; calling login()')
    sdk.login({ scope: 'openid profile' })
    return null
  }

  // In the LINE app the user should already be logged in after init. If not,
  // there is nothing more we can do automatically.
  if (!sdk.isLoggedIn()) {
    console.warn('[LIFF] not logged in (in client); cannot auto-login')
    return null
  }

  const [profile, idToken] = await Promise.all([
    sdk.getProfile(),
    Promise.resolve(sdk.getIDToken()),
  ])
  if (!idToken) {
    console.error(
      '[LIFF] getIDToken() returned null. Add the "openid" scope to the LIFF app in LINE Console.',
    )
    // Try to force a fresh consent that includes the openid scope.
    if (!inClient) {
      try {
        sdk.logout?.()
      } catch {
        // ignore
      }
      sdk.login({ scope: 'openid profile' })
    }
    return null
  }
  console.log('[LIFF] signed in as', profile.userId, 'idToken present')
  return { profile, idToken }
}

/** Connects to LINE LIFF. Returns null when not configured or not signed in. */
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
