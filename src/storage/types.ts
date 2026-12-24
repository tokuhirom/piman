/**
 * 保存先の抽象。Web版はlocalStorage、アプリ版は実ファイルで実装する。
 * ローカルのHTTPサーバー越しに実ファイルを扱う実装も足せるように、
 * すべて非同期とし、版（rev）はETagとしてそのまま使える文字列にしてある。
 * パスは data/ からの相対（例: tasks/READMEを書く.md）。
 */
export interface FileStore {
  readAll(): Promise<StoredFile[]>
  read(path: string): Promise<StoredFile | null>
  /**
   * baseRevは、書き換えの元にした版。新規作成ならnull。
   * 保存先の版と違うときは、何も書かずにConflictErrorを投げる。
   */
  write(path: string, content: string, baseRev: string | null): Promise<string>
  /** 名前を変える。変更先に別のファイルがあれば、何もせずにConflictErrorを投げる */
  rename(from: string, to: string): Promise<void>
  remove(path: string): Promise<void>
  /** 自分以外による変更の通知。戻り値で解除する */
  watch(onChange: (path: string) => void): () => void
  /** 実ファイルに保存するときの、保存フォルダ */
  readonly folder?: Folder
}

export interface Folder {
  path: string
  /** Finderなどで開く */
  open(): Promise<void>
  /** 別のフォルダを選ぶ。選んだら、beforeRestartを待ってから開き直す */
  choose(beforeRestart: () => Promise<void>): Promise<void>
}

export interface StoredFile {
  path: string
  content: string
  /** 版を見分ける文字列。実ファイル版では内容のハッシュを使う */
  rev: string
}

export class ConflictError extends Error {
  constructor(readonly path: string) {
    super(`${path} はほかの場所で変更されています`)
  }
}
