//! タスクの読み方と選び方。src/core/tasks.ts と同じ結果になるようにする。

use chrono::{DateTime, Days, Local, NaiveDate};
use serde::Serialize;

use crate::date;
use crate::doc::{Meta, title_of, to_file_name};

pub const STATUSES: [(&str, &str); 6] = [
    ("icebox", "検討中"),
    ("planned", "着手待ち"),
    ("in-progress", "実行中"),
    ("on-hold", "保留"),
    ("done", "完了"),
    ("cancelled", "中止"),
];

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub path: String,
    pub title: String,
    /// 知らない値もそのまま持つ
    pub status: String,
    pub due: Option<NaiveDate>,
    pub review: Option<NaiveDate>,
    pub waiting_for: Option<String>,
    pub tags: Vec<String>,
    pub contexts: Vec<String>,
    pub modified: String,
}

/// 時刻が付いていても、日付だけを使う
pub fn meta_date(meta: &Meta, key: &str) -> Option<NaiveDate> {
    let day: String = meta.get(key)?.chars().take(10).collect();
    date::parse(&day)
}

pub fn status_of(meta: &Meta) -> String {
    meta.get("status").unwrap_or_else(|| "icebox".to_string())
}

/// 見直し日なしでは入れないstatus
pub fn needs_review_date(status: &str) -> bool {
    matches!(status, "planned" | "on-hold")
}

impl Task {
    pub fn parse(path: &str, content: &str) -> Self {
        let meta = Meta::parse(content);
        Self {
            path: path.to_string(),
            title: title_of(path).to_string(),
            status: status_of(&meta),
            due: meta_date(&meta, "due_date"),
            review: meta_date(&meta, "review_date"),
            waiting_for: meta.get("waiting_for"),
            tags: meta.list("tags"),
            contexts: meta.list("contexts"),
            modified: meta.get("modified").unwrap_or_default(),
        }
    }

    fn needs_attention(&self, today: NaiveDate) -> bool {
        // 締め切りが何日以内なら「近い」とみなすか
        let limit = today + Days::new(3);
        let sleeping = needs_review_date(&self.status);
        self.due.is_some_and(|d| d <= limit)
            || ((sleeping || self.status == "icebox") && self.review.is_some_and(|d| d <= today))
            // 見直し日のない着手待ちや保留は二度と出てこなくなるので、ここで拾う
            || (sleeping && self.review.is_none())
    }
}

#[derive(Debug, Default, Serialize)]
pub struct DailyTasks {
    pub attention: Vec<Task>,
    pub doing: Vec<Task>,
    pub unsorted: Vec<Task>,
}

/// 今日のデイリーページに出すタスク。同じタスクは1か所にだけ出す
pub fn daily_tasks(mut tasks: Vec<Task>, today: NaiveDate) -> DailyTasks {
    tasks.retain(|t| !matches!(t.status.as_str(), "done" | "cancelled"));
    tasks.sort_by_cached_key(|t| (t.due.unwrap_or(NaiveDate::MAX), t.title.clone()));
    let mut out = DailyTasks::default();
    for t in tasks {
        if t.needs_attention(today) {
            out.attention.push(t);
        } else if t.status == "in-progress" {
            out.doing.push(t);
        } else if t.status == "icebox" && t.review.is_none() {
            out.unsorted.push(t);
        }
    }
    out
}

/// 題名から、まだ使われていないパスを作る
pub fn free_path(title: &str, paths: &[String]) -> String {
    // 大文字と小文字を区別しないファイルシステムでも衝突しないようにする
    let taken = |path: &str| {
        paths
            .iter()
            .any(|p| p.to_lowercase() == path.to_lowercase())
    };
    let name = to_file_name(title);
    let mut path = format!("tasks/{name}.md");
    let mut i = 2;
    while taken(&path) {
        path = format!("tasks/{name} ({i}).md");
        i += 1;
    }
    path
}

/// 新しいタスクのファイルの中身
pub fn new_task(path: &str, title: &str, now: DateTime<Local>) -> String {
    let id: String = std::iter::repeat_with(|| fastrand::char('a'..='z'))
        .take(6)
        .collect();
    let day = now.format("%Y%m%d");
    let time = now.format("%Y-%m-%dT%H:%M:%S%:z");
    // ファイル名に入りきらない長さの題名は、本文に全文を残す
    let body = if title_of(path).contains('…') && !title.contains('…') {
        format!("\n- {title}\n")
    } else {
        String::new()
    };
    format!(
        "---\ntask_id: {day}-{id}\nstatus: icebox\ncreated: {time}\nmodified: {time}\n---\n{body}"
    )
}
