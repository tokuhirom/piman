//! 予定の読み方。src/core/schedule.ts と同じ結果になるようにする。

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, PartialEq, Serialize)]
pub struct EventLink {
    pub label: String,
    pub url: String,
    pub kind: String,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Event {
    pub id: String,
    pub title: String,
    pub start: String,
    pub end: String,
    pub links: Vec<EventLink>,
}

/// 文字列でなければ空とみなす
pub fn text(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or("").to_string()
}

fn link(v: &Value) -> Option<EventLink> {
    let url = text(v, "url");
    if url.is_empty() {
        return None;
    }
    let label = Some(text(v, "label")).filter(|l| !l.is_empty());
    Some(EventLink {
        label: label.unwrap_or_else(|| url.clone()),
        kind: text(v, "kind"),
        url,
    })
}

/// 壊れた予定は飛ばし、読めるものだけを返す。2つめは、読めないものがあったか
pub fn parse(src: &str) -> (Vec<Event>, bool) {
    let data: Value = serde_json::from_str(src).unwrap_or_default();
    let Some(list) = data["events"].as_array() else {
        return (Vec::new(), true);
    };
    let mut events: Vec<Event> = list
        .iter()
        .map(|e| Event {
            id: text(e, "id"),
            title: text(e, "title"),
            start: text(e, "start"),
            end: text(e, "end"),
            links: e["links"]
                .as_array()
                .map(|l| l.iter().filter_map(link).collect())
                .unwrap_or_default(),
        })
        .filter(|e| !e.id.is_empty() && !e.title.is_empty())
        .collect();
    let error = events.len() < list.len();
    events.sort_by(|a, b| a.start.cmp(&b.start));
    (events, error)
}
