/**
 * Web版をオフラインでも開けるようにするService Worker。アプリ版では登録しない。
 *
 * 画面（HTML）は通信を優先するので、公開した新しい版は次に開いたときに使われる。
 * データはlocalStorageにあり、ここでは扱わない。
 */
const PREFIX = 'piman-'
const CACHE = PREFIX + 'v1'
/** 電波が弱いときに、保存済みの画面へ切り替えるまでの時間 */
const TIMEOUT = 3000

/** HTMLと、そこから読み込むファイルをそろえて保存する */
async function store(response) {
  const html = await response.clone().text()
  const cache = await caches.open(CACHE)
  const files = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map(
    (m) => new URL(m[1], registration.scope).href,
  )
  await Promise.all(
    files.map(async (url) => {
      // assets/ のファイル名は内容ごとに変わるので、取り直さなくてよい
      if (isHashed(url) && (await cache.match(url, { ignoreVary: true }))) return
      const file = await fetch(url)
      if (!file.ok) throw new Error(`${url}: ${file.status}`)
      await cache.put(url, file)
    }),
  )
  // 全部そろってから差し替える。途中で通信が切れても、前の版で開ける
  await cache.put(registration.scope, response)
  for (const { url } of await cache.keys()) {
    if (isHashed(url) && !files.includes(url)) await cache.delete(url, { ignoreVary: true })
  }
}

const isHashed = (url) => url.startsWith(registration.scope + 'assets/')

async function page(event) {
  const cached = await caches.match(registration.scope)
  const fresh = fetch(event.request).then((response) => {
    if (response.ok) event.waitUntil(store(response.clone()).catch(console.error))
    return response
  })
  if (!cached) return fresh
  const late = new Promise((resolve) => setTimeout(() => resolve(cached), TIMEOUT))
  return Promise.race([fresh.catch(() => cached), late])
}

async function file(request) {
  // モジュールの読み込みにはOriginヘッダーが付き、Varyを見ると保存したものと一致しない
  const cached = await caches.match(request, { ignoreVary: true })
  if (cached && isHashed(request.url)) return cached
  return fetch(request).catch((e) => {
    if (cached) return cached
    throw e
  })
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    fetch(registration.scope, { cache: 'reload' })
      .then((r) => (r.ok ? store(r) : Promise.reject(new Error(`${r.status}`))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  // github.io のほかのページのキャッシュには触れない
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || !request.url.startsWith(registration.scope)) return
  event.respondWith(request.mode === 'navigate' ? page(event) : file(request))
})
