//! 日付は端末のタイムゾーンで扱う。

use chrono::{Datelike, Days, NaiveDate};

/// YYYY-MM-DD だけを認める
pub fn parse(s: &str) -> Option<NaiveDate> {
    let shape = s.len() == 10
        && s.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        });
    if !shape {
        return None;
    }
    NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()
}

pub fn weekday(date: NaiveDate) -> char {
    ['日', '月', '火', '水', '木', '金', '土'][date.weekday().num_days_from_sunday() as usize]
}

/// 画面と同じ書き方にする
pub fn format(date: NaiveDate, today: NaiveDate) -> String {
    if date == today {
        return "今日".to_string();
    }
    if Some(date) == today.checked_add_days(Days::new(1)) {
        return "明日".to_string();
    }
    if Some(date) == today.checked_sub_days(Days::new(1)) {
        return "昨日".to_string();
    }
    let short = format!("{}/{}（{}）", date.month(), date.day(), weekday(date));
    if date.year() == today.year() {
        short
    } else {
        format!("{}/{short}", date.year())
    }
}
