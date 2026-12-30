import { execFileSync } from 'node:child_process'

const args = process.argv.slice(2)

if (args.includes('--help')) {
  console.log(`Usage: bun run rollback [-- <commit>]

Reverts the last commit (or the given commit) with git, then rebuilds.
It does NOT push or deploy.

Next steps printed by the script:
1. git push origin main
2. Deploy production from the Sites panel with deploy.json
3. bun run smoke:prod`)
  process.exit(0)
}

const target = args[0] ?? 'HEAD'

function run(command, commandArgs) {
  console.log(`\n$ ${command} ${commandArgs.join(' ')}`)
  execFileSync(command, commandArgs, { stdio: 'inherit' })
}

function read(command, commandArgs) {
  return execFileSync(command, commandArgs, { encoding: 'utf8' }).trim()
}

if (read('git', ['status', '--porcelain'])) {
  console.error('Working tree is not clean. Commit or stash your changes first.')
  process.exit(1)
}

console.log(`Current commit: ${read('git', ['rev-parse', '--short', 'HEAD'])}`)
try {
  read('git', ['rev-parse', '--verify', target])
} catch {
  console.error(`Commit not found: ${target}`)
  process.exit(1)
}

try {
  run('git', ['revert', '--no-edit', target])
} catch {
  console.error('Revert failed. Resolve the conflict, then run the build again.')
  process.exit(1)
}

run('bun', ['run', 'typecheck'])
run('bun', ['run', 'build'])

console.log(`\nRollback commit is ready.
Next steps:
1. git push origin main
2. Open the Sites panel and deploy production with deploy.json
3. bun run smoke:prod`)
