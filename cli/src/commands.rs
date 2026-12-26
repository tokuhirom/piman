//! コマンドの本体。出すものを文字列で返し、端末には触らない。

use std::path::Path;

use chrono::{DateTime, Local};
use piman_store::store::{Error, Store, StoredFile};
use serde_json::json;
use unicode_normalization::UnicodeNormalization;

use crate::check::check_files;
use crate::date;
use crate::schedule::{self, Event};
use crate::tasks::{STATUSES, Task, daily_tasks, free_path, new_task};

pub const HELP: &str = "\
使い方: piman <コマンド>

  piman add <タスク名>    タスクを作り、ファイルのパスを出す
  piman today [--json]    今日の予定と、今日見るべきタスクを出す
  piman check             ファイルの形式の間違いを探す。あれば終了コードは1

  -h, --help      この説明を出す
  -V, --version   版を出す

保存フォルダは、環境変数 PIMAN_DATA_DIR、アプリで選んだフォルダ、~/piman の順に決まります。
";

#[derive(Debug, PartialEq)]
pub enum Command {
    Add(String),
    Today { json: bool },
    Check,
    Help,
    Version,
}

impl Command {
    pub fn parse(args: &[String]) -> Result<Self, String> {
        let mut json = false;
        let mut words = Vec::new();
        let mut args = args.iter();
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "-h" | "--help" => return Ok(Self::Help),
                "-V" | "--version" => return Ok(Self::Version),
                "--json" => json = true,
                // 「-」で始まるタスク名を書けるようにする
                "--" => words.extend(args.by_ref()),
                a if a.starts_with('-') && a != "-" => {
                    return Err(format!("{a} というオプションはありません"));
                }
                _ => words.push(arg),
            }
        }
        let Some((command, rest)) = words.split_first() else {
            return Err("コマンドを書いてください".to_string());
        };
        if json && *command != "today" {
            return Err("--json は today でだけ使えます".to_string());
        }
        let rest: Vec<&str> = rest.iter().flat_map(|w| w.split_whitespace()).collect();
        let command = match command.as_str() {
            "add" if rest.is_empty() => return Err("タスク名を書いてください".to_string()),
            "add" => return Ok(Self::Add(rest.join(" "))),
            "today" => Self::Today { json },
            "check" => Self::Check,
            c => return Err(format!("{c} というコマンドはありません")),
        };
        if !rest.is_empty() {
            return Err(format!("余分な引数があります: {}", rest.join(" ")));
        }
        Ok(command)
    }
}

#[derive(Debug, Default, PartialEq)]
pub struct Output {
    pub code: u8,
    pub out: String,
    pub err: String,
}

struct Files {
    store: Store,
    files: Vec<StoredFile>,
    skipped: Vec<String>,
    ignored: Vec<String>,
}

fn message(e: Error) -> String {
    match e {
        Error::Conflict => "ほかの場所で変更されています".to_string(),
        Error::Other(m) => m,
    }
}

fn read(dir: &Path) -> Result<Files, String> {
    let store = Store::open(dir)
        .map_err(|e| format!("保存フォルダを開けません（{}）: {e}", dir.display()))?;
    let all = store.read_all().map_err(message)?;
    // Macのファイル名は、濁点を分けた形（NFD）のこともある。書いた文字列と比べられるようにそろえる
    let nfc = |paths: Vec<String>| {
        let mut paths: Vec<String> = paths.iter().map(|p| p.nfc().collect()).collect();
        paths.sort();
        paths
    };
    let mut files = all.files;
    for f in &mut files {
        f.path = f.path.nfc().collect();
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(Files {
        store,
        files,
        skipped: nfc(all.skipped),
        ignored: nfc(all.ignored),
    })
}

pub fn add(dir: &Path, title: &str, now: DateTime<Local>) -> Result<Output, String> {
    let all = read(dir)?;
    let mut paths = all.skipped;
    paths.extend(all.files.into_iter().map(|f| f.path));
    loop {
        let path = free_path(title, &paths);
        match all.store.write(&path, &new_task(&path, title, now), None) {
            Ok(_) => {
                return Ok(Output {
                    out: format!("{}\n", all.store.dir().join(path).display()),
                    ..Default::default()
                });
            }
            // 調べたあとに、ほかのプロセスが同じ名前で作った
            Err(Error::Conflict) => paths.push(path),
            Err(e) => return Err(message(e)),
        }
    }
}

pub fn today(dir: &Path, json: bool, now: DateTime<Local>) -> Result<Output, String> {
    let all = read(dir)?;
    let day = now.date_naive();
    let tasks = all
        .files
        .iter()
        .filter(|f| f.path.starts_with("tasks/"))
        .map(|f| Task::parse(&f.path, &f.content))
        .collect();
    let tasks = daily_tasks(tasks, day);
    let schedule = format!("schedule/{day}.json");
    let (events, broken) = match all.files.iter().find(|f| f.path == schedule) {
        Some(f) => schedule::parse(&f.content),
        None => Default::default(),
    };

    let mut warnings: Vec<String> = all
        .skipped
        .iter()
        .map(|p| format!("{p} を読めません（UTF-8で保存し直してください）"))
        .collect();
    if broken {
        warnings.push(format!("読み取れない予定があります（{schedule}）"));
    }

    let out = if json {
        let data = json!({
            "date": day,
            "dir": all.store.dir(),
            "events": events,
            "attention": tasks.attention,
            "doing": tasks.doing,
            "unsorted": tasks.unsorted,
            "warnings": warnings,
        });
        format!("{data:#}\n")
    } else {
        let lines = |tasks: &[Task]| tasks.iter().map(|t| task_line(t, now)).collect();
        [
            format!("{day}（{}）\n", date::weekday(day)),
            section("予定", events.iter().map(event_line).collect()),
            section("締め切り・見直し", lines(&tasks.attention)),
            section("実行中", lines(&tasks.doing)),
            section("未仕分け", lines(&tasks.unsorted)),
        ]
        .concat()
    };
    Ok(Output {
        code: 0,
        out,
        err: warnings.iter().map(|w| format!("piman: {w}\n")).collect(),
    })
}

fn section(title: &str, lines: Vec<String>) -> String {
    let body = if lines.is_empty() {
        "なし".to_string()
    } else {
        lines.join("\n  ")
    };
    format!("\n{title}\n  {body}\n")
}

fn event_line(e: &Event) -> String {
    let time = match (e.start.as_str(), e.end.as_str()) {
        ("", _) => "終日".to_string(),
        (start, "") => start.to_string(),
        (start, end) => format!("{start}-{end}"),
    };
    format!("{time} {}", e.title)
}

fn task_line(t: &Task, now: DateTime<Local>) -> String {
    let today = now.date_naive();
    let label = STATUSES.iter().find(|(s, _)| *s == t.status);
    let mut notes = vec![label.map_or(t.status.clone(), |(_, l)| l.to_string())];
    notes.extend(
        t.due
            .map(|d| format!("締め切り {}", date::format(d, today))),
    );
    notes.extend(
        t.review
            .map(|d| format!("見直し {}", date::format(d, today))),
    );
    notes.extend(t.waiting_for.as_ref().map(|w| format!("待ち: {w}")));
    format!("{} [{}]", t.title, notes.join("、"))
}

pub fn check(dir: &Path) -> Result<Output, String> {
    let all = read(dir)?;
    let mut lines: Vec<String> = Vec::new();
    for path in &all.skipped {
        lines.push(format!("{path}: 読めません。UTF-8で保存し直してください"));
    }
    for path in &all.ignored {
        lines.push(format!(
            "{path}: 場所か拡張子が違うため、pimanはこれを読みません"
        ));
    }
    lines.extend(check_files(&all.files));
    Ok(Output {
        code: u8::from(!lines.is_empty()),
        out: lines.iter().map(|l| format!("{l}\n")).collect(),
        err: if lines.is_empty() {
            format!(
                "間違いは見つかりませんでした（{}ファイル）。\n",
                all.files.len()
            )
        } else {
            format!("{}件の間違いが見つかりました。\n", lines.len())
        },
    })
}
