mod check;
mod commands;
mod date;
mod doc;
mod schedule;
mod tasks;
#[cfg(test)]
mod tests;

use std::io::{Write, stderr, stdout};
use std::process::ExitCode;

use chrono::Local;
use commands::{Command, HELP, Output};
use piman_store::settings;

/// アプリと同じ版にする
fn version() -> String {
    let package: serde_json::Value =
        serde_json::from_str(include_str!("../../package.json")).unwrap_or_default();
    package["version"].as_str().unwrap_or("不明").to_string()
}

fn run(args: &[String]) -> Output {
    let print = |out: String| Output {
        out,
        ..Default::default()
    };
    // 使い方の間違いやエラーは終了コードを2にして、checkが見つけた間違いと区別する
    let fail = |err: String| Output {
        code: 2,
        err,
        ..Default::default()
    };
    let command = match Command::parse(args) {
        Ok(command) => command,
        Err(e) => {
            return fail(format!(
                "piman: {e}\n使い方は piman --help で確かめられます。\n"
            ));
        }
    };
    let now = Local::now();
    let dir = || settings::data_dir().map_err(|e| e.to_string());
    let result = match command {
        Command::Help => Ok(print(HELP.to_string())),
        Command::Version => Ok(print(format!("{}\n", version()))),
        Command::Add(title) => dir().and_then(|d| commands::add(&d, &title, now)),
        Command::Today { json } => dir().and_then(|d| commands::today(&d, json, now)),
        Command::Check => dir().and_then(|d| commands::check(&d)),
    };
    result.unwrap_or_else(|e| fail(format!("piman: {e}\n")))
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args_os()
        .skip(1)
        .map(|a| a.to_string_lossy().into_owned())
        .collect();
    let output = run(&args);
    // 「piman today | head」のように、読む側が先に閉じても気にしない
    let _ = stdout().write_all(output.out.as_bytes());
    let _ = stderr().write_all(output.err.as_bytes());
    ExitCode::from(output.code)
}
