import { createApp, runDailyNotify } from './app'
import type { Env } from './auth'

const app = createApp()

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    try {
      return await app.fetch(request, env, ctx)
    } catch {
      return Response.json(
        { error: 'ระบบไม่พร้อมใช้งาน กรุณาลองอีกครั้ง' },
        { status: 503, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }
  },
  async scheduled(
    _event: ScheduledEvent,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(runDailyNotify(env))
  },
}