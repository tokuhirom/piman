import { expect, test, type Page } from '@playwright/test'

/** 保存されたファイルを直接読む */
const file = (page: Page, path: string) =>
  page.evaluate((p) => {
    const raw = localStorage.getItem('piman:file:' + p)
    return raw && (JSON.parse(raw).content as string)
  }, path)
const body = async (page: Page, path: string) =>
  (await file(page, path))?.replace(/^---\n[\s\S]*?\n---\n\n?/, '')

const NOTE = 'notes/試し書き.md'

async function open(page: Page, content = '') {
  await page.addInitScript(
    ([path, text]) => {
      if (localStorage.getItem('piman:started')) return
      localStorage.setItem('piman:started', '1')
      localStorage.setItem('piman:file:' + path, JSON.stringify({ rev: '1', content: text }))
    },
    [NOTE, `---\ncreated: 2026-12-25T00:00:00+09:00\n---\n\n${content}`],
  )
  await page.goto('/#/notes/' + encodeURIComponent('試し書き'))
}
const row = (page: Page, text: string) =>
  page.locator('.row').filter({ has: page.locator('.content', { hasText: new RegExp(`^${text}`) }) })
const expectBody = (page: Page, expected: string) =>
  expect.poll(() => body(page, NOTE)).toBe(expected)

test('項目を打ち込み、階層を付け、再読み込みしても残る', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: '経緯や判断を書く' }).click()
  await page.keyboard.type('a')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await page.keyboard.type('[ ] b')
  await page.keyboard.press('Enter')
  await page.keyboard.type('c')
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Alt+ArrowUp')
  await expectBody(page, '- [ ] c\n- a\n  - [ ] b\n')
  await page.reload()
  await expect(page.locator('.row')).toHaveCount(3)
})

test('入力の直後にページを離れても保存される', async ({ page }) => {
  await open(page, '- a\n')
  await row(page, 'a').locator('.content').click()
  await page.keyboard.press('End')
  await page.keyboard.type('bc')
  await page.reload()
  await expect(row(page, 'abc')).toBeVisible()
})

test('IMEの変換中は、EnterやTabで項目を操作しない', async ({ page }) => {
  await open(page, '- a\n- b\n')
  await row(page, 'b').locator('.content').click()
  await page.keyboard.press('End')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'かんじ', selectionStart: 3, selectionEnd: 3 })
  // 変換中のキーは、ブラウザからkeyCode 229で届く
  for (const key of ['Enter', 'Tab', 'ArrowUp', 'Backspace', 'Escape']) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, windowsVirtualKeyCode: 229 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: 229 })
  }
  await expect(page.locator('.row')).toHaveCount(2)
  await expect(page.locator('textarea')).toBeFocused()
  await expect(page.locator('textarea')).toHaveValue('bかんじ')
  await cdp.send('Input.insertText', { text: '漢字' })
  // Safariは、確定のEnterを変換終了後にkeyCode 229で送ってくる
  await page.locator('textarea').evaluate((el) =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true })),
  )
  await expect(page.locator('.row')).toHaveCount(2)
  await page.keyboard.press('Enter')
  await page.keyboard.type('c')
  await expectBody(page, '- a\n- b漢字\n- c\n')
})

test('undoとredoで、内容とカーソルが戻る', async ({ page }) => {
  await open(page, '- a\n- b\n')
  await row(page, 'b').locator('.content').click()
  await page.keyboard.press('End')
  await page.keyboard.type('xyz')
  await page.keyboard.press('Tab')
  await expectBody(page, '- a\n  - bxyz\n')
  await page.keyboard.press('Control+z')
  await expectBody(page, '- a\n- bxyz\n')
  await page.keyboard.press('Control+z')
  await expectBody(page, '- a\n- b\n')
  await expect(page.locator('textarea')).toBeFocused()
  await page.keyboard.press('Control+Shift+z')
  await page.keyboard.press('Control+Shift+z')
  await expectBody(page, '- a\n  - bxyz\n')
})

test('Markdownを貼り付けると階層になり、コピーで戻せる', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await open(page, '- a\n-\n')
  await page.evaluate(() => navigator.clipboard.writeText('- x\n  - y\n- z\n'))
  await row(page, 'a').locator('.content').click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Control+v')
  await expectBody(page, '- a\n- x\n  - y\n- z\n')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+ArrowUp')
  await page.keyboard.press('Shift+ArrowUp')
  await expect(page.locator('.row.selected')).toHaveCount(2)
  await page.keyboard.press('Control+x')
  await expectBody(page, '- a\n')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('- x\n  - y\n- z\n')
})

test('折りたたみとズームは、ファイルの内容を変えない', async ({ page }) => {
  await open(page, '- a\n  - b\n    - c\n- d\n')
  const before = await file(page, NOTE)
  await row(page, 'a').hover()
  await row(page, 'a').getByRole('button', { name: '折りたたむ' }).click()
  await expect(page.locator('.row')).toHaveCount(2)
  await page.reload()
  await expect(page.locator('.row')).toHaveCount(2)
  await row(page, 'a').getByRole('button', { name: '展開する' }).click()
  await row(page, 'b').getByRole('button', { name: '拡大' }).click()
  await expect(page.locator('.row')).toHaveCount(2)
  await expect(page.locator('.node.base > .row')).toContainText('b')
  await page.goBack()
  await expect(page.locator('.row')).toHaveCount(4)
  expect(await file(page, NOTE)).toBe(before)
})

test('点をドラッグして、別の項目の中へ動かせる', async ({ page }) => {
  await open(page, '- a\n- b\n- c\n')
  const from = (await row(page, 'c').locator('.bullet').boundingBox())!
  const to = (await row(page, 'a').boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + 200, to.y + to.height - 4, { steps: 5 })
  await page.mouse.up()
  await expectBody(page, '- a\n  - c\n- b\n')
})

test('タグで絞り込み、祖先を残して表示する', async ({ page }) => {
  await open(page, '- 旅行\n  - 宿 #予約\n  - 食事\n- 仕事\n')
  await page.getByRole('button', { name: '#予約' }).click()
  await expect(page.locator('.row')).toHaveCount(2)
  await expect(row(page, '旅行')).toHaveClass(/dim/)
})

test('棚上げには見直し日が要り、その日まで実行中から外れる', async ({ page }) => {
  await page.goto('/')
  const task = page.locator('.task', { hasText: '歯医者の予約を取る' })
  await task.getByRole('button', { name: '棚上げ' }).click()
  await page.getByRole('button', { name: /1週間後/ }).click()
  await expect(task).toHaveCount(0)
  await expect.poll(() => file(page, 'tasks/歯医者の予約を取る.md')).toMatch(/status: shelved\n[\s\S]*review: \d{4}-/)
  await page.goto('/#/tasks')
  await expect(page.locator('.task', { hasText: '歯医者の予約を取る' })).toContainText('見直し')
})

test('予定のメモは、予定IDを付けてデイリーページに保存される', async ({ page }) => {
  await page.goto('/')
  const event = page.locator('.event', { hasText: '資料レビュー' })
  await event.getByRole('button', { name: 'メモを書く' }).click()
  await page.keyboard.type('図を1枚足す')
  const path = await page.evaluate(() => {
    const d = new Date()
    const p = (n: number) => String(n).padStart(2, '0')
    return `daily/${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.md`
  })
  await expect.poll(() => file(page, path)).toContain('- 資料レビュー ^event-sample-review\n  - 図を1枚足す\n')
  await expect(page.locator('main')).not.toContainText('資料レビュー')
})

test('題名を変えると、ほかの文書からのリンクも付け替わる', async ({ page }) => {
  await page.goto('/#/notes/' + encodeURIComponent('宿の候補'))
  await page.getByLabel('題名').fill('泊まる場所')
  await page.keyboard.press('Enter')
  await expect.poll(() => file(page, 'tasks/旅行の宿を予約する.md')).toContain('[[泊まる場所]]')
  expect(await file(page, 'notes/宿の候補.md')).toBeNull()
  await expect(page.getByLabel('題名')).toHaveValue('泊まる場所')
})

test('ほかのタブの変更を取り込み、競合しても両方の内容を残す', async ({ page, context }) => {
  await open(page, '- a\n')
  const other = await context.newPage()
  await other.goto('/#/notes/' + encodeURIComponent('試し書き'))
  await row(other, 'a').locator('.content').click()
  await other.keyboard.press('End')
  await other.keyboard.type('1')
  await expect(row(page, 'a1')).toBeVisible()

  // 保存を待っている間に、ほかから書き込まれた状態を作る
  await row(page, 'a1').locator('.content').click()
  await page.keyboard.press('End')
  await page.keyboard.type('2')
  await page.evaluate((p) => {
    localStorage.setItem('piman:file:' + p, JSON.stringify({ rev: 'x', content: '- 相手\n' }))
  }, NOTE)
  await expect(page.getByText('ほかの場所でも変更されていました')).toBeVisible()
  await expect(row(page, '相手')).toBeVisible()
  expect(await body(page, 'notes/競合 試し書き.md')).toBe('- a12\n')
})

test('javascript: のリンクは開けない', async ({ page }) => {
  await open(page, '- [x](javascript:alert%281%29)\n')
  await expect(page.locator('.content .missing')).toHaveText('x')
  await expect(page.locator('.content a')).toHaveCount(0)
})
