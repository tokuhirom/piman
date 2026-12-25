import { addDays, timestamp, today } from '../core/dates'
import { eventAnchor } from '../core/markdown'

/** 初めて開いたときに入れる、開いた日を基準にしたサンプル */
export function sampleFiles(): Record<string, string> {
  const t = today()
  const d = (n: number) => addDays(t, n)
  const now = timestamp()
  const id = (n: number) => `${t.replace(/-/g, '')}-sample${n}`
  const task = (n: number, meta: string, body: string) =>
    `---\ntask_id: ${id(n)}\n${meta}\ncreated: ${now}\nmodified: ${now}\n---\n\n${body}\n`

  return {
    'tasks/発表資料を仕上げる.md': task(
      1,
      `status: in-progress\ndue_date: ${d(2)}\ntags: [仕事]`,
      `- やること
  - [x] 構成を決める
  - [ ] デモの手順を書く
  - [ ] 通しで練習する #30分
- 経緯
  - 持ち時間が20分になったので、背景の説明は1枚に減らした`,
    ),
    'tasks/旅行の宿を予約する.md': task(
      2,
      `status: on-hold\nreview_date: ${t}\nwaiting_for: 日程が決まる\ntags: [旅行]`,
      `- 保留した理由
  - 日程が決まるまで動けない
- 候補は [[宿の候補]] にまとめてある`,
    ),
    'tasks/キーボードを買い替える.md': task(
      3,
      `status: planned\nreview_date: ${d(14)}`,
      `- 急がないので、次のセールまで待つ`,
    ),
    'tasks/歯医者の予約を取る.md': task(4, 'status: icebox\ncontexts: [電話]', `- 平日の夕方がよい`),
    'tasks/READMEの図を直す.md': task(5, 'status: icebox', `- [ ] 矢印の向きが逆 #piman`),
    'tasks/バックアップを確認する.md': task(6, 'status: done', `- 復元できることまで確認した`),
    'notes/宿の候補.md': `---\ncreated: ${now}\nmodified: ${now}\n---

- 駅の近く #旅行
  - 荷物を預けられる
- 温泉のある宿 #旅行
  - 夕食の時間が早いので、到着時刻に注意
- 関連: [[旅行の宿を予約する]]
`,
    'notes/調査/キーボードの比較.html': `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>キーボードの比較</title>
<style>
  body { font: 15px/1.8 sans-serif; max-width: 720px; margin: 32px auto; padding: 0 20px; color: #222; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border-bottom: 1px solid #ccc; padding: 6px 10px; text-align: left; }
  th { background: #eef3f7; }
</style>
</head>
<body>
<h1>キーボードの比較</h1>
<p>エージェントがHTMLで書いたメモの例です。元のタスクは<a href="../../tasks/キーボードを買い替える.md">キーボードを買い替える</a>。</p>
<table>
  <tr><th>候補</th><th>打鍵音</th><th>持ち運び</th></tr>
  <tr><td>薄型</td><td>静か</td><td>しやすい</td></tr>
  <tr><td>分割型</td><td>軸による</td><td>かさばる</td></tr>
</table>
</body>
</html>
`,
    'notes/アウトライナーの使い方.md': `---\ncreated: ${now}\nmodified: ${now}\n---

- 基本
  - Enterで次の行、Tabで字下げ、Shift+Tabで戻す
  - 行頭の点をクリックすると、その項目だけを拡大して表示する
  - 点をドラッグすると、好きな場所へ動かせる
- 書けるもの
  - [ ] チェックボックス（Ctrl+Enter、Macは⌘+Enter）
  - タグは #タグ 、日付は @${d(3)} のように書く
  - クリックすると、同じタグや日付で絞り込める
  - **太字**、\`コード\`、https://example.com のようなリンク
  - \`[[宿の候補]]\` と書くと、[[宿の候補]] へのリンクになる
- Markdownのリストを貼り付けると、階層のまま入る
`,
    [`daily/${t}.md`]: `- 朝のうちに資料のデモ手順を書く
- 気づいたこと
  - 午前中のほうが文章は進む #ふりかえり
- 定例ミーティング ^${eventAnchor('sample-weekly')}
  - 次回までに見積もりを出す @${d(3)}
`,
    [`daily/${d(-1)}.md`]: `- 資料の構成が決まった
- 夜は早めに寝る #ふりかえり
`,
    [`schedule/${t}.json`]: JSON.stringify(
      {
        date: t,
        events: [
          {
            id: 'sample-weekly',
            title: '定例ミーティング',
            start: '10:00',
            end: '11:00',
            links: [
              { label: 'Zoom', url: 'https://example.com/zoom', kind: 'zoom' },
              { label: 'スケジューラーで開く', url: 'https://example.com/event', kind: 'source' },
            ],
          },
          {
            id: 'sample-review',
            title: '資料レビュー',
            start: '15:30',
            end: '16:00',
            links: [{ label: '下書き', url: 'https://example.com/draft', kind: 'doc' }],
          },
        ],
      },
      null,
      2,
    ),
  }
}
