use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use chrono::{DateTime, Local, TimeZone};
use piman_store::store::StoredFile;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::check::check_files;
use crate::commands::{self, Command, Output};
use crate::doc::to_file_name;
use crate::tasks::{STATUSES, Task, daily_tasks, free_path, new_task};
use crate::{date, schedule};

/// 画面のテスト（tests/shared.test.ts）と同じデータ
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Shared {
    statuses: BTreeMap<String, String>,
    file_names: Vec<(String, String)>,
    tasks: Vec<Value>,
    daily: Daily,
    schedules: Vec<Value>,
    new_tasks: Vec<NewTask>,
}

#[derive(Deserialize)]
struct Daily {
    today: String,
    tasks: BTreeMap<String, String>,
    attention: Vec<String>,
    doing: Vec<String>,
    unsorted: Vec<String>,
}

#[derive(Deserialize)]
struct NewTask {
    title: String,
    existing: Vec<String>,
    path: String,
    content: String,
}

fn shared() -> Shared {
    serde_json::from_str(include_str!("../../tests/fixtures/shared.json")).unwrap()
}

fn now() -> DateTime<Local> {
    Local.with_ymd_and_hms(2026, 12, 25, 8, 20, 0).unwrap()
}

#[test]
fn 画面と同じstatusとファイル名を使う() {
    let s = shared();
    let statuses = STATUSES.map(|(k, v)| (k.to_string(), v.to_string()));
    assert_eq!(BTreeMap::from(statuses), s.statuses);
    for (title, name) in s.file_names {
        assert_eq!(to_file_name(&title), name);
    }
}

#[test]
fn 画面と同じようにタスクを読む() {
    for mut expected in shared().tasks {
        let content = expected["content"].take();
        let expected = expected.as_object_mut().unwrap();
        expected.remove("content");
        expected.insert("path".into(), json!("tasks/a.md"));
        expected.insert("title".into(), json!("a"));
        let task = Task::parse("tasks/a.md", content.as_str().unwrap());
        assert_eq!(json!(task), json!(expected));
    }
}

#[test]
fn 画面と同じタスクを選ぶ() {
    let d = shared().daily;
    let tasks = d.tasks.iter().map(|(title, meta)| {
        Task::parse(&format!("tasks/{title}.md"), &format!("---\n{meta}\n---\n"))
    });
    let r = daily_tasks(tasks.collect(), date::parse(&d.today).unwrap());
    let names = |l: Vec<Task>| l.into_iter().map(|t| t.title).collect::<Vec<_>>();
    assert_eq!(names(r.attention), d.attention);
    assert_eq!(names(r.doing), d.doing);
    assert_eq!(names(r.unsorted), d.unsorted);
}

#[test]
fn 画面と同じように予定を読む() {
    for s in shared().schedules {
        let (events, error) = schedule::parse(s["content"].as_str().unwrap());
        assert_eq!(json!(events), s["events"]);
        assert_eq!(json!(error), s["error"]);
    }
}

#[test]
fn 画面と同じタスクを作り_間違いがない() {
    for t in shared().new_tasks {
        let path = free_path(&t.title, &t.existing);
        assert_eq!(path, t.path);
        let content = new_task(&path, &t.title, now());
        let id = content.lines().nth(1).unwrap().replace("task_id: ", "");
        assert!(id.starts_with("20261225-") && id.len() == 15, "{id}");
        let time = now().format("%Y-%m-%dT%H:%M:%S%:z").to_string();
        assert_eq!(
            content,
            t.content.replace("{id}", &id).replace("{time}", &time)
        );
        assert_eq!(messages(&path, &content), [""; 0]);
    }
}

fn messages(path: &str, content: &str) -> Vec<String> {
    check_files(&[file(path, content)])
        .iter()
        .map(|l| l.strip_prefix(&format!("{path}: ")).unwrap().to_string())
        .collect()
}

fn file(path: &str, content: &str) -> StoredFile {
    StoredFile {
        path: path.into(),
        content: content.into(),
        rev: String::new(),
    }
}

/// 書いた順に、それぞれの指摘が1つずつあること
fn assert_messages(path: &str, content: &str, expected: &[&str]) {
    let found = messages(path, content);
    assert_eq!(found.len(), expected.len(), "{content}: {found:?}");
    for (f, e) in found.iter().zip(expected) {
        assert!(f.contains(e), "{content}: {f}");
    }
}

#[test]
fn タスクの形式の間違いを見つける() {
    let head = "task_id: x\ncreated: 2026-12-25T08:20:00+09:00\nmodified: 2026-12-25";
    for (meta, expected) in [
        ("status: planned", "review_date が必要"),
        ("status: on-hold\nreview_date:", "review_date が必要"),
        (
            "status: done\nreview_date: 2026-12-25",
            "review_date を消して",
        ),
        ("status: doing", "in-progress と書いて"),
        ("status: todo", "todo は使えません"),
        (
            "due_date: 2026/12/25",
            "due_date の 2026/12/25 を日付として",
        ),
        ("due_date: 2026-02-30", "2026-02-30 を日付として"),
        ("due: 2026-12-25", "due ではなく due_date"),
        ("status: icebox\nstatus: icebox", "2回以上"),
        ("tags: [a, #b]", "tags には #"),
        ("tags: \"#a\"", "tags には #"),
        ("tags: #a", "tags には #"),
        ("tags:\n  - #a", "tags には #"),
        ("contexts: [\"@home\"]", "contexts には @"),
    ] {
        assert_messages(
            "tasks/a.md",
            &format!("---\n{head}\n{meta}\n---\n"),
            &[expected],
        );
    }
    for meta in [
        "status: planned\nreview_date: 2026-12-25",
        "due_date: \"2026-12-25\" # 締め切り",
        "tags: [a, C#] # コメント",
        "tags: # コメント\n  - a\ncontexts: home",
        "priority: high",
    ] {
        assert_messages("tasks/a.md", &format!("---\n{head}\n{meta}\n---\n"), &[]);
    }
    let missing = ["task_id が", "created が", "modified が"];
    assert_messages("tasks/a.md", "- 本文だけ\n", &missing);
    let unclosed = messages("tasks/a.md", "---\ntask_id: x\n\n- 本文\n");
    assert!(unclosed[0].contains("閉じられていません"));

    let doc = new_task("tasks/a.md", "a", now());
    assert_eq!(
        check_files(&[file("tasks/a.md", &doc), file("tasks/b.md", &doc)]),
        ["tasks/b.md: task_id が tasks/a.md と重複しています"]
    );
}

#[test]
fn ファイル名の間違いを見つける() {
    assert_messages("notes/調査/C#の話.md", "", &["「C＃の話」"]);
    assert_messages("notes/a:b.html", "<p>", &["「a：b」"]);
    assert_messages("daily/12-25.md", "", &["YYYY-MM-DD.md"]);
    assert_messages("notes/a.md", "<<<<<<< HEAD\n- a\n", &["Gitの競合"]);
    assert_messages("notes/a.md", "---\n\n区切り線で始まる\n", &[]);
}

#[test]
fn 予定の形式の間違いを見つける() {
    let path = "schedule/2026-12-25.json";
    let of = |date: &str, events: Value| json!({ "date": date, "events": events }).to_string();
    let good = json!([
        { "id": "a", "title": "会議", "start": "09:00", "end": "23:59", "links": [{ "url": "https://example.com" }] },
        { "id": "b", "title": "終日", "start": "", "end": null },
    ]);
    assert_messages(path, &of("2026-12-25", good), &[]);
    assert_messages(path, "{", &["JSONとして"]);
    assert_messages(path, "null", &["events の配列"]);
    assert_messages(path, &of("2026-12-24", json!([])), &["date がファイル名"]);
    let bad = json!([
        null,
        { "id": "a", "title": "x", "start": "9:00", "end": "24:00" },
        { "id": "a", "title": "y", "links": [{ "label": "z" }] },
        { "id": "c", "title": "z", "links": "https://example.com" },
    ]);
    assert_messages(
        path,
        &of("2026-12-25", bad),
        &[
            "events[0] に id か title",
            "events[1] の start",
            "events[1] の end",
            "events[2] の id が重複",
            "events[2] の links に url",
            "events[3] の links は配列",
        ],
    );
}

fn put(dir: &Path, path: &str, content: impl AsRef<[u8]>) {
    let path = dir.join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, content).unwrap();
}

#[test]
fn addは同じ名前を上書きしない() {
    let tmp = tempfile::tempdir().unwrap();
    put(tmp.path(), "tasks/memo.md", "元の内容");
    let r = commands::add(tmp.path(), "Memo", now()).unwrap();
    assert!(r.out.ends_with("/tasks/Memo (2).md\n"), "{}", r.out);
    assert!(fs::exists(r.out.trim_end()).unwrap());
    assert_eq!(
        fs::read_to_string(tmp.path().join("tasks/memo.md")).unwrap(),
        "元の内容"
    );
}

#[test]
fn todayは予定とタスクを分けて出す() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    put(
        dir,
        "tasks/返事.md",
        "---\nstatus: on-hold\nreview_date: 2026-12-25\ndue_date: 2027-01-08\nwaiting_for: 連絡\n---\n",
    );
    put(dir, "tasks/実装.md", "---\nstatus: in-progress\n---\n");
    put(dir, "tasks/思いつき.md", "");
    put(
        dir,
        "schedule/2026-12-25.json",
        r#"{"events":[{"id":"a","title":"定例","start":"10:00","end":"11:00"},{"id":"b","title":"休み"}]}"#,
    );
    let r = commands::today(dir, false, now()).unwrap();
    assert_eq!(
        r.out,
        "2026-12-25（金）

予定
  終日 休み
  10:00-11:00 定例

締め切り・見直し
  返事 [保留、締め切り 2027/1/8（金）、見直し 今日、待ち: 連絡]

実行中
  実装 [実行中]

未仕分け
  思いつき [検討中]
"
    );
    assert_eq!((r.code, r.err.as_str()), (0, ""));

    put(dir, "tasks/sjis.md", [0x82, 0xa0]);
    let r = commands::today(dir, true, now()).unwrap();
    let data: Value = serde_json::from_str(&r.out).unwrap();
    assert_eq!(data["date"], "2026-12-25");
    assert_eq!(data["attention"][0]["waitingFor"], "連絡");
    assert_eq!(data["events"].as_array().unwrap().len(), 2);
    assert!(
        data["warnings"][0]
            .as_str()
            .unwrap()
            .contains("tasks/sjis.md")
    );
}

#[test]
fn checkは間違いがあれば終了コードを1にする() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    commands::add(dir, "a", now()).unwrap();
    // Macの濁点を分けた名前は、間違いではない
    put(dir, "notes/か\u{3099}.md", "");
    let r = commands::check(dir).unwrap();
    assert_eq!((r.code, r.out.as_str()), (0, ""));

    put(dir, "tasks/sub/a.md", "");
    put(dir, "daily/2026-12-25.md", [0x82, 0xa0]);
    let r = commands::check(dir).unwrap();
    assert_eq!(r.code, 1);
    let paths: Vec<_> = r
        .out
        .lines()
        .map(|l| l.split(':').next().unwrap())
        .collect();
    assert_eq!(paths, ["daily/2026-12-25.md", "tasks/sub/"]);
}

#[test]
fn 保存フォルダが見つからなければ_作らずに止まる() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("none");
    let results: [Result<Output, String>; 3] = [
        commands::add(&dir, "a", now()),
        commands::today(&dir, false, now()),
        commands::check(&dir),
    ];
    for r in results {
        assert!(r.unwrap_err().contains("保存フォルダを開けません"));
    }
    assert!(!dir.exists());
}

#[test]
fn 引数を読む() {
    let parse =
        |args: &[&str]| Command::parse(&args.iter().map(|a| a.to_string()).collect::<Vec<_>>());
    assert_eq!(
        parse(&["add", "牛乳を", " 買う "]),
        Ok(Command::Add("牛乳を 買う".into()))
    );
    assert_eq!(
        parse(&["add", "--", "--json の説明"]),
        Ok(Command::Add("--json の説明".into()))
    );
    assert_eq!(
        parse(&["today", "--json"]),
        Ok(Command::Today { json: true })
    );
    assert_eq!(parse(&["check"]), Ok(Command::Check));
    assert_eq!(parse(&["add", "-h"]), Ok(Command::Help));
    for args in [
        &[][..],
        &["add"],
        &["add", " "],
        &["nope"],
        &["today", "x"],
        &["check", "--json"],
        &["today", "--nope"],
    ] {
        assert!(parse(args).is_err(), "{args:?}");
    }
}
