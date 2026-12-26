# 決定の記録（ADR）

決めたことと、その理由を1件1ファイルで残します。

- ファイル名は `連番4桁-短い英語名.md`
- 見出しは「状態」「背景」「決定」「影響」
- 状態は「採用」「一部置き換え（→ 新しい番号）」「置き換え（→ 新しい番号）」のどれか

| 番号 | 決定 |
|---|---|
| [0001](0001-plain-files.md) | プレーンなファイルを正とし、独自の形式にする（タスクの形式は0011で置き換え） |
| [0002](0002-web-stack.md) | TypeScript、Preact、Viteで作り、pnpmで管理する |
| [0003](0003-textarea-editing.md) | 編集中の項目だけをtextareaにする |
| [0004](0004-storage-interface.md) | 保存先を1つのインターフェースに抽象化する |
| [0005](0005-node-id.md) | 項目のIDは、参照されるときにだけファイルに書く |
| [0006](0006-event-notes.md) | 予定のメモはデイリーページに置く |
| [0007](0007-pin-actions.md) | GitHub ActionsはコミットSHAで固定する |
| [0008](0008-html-notes.md) | メモのHTMLは、スクリプトを動かさずに表示する |
| [0009](0009-mac-app-with-tauri.md) | Mac版アプリはTauriで包み、ファイルの操作はRustで行う |
| [0010](0010-release-with-tagpr.md) | tagprでリリースし、dmgをGitHub Releasesで配る |
| [0011](0011-taskmd-shelf.md) | タスクのキー名とstatusをTaskMD Shelfに合わせる |
| [0012](0012-pwa.md) | Web版をPWAにし、画面は通信を優先して読み込む |
| [0013](0013-touch-editing.md) | スマホでは操作バーを出し、Enterはbeforeinputでも受け取る |
| [0014](0014-developer-id-signing.md) | リリースするアプリは、Developer IDで署名して公証を受ける |
| [0015](0015-cli.md) | CLIはadd、today、checkだけにし、Rustの単体の実行ファイルで配る |
| [0016](0016-lock.md) | 保存フォルダへの書き込みは、ロックと版の確認で守る |
