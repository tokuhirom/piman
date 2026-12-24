mod store;

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use notify_debouncer_mini::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{DebounceEventResult, DebouncedEventBatch, Debouncer, new_debouncer};
use serde::{Deserialize, Serialize};
use store::{Error, Listing, Store, StoredFile, is_store_path, may_be_store_dir};
use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

/// 保存先で変更があったときのイベント。中身は変わったパスで、nullなら全体を読み直す
const CHANGED: &str = "store-changed";

#[derive(Default, Serialize, Deserialize)]
struct Settings {
    data_dir: Option<PathBuf>,
}

/// 保存フォルダが見つからないときも画面を出して選び直せるように、エラーのまま持つ
struct Opened {
    dir: PathBuf,
    store: Result<Store, String>,
    /// 捨てると監視が止まる
    _watcher: Option<Debouncer<RecommendedWatcher>>,
}

impl Opened {
    fn store(&self) -> Result<&Store, Error> {
        self.store.as_ref().map_err(|e| Error::Other(e.clone()))
    }
}

fn settings_path(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_config_dir()?.join("settings.json"))
}

/// 環境変数、設定、既定の ~/piman の順に決める
fn data_dir(app: &AppHandle) -> Result<PathBuf, Box<dyn std::error::Error>> {
    if let Some(dir) = std::env::var_os("PIMAN_DATA_DIR") {
        return Ok(dir.into());
    }
    let path = settings_path(app)?;
    if path.exists() {
        let settings: Settings = serde_json::from_slice(&fs::read(path)?)?;
        // 外付けディスクなどがつながっていないときに空のフォルダを作らないよう、ここでは作らない
        if let Some(dir) = settings.data_dir {
            return Ok(dir);
        }
    }
    let dir = app.path().home_dir()?.join("piman");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn watch(app: AppHandle, dir: &Path) -> Result<Debouncer<RecommendedWatcher>, String> {
    let root = dir.to_path_buf();
    // エディタは「消して作り直す」形で保存することがあるので、落ち着くまで待つ
    let mut watcher = new_debouncer(
        Duration::from_millis(200),
        move |result: DebounceEventResult| {
            let Ok(DebouncedEventBatch::Events(events)) = result else {
                // 取りこぼしやエラーがあった
                let _ = app.emit(CHANGED, None::<String>);
                return;
            };
            for e in events {
                let Ok(rel) = e.path.strip_prefix(&root) else {
                    continue;
                };
                let rel = rel.to_string_lossy();
                if is_store_path(&rel) {
                    let _ = app.emit(CHANGED, Some(rel));
                } else if may_be_store_dir(&rel) && !e.path.is_file() {
                    let _ = app.emit(CHANGED, None::<String>);
                }
            }
        },
    )
    .map_err(|e| e.to_string())?;
    watcher
        .watcher()
        .watch(dir, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    Ok(watcher)
}

fn open(app: &AppHandle) -> Result<Opened, Box<dyn std::error::Error>> {
    let dir = data_dir(app)?;
    let opened = Store::open(&dir)
        .map_err(|e| e.to_string())
        .and_then(|store| Ok((watch(app.clone(), store.dir())?, store)));
    Ok(match opened {
        Ok((watcher, store)) => Opened {
            dir,
            store: Ok(store),
            _watcher: Some(watcher),
        },
        Err(e) => Opened {
            dir,
            store: Err(e),
            _watcher: None,
        },
    })
}

#[tauri::command]
fn data_folder(state: State<Opened>) -> String {
    state.dir.to_string_lossy().into_owned()
}

#[tauri::command(async)]
fn read_all(state: State<Opened>) -> Result<Listing, Error> {
    state.store()?.read_all()
}

#[tauri::command(async)]
fn read_file(state: State<Opened>, path: &str) -> Result<Option<StoredFile>, Error> {
    state.store()?.read(path)
}

#[tauri::command(async)]
fn write_file(
    state: State<Opened>,
    path: &str,
    content: &str,
    base_rev: Option<&str>,
) -> Result<String, Error> {
    state.store()?.write(path, content, base_rev)
}

#[tauri::command(async)]
fn rename_file(state: State<Opened>, from: &str, to: &str) -> Result<(), Error> {
    state.store()?.rename(from, to)
}

#[tauri::command(async)]
fn remove_file(state: State<Opened>, path: &str) -> Result<(), Error> {
    state.store()?.remove(path)
}

#[tauri::command(async)]
fn open_data_folder(app: AppHandle, state: State<Opened>) -> Result<(), String> {
    app.opener()
        .open_path(state.dir.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// 選んだフォルダを設定に書く。反映は再起動で行う。やめたときはfalseを返す
#[tauri::command(async)]
fn choose_data_folder(app: AppHandle) -> Result<bool, String> {
    let Some(picked) = app.dialog().file().blocking_pick_folder() else {
        return Ok(false);
    };
    let save = || -> Result<(), Box<dyn std::error::Error>> {
        let settings = Settings {
            data_dir: Some(picked.into_path()?),
        };
        let path = settings_path(&app)?;
        fs::create_dir_all(path.parent().ok_or("設定の置き場所がありません")?)?;
        fs::write(path, serde_json::to_vec_pretty(&settings)?)?;
        Ok(())
    };
    save().map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn restart(app: AppHandle) {
    app.restart();
}

/// 標準のメニューから2つ変えてある。
/// - 終了: 標準のものは画面に知らせずに終わるため、ウィンドウを閉じる処理を通して保存を待つ
/// - 取り消しとやり直し: 画面側の履歴を使うため、メニューには置かない
fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let about = AboutMetadata {
        version: Some(app.package_info().version.to_string()),
        ..Default::default()
    };
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                "piman",
                true,
                &[
                    &PredefinedMenuItem::about(app, Some("pimanについて"), Some(about))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::hide(app, Some("pimanを隠す"))?,
                    &PredefinedMenuItem::hide_others(app, Some("ほかを隠す"))?,
                    &PredefinedMenuItem::show_all(app, Some("すべてを表示"))?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(app, "quit", "pimanを終了", true, Some("CmdOrCtrl+Q"))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "編集",
                true,
                &[
                    &PredefinedMenuItem::cut(app, Some("カット"))?,
                    &PredefinedMenuItem::copy(app, Some("コピー"))?,
                    &PredefinedMenuItem::paste(app, Some("ペースト"))?,
                    &PredefinedMenuItem::select_all(app, Some("すべてを選択"))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "ウインドウ",
                true,
                &[
                    &PredefinedMenuItem::minimize(app, Some("しまう"))?,
                    &PredefinedMenuItem::fullscreen(app, Some("フルスクリーン"))?,
                    &PredefinedMenuItem::close_window(app, Some("閉じる"))?,
                ],
            )?,
        ],
    )
}

fn create_window(app: &AppHandle) -> tauri::Result<()> {
    let config = &app.config().app.windows[0];
    let handle = app.clone();
    WebviewWindowBuilder::from_config(app, config)?
        // HTMLのメモの中のリンクは、画面側では拾えない。ここで受けてブラウザで開く
        .on_new_window(move |url, _| {
            if matches!(url.scheme(), "http" | "https" | "mailto") {
                let _ = handle.opener().open_url(url, None::<&str>);
            }
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .menu(menu)
        .on_menu_event(|app, event| {
            if event.id() == "quit" {
                for window in app.webview_windows().values() {
                    let _ = window.close();
                }
            }
        })
        .setup(|app| {
            let opened = open(app.handle())?;
            app.manage(opened);
            // 画面はすぐにコマンドを呼ぶので、保存フォルダを開いてから作る
            create_window(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            data_folder,
            read_all,
            read_file,
            write_file,
            rename_file,
            remove_file,
            open_data_folder,
            choose_data_folder,
            restart,
        ])
        .run(tauri::generate_context!())
        .expect("アプリを起動できませんでした");
}
