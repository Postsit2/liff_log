const base = (process.argv[2] ?? process.env.SMOKE_BASE_URL ?? 'http://127.0.0.1:8787').replace(
  /\/+$/,
  '',
)

const checks = [
  {
    name: 'health',
    path: '/api/health',
    async validate(response) {
      const data = await response.json()
      if (!response.ok || !data.ok) throw new Error(`health failed: ${JSON.stringify(data)}`)
      if (!data.version) throw new Error('health response has no version')
      return `version ${data.version}`
    },
  },
  {
    name: 'database',
    path: '/api/health/db',
    async validate(response) {
      const data = await response.json()
      if (!response.ok || !data.ok) throw new Error(`database failed: ${JSON.stringify(data)}`)
      return `latency ${data.latencyMs}ms`
    },
  },
  {
    name: 'home',
    path: '/',
    async validate(response) {
      const text = await response.text()
      if (!response.ok || !text.includes('id="root"'))
        throw new Error(`home failed: status ${response.status}`)
      return 'html ok'
    },
  },
  {
    name: 'manifest',
    path: '/manifest.json',
    async validate(response) {
      const data = await response.json()
      if (!response.ok || !data.name) throw new Error(`manifest failed: status ${response.status}`)
      return 'manifest ok'
    },
  },
]

let failed = 0
for (const check of checks) {
  try {
    const response = await fetch(`${base}${check.path}`, {
      headers: { 'Cache-Control': 'no-cache' },
    })
    const detail = await check.validate(response)
    console.log(`ok   ${check.name} (${detail})`)
  } catch (error) {
    failed += 1
    console.error(`FAIL ${check.name}: ${error instanceof Error ? error.message : String(error)}`)
  }
}
if (failed > 0) process.exit(1)
