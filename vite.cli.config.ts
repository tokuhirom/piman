import { chmodSync } from 'node:fs'
import { defineConfig } from 'vite'
import pkg from './package.json' with { type: 'json' }

const outDir = 'dist-cli'

/** CLIを、Node.jsだけで動く1つのファイルにまとめる */
export default defineConfig({
  publicDir: false,
  define: { __VERSION__: JSON.stringify(pkg.version) },
  build: {
    ssr: 'src/cli/main.ts',
    target: 'node22',
    outDir,
    rollupOptions: { output: { entryFileNames: 'piman', banner: '#!/usr/bin/env node' } },
  },
  plugins: [{ name: 'executable', closeBundle: () => chmodSync(`${outDir}/piman`, 0o755) }],
})
