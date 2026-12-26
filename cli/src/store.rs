//! 保存フォルダの読み書き。画面にもTauriにも依存しない。

use std::fs::{self, File, TryLockError};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{self, ErrorKind, Write};
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::thread::sleep;
use std::time::{Duration, Instant};

use serde::Serialize;

/// 扱うフォルダと、その中に置くファイルの拡張子
const DIRS: [(&str, &[&str]); 4] = [
    ("tasks", &[".md"]),
    (NOTES, &[".md", ".html", ".htm"]),
    ("daily", &[".md"]),
    ("schedule", &[".json"]),
];
/// このフォルダだけは、中にフォルダを作って整理できる
const NOTES: &str = "notes";
/// ロックを持つのは一瞬なので、これより長く待つのは相手が止まっているとき
const LOCK_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "kind", content = "message", rename_all = "lowercase")]
pub enum Error {
    Conflict,
    Other(String),
}

impl From<io::Error> for Error {
    fn from(e: io::Error) -> Self {
        Error::Other(e.to_string())
    }
}

#[derive(Debug, Serialize, PartialEq)]
pub struct StoredFile {
    pub path: String,
    pub content: String,
    pub rev: String,
}

#[derive(Debug, Default, Serialize)]
pub struct Listing {
    pub files: Vec<StoredFile>,
    /// UTF-8でないなどの理由で読めなかったファイル
    pub skipped: Vec<String>,
    /// 場所か拡張子が違うため、読まないもの。notes/ には画像なども置けるので含めない
    #[serde(skip)]
    pub ignored: Vec<String>,
}

pub struct Store {
    dir: PathBuf,
}

/// 版は内容のハッシュにする。アプリの起動中に比べるだけで、保存はしない
fn rev_of(content: &str) -> String {
    let mut h = DefaultHasher::new();
    content.hash(&mut h);
    format!("{:016x}", h.finish())
}

/// 「.」で始まる名前は、エディタや同期ツールの一時ファイルとみなす。「..」もここで除かれる
fn is_visible(path: &str) -> bool {
    !path.contains('\0')
        && path
            .split('/')
            .all(|s| !s.is_empty() && !s.starts_with('.'))
}

/// 扱う場所にある、扱う種類のファイルだけを認める。保存フォルダの外は触らせない
pub fn is_store_path(path: &str) -> bool {
    let Some((dir, name)) = path.split_once('/') else {
        return false;
    };
    is_visible(path)
        && (dir == NOTES || !name.contains('/'))
        && DIRS
            .iter()
            .any(|(d, exts)| *d == dir && exts.iter().any(|ext| name.ends_with(ext)))
}

/// 名前が変わったり消えたりすると、中のファイルをまとめて読み直す必要があるフォルダか
pub fn may_be_store_dir(path: &str) -> bool {
    path.is_empty()
        || DIRS.iter().any(|(d, _)| *d == path)
        || (is_visible(path) && path.starts_with("notes/"))
}

impl Store {
    pub fn open(dir: &Path) -> io::Result<Self> {
        // 監視の通知は実体のパスで届くので、そろえておく
        let dir = dir.canonicalize()?;
        for (d, _) in DIRS {
            fs::create_dir_all(dir.join(d))?;
        }
        Ok(Self { dir })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn resolve(&self, path: &str) -> Result<PathBuf, Error> {
        if !is_store_path(path) {
            return Err(Error::Other(format!("扱えないパスです: {path}")));
        }
        Ok(self.dir.join(path))
    }

    pub fn read_all(&self) -> Result<Listing, Error> {
        let mut out = Listing::default();
        let mut dirs = DIRS.map(|(d, _)| d.to_string()).to_vec();
        while let Some(d) = dirs.pop() {
            for entry in fs::read_dir(self.dir.join(&d))? {
                let entry = entry?;
                let path = format!("{d}/{}", entry.file_name().to_string_lossy());
                // 循環を避けるため、フォルダへのシンボリックリンクはたどらない
                if entry.file_type()?.is_dir() {
                    if path.starts_with("notes/") && is_visible(&path) {
                        dirs.push(path);
                    } else if is_visible(&path) {
                        out.ignored.push(path + "/");
                    }
                    continue;
                }
                if !is_store_path(&path) {
                    if is_visible(&path) && !path.starts_with("notes/") {
                        out.ignored.push(path);
                    }
                    continue;
                }
                match self.read(&path) {
                    Ok(Some(f)) => out.files.push(f),
                    // 一覧を取ってから読むまでの間に消えた
                    Ok(None) => {}
                    Err(_) => out.skipped.push(path),
                }
            }
        }
        Ok(out)
    }

    pub fn read(&self, path: &str) -> Result<Option<StoredFile>, Error> {
        match fs::read_to_string(self.resolve(path)?) {
            Ok(content) => Ok(Some(StoredFile {
                path: path.to_string(),
                rev: rev_of(&content),
                content,
            })),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    /// アプリとCLIが同時に書き換えないように、保存フォルダそのものをロックする。
    /// 戻り値を捨てると外れる。異常終了したときも、OSが外す。
    fn lock(&self) -> Result<File, Error> {
        let dir = File::open(&self.dir)?;
        let deadline = Instant::now() + LOCK_TIMEOUT;
        loop {
            match dir.try_lock() {
                Ok(()) => return Ok(dir),
                // ロックを使えないネットワークドライブなど。保存できないよりは、版の確認だけで書く
                Err(TryLockError::Error(e)) if e.kind() == ErrorKind::Unsupported => {
                    return Ok(dir);
                }
                Err(TryLockError::Error(e)) => return Err(e.into()),
                Err(TryLockError::WouldBlock) if Instant::now() < deadline => {
                    sleep(Duration::from_millis(10));
                }
                Err(TryLockError::WouldBlock) => {
                    return Err(Error::Other(
                        "ほかのpimanが保存フォルダを使っているため、書き込めません".to_string(),
                    ));
                }
            }
        }
    }

    /// 書きかけのファイルを見せないように、一時ファイルに書いてから置き換える
    pub fn write(&self, path: &str, content: &str, base: Option<&str>) -> Result<String, Error> {
        let mut target = self.resolve(path)?;
        let mut permissions = fs::Permissions::from_mode(0o644);
        if base.is_some() {
            // シンボリックリンクは、リンク先の中身を書き換える
            target = match target.canonicalize() {
                Err(e) if e.kind() == ErrorKind::NotFound => return Err(Error::Conflict),
                found => found?,
            };
            permissions = fs::metadata(&target)?.permissions();
        }
        let parent = target.parent().unwrap_or(&self.dir);
        fs::create_dir_all(parent)?;
        let mut tmp = tempfile::Builder::new()
            .prefix(".piman-")
            .tempfile_in(parent)?;
        tmp.write_all(content.as_bytes())?;
        tmp.as_file().set_permissions(permissions)?;
        tmp.as_file().sync_all()?;

        // ロックを使わないエディタなどとの隙間も短くなるように、版は置き換えの直前に確かめる
        let _lock = self.lock()?;
        if let Some(base) = base
            && self.read(path)?.is_none_or(|f| f.rev != base)
        {
            return Err(Error::Conflict);
        }
        let saved = if base.is_some() {
            tmp.persist(&target)
        } else {
            tmp.persist_noclobber(&target)
        };
        match saved {
            Ok(_) => Ok(rev_of(content)),
            Err(e) if e.error.kind() == ErrorKind::AlreadyExists => Err(Error::Conflict),
            Err(e) => Err(e.error.into()),
        }
    }

    pub fn rename(&self, from: &str, to: &str) -> Result<(), Error> {
        let (from, to) = (self.resolve(from)?, self.resolve(to)?);
        let _lock = self.lock()?;
        // 大文字と小文字だけを変えるとき、Macでは変更先が変更元そのものとして見つかる
        if let Ok(there) = fs::symlink_metadata(&to) {
            let here = fs::symlink_metadata(&from)?;
            if (here.dev(), here.ino()) != (there.dev(), there.ino()) {
                return Err(Error::Conflict);
            }
        }
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent)?;
        }
        Ok(fs::rename(from, to)?)
    }

    pub fn remove(&self, path: &str) -> Result<(), Error> {
        let path = self.resolve(path)?;
        let _lock = self.lock()?;
        match fs::remove_file(path) {
            Err(e) if e.kind() != ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (tempfile::TempDir, Store) {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::open(tmp.path()).unwrap();
        (tmp, store)
    }

    #[test]
    fn 書いた内容を読み戻せる() {
        let (_tmp, s) = store();
        let rev = s.write("tasks/買い物.md", "- 牛乳\n", None).unwrap();
        let f = s.read("tasks/買い物.md").unwrap().unwrap();
        assert_eq!((f.content.as_str(), &f.rev), ("- 牛乳\n", &rev));
        assert_eq!(s.read_all().unwrap().files, vec![f]);
        s.remove("tasks/買い物.md").unwrap();
        s.remove("tasks/買い物.md").unwrap();
        assert_eq!(s.read("tasks/買い物.md").unwrap(), None);
    }

    #[test]
    fn 元の版と違えば書かない() {
        let (_tmp, s) = store();
        let path = "notes/a.md";
        let rev = s.write(path, "1", None).unwrap();
        assert_eq!(s.write(path, "2", None), Err(Error::Conflict));
        fs::write(s.dir().join(path), "外部").unwrap();
        assert_eq!(s.write(path, "2", Some(&rev)), Err(Error::Conflict));
        assert_eq!(s.read(path).unwrap().unwrap().content, "外部");
        s.remove(path).unwrap();
        assert_eq!(s.write(path, "2", Some(&rev)), Err(Error::Conflict));
        // 一時ファイルを残さない
        assert_eq!(fs::read_dir(s.dir().join("notes")).unwrap().count(), 0);
    }

    #[test]
    fn フォルダの外や扱わないファイルには触らない() {
        for path in [
            "a.md",
            "../a.md",
            "tasks/../../a.md",
            "tasks/sub/a.md",
            "/etc/a.md",
            "tasks/.a.md",
            "tasks/a.json",
            "tasks/a.html",
            "notes/../../a.md",
            "notes/.git/a.md",
            "notes//a.md",
            "schedule/a.md",
            "other/a.md",
        ] {
            assert!(!is_store_path(path), "{path}");
        }
        for path in ["schedule/2026-12-25.json", "notes/調査/2026/a.html"] {
            assert!(is_store_path(path), "{path}");
        }
    }

    #[test]
    fn メモはフォルダに分けられ_htmlも置ける() {
        let (_tmp, s) = store();
        s.write("notes/調査/詳細/a.html", "<p>a", None).unwrap();
        s.write("notes/b.md", "b", None).unwrap();
        s.rename("notes/b.md", "notes/保管/b.md").unwrap();
        let mut paths: Vec<_> = s
            .read_all()
            .unwrap()
            .files
            .into_iter()
            .map(|f| f.path)
            .collect();
        paths.sort();
        assert_eq!(paths, ["notes/保管/b.md", "notes/調査/詳細/a.html"]);
    }

    #[test]
    fn 権限とシンボリックリンクを保つ() {
        let (_tmp, s) = store();
        let real = s.dir().join("real.md");
        fs::write(&real, "1").unwrap();
        fs::set_permissions(&real, fs::Permissions::from_mode(0o600)).unwrap();
        let link = s.dir().join("notes/a.md");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        let rev = s.read("notes/a.md").unwrap().unwrap().rev;
        s.write("notes/a.md", "2", Some(&rev)).unwrap();
        assert!(link.is_symlink());
        assert_eq!(fs::read_to_string(&real).unwrap(), "2");
        assert_eq!(fs::metadata(&real).unwrap().mode() & 0o777, 0o600);
    }

    #[test]
    fn 名前の変更で別のファイルを上書きしない() {
        let (_tmp, s) = store();
        s.write("notes/a.md", "a", None).unwrap();
        s.write("notes/b.md", "b", None).unwrap();
        assert_eq!(s.rename("notes/a.md", "notes/b.md"), Err(Error::Conflict));
        // 大文字と小文字を区別しないファイルシステムでも通ること
        s.rename("notes/a.md", "notes/A.md").unwrap();
        assert_eq!(s.read("notes/A.md").unwrap().unwrap().content, "a");
    }

    #[test]
    fn 同時に書き換えても_誰の変更も失わない() {
        let (_tmp, s) = store();
        let path = "tasks/a.md";
        s.write(path, "0", None).unwrap();
        std::thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| {
                    // 別のプロセスと同じく、それぞれで開く
                    let s = Store::open(s.dir()).unwrap();
                    for _ in 0..25 {
                        loop {
                            let f = s.read(path).unwrap().unwrap();
                            let next = f.content.parse::<u32>().unwrap() + 1;
                            match s.write(path, &next.to_string(), Some(&f.rev)) {
                                Err(Error::Conflict) => {}
                                r => {
                                    r.unwrap();
                                    break;
                                }
                            };
                        }
                    }
                });
            }
        });
        assert_eq!(s.read(path).unwrap().unwrap().content, "200");
    }

    #[test]
    fn ロックが外れるまで書かずに待つ() {
        let (_tmp, s) = store();
        let lock = s.lock().unwrap();
        std::thread::scope(|scope| {
            let writer = scope.spawn(|| s.write("tasks/a.md", "a", None));
            sleep(Duration::from_millis(100));
            assert_eq!(s.read("tasks/a.md").unwrap(), None);
            drop(lock);
            writer.join().unwrap().unwrap();
        });
        assert!(s.read("tasks/a.md").unwrap().is_some());
    }

    #[test]
    fn 読まない場所にあるものを知らせる() {
        let (_tmp, s) = store();
        for path in ["tasks/sub", "notes/図"] {
            fs::create_dir(s.dir().join(path)).unwrap();
        }
        for path in ["tasks/.DS_Store", "daily/a.txt", "notes/図/a.png"] {
            fs::write(s.dir().join(path), "").unwrap();
        }
        let mut ignored = s.read_all().unwrap().ignored;
        ignored.sort();
        assert_eq!(ignored, ["daily/a.txt", "tasks/sub/"]);
    }

    #[test]
    fn 読めないファイルは飛ばして知らせる() {
        let (_tmp, s) = store();
        fs::write(s.dir().join("notes/sjis.md"), [0x82, 0xa0]).unwrap();
        s.write("notes/a.md", "a", None).unwrap();
        let all = s.read_all().unwrap();
        assert_eq!(all.files.len(), 1);
        assert_eq!(all.skipped, ["notes/sjis.md"]);
    }
}
