//! エージェントなどが直接書いたファイルから、形式の間違いを探す。中身は書き換えない。

use std::collections::{HashMap, HashSet};

use piman_store::store::StoredFile;
use serde_json::Value;

use crate::date;
use crate::doc::{Meta, block_item, escape_file_name, is_unclosed, split_flow, title_of};
use crate::schedule::text;
use crate::tasks::{STATUSES, meta_date, needs_review_date, status_of};

/// 最初の公開版の書き方と、いまの書き方（docs/adr/0011）
const OLD_KEYS: [(&str, &str); 4] = [
    ("id", "task_id"),
    ("due", "due_date"),
    ("review", "review_date"),
    ("updated", "modified"),
];
const OLD_STATUSES: [(&str, &str); 3] = [
    ("inbox", "icebox"),
    ("doing", "in-progress"),
    ("shelved", "on-hold"),
];

/// 1ファイル分の指摘を集める
struct Report<'a> {
    path: &'a str,
    lines: &'a mut Vec<String>,
}

impl Report<'_> {
    fn add(&mut self, message: impl AsRef<str>) {
        self.lines
            .push(format!("{}: {}", self.path, message.as_ref()));
    }
}

/// 「パス: 指摘」の形で返す。filesはパスの順に並べておく
pub fn check_files(files: &[StoredFile]) -> Vec<String> {
    let mut lines = Vec::new();
    let mut ids = HashMap::new();
    for f in files {
        let mut report = Report {
            path: &f.path,
            lines: &mut lines,
        };
        if f.path.starts_with("schedule/") {
            check_schedule(&f.path, &f.content, &mut report);
            continue;
        }
        check_name(&f.path, &mut report);
        if !f.path.ends_with(".md") {
            continue;
        }
        let meta = Meta::parse(&f.content);
        check_meta(&f.content, &meta, &mut report);
        if f.path.starts_with("tasks/") {
            check_task(&f.path, &meta, &mut ids, &mut report);
        }
    }
    lines
}

fn check_name(path: &str, report: &mut Report) {
    let title = title_of(path);
    if path.starts_with("daily/") {
        if date::parse(title).is_none() {
            report.add("ファイル名を YYYY-MM-DD.md の形にしてください");
        }
        return;
    }
    let name = escape_file_name(title);
    if name != title {
        report.add(format!(
            "ファイル名にリンクなどで特別な意味を持つ文字か、余分な空白があります。「{name}」に変えてください"
        ));
    }
}

fn check_meta(content: &str, meta: &Meta, report: &mut Report) {
    if is_unclosed(content) {
        report.add("frontmatterが閉じられていません。項目のあとに --- の行を書いてください");
    }
    // 「<」が7つ並ぶ行は、Gitのマージで残る印
    if content.lines().any(|l| l.starts_with("<<<<<<< ")) {
        report.add("Gitの競合の印が残っています");
    }
    let mut seen = HashSet::new();
    let mut told = HashSet::new();
    for key in meta.keys() {
        if !seen.insert(key) && told.insert(key) {
            report.add(format!("{key} が2回以上書かれています"));
        }
    }
}

fn check_task<'a>(
    path: &'a str,
    meta: &Meta,
    ids: &mut HashMap<String, &'a str>,
    report: &mut Report,
) {
    for (old, key) in OLD_KEYS {
        if meta.has(old) && !meta.has(key) {
            report.add(format!("{old} ではなく {key} と書いてください"));
        }
    }

    match meta.get("task_id") {
        Some(id) => match ids.get(&id) {
            Some(other) => report.add(format!("task_id が {other} と重複しています")),
            None => {
                ids.insert(id, path);
            }
        },
        None if meta.has("id") => {}
        None => report.add("task_id がありません"),
    }

    let status = status_of(meta);
    if !STATUSES.iter().any(|(s, _)| *s == status) {
        match OLD_STATUSES.iter().find(|(old, _)| *old == status) {
            Some((_, now)) => report.add(format!("status の {status} は {now} と書いてください")),
            None => {
                let names = STATUSES.map(|(s, _)| s).join("、");
                report.add(format!(
                    "status の {status} は使えません。{names} のどれかにしてください"
                ));
            }
        }
    }

    for key in ["due_date", "review_date", "created", "modified"] {
        if let Some(value) = meta.get(key)
            && meta_date(meta, key).is_none()
        {
            report.add(format!(
                "{key} の {value} を日付として読めません。YYYY-MM-DD で書いてください"
            ));
        }
    }
    if meta.get("created").is_none() {
        report.add("created がありません");
    }
    if meta.get("modified").is_none() && !meta.has("updated") {
        report.add("modified がありません");
    }

    let review = meta.get("review_date").is_some();
    if needs_review_date(&status) && !review && !meta.has("review") {
        report.add(format!(
            "status が {status} のときは review_date が必要です"
        ));
    }
    if matches!(status.as_str(), "in-progress" | "done" | "cancelled") && review {
        report.add(format!(
            "status が {status} のときは review_date を消してください"
        ));
    }

    for (key, mark) in [("tags", '#'), ("contexts", '@')] {
        if has_mark(meta, key, mark) {
            report.add(format!("{key} には {mark} を付けないでください"));
        }
    }
}

/// YAMLでは「#」から後ろがコメントになり、タグが黙って消える。そのため、読んだ値ではなく元の文字列を見る
fn has_mark(meta: &Meta, key: &str, mark: char) -> bool {
    let Some(raw) = meta.raw(key) else {
        return false;
    };
    let (first, rest) = raw.split_once('\n').unwrap_or((raw, ""));
    let mut items = match first.trim().strip_prefix('[') {
        Some(open) => split_flow(&format!("{open} {}", rest.replace('\n', " "))),
        None => vec![first.trim().to_string()],
    };
    items.extend(rest.lines().filter_map(block_item));
    items.iter().any(|i| {
        i.trim_start_matches(['"', '\''])
            .strip_prefix(mark)
            .is_some_and(|name| name.starts_with(|c: char| !c.is_whitespace() && c != mark))
    })
}

fn is_time(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 5
        && b[2] == b':'
        && [0, 1, 3, 4].iter().all(|&i| b[i].is_ascii_digit())
        && &b[..2] < b"24"
        && b[3] < b'6'
}

fn check_schedule(path: &str, content: &str, report: &mut Report) {
    let day = path
        .trim_start_matches("schedule/")
        .trim_end_matches(".json");
    if date::parse(day).is_none() {
        report.add("ファイル名を YYYY-MM-DD.json の形にしてください");
    }
    let data: Value = match serde_json::from_str(content) {
        Ok(data) => data,
        Err(e) => return report.add(format!("JSONとして読めません: {e}")),
    };
    let Some(events) = data["events"].as_array() else {
        return report.add("events の配列がありません");
    };
    if data["date"] != day {
        report.add("date がファイル名の日付と違います");
    }
    let mut seen = HashSet::new();
    for (i, e) in events.iter().enumerate() {
        let id = text(e, "id");
        if id.is_empty() || text(e, "title").is_empty() {
            report.add(format!(
                "events[{i}] に id か title がありません（どちらも空でない文字列にします）"
            ));
            continue;
        }
        if !seen.insert(id.clone()) {
            report.add(format!("events[{i}] の id が重複しています: {id}"));
        }
        for key in ["start", "end"] {
            // 終日の予定には時刻がない
            let ok = match &e[key] {
                Value::Null => true,
                Value::String(s) => s.is_empty() || is_time(s),
                _ => false,
            };
            if !ok {
                report.add(format!(
                    "events[{i}] の {key} は 09:00 の形で書いてください"
                ));
            }
        }
        match &e["links"] {
            Value::Null => {}
            Value::Array(links) if links.iter().all(|l| !text(l, "url").is_empty()) => {}
            Value::Array(_) => {
                report.add(format!("events[{i}] の links に url のないものがあります"));
            }
            _ => report.add(format!("events[{i}] の links は配列にしてください")),
        }
    }
}
