//! Static picker hints only. Never run ssh -G (Match exec can run commands).
//! The original alias is the connection target, so OpenSSH resolves all options.
use anyhow::Result;
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
};

pub(super) fn aliases() -> Result<Value> {
    Ok(dirs::home_dir().map_or_else(|| json!([]), |home| discover(&home)))
}

fn discover(home: &Path) -> Value {
    let mut config = Config {
        home,
        bytes: 2 * 1024 * 1024,
        files: 128,
        includes: 256,
        entries: 4096,
        aliases: vec![],
        seen: HashSet::new(),
    };
    let rules = config.parse(&home.join(".ssh/config"), &mut vec![]);
    Value::Array(
        config
            .aliases
            .iter()
            .filter_map(|alias| {
                let mut host = Host::default();
                host.apply(&rules, alias);
                host.declared.then(|| {
                    json!({
                        "alias":alias, "hostname":host.hostname,
                        "username":host.username, "port":host.port.unwrap_or(22)
                    })
                })
            })
            .collect(),
    )
}

struct Config<'a> {
    home: &'a Path,
    bytes: u64,
    files: usize,
    includes: usize,
    entries: usize,
    aliases: Vec<String>,
    seen: HashSet<String>,
}

enum Rule {
    Host(Vec<String>),
    Match,
    Include(Vec<Rule>),
    Hostname(String),
    User(String),
    Port(u16),
}

#[derive(Default)]
struct Host<'a> {
    declared: bool,
    hostname: Option<&'a str>,
    username: Option<&'a str>,
    port: Option<u16>,
}

impl<'a> Host<'a> {
    // OpenSSH uses the first value for each field. An Include inherits the
    // containing Host filter, and its last Host does not escape the file.
    fn apply(&mut self, rules: &'a [Rule], alias: &str) {
        let mut active = true;
        for rule in rules {
            match rule {
                Rule::Host(patterns) => {
                    active = false;
                    for pattern in patterns {
                        if let Some(negated) = pattern.strip_prefix('!') {
                            if matches(negated, alias) {
                                active = false;
                                break;
                            }
                        } else if matches(pattern, alias) {
                            active = true;
                        }
                    }
                    self.declared |=
                        active && patterns.iter().any(|p| p.eq_ignore_ascii_case(alias));
                }
                Rule::Match => active = false,
                _ if !active => {}
                Rule::Include(nested) => self.apply(nested, alias),
                Rule::Hostname(name) => {
                    self.hostname.get_or_insert(name);
                }
                Rule::User(user) => {
                    self.username.get_or_insert(user);
                }
                Rule::Port(port) => {
                    self.port.get_or_insert(*port);
                }
            }
        }
    }
}

fn literal(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 255
        && !s.starts_with('-')
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
}

// Greedy wildcard matching with a single backtrack point, no recursion.
fn matches(pattern: &str, value: &str) -> bool {
    let (p, v) = (pattern.as_bytes(), value.as_bytes());
    let (mut i, mut j, mut start, mut retry) = (0, 0, None, 0);
    while j < v.len() {
        if p.get(i) == Some(&b'*') {
            i += 1;
            start = Some(i);
            retry = j;
        } else if i < p.len() && (p[i] == b'?' || p[i].eq_ignore_ascii_case(&v[j])) {
            i += 1;
            j += 1;
        } else if let Some(k) = start {
            retry += 1;
            j = retry;
            i = k;
        } else {
            return false;
        }
    }
    p[i..].iter().all(|&b| b == b'*')
}

fn words(line: &str) -> Vec<String> {
    let mut fields = vec![];
    let mut word = String::new();
    let mut quote = None;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '#' if quote.is_none() => break,
            '"' | '\'' if quote.is_none() => quote = Some(c),
            _ if quote == Some(c) => quote = None,
            '\\' if matches!(chars.peek(), Some(' ' | '"' | '\'' | '#')) => {
                word.push(chars.next().unwrap())
            }
            _ if c.is_whitespace() && quote.is_none() => {
                if !word.is_empty() {
                    fields.push(std::mem::take(&mut word));
                }
            }
            _ => word.push(c),
        }
    }
    if quote.is_some() {
        return vec![];
    }
    if !word.is_empty() {
        fields.push(word);
    }
    fields
}

impl Config<'_> {
    fn expand(&mut self, spec: &str) -> Vec<PathBuf> {
        // No environment/token expansion, UNC paths or device namespaces.
        if spec.contains(['$', '%', '[', ']']) {
            return vec![];
        }
        let path = if let Some(rest) = spec.strip_prefix("~/").or_else(|| spec.strip_prefix("~\\"))
        {
            self.home.join(rest)
        } else {
            self.home.join(".ssh").join(spec)
        };
        if !path.is_absolute()
            || path.to_string_lossy().starts_with("//")
            || (cfg!(windows) && path.to_string_lossy().starts_with("\\\\"))
        {
            return vec![];
        }
        if !spec.contains(['*', '?']) {
            return vec![path];
        }
        let (Some(dir), Some(pattern)) = (path.parent(), path.file_name().and_then(|x| x.to_str()))
        else {
            return vec![];
        };
        let Ok(entries) = fs::read_dir(dir) else {
            return vec![];
        };
        let mut paths = vec![];
        for entry in entries.take(self.entries) {
            self.entries -= 1;
            let Ok(entry) = entry else {
                continue;
            };
            if let Some(name) = entry.file_name().to_str()
                && (!name.starts_with('.') || pattern.starts_with('.'))
                && matches(pattern, name)
            {
                paths.push(entry.path());
            }
        }
        paths.sort();
        paths
    }

    fn parse(&mut self, path: &Path, stack: &mut Vec<PathBuf>) -> Vec<Rule> {
        if stack.len() >= 8 || self.files == 0 || self.bytes == 0 {
            return vec![];
        }
        self.files -= 1;
        let Ok(path) = path.canonicalize() else {
            return vec![];
        };
        if stack.contains(&path) || !path.is_file() {
            return vec![];
        }
        let Ok(file) = fs::File::open(&path) else {
            return vec![];
        };
        let Ok(meta) = file.metadata() else {
            return vec![];
        };
        if meta.len() > self.bytes {
            return vec![];
        }
        self.bytes -= meta.len();
        stack.push(path);
        let mut rules = vec![];
        let mut conditional = false;
        for line in BufReader::new(file.take(meta.len()))
            .lines()
            .map_while(Result::ok)
        {
            let line = line.trim_start_matches('\u{feff}').trim_start();
            let split = line
                .find(|c: char| c.is_whitespace() || c == '=')
                .unwrap_or(line.len());
            let key = line[..split].to_ascii_lowercase();
            let rest = line[split..]
                .trim_start()
                .trim_start_matches('=')
                .trim_start();
            match key.as_str() {
                "match" => {
                    conditional = true;
                    rules.push(Rule::Match);
                }
                "host" => {
                    conditional = false;
                    // Oversized pattern lists are not useful as picker hints.
                    let patterns = if rest.len() > 8192 {
                        vec![]
                    } else {
                        words(rest)
                    };
                    for name in &patterns {
                        if self.aliases.len() < 512
                            && literal(name)
                            && self.seen.insert(name.to_ascii_lowercase())
                        {
                            self.aliases.push(name.clone());
                        }
                    }
                    rules.push(Rule::Host(patterns));
                }
                _ if conditional => {}
                "include" => {
                    for spec in words(rest) {
                        if self.files == 0 || self.bytes == 0 || self.includes == 0 {
                            break;
                        }
                        self.includes -= 1;
                        for path in self.expand(&spec) {
                            let nested = self.parse(&path, stack);
                            if !nested.is_empty() {
                                rules.push(Rule::Include(nested));
                            }
                        }
                    }
                }
                "hostname" | "user" | "port" => {
                    let args = words(rest);
                    let [value] = args.as_slice() else {
                        continue;
                    };
                    match key.as_str() {
                        "hostname"
                            if literal(value) || value.parse::<std::net::Ipv6Addr>().is_ok() =>
                        {
                            rules.push(Rule::Hostname(value.clone()))
                        }
                        "user" if literal(value) => rules.push(Rule::User(value.clone())),
                        "port" => {
                            if let Ok(port @ 1..) = value.parse::<u16>() {
                                rules.push(Rule::Port(port));
                            }
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
        }
        stack.pop();
        rules
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_only_concrete_aliases_and_static_metadata() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        assert_eq!(discover(tmp.path()), json!([]));
        let ssh = tmp.path().join(".ssh");
        fs::create_dir(&ssh)?;
        fs::write(
            ssh.join("config"),
            concat!(
                "\u{feff}# a Windows file\r\n",
                "hOsT = \"dev-1\" dev-2 *.dev !skip # comment\r\n",
                "  HostName=staging.example.com\r\n",
                "  User 'me'\r\n",
                "  IdentityFile ~/.ssh/secret\r\n",
                "  ProxyCommand ignore-this\r\n",
                "Host dev-? !dev-2\n  Port 2222\n",
                "Host DEV-1\n  HostName other.example.com\n",
                "Host -bad nobody@example.com !test *-bad\n  Port 70000\n",
                "Host v6\n  HostName ::1\n  User other\n",
                "Host *\n  Port 2022\n  User default\n"
            ),
        )?;
        assert_eq!(
            discover(tmp.path()),
            json!([
                {"alias":"dev-1","hostname":"staging.example.com","username":"me","port":2222},
                {"alias":"dev-2","hostname":"staging.example.com","username":"me","port":2022},
                {"alias":"v6","hostname":"::1","username":"other","port":2022}
            ])
        );
        Ok(())
    }

    #[test]
    fn ignores_match_content_and_cannot_inherit_settings_across_hosts() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let ssh = tmp.path().join(".ssh");
        fs::create_dir(&ssh)?;
        fs::write(
            ssh.join("config"),
            "Host srv\nHostName %h.dev\nMatch exec whatever\n  User hidden\n  Port 2222\n  Include skipped\nHost fresh\n  Port 0\nHost bad !bad\n",
        )?;
        fs::write(ssh.join("skipped"), "Host inside-match")?;
        assert_eq!(
            discover(tmp.path()),
            json!([
                {"alias":"srv","hostname":null,"username":null,"port":22},
                {"alias":"fresh","hostname":null,"username":null,"port":22}
            ])
        );
        Ok(())
    }

    #[test]
    fn excessive_include_patterns_do_not_hide_later_local_aliases() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let ssh = tmp.path().join(".ssh");
        fs::create_dir(&ssh)?;
        let mut text = "Include ignored-*.conf\n".repeat(300);
        text.push_str("Include extra\nHost local\nPort 2201\n");
        fs::write(ssh.join("config"), text)?;
        fs::write(ssh.join("extra"), "Host overflow\n")?;
        assert_eq!(
            discover(tmp.path()),
            json!([
                {"alias":"local","hostname":null,"username":null,"port":2201}
            ])
        );
        Ok(())
    }

    #[test]
    fn includes_are_ordered_relative_to_ssh_and_scoped_and_cycles_stop() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let ssh = tmp.path().join(".ssh");
        fs::create_dir_all(ssh.join("config files"))?;
        fs::write(
            ssh.join("config"),
            "Include nonexistent \"config files/*.conf\"\nHost nested\n Include ~/.ssh/defaults\n Port 2121\nHost final\n",
        )?;
        fs::write(
            ssh.join("config files/2.conf"),
            "Host example\n User second\n",
        )?;
        fs::write(
            ssh.join("config files/1.conf"),
            "Include config\nHost example\n User first\n",
        )?;
        fs::write(ssh.join("defaults"), "User local\nHost foreign\nPort 44\n")?;
        assert_eq!(
            discover(tmp.path()),
            json!([
                {"alias":"example","hostname":null,"username":"first","port":22},
                {"alias":"nested","hostname":null,"username":"local","port":2121},
                {"alias":"final","hostname":null,"username":null,"port":22}
            ])
        );
        Ok(())
    }
}
