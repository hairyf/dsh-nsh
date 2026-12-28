// DSH uses node-semver with includePrerelease, including for caret upper bounds.
// Source: dsh-tauri/deepseek-harness-desktop@6eb6233af, service/plugin/compat/range.rs
/*
MIT License

Copyright (c) 2026 deepseek-harness-desktop contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

use std::cmp::Ordering;

use semver::{Prerelease, Version};

pub(super) const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Op {
    Less,
    LessEq,
    Greater,
    GreaterEq,
    Exact,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Bound {
    op: Op,
    version: Version,
}

impl Bound {
    fn new(op: Op, version: Version) -> Self {
        Self { op, version }
    }

    fn matches(&self, version: &Version) -> bool {
        let ordering = version.cmp_precedence(&self.version);
        match self.op {
            Op::Less => ordering == Ordering::Less,
            Op::LessEq => ordering != Ordering::Greater,
            Op::Greater => ordering == Ordering::Greater,
            Op::GreaterEq => ordering != Ordering::Less,
            Op::Exact => ordering == Ordering::Equal,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum InputOp {
    None,
    Eq,
    Gt,
    Gte,
    Lt,
    Lte,
    Tilde,
    Caret,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Partial {
    major: Option<u64>,
    minor: Option<u64>,
    patch: Option<u64>,
    pre: Option<String>,
}

fn strip_build_metadata(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] != b'+' {
            out.push(bytes[index]);
            index += 1;
            continue;
        }
        let mut end = index + 1;
        loop {
            let start = end;
            while end < bytes.len() && (bytes[end].is_ascii_alphanumeric() || bytes[end] == b'-') {
                end += 1;
            }
            if end == start {
                break;
            }
            if end + 1 < bytes.len()
                && bytes[end] == b'.'
                && (bytes[end + 1].is_ascii_alphanumeric() || bytes[end + 1] == b'-')
            {
                end += 1;
                continue;
            }
            break;
        }
        if end > index + 1 {
            index = end;
            continue;
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8(out).unwrap_or_default()
}

fn next(value: u64) -> Option<u64> {
    value
        .checked_add(1)
        .filter(|next| *next <= MAX_SAFE_INTEGER)
}

fn version_of(major: u64, minor: u64, patch: u64, pre: Option<&str>) -> Option<Version> {
    let raw = match pre {
        Some(pre) if !pre.is_empty() => format!("{major}.{minor}.{patch}-{pre}"),
        _ => format!("{major}.{minor}.{patch}"),
    };
    Version::parse(&raw).ok()
}

fn parse_partial(raw: &str) -> Option<Partial> {
    let raw = raw.trim();
    let raw = raw.strip_prefix('v').unwrap_or(raw);
    if raw.is_empty() {
        return None;
    }
    let (core, pre) = match raw.split_once('-') {
        Some((core, pre)) => (core, Some(pre.to_string())),
        None => (raw, None),
    };
    let parts: Vec<&str> = core.split('.').collect();
    if parts.is_empty() || parts.len() > 3 {
        return None;
    }
    let mut numbers: [Option<u64>; 3] = [None, None, None];
    let mut wildcard = false;
    for (index, part) in parts.iter().enumerate() {
        if part.is_empty() {
            return None;
        }
        let is_wildcard = *part == "*" || part.eq_ignore_ascii_case("x");
        if is_wildcard {
            wildcard = true;
            continue;
        }
        if wildcard {
            return None;
        }
        if part.len() > 1 && part.starts_with('0') {
            return None;
        }
        let number = part.parse::<u64>().ok()?;
        if number > MAX_SAFE_INTEGER {
            return None;
        }
        numbers[index] = Some(number);
    }
    let pre = match pre {
        Some(value) => {
            if value.is_empty() || parts.len() < 3 || Prerelease::new(&value).is_err() {
                return None;
            }
            Some(value)
        }
        None => None,
    };
    Some(Partial {
        major: numbers[0],
        minor: numbers[1],
        patch: numbers[2],
        pre,
    })
}

fn split_op(token: &str) -> (InputOp, &str) {
    for (prefix, op) in [
        (">=", InputOp::Gte),
        ("<=", InputOp::Lte),
        ("~>", InputOp::Tilde),
        (">", InputOp::Gt),
        ("<", InputOp::Lt),
        ("=", InputOp::Eq),
        ("~", InputOp::Tilde),
        ("^", InputOp::Caret),
    ] {
        if let Some(rest) = token.strip_prefix(prefix) {
            return (op, rest);
        }
    }
    (InputOp::None, token)
}

fn add_caret(partial: &Partial, bounds: &mut Vec<Bound>) -> Option<()> {
    let Some(major) = partial.major else {
        return Some(());
    };
    match (partial.minor, partial.patch) {
        (None, _) => {
            bounds.push(Bound::new(
                Op::GreaterEq,
                version_of(major, 0, 0, Some("0"))?,
            ));
            bounds.push(Bound::new(
                Op::Less,
                version_of(next(major)?, 0, 0, Some("0"))?,
            ));
        }
        (Some(minor), None) => {
            if major == 0 {
                bounds.push(Bound::new(
                    Op::GreaterEq,
                    version_of(0, minor, 0, Some("0"))?,
                ));
                bounds.push(Bound::new(
                    Op::Less,
                    version_of(0, next(minor)?, 0, Some("0"))?,
                ));
            } else {
                bounds.push(Bound::new(
                    Op::GreaterEq,
                    version_of(major, minor, 0, Some("0"))?,
                ));
                bounds.push(Bound::new(
                    Op::Less,
                    version_of(next(major)?, 0, 0, Some("0"))?,
                ));
            }
        }
        (Some(minor), Some(patch)) => {
            bounds.push(Bound::new(
                Op::GreaterEq,
                version_of(major, minor, patch, partial.pre.as_deref())?,
            ));
            let upper = if major == 0 {
                if minor == 0 {
                    version_of(0, 0, next(patch)?, Some("0"))?
                } else {
                    version_of(0, next(minor)?, 0, Some("0"))?
                }
            } else {
                version_of(next(major)?, 0, 0, Some("0"))?
            };
            bounds.push(Bound::new(Op::Less, upper));
        }
    }
    Some(())
}

fn add_tilde(partial: &Partial, bounds: &mut Vec<Bound>) -> Option<()> {
    let Some(major) = partial.major else {
        return Some(());
    };
    match (partial.minor, partial.patch) {
        (None, _) => {
            bounds.push(Bound::new(
                Op::GreaterEq,
                version_of(major, 0, 0, Some("0"))?,
            ));
            bounds.push(Bound::new(
                Op::Less,
                version_of(next(major)?, 0, 0, Some("0"))?,
            ));
        }
        (Some(minor), None) => {
            bounds.push(Bound::new(
                Op::GreaterEq,
                version_of(major, minor, 0, Some("0"))?,
            ));
            bounds.push(Bound::new(
                Op::Less,
                version_of(major, next(minor)?, 0, Some("0"))?,
            ));
        }
        (Some(minor), Some(patch)) => {
            bounds.push(Bound::new(
                Op::GreaterEq,
                version_of(major, minor, patch, partial.pre.as_deref())?,
            ));
            bounds.push(Bound::new(
                Op::Less,
                version_of(major, next(minor)?, 0, Some("0"))?,
            ));
        }
    }
    Some(())
}

fn push_single(
    op: InputOp,
    major: u64,
    minor: u64,
    patch: u64,
    pre: Option<&str>,
    bounds: &mut Vec<Bound>,
) -> Option<()> {
    let bound_op = match op {
        InputOp::None | InputOp::Eq => Op::Exact,
        InputOp::Gt => Op::Greater,
        InputOp::Gte => Op::GreaterEq,
        InputOp::Lt => Op::Less,
        InputOp::Lte => Op::LessEq,
        InputOp::Tilde | InputOp::Caret => return None,
    };
    bounds.push(Bound::new(bound_op, version_of(major, minor, patch, pre)?));
    Some(())
}

fn add_range_comparator(op: InputOp, partial: &Partial, bounds: &mut Vec<Bound>) -> Option<()> {
    let Some(major) = partial.major else {
        if matches!(op, InputOp::Gt | InputOp::Lt) {
            bounds.push(Bound::new(Op::Less, version_of(0, 0, 0, Some("0"))?));
        }
        return Some(());
    };
    let x_minor = partial.minor.is_none();
    let x_patch = x_minor || partial.patch.is_none();
    if matches!(op, InputOp::Gt | InputOp::Gte | InputOp::Lt | InputOp::Lte) && x_patch {
        let mut major = major;
        let mut minor = partial.minor.unwrap_or(0);
        let mut next_op = op;
        if op == InputOp::Gt {
            next_op = InputOp::Gte;
            if x_minor {
                major = next(major)?;
                minor = 0;
            } else {
                minor = next(minor)?;
            }
        } else if op == InputOp::Lte {
            next_op = InputOp::Lt;
            if x_minor {
                major = next(major)?;
            } else {
                minor = next(minor)?;
            }
        }
        return push_single(next_op, major, minor, 0, Some("0"), bounds);
    }
    if x_minor {
        bounds.push(Bound::new(
            Op::GreaterEq,
            version_of(major, 0, 0, Some("0"))?,
        ));
        bounds.push(Bound::new(
            Op::Less,
            version_of(next(major)?, 0, 0, Some("0"))?,
        ));
        return Some(());
    }
    let minor = partial.minor?;
    if x_patch {
        bounds.push(Bound::new(
            Op::GreaterEq,
            version_of(major, minor, 0, Some("0"))?,
        ));
        bounds.push(Bound::new(
            Op::Less,
            version_of(major, next(minor)?, 0, Some("0"))?,
        ));
        return Some(());
    }
    push_single(
        op,
        major,
        minor,
        partial.patch?,
        partial.pre.as_deref(),
        bounds,
    )
}

fn add_hyphen(from: &Partial, to: &Partial, bounds: &mut Vec<Bound>) -> Option<()> {
    if let Some(major) = from.major {
        match (from.minor, from.patch) {
            (None, _) => {
                bounds.push(Bound::new(
                    Op::GreaterEq,
                    version_of(major, 0, 0, Some("0"))?,
                ));
            }
            (Some(minor), None) => {
                bounds.push(Bound::new(
                    Op::GreaterEq,
                    version_of(major, minor, 0, Some("0"))?,
                ));
            }
            (Some(minor), Some(patch)) => {
                let pre = from.pre.as_deref().or(Some("0"));
                bounds.push(Bound::new(
                    Op::GreaterEq,
                    version_of(major, minor, patch, pre)?,
                ));
            }
        }
    }
    if let Some(major) = to.major {
        match (to.minor, to.patch) {
            (None, _) => {
                bounds.push(Bound::new(
                    Op::Less,
                    version_of(next(major)?, 0, 0, Some("0"))?,
                ));
            }
            (Some(minor), None) => {
                bounds.push(Bound::new(
                    Op::Less,
                    version_of(major, next(minor)?, 0, Some("0"))?,
                ));
            }
            (Some(minor), Some(patch)) => match to.pre.as_deref() {
                Some(pre) => {
                    bounds.push(Bound::new(
                        Op::LessEq,
                        version_of(major, minor, patch, Some(pre))?,
                    ));
                }
                None => {
                    bounds.push(Bound::new(
                        Op::Less,
                        version_of(major, minor, next(patch)?, Some("0"))?,
                    ));
                }
            },
        }
    }
    Some(())
}

fn add_comparator(token: &str, bounds: &mut Vec<Bound>) -> Option<()> {
    let (op, rest) = split_op(token);
    let rest = rest.trim();
    if rest.is_empty() {
        return None;
    }
    let rest = match op {
        InputOp::Caret | InputOp::Tilde => {
            let stripped = rest.trim_start_matches(['v', '=']);
            if stripped.is_empty() {
                return None;
            }
            stripped
        }
        _ => rest,
    };
    let partial = match parse_partial(rest) {
        Some(partial) => partial,
        None => {
            let stripped = rest.trim_start_matches(['v', '=']);
            if stripped.is_empty() {
                return None;
            }
            let partial = parse_partial(stripped)?;
            if partial.major.is_some() && partial.minor.is_some() && partial.patch.is_some() {
                return None;
            }
            return add_range_comparator(op, &partial, bounds);
        }
    };
    match op {
        InputOp::Caret => add_caret(&partial, bounds),
        InputOp::Tilde => add_tilde(&partial, bounds),
        _ => add_range_comparator(op, &partial, bounds),
    }
}

fn join_operators(tokens: &[&str]) -> Vec<String> {
    const OPERATORS: [&str; 8] = [">=", "<=", "~>", ">", "<", "=", "~", "^"];
    let mut joined = Vec::with_capacity(tokens.len());
    let mut index = 0;
    while index < tokens.len() {
        let token = tokens[index];
        if OPERATORS.contains(&token)
            && index + 1 < tokens.len()
            && !OPERATORS.contains(&tokens[index + 1])
            && tokens[index + 1] != "-"
        {
            joined.push(format!("{token}{}", tokens[index + 1]));
            index += 2;
            continue;
        }
        joined.push(token.to_string());
        index += 1;
    }
    joined
}

fn parse_set(raw: &str) -> Option<Vec<Bound>> {
    let raw_tokens: Vec<&str> = raw.split_whitespace().collect();
    if raw_tokens.is_empty() {
        return Some(Vec::new());
    }
    if raw_tokens.iter().any(|token| *token == "-") {
        if raw_tokens.len() != 3 || raw_tokens[1] != "-" {
            return None;
        }
        let from = parse_partial(raw_tokens[0])?;
        let to = parse_partial(raw_tokens[2])?;
        let mut bounds = Vec::new();
        add_hyphen(&from, &to, &mut bounds)?;
        return Some(bounds);
    }
    let joined = join_operators(&raw_tokens);
    let mut bounds = Vec::new();
    for token in &joined {
        add_comparator(token, &mut bounds)?;
    }
    Some(bounds)
}

pub(super) fn parse_range(raw: &str) -> Option<Vec<Vec<Bound>>> {
    if raw.trim().is_empty() {
        return None;
    }
    let cleaned = strip_build_metadata(raw);
    cleaned.split("||").map(parse_set).collect()
}

pub(super) fn matches(sets: &[Vec<Bound>], version: &Version) -> bool {
    sets.iter()
        .any(|set| set.iter().all(|bound| bound.matches(version)))
}
