import { safeUrl, tokenize, type Token } from '../core/inline'
import { formatDate } from '../core/dates'
import { fileHash } from '../state/workspace'
import { useWorkspace } from './context'

interface Props {
  text: string
  /** 相対リンクの起点になるファイル */
  path: string
  onFilter: (query: string) => void
}

/** 編集していないノードの表示。data-startは、クリック位置を元の文字列の位置に直すために使う */
export function Inline({ text, path, onFilter }: Props) {
  const heading = /^(#{1,6}) +/.exec(text)
  const from = heading ? heading[0].length : 0
  const body = <Tokens text={text} from={from} path={path} onFilter={onFilter} />
  return heading ? <strong class={`heading h${heading[1].length}`}>{body}</strong> : body
}

function Tokens({ text, from, path, onFilter }: Props & { from: number }) {
  return (
    <>
      {tokenize(text)
        .filter((t) => t.end > from)
        .map((t) =>
          t.labelStart < from
            ? { ...t, label: t.label.slice(from - t.labelStart), labelStart: from }
            : t,
        )
        .map((t) => (
          <TokenView key={t.start} token={t} path={path} onFilter={onFilter} />
        ))}
    </>
  )
}

function TokenView({ token: t, path, onFilter }: Omit<Props, 'text'> & { token: Token }) {
  const ws = useWorkspace()
  const at = { 'data-start': t.labelStart }
  switch (t.type) {
    case 'text':
      return <span {...at}>{t.label}</span>
    case 'code':
      return <code {...at}>{t.label}</code>
    case 'bold':
      return <strong {...at}>{t.label}</strong>
    case 'strike':
      return <s {...at}>{t.label}</s>
    case 'tag':
    case 'date':
      return (
        <button
          type="button"
          class={`chip ${t.type}`}
          title={`${t.label} で絞り込む`}
          onClick={() => onFilter(t.label)}
        >
          {t.type === 'date' ? formatDate(t.label.slice(1)) : t.label}
        </button>
      )
    case 'wiki': {
      const to = ws.resolve(t.target!, path)
      return to ? (
        <a class="wiki" href={fileHash(to.path, to.anchor)}>
          {t.label}
        </a>
      ) : (
        <span class="wiki missing" title="リンク先がありません" {...at}>
          {t.label}
        </span>
      )
    }
    case 'link': {
      const url = safeUrl(t.target!)
      if (url)
        return (
          <a href={url} target="_blank" rel="noopener noreferrer">
            {t.label}
          </a>
        )
      let local = t.target!
      try {
        local = decodeURIComponent(local)
      } catch {
        // 不正なエスケープは、書かれたまま探す
      }
      const to = /^[a-z]+:/i.test(local) ? null : ws.resolve(local, path)
      return to ? (
        <a class="wiki" href={fileHash(to.path, to.anchor)}>
          {t.label}
        </a>
      ) : (
        <span class="wiki missing" title={`開けないリンク: ${t.target}`} {...at}>
          {t.label}
        </span>
      )
    }
  }
}
