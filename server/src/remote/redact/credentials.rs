//! Credential formats from dsh-go's secret_mask and conversation_redact.
const MARK: &str = "••••••";

pub(super) fn sensitive(key: &str) -> bool {
    let key = key.to_ascii_lowercase().replace('-', "_");
    ["api_key", "apikey", "secret", "token", "password", "passwd", "access_key",
     "accesskey", "private_key", "privatekey", "authtoken", "clientsecret"]
        .iter().any(|suffix| key.strip_suffix(*suffix).is_some_and(|p| p.is_empty() || p.ends_with('_')))
}

fn run(s: &str) -> usize {
    s.bytes().take_while(|&b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')).count()
}

fn token(s: &str) -> Option<usize> {
    if let Some(header) = s.strip_prefix("eyJ") {
        let h = run(header.get(..2049).unwrap_or(header));
        if !(8..=2048).contains(&h) { return None; }
        let payload = header[h..].strip_prefix(".eyJ")?;
        let p = run(payload);
        let signature = payload[p..].strip_prefix('.')?;
        let n = run(signature);
        return (p >= 8 && n >= 8).then_some(s.len() - signature.len() + n);
    }
    if let Some(body) = s.strip_prefix("sk-") {
        let prefix = &body.as_bytes()[..body.len().min(256)];
        if !prefix.iter().copied().take_while(|&b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            .any(|b| b.is_ascii_digit()) { return None; }
        let n = run(body);
        return (n >= 20).then_some(3 + n);
    }
    let formats: &[(&str, usize)] = match s.as_bytes().first()? {
        b'g' => &[("ghp_", 36), ("gho_", 36), ("ghu_", 36), ("ghs_", 36), ("ghr_", 36),
                  ("github_pat_", 22), ("glpat-", 20)],
        b'A' => &[("AIza", 35), ("AKIA", 16), ("ASIA", 16), ("AKID", 28)],
        b'L' => &[("LTAI", 12)],
        b'n' => &[("npm_", 36)],
        b'h' => &[("hf_", 30)],
        b'x' => &[("xoxa-", 10), ("xoxb-", 10), ("xoxp-", 10), ("xoxr-", 10), ("xoxs-", 10)],
        b's' => &[("sk_live_", 16), ("sk_test_", 16)],
        b'r' => &[("rk_live_", 16), ("rk_test_", 16)],
        b'w' => &[("whsec_", 24)],
        _ => return None,
    };
    for &(prefix, min) in formats {
        if let Some(body) = s.strip_prefix(prefix) {
            let n = run(body);
            return (n >= min).then_some(prefix.len() + n);
        }
    }
    None
}

fn bullets(s: &str) -> String {
    s.chars().map(|c| if matches!(c, '\r' | '\n') { c } else { '•' }).collect()
}

fn private_key(s: &str) -> Option<(usize, String)> {
    let end = s.lines().next()?.find("PRIVATE KEY-----")? + "PRIVATE KEY-----".len();
    let line = &s[..end];
    let label = line.strip_prefix("-----BEGIN ")?.strip_suffix("-----")?;
    if !label.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b' ') { return None; }
    let body = &s[line.len()..];
    // A streaming reply may not have received the closing line yet.
    let n = body.find(&format!("-----END {label}-----")).unwrap_or(body.len());
    Some((line.len() + n, format!("{line}{}", bullets(&body[..n]))))
}

fn password(s: &str) -> Option<(usize, String)> {
    let authority = s.strip_prefix("://")?.split(|c: char| c.is_whitespace() || "/?#".contains(c)).next()?;
    let (credentials, _) = authority.rsplit_once('@')?;
    let (name, pass) = credentials.split_once(':')?;
    Some((3 + credentials.len(), format!("://{name}:{}", bullets(pass))))
}

fn assignment(before: &str, after: &str) -> Option<(usize, String)> {
    let key = before.trim_end().trim_end_matches(['\'', '"'])
        .rsplit(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '-' | '_')).next()?;
    let raw = after[1..].trim_start();
    let quote = raw.chars().next().filter(|&c| matches!(c, '\'' | '"'));
    let value = if quote.is_some() { &raw[1..] } else { raw };
    let prefix = &after[..after.len() - value.len()];
    if key.eq_ignore_ascii_case("authorization") || key.eq_ignore_ascii_case("proxy-authorization") {
        let (scheme, rest) = value.split_once(char::is_whitespace)?;
        if !scheme.eq_ignore_ascii_case("bearer") && !scheme.eq_ignore_ascii_case("basic") { return None; }
        let secret = rest.trim_start();
        let n = secret.bytes().take_while(|b| b.is_ascii_alphanumeric() || b"._~+/=-".contains(b)).count();
        let start = after.len() - secret.len();
        return (n > 0).then(|| (start + n, format!("{}{MARK}", &after[..start])));
    }
    if !sensitive(key) || value.starts_with(['$', '<', '{', '*', '•', '%'])
        || value.get(..3).is_some_and(|p| p.eq_ignore_ascii_case("xxx")) {
        return None;
    }
    let end = match quote {
        Some(q) => value.find([q, '\n', '\r']),
        None => value.find(|c: char| c.is_whitespace() || "\"',;)}".contains(c)),
    }.unwrap_or(value.len());
    let secret = &value[..end];
    let len = secret.chars().count();
    if len < 6 || secret.starts_with("-----BEGIN ") || (len == 10 && secret.ends_with(MARK)) { return None; }
    let keep: String = secret.chars().take(if len > 12 { 4 } else { 0 }).collect();
    Some((prefix.len() + end, format!("{prefix}{keep}{MARK}")))
}

pub(super) fn mask(s: &str) -> String {
    let mut out = String::new();
    let mut start = 0;
    for (i, c) in s.char_indices() {
        if i < start { continue; }
        let tail = &s[i..];
        let replacement = match c {
            '-' if tail.starts_with("-----BEGIN ") => private_key(tail),
            ':' if tail.starts_with("://") => password(tail),
            ':' | '=' => assignment(&s[..i], tail),
            _ => token(tail).map(|n| (n, format!("{}{}", &tail[..8], "•".repeat(n - 8)))),
        };
        if let Some((n, masked)) = replacement {
            out.push_str(&s[start..i]);
            out.push_str(&masked);
            start = i + n;
        }
    }
    out.push_str(&s[start..]);
    out
}
