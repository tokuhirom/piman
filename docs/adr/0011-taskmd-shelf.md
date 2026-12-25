# 0011 タスクのキー名とstatusをTaskMD Shelfに合わせる

- 状態: 採用（[0001](0001-plain-files.md) の一部を置き換え）
- 日付: 2026-12-25

## 背景

0001では考え方だけを参考にし、形式は独自にした。しかし違いはほぼ名前だけで、実データもまだ少ない。合わせれば、着手待ちと保留を分けられ、中止も記録できる。

## 決定

- キー名は `task_id` `status` `review_date` `due_date` `waiting_for` `tags` `contexts` `created` `modified` とする。`modified` と `created` は `notes/` でも使う。
- statusは `icebox` `planned` `in-progress` `on-hold` `done` `cancelled` の6種類とする。
- inboxは設けない。新しいタスクは `icebox` に入れ、見直し日のないものを「未仕分け」として扱う。
- `planned` と `on-hold` には見直し日を必ず付ける。`in-progress` `done` `cancelled` にしたら見直し日を消す。
- `waiting_for` `tags` `contexts` は画面で編集できるようにする。`estimate` と非推奨の `priority` は画面に出さず、書いてあれば残す。

## 影響

- 最初の公開版でブラウザに保存されたデータは、次に開いたときに1度だけ書き直す。`inbox` は `icebox`、`doing` は `in-progress`、`shelved` は `on-hold` にする。
- アプリ版は、この決定の前にはリリースしていないので、移行の処理を持たない。
- 見直し日のない `planned` や `on-hold` をエージェントが書いたときは、埋もれないようにデイリーページに出す。
