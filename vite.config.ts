import { defineConfig } from 'vitest/config'

export default defineConfig({
  // GitHub Pagesのサブパスでもローカルでも動くように相対パスで出力する
  base: './',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  test: { include: ['tests/**/*.test.ts'] },
})
