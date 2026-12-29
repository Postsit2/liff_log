import { createApp, runDailyNotify } from './app'
import { ensureSchema, insertErrorLog } from './db'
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
    } catch (error) {
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'worker.fetch.unhandled',
          url: request.url,
          method: request.method,
          error:
            error instanceof Error
              ? { name: error.name, message: error.message, stack: error.stack }
              : String(error),
        }),
      )
      const db = env.DB
      if (db) {
        try {
          await ensureSchema(db)
          await insertErrorLog(db, {
            event: 'worker.fetch.unhandled',
            path: new URL(request.url).pathname,
            method: request.method,
            userId: null,
            error,
          })
        } catch {
          // Best-effort persistence.
        }
      }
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