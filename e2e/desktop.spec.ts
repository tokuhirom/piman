import { expect, test, type Page } from '@playwright/test'

/**
 * アプリ版の画面側のテスト。Rust側（src-tauri/src/）の代わりに、
 * メモリ上のファイルを読み書きし、書くたびに変更を通知する偽物を置く。
 */
interface Fake {
  files: Record<string, string>
  external(path: string, content: string): void
  close(): void
  calls: string[]
  failWrites: boolean
}
declare const fake: Fake

async function open(page: Page, files: Record<string, string>) {
  await page.addInitScript((initial) => {
    const callbacks = new Map<number, (e: unknown) => void>()
    const handlers: Record<string, number[]> = {}
    const emit = (event: string, payload: unknown) =>
      handlers[event]?.forEach((id) => callbacks.get(id)!({ event, id, payload }))
    // 実物と同じく、自分の書き込みも少し遅れて通知される
    const changed = (path: string) => setTimeout(() => emit('store-changed', path), 50)
    const rev = (content: string) => `rev:${content}`
    const f: Fake = {
      files: initial,
      calls: [],
      failWrites: false,
      external(path, content) {
        f.files[path] = content
        changed(path)
      },
      close: () => emit('tauri://close-requested', null),
    }
    const get = (path: string) =>
      path in f.files ? { path, content: f.files[path], rev: rev(f.files[path]) } : null
    const commands: Record<string, (a: any) => unknown> = {
      data_folder: () => '/Users/me/piman',
      read_all: () => ({ files: Object.keys(f.files).map(get), skipped: ['notes/sjis.md'] }),
      read_file: (a) => get(a.path),
      write_file: (a) => {
        if (f.failWrites) throw { kind: 'other', message: 'disk full' }
        if ((get(a.path)?.rev ?? null) !== a.baseRev) throw { kind: 'conflict' }
        f.files[a.path] = a.content
        changed(a.path)
        return rev(a.content)
      },
      rename_file: (a) => {
        f.files[a.to] = f.files[a.from]
        delete f.files[a.from]
        changed(a.from)
        changed(a.to)
      },
      'plugin:event|listen': (a) => {
        ;(handlers[a.event] ??= []).push(a.handler)
        return a.handler
      },
    }
    let seq = 0
    Object.assign(window, {
      fake: f,
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback(fn: (e: unknown) => void) {
          callbacks.set(++seq, fn)
          return seq
        },
        async invoke(command: string, args: unknown) {
          f.calls.push(command)
          await new Promise((r) => setTimeout(r, 5))
          return commands[command]?.(args)
        },
      },
    })
  }, files)
  await page.goto('/#/notes/a')
}
const content = (page: Page, text: string) => page.locator('.content', { hasText: new RegExp(`^${text}$`) })
const saved = (page: Page, path: string) => page.evaluate((p) => fake.files[p], path)

test('自分の保存の通知では履歴が消えず、外部の変更は取り込む', async ({ page }) => {
  await open(page, { 'notes/a.md': '- 一\n' })
  await expect(page.getByText('notes/sjis.md')).toBeVisible()
  await content(page, '一').click()
  await page.keyboard.press('End')
  await page.keyboard.type('二')
  await expect.poll(() => saved(page, 'notes/a.md')).toContain('- 一二\n')
  await page.waitForTimeout(200)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => saved(page, 'notes/a.md')).toContain('- 一\n')

  await page.evaluate(() => fake.external('notes/a.md', '- 外部\n'))
  await expect(content(page, '外部')).toBeVisible()
})

test('編集の直後に閉じても、保存してから終わる', async ({ page }) => {
  await open(page, { 'notes/a.md': '- 一\n' })
  await content(page, '一').click()
  await page.keyboard.press('End')
  await page.keyboard.type('二')
  await page.evaluate(() => fake.close())
  await expect.poll(() => page.evaluate(() => fake.calls)).toContain('plugin:window|destroy')
  const calls = await page.evaluate(() => fake.calls)
  expect(calls.indexOf('write_file')).toBeGreaterThan(-1)
  expect(calls.indexOf('write_file')).toBeLessThan(calls.indexOf('plugin:window|destroy'))
  expect(await saved(page, 'notes/a.md')).toContain('- 一二\n')
})

test('保存できないときは、1度だけ閉じるのを引き止める', async ({ page }) => {
  await open(page, { 'notes/a.md': '- 一\n' })
  await page.evaluate(() => (fake.failWrites = true))
  await content(page, '一').click()
  await page.keyboard.type('二')
  await page.evaluate(() => fake.close())
  await expect(page.getByText('もう一度閉じると')).toBeVisible()
  expect(await page.evaluate(() => fake.calls)).not.toContain('plugin:window|destroy')
  await page.evaluate(() => fake.close())
  await expect.poll(() => page.evaluate(() => fake.calls)).toContain('plugin:window|destroy')
})

test('保存フォルダを表示し、サンプルデータへの入れ替えは出さない', async ({ page }) => {
  await open(page, {})
  await page.goto('/#/help')
  await expect(page.getByText('/Users/me/piman')).toBeVisible()
  await expect(page.getByRole('button', { name: /サンプル/ })).toHaveCount(0)
})

test('アプリ版では、ホーム画面への追加もService Workerも使わない', async ({ page }) => {
  await open(page, {})
  await page.goto('/#/help')
  await expect(page.getByRole('heading', { name: '保存先' })).toBeVisible()
  await expect(page.getByText('ホーム画面に追加')).toHaveCount(0)
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0)
})
