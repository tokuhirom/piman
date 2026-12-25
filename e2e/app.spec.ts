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

test('あとでやるタスクには見直し日が要り、その日まで片づく', async ({ page }) => {
  await page.goto('/')
  const task = page.locator('.task', { hasText: '歯医者の予約を取る' })
  await task.getByRole('button', { name: 'あとで' }).click()
  await page.getByRole('radio', { name: '保留' }).check()
  await page.getByLabel('待っていること').fill('保険証')
  await page.getByRole('button', { name: /1週間後/ }).click()
  await expect(task).toHaveCount(0)
  await expect
    .poll(() => file(page, 'tasks/歯医者の予約を取る.md'))
    .toMatch(/status: on-hold\ncontexts: \[電話\]\n[\s\S]*review_date: \d{4}-[\s\S]*waiting_for: "保険証"/)
  await page.goto('/#/tasks')
  await expect(task).toContainText('待ち: 保険証')
  await task.getByRole('button', { name: '始める' }).click()
  await expect.poll(() => file(page, 'tasks/歯医者の予約を取る.md')).not.toContain('review_date')
})

test('追加したタスクはiceboxに入り、タグを付けて探せる', async ({ page }) => {
  await page.goto('/')
  await page.getByPlaceholder('タスクを追加').fill('電球を買う')
  await page.keyboard.press('Enter')
  await page.locator('.task', { hasText: '電球を買う' }).getByRole('link').click()
  await page.getByLabel('タグ').fill('#家, 買い物')
  await page.keyboard.press('Tab')
  await expect
    .poll(() => file(page, 'tasks/電球を買う.md'))
    .toMatch(/^---\ntask_id: \S+\nstatus: icebox\ncreated: \S+\nmodified: \S+\ntags: \[家, 買い物\]\n---\n$/)
  await page.goto('/#/search?q=' + encodeURIComponent('#家'))
  await expect(page.locator('.result')).toHaveCount(1)
})

test('最初の公開版のデータは、開いたときに新しい形式になる', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('piman:started')) return
    localStorage.setItem('piman:started', '1')
    const content = '---\nid: x\nstatus: shelved\nreview: 2099-01-01\n---\n\n- 本文\n'
    localStorage.setItem('piman:file:tasks/旧.md', JSON.stringify({ rev: '1', content }))
  })
  await page.goto('/#/tasks')
  await expect(page.locator('.task', { hasText: '旧' })).toContainText('見直し 2099')
  expect(await file(page, 'tasks/旧.md')).toBe(
    '---\ntask_id: x\nstatus: on-hold\nreview_date: 2099-01-01\n---\n\n- 本文\n',
  )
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
  await page.getByLabel('題名', { exact: true }).fill('泊まる場所')
  await page.keyboard.press('Enter')
  await expect.poll(() => file(page, 'tasks/旅行の宿を予約する.md')).toContain('[[泊まる場所]]')
  expect(await file(page, 'notes/宿の候補.md')).toBeNull()
  await expect(page.getByLabel('題名', { exact: true })).toHaveValue('泊まる場所')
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

test.describe('HTMLのメモ', () => {
  const HTML = 'notes/調査/報告.html'
  const put = (page: Page, files: Record<string, string>) =>
    page.addInitScript((all) => {
      if (localStorage.getItem('piman:started')) return
      localStorage.setItem('piman:started', '1')
      for (const [path, content] of Object.entries(all))
        localStorage.setItem('piman:file:' + path, JSON.stringify({ rev: '1', content }))
    }, files)

  test('サブディレクトリのファイルも一覧と検索に出て、リンクで行き来できる', async ({ page }) => {
    await put(page, {
      [HTML]: '<title>x</title><style>p{color:red}</style><h1>結論</h1><p>薄型が<b>よい</b></p><a href="詳細.md">詳細へ</a><a href="#end">末尾へ</a><div style="height:3000px"></div><p id="end">終わり</p>',
      'notes/調査/詳細.md': '- [[報告]] の補足\n- [相対](./報告.html)\n',
    })
    await page.goto('/#/notes')
    await expect(page.locator('.notes li')).toHaveCount(2)
    await expect(page.locator('.notes li', { hasText: '· HTML' })).toContainText('調査')
    await page.getByRole('link', { name: '報告', exact: true }).click()
    const frame = page.frameLocator('.html-view iframe')
    await expect(frame.locator('p').first()).toHaveCSS('color', 'rgb(255, 0, 0)')
    await frame.getByText('末尾へ').click()
    await expect(frame.locator('#end')).toBeInViewport()
    await expect(frame.locator('h1')).toHaveText('結論')
    await page.goto('/#/search?q=' + encodeURIComponent('薄型がよい'))
    await page.getByRole('link', { name: '薄型がよい' }).click()
    await frame.getByText('詳細へ').click()
    await expect(page.getByLabel('題名', { exact: true })).toHaveValue('詳細')
    await page.getByRole('link', { name: '相対' }).click()
    await expect(frame.locator('h1')).toHaveText('結論')
  })

  test('スクリプトは動かず、pimanのデータに触れない', async ({ page }) => {
    await put(page, {
      [HTML]:
        '<p>本文</p><script>parent.localStorage.setItem("x","1");document.body.append("動いた")</script>' +
        '<img src="x:" onerror="parent.localStorage.setItem(\'x\',\'1\')"><a href="javascript:parent.localStorage.setItem(\'x\',\'1\')">押す</a>',
    })
    await page.goto('/#/notes/' + encodeURIComponent('調査') + '/' + encodeURIComponent('報告.html'))
    const frame = page.frameLocator('.html-view iframe')
    await frame.getByText('押す').click()
    await expect(frame.locator('body')).not.toContainText('動いた')
    await expect(page.getByText('動かしていません')).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('x'))).toBeNull()
  })

  test('削除を元に戻せる。サブディレクトリのメモは、名前を変えても場所が変わらない', async ({ page }) => {
    await put(page, { [HTML]: '<p>本文</p>', 'notes/調査/詳細.md': '- a\n', 'daily/2026-12-01.md': '- [[詳細]]\n' })
    await page.goto('/#/notes/' + encodeURIComponent('調査') + '/' + encodeURIComponent('報告.html'))
    await page.getByRole('button', { name: '削除' }).click()
    await expect.poll(() => file(page, HTML)).toBeNull()
    await page.getByRole('button', { name: '元に戻す' }).click()
    await expect.poll(() => file(page, HTML)).toBe('<p>本文</p>')
    await page.getByRole('link', { name: '詳細', exact: true }).click()
    await page.getByLabel('題名', { exact: true }).fill('補足')
    await page.keyboard.press('Enter')
    await expect.poll(() => file(page, 'notes/調査/補足.md')).toBe('- a\n')
    await expect.poll(() => file(page, 'daily/2026-12-01.md')).toBe('- [[補足]]\n')
  })
})

test.describe('ホーム画面に追加', () => {
  test('インストールできる条件を満たし、オフラインでも開いて編集できる', async ({ page, context }) => {
    await page.goto('/')
    await page.evaluate(() => navigator.serviceWorker.ready)
    const cdp = await context.newCDPSession(page)
    const { errors } = await cdp.send('Page.getAppManifest')
    expect(errors).toEqual([])
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors')
    // テストのブラウザはシークレットモードなので、それ以外の理由がないことを見る
    expect(installabilityErrors.filter((e) => e.errorId !== 'in-incognito')).toEqual([])

    await context.setOffline(true)
    await page.goto('/#/tasks')
    await page.reload()
    await page.getByPlaceholder('タスクを追加').fill('圏外で書いた')
    await page.keyboard.press('Enter')
    await expect.poll(() => file(page, 'tasks/圏外で書いた.md')).not.toBeNull()
    await page.reload()
    await expect(page.locator('.task', { hasText: '圏外で書いた' })).toBeVisible()
  })

  test('新しい版を公開すると、次に開いたときに切り替わり、古いファイルは消える', async ({ page, context }) => {
    await page.goto('/')
    await page.evaluate(() => navigator.serviceWorker.ready)
    const cached = () =>
      page.evaluate(async () => (await (await caches.open('piman-v1')).keys()).map((r) => new URL(r.url).pathname))
    expect((await cached()).filter((p) => p.endsWith('.js'))).not.toEqual([])
    await context.route('**/*', async (route) => {
      const { pathname } = new URL(route.request().url())
      if (pathname === '/')
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<title>新しい版</title><script src="./assets/new.js"></script>',
        })
      if (pathname === '/assets/new.js') return route.fulfill({ contentType: 'text/javascript', body: '' })
      return route.fallback()
    })
    await page.reload()
    await expect(page).toHaveTitle('新しい版')
    await expect.poll(async () => (await cached()).filter((p) => p.startsWith('/assets/'))).toEqual(['/assets/new.js'])
  })

  test('「使い方」のボタンから追加でき、使えないブラウザでは手順を示す', async ({ page }) => {
    await page.goto('/#/help')
    await expect(page.getByText('ブラウザのメニューから')).toBeVisible()
    await page.evaluate(() => {
      const e = Object.assign(new Event('beforeinstallprompt'), {
        prompt: async () => void document.body.setAttribute('data-prompted', '1'),
      })
      window.dispatchEvent(e)
    })
    await page.getByRole('button', { name: 'ホーム画面に追加する' }).click()
    await expect(page.locator('body')).toHaveAttribute('data-prompted', '1')
    await expect(page.getByText('ブラウザのメニューから')).toBeVisible()
  })
})

test.describe('スマホでの入力', () => {
  test.use({ viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true })
  const bar = (page: Page, name: string) =>
    page.getByRole('toolbar', { name: '項目の操作' }).getByRole('button', { name })

  /** Androidのキーボードのように、キーの種類が分からないkeydownに続けて編集を起こす */
  async function softKey(page: Page, key: 'Enter' | 'Backspace') {
    const cdp = await page.context().newCDPSession(page)
    const base = { key: 'Unidentified', windowsVirtualKeyCode: 229 }
    if (key === 'Enter') await cdp.send('Input.dispatchKeyEvent', { ...base, type: 'keyDown', text: '\r' })
    else await cdp.send('Input.dispatchKeyEvent', { ...base, type: 'rawKeyDown', commands: ['deleteBackward'] })
    await cdp.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' })
  }

  test('操作バーで階層と順番を変えられ、フォーカスは外れない', async ({ page }) => {
    await open(page, '- a\n- b\n- c\n')
    await expect(page.getByRole('toolbar')).toHaveCount(0)
    await row(page, 'c').locator('.content').tap()
    await bar(page, '字下げ').tap()
    await expectBody(page, '- a\n- b\n  - c\n')
    await expect(page.locator('textarea')).toBeFocused()
    // 動かせない向きのボタンを押しても、何も変わらず編集が続く
    await expect(bar(page, '字下げ')).toHaveAttribute('aria-disabled', 'true')
    await bar(page, '字下げ').tap({ force: true })
    await expect(page.locator('textarea')).toBeFocused()
    await bar(page, '字上げ').tap()
    await bar(page, '上へ移動').tap()
    await expectBody(page, '- a\n- c\n- b\n')
    await bar(page, '下へ移動').tap()
    await page.keyboard.type('d')
    await expectBody(page, '- a\n- b\n- cd\n')
  })

  test('変換中に操作バーを押しても、打った文字は残る', async ({ page }) => {
    await open(page, '- a\n- b\n')
    await row(page, 'b').locator('.content').tap()
    await page.keyboard.press('End')
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.imeSetComposition', { text: 'かな', selectionStart: 2, selectionEnd: 2 })
    await bar(page, '字下げ').tap()
    await expectBody(page, '- a\n  - bかな\n')
    await expect(page.locator('textarea')).toBeFocused()
  })

  test('キーの種類が分からないキーボードでも、Enterで分け、Backspaceでつなげる', async ({ page }) => {
    await open(page, '- a\n')
    await row(page, 'a').locator('.content').tap()
    await page.keyboard.press('End')
    await softKey(page, 'Enter')
    await expect(page.locator('.row')).toHaveCount(2)
    // 英単語は、入力の途中でも変換中として扱われる
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.imeSetComposition', { text: 'word', selectionStart: 4, selectionEnd: 4 })
    await softKey(page, 'Enter')
    await expect(page.locator('.row')).toHaveCount(3)
    await expect(page.locator('textarea')).toHaveValue('')
    await page.keyboard.type('c')
    await expectBody(page, '- a\n- word\n- c\n')
    await softKey(page, 'Backspace')
    await expect(page.locator('.row')).toHaveCount(3)
    await softKey(page, 'Backspace')
    await expectBody(page, '- a\n- word\n')
  })

  test('画面の下にある項目も、操作バーに隠れない', async ({ page }) => {
    await open(page, Array.from({ length: 40 }, (_, i) => `- 項目${i}\n`).join(''))
    await row(page, '項目39').locator('.content').tap()
    for (let i = 0; i < 3; i++) await softKey(page, 'Enter')
    await expect(page.locator('.row')).toHaveCount(43)
    await expect
      .poll(async () => {
        const ta = (await page.locator('textarea').boundingBox())!
        return ta.y + ta.height - (await page.getByRole('toolbar').boundingBox())!.y
      })
      .toBeLessThanOrEqual(0)
  })
})

test('マウスで使う画面には操作バーを出さず、Shift+Enterは項目の中で改行する', async ({ page }) => {
  await open(page, '- a\n')
  await row(page, 'a').locator('.content').click()
  await expect(page.getByRole('toolbar')).toHaveCount(0)
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('b')
  await expectBody(page, '- a\n  b\n')
})
