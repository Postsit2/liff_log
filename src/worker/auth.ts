import type { AttendanceUser, IdentityMode } from '../shared/types'

export type Env = {
  ASSETS: Fetcher
  DB?: D1Database
  FILES?: R2Bucket
  /**
   * LINE Login channel id (or a comma separated list: developing, review,
   * published). Id tokens are accepted from any listed channel.
   */
  LINE_LOGIN_CHANNEL_ID?: string
  /** Comma separated LINE user ids that may open the team page. */
  MANAGER_LINE_IDS?: string
  /** Default work start time in HH:MM (Bangkok). Defaults to 09:00. */
  WORK_START_TIME?: string
  /** Optional LINE Messaging API channel access token for push messages. */
  LINE_CHANNEL_ACCESS_TOKEN?: string
  /** Optional key for encrypting Telegram bot tokens at rest. Falls back to LINE_CHANNEL_ACCESS_TOKEN. */
  TELEGRAM_ENCRYPTION_KEY?: string
  /** Optional key for encrypting LINE channel access tokens at rest. Falls back to TELEGRAM_ENCRYPTION_KEY or LINE_CHANNEL_ACCESS_TOKEN. */
  LINE_ENCRYPTION_KEY?: string
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

function isLoopback(url: string): boolean {
  try {
    return LOOPBACK.has(new URL(url).hostname)
  } catch {
    return false
  }
}

export function channelIds(env: Env): string[] {
  return (env.LINE_LOGIN_CHANNEL_ID ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
}

export function identityMode(request: Request, env: Env): IdentityMode {
  if (channelIds(env).length > 0) return 'line'
  return isLoopback(request.url) ? 'preview' : 'setup'
}

export function managerIds(env: Env): string[] {
  return (env.MANAGER_LINE_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
}

type VerifyResponse = {
  sub?: string
  name?: string
  picture?: string
  exp?: number
}

/**
 * Verify a LIFF id token with LINE. The response is cached for the token
 * lifetime so that repeated API calls do not hit LINE every time.
 */
const verified = new Map<string, { user: AttendanceUser; expires: number }>()

async function verifyIdToken(
  idToken: string,
  channelId: string,
): Promise<AttendanceUser | null> {
  const cacheKey = `${channelId}:${idToken}`
  const cached = verified.get(cacheKey)
  if (cached && cached.expires > Date.now()) return cached.user

  let response: Response
  try {
    response = await fetch('https://api.line.me/oauth2/v2.1/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ id_token: idToken, client_id: channelId }),
    })
  } catch {
    return null
  }
  if (!response.ok) return null

  const data = (await response.json().catch(() => null)) as VerifyResponse | null
  if (!data?.sub) return null
  if (data.exp && data.exp * 1000 <= Date.now()) return null

  const user: AttendanceUser = {
    id: data.sub,
    name: data.name || 'พนักงาน',
    ...(data.picture ? { picture: data.picture } : {}),
  }
  const expires = data.exp ? data.exp * 1000 : Date.now() + 10 * 60_000
  if (verified.size > 500) verified.clear()
  verified.set(cacheKey, { user, expires })
  return user
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization')
  if (!header?.startsWith('Bearer ')) return null
  const token = header.slice(7).trim()
  return token ? token : null
}

export async function currentUser(
  request: Request,
  env: Env,
): Promise<AttendanceUser | null> {
  const channels = channelIds(env)
  if (channels.length > 0) {
    const token = bearerToken(request)
    if (!token) return null
    for (const channelId of channels) {
      const user = await verifyIdToken(token, channelId)
      if (user) return user
    }
    return null
  }
  // Development identity. It never activates on a hosted origin.
  return isLoopback(request.url)
    ? { id: 'local-preview', name: 'พนักงานทดลอง' }
    : null
}
