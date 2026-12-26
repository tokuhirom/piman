//! 保存フォルダの決め方と、アプリの設定ファイル。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// tauri.conf.json の identifier と同じもの
const IDENTIFIER: &str = "io.github.tokuhirom.piman";

#[derive(Default, Serialize, Deserialize)]
struct Settings {
    data_dir: Option<PathBuf>,
}

fn no_home() -> io::Error {
    io::Error::new(
        io::ErrorKind::NotFound,
        "ホームフォルダの場所が分かりません",
    )
}

fn settings_path() -> io::Result<PathBuf> {
    let config = dirs::config_dir().ok_or_else(no_home)?;
    Ok(config.join(IDENTIFIER).join("settings.json"))
}

/// 環境変数、設定、既定の ~/piman の順に決める
pub fn data_dir() -> io::Result<PathBuf> {
    if let Some(dir) = std::env::var_os("PIMAN_DATA_DIR") {
        return Ok(dir.into());
    }
    // 外付けディスクなどがつながっていないときに空のフォルダを作らないよう、ここでは作らない
    if let Some(dir) = load(&settings_path()?)? {
        return Ok(dir);
    }
    let dir = dirs::home_dir().ok_or_else(no_home)?.join("piman");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn load(path: &Path) -> io::Result<Option<PathBuf>> {
    if !path.exists() {
        return Ok(None);
    }
    let settings: Settings = serde_json::from_slice(&fs::read(path)?)
        .map_err(|e| io::Error::other(format!("設定を読めません（{}）: {e}", path.display())))?;
    Ok(settings.data_dir)
}

pub fn save_data_dir(dir: PathBuf) -> io::Result<()> {
    save(&settings_path()?, dir)
}

fn save(path: &Path, dir: PathBuf) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let settings = Settings {
        data_dir: Some(dir),
    };
    fs::write(path, serde_json::to_vec_pretty(&settings)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 選んだフォルダを読み戻せる() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("a/settings.json");
        assert_eq!(load(&path).unwrap(), None);
        save(&path, "/Volumes/x".into()).unwrap();
        assert_eq!(load(&path).unwrap(), Some("/Volumes/x".into()));
        fs::write(&path, "{").unwrap();
        assert!(load(&path).is_err());
    }

    #[test]
    fn アプリと同じ場所の設定を読む() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../../src-tauri/tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], IDENTIFIER);
    }
}
