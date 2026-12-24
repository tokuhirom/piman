import { useMemo } from 'preact/hooks'
import { safeUrl } from '../core/inline'
import { fileHash, type Workspace } from '../state/workspace'
import { useWorkspace } from './context'

/**
 * AIが書いたHTMLを表示する。中身は信用しない。
 *
 * sandboxにallow-scriptsとallow-same-originを付けないので、スクリプトは動かず、
 * pimanのデータにも触れられない。この2つは、どちらも足さないこと。
 */
export function HtmlView({ path, content }: { path: string; content: string }) {
  const ws = useWorkspace()
  const { html, scripted } = useMemo(
    () => prepare(content, path, ws),
    // リンク先の増減でも、リンクを張り直す
    [content, path, ws.linkVersion],
  )
  return (
    <div class="html-view">
      {scripted && (
        <p class="empty">このHTMLにはスクリプトが含まれていますが、動かしていません。一部が表示されないことがあります。</p>
      )}
      <iframe
        title={path}
        sandbox="allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"
        referrerpolicy="no-referrer"
        srcdoc={html}
      />
    </div>
  )
}

/** リンクだけを直す。外部は別のタブで、ほかのメモやタスクはpimanの画面で開く */
function prepare(content: string, path: string, ws: Workspace) {
  const doc = new DOMParser().parseFromString(content, 'text/html')
  const scripted = doc.querySelector('script') !== null
  for (const el of doc.querySelectorAll('base')) el.remove()
  for (const el of doc.querySelectorAll('[target]')) el.removeAttribute('target')
  for (const a of doc.querySelectorAll('a[href], area[href]')) {
    const href = a.getAttribute('href')!.trim()
    if (href.startsWith('#')) {
      // srcdocの中の相対リンクは親ページのURLが起点になるので、自分自身を指し直す
      a.setAttribute('href', 'about:srcdoc' + href)
      continue
    }
    if (safeUrl(href)) {
      a.setAttribute('target', '_blank')
      a.setAttribute('rel', 'noopener noreferrer')
      continue
    }
    let local = href
    try {
      local = decodeURIComponent(href)
    } catch {
      // 不正なエスケープは、書かれたまま探す
    }
    const to = /^[a-z][a-z\d+.-]*:/i.test(local) ? null : ws.resolve(local, path)
    if (to) {
      a.setAttribute('href', location.href.split('#')[0] + fileHash(to.path, to.anchor))
      a.setAttribute('target', '_top')
    } else a.removeAttribute('href')
  }
  return { html: '<!doctype html>\n' + doc.documentElement.outerHTML, scripted }
}

const BLOCKS =
  'address,article,aside,blockquote,br,dd,div,dt,figcaption,footer,h1,h2,h3,h4,h5,h6,header,hr,li,main,nav,ol,p,pre,section,table,td,th,tr,ul'
const cache = new Map<string, string[]>()

/** 検索と一覧のために、HTMLの文章を行に分けて取り出す */
export function htmlText(content: string): string[] {
  const hit = cache.get(content)
  if (hit) return hit
  const { body } = new DOMParser().parseFromString(content, 'text/html')
  for (const el of body.querySelectorAll('script, style, template, noscript')) el.remove()
  for (const el of body.querySelectorAll(BLOCKS)) {
    el.before('\n')
    el.after('\n')
  }
  const lines = (body.textContent ?? '')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  // 書き換えのたびに古い内容が溜まらないようにする
  if (cache.size > 500) cache.clear()
  cache.set(content, lines)
  return lines
}
