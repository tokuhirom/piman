//! frontmatterの読み方とファイル名の付け方。src/core/doc.ts と同じ結果になるようにする。

use unicode_normalization::UnicodeNormalization;

/// frontmatterの項目。続きの行も含めて、元の文字列のまま持つ
pub struct Meta(Vec<(String, String)>);

fn is_key_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

fn key_of(line: &str) -> Option<&str> {
    let (key, _) = line.split_once(':')?;
    (!key.is_empty() && key.chars().all(is_key_char)).then_some(key)
}

fn normalize(src: &str) -> String {
    src.trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n")
}

/// 「---」に挟まれた部分。末尾の改行を含む
fn frontmatter(text: &str) -> Option<&str> {
    let body = text.strip_prefix("---\n")?;
    let closes = |rest: &str| {
        rest.strip_prefix("---")
            .is_some_and(|r| r.is_empty() || r.starts_with('\n'))
    };
    body.match_indices('\n')
        .map(|(i, _)| i + 1)
        .find(|&i| closes(&body[i..]))
        .map(|i| &body[..i])
        .or_else(|| closes(body).then_some(""))
}

/// 次の行が項目に見えるのに、閉じる「---」がない
pub fn is_unclosed(src: &str) -> bool {
    let text = normalize(src);
    frontmatter(&text).is_none()
        && text
            .strip_prefix("---\n")
            .and_then(|b| b.lines().next())
            .is_some_and(|l| key_of(l).is_some())
}

impl Meta {
    pub fn parse(src: &str) -> Self {
        let text = normalize(src);
        let mut entries: Vec<(String, String)> = Vec::new();
        for line in frontmatter(&text).unwrap_or("").lines() {
            match (key_of(line), entries.last_mut()) {
                (None, Some((_, raw))) => {
                    raw.push('\n');
                    raw.push_str(line);
                }
                (key, _) => entries.push((key.unwrap_or("").to_string(), line.to_string())),
            }
        }
        Self(entries)
    }

    pub fn keys(&self) -> impl Iterator<Item = &str> {
        self.0
            .iter()
            .map(|(k, _)| k.as_str())
            .filter(|k| !k.is_empty())
    }

    pub fn has(&self, key: &str) -> bool {
        self.keys().any(|k| k == key)
    }

    /// 「キー:」より後ろ
    pub fn raw(&self, key: &str) -> Option<&str> {
        let (_, raw) = self.0.iter().find(|(k, _)| k == key)?;
        Some(&raw[key.len() + 1..])
    }

    pub fn get(&self, key: &str) -> Option<String> {
        scalar(self.raw(key)?.trim())
    }

    /// 文字列1つ、[a, b]、「- a」の並びのどれで書かれていても、リストとして読む
    pub fn list(&self, key: &str) -> Vec<String> {
        let Some(raw) = self.raw(key) else {
            return Vec::new();
        };
        let (first, rest) = raw.split_once('\n').unwrap_or((raw, ""));
        let value = first.trim();
        let items = if let Some(open) = value.strip_prefix('[') {
            let flow = format!("{open} {}", rest.replace('\n', " "));
            let end = flow.rfind(']').unwrap_or(flow.len());
            split_flow(&flow[..end])
        } else if value.is_empty() || value.starts_with('#') {
            rest.lines().filter_map(block_item).collect()
        } else {
            vec![value.to_string()]
        };
        items.iter().filter_map(|i| scalar(i.trim())).collect()
    }
}

/// 「- a」の行の、記号より後ろ
pub fn block_item(line: &str) -> Option<String> {
    let rest = line.trim_start().strip_prefix('-')?;
    rest.starts_with(char::is_whitespace)
        .then(|| rest.trim_start().to_string())
}

/// 引用符で始まる文字列を読み、中身と、使ったバイト数を返す
fn quoted(s: &str) -> Option<(String, usize)> {
    let quote = s.chars().next().filter(|c| matches!(c, '"' | '\''))?;
    let mut out = String::new();
    let mut chars = s.char_indices().skip(1).peekable();
    while let Some((i, c)) = chars.next() {
        if c == '\\' && quote == '"' {
            out.push(chars.next()?.1);
        } else if c != quote {
            out.push(c);
        } else if quote == '\'' && chars.next_if(|&(_, c)| c == '\'').is_some() {
            out.push('\'');
        } else {
            return Some((out, i + 1));
        }
    }
    None
}

/// 引用符の外の「,」で分ける
pub fn split_flow(s: &str) -> Vec<String> {
    let mut items = Vec::new();
    let mut rest = s;
    loop {
        rest = rest.trim_start_matches(|c: char| c == ',' || c.is_whitespace());
        if rest.is_empty() {
            return items;
        }
        let end = match quoted(rest) {
            Some((_, len)) => len,
            None => rest.find(',').unwrap_or(rest.len()),
        };
        items.push(rest[..end].to_string());
        rest = &rest[end..];
    }
}

fn scalar(value: &str) -> Option<String> {
    if let Some((s, _)) = quoted(value) {
        return Some(s).filter(|s| !s.is_empty());
    }
    let mut before = ' ';
    let mut end = value.len();
    for (i, c) in value.char_indices() {
        if c == '#' && before.is_whitespace() && !value[i..].contains('\n') {
            end = i;
            break;
        }
        before = c;
    }
    let s = value[..end].trim();
    (!s.is_empty()).then(|| s.to_string())
}

pub fn title_of(path: &str) -> &str {
    let name = path.rsplit('/').next().unwrap_or(path);
    [".md", ".html", ".htm"]
        .iter()
        .find_map(|ext| name.strip_suffix(ext))
        .unwrap_or(name)
}

/// ファイル名やリンク記法で特別な意味を持つ文字を全角にする
pub fn escape_file_name(title: &str) -> String {
    let words: Vec<&str> = title.split_whitespace().collect();
    let name: String = words
        .join(" ")
        .nfc()
        .map(|c| match c {
            '/' => '／',
            '\\' => '＼',
            ':' => '：',
            '*' => '＊',
            '?' => '？',
            '"' => '”',
            '<' => '＜',
            '>' => '＞',
            '|' => '｜',
            '#' => '＃',
            '^' => '＾',
            '[' => '［',
            ']' => '］',
            c => c,
        })
        .collect();
    name.trim_start_matches('.').to_string()
}

pub fn to_file_name(title: &str) -> String {
    let mut name = escape_file_name(title);
    // 多くのファイルシステムの上限は255バイト。拡張子と重複回避の番号の分を空けておく
    if name.len() > 200 {
        while name.len() > 197 {
            name.pop();
        }
        name.push('…');
    }
    if name.is_empty() {
        name = "無題".to_string();
    }
    name
}
