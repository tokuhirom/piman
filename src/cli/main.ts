import { run } from './run'

/** vite.cli.config.ts で package.json の版に置き換える */
declare const __VERSION__: string

// process.exit() だと、パイプへの出力が途中で切れることがある
process.exitCode = run(process.argv.slice(2), __VERSION__, {
  env: process.env,
  out: (s) => void process.stdout.write(s),
  err: (s) => void process.stderr.write(s),
})
