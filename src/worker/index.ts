import { createApp, notifyErrorAlert, runDailyNotify, runDailyBackup, runMonthlyPayrollExport } from './app'
import { recordError } from './db'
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
      await recordError(env.DB, {
        event: 'worker.fetch.unhandled',
        path: new URL(request.url).pathname,
        method: request.method,
        error,
      })
      await notifyErrorAlert(
        env,
        'worker.fetch.unhandled',
        new URL(request.url).pathname,
        error instanceof Error ? error.message : String(error),
      )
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
    ctx.waitUntil(runDailyBackup(env))
    ctx.waitUntil(runMonthlyPayrollExport(env))
  },
}