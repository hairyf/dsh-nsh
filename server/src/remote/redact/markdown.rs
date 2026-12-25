//! Replace inline image destinations with inert alt text, except in fenced examples.
pub(super) fn without_images(s: &str) -> String {
    if !s.contains("![") { return s.to_owned(); }
    let mut fence: Option<(char, usize, usize)> = None;
    let mut out = String::new();
    for line in s.split_inclusive('\n') {
        let trimmed = line.trim_start();
        let whitespace = &line[..line.len() - trimmed.len()];
        let indent = whitespace.chars().fold(0, |n, c| if c == '\t' { n + 4 - n % 4 } else { n + 1 });
        if let Some((marker, width, max_indent)) = fence {
            let close = trimmed.trim_end();
            if indent <= max_indent && close.len() >= width && close.chars().all(|c| c == marker) {
                fence = None;
            }
            out.push_str(line);
            continue;
        }
        if whitespace.chars().count() <= 3 && let Some(marker @ ('`' | '~')) = trimmed.chars().next() {
            let width = trimmed.chars().take_while(|&c| c == marker).count();
            if width >= 3 && (marker == '~' || !trimmed[width..].contains('`')) {
                fence = Some((marker, width, indent.max(3)));
                out.push_str(line);
                continue;
            }
        }
        let mut rest = line;
        while let Some((before, image)) = rest.split_once("![") {
            out.push_str(before);
            let Some((alt, target)) = image.split_once("](") else {
                out.push_str("![");
                rest = image;
                break;
            };
            if alt.contains(']') {
                out.push_str("![");
                rest = image;
                continue;
            }
            let mut depth = 1;
            let mut quoted = false;
            let end = target.find(|c| {
                match c {
                    '"' => quoted = !quoted,
                    '(' if !quoted => depth += 1,
                    ')' if !quoted => depth -= 1,
                    _ => {}
                }
                depth == 0
            });
            let Some(end) = end else {
                out.push_str("![");
                rest = image;
                continue;
            };
            if !alt.trim().is_empty() {
                out.push('〔');
                out.push_str(alt.trim());
                out.push('〕');
            }
            rest = &target[end + 1..];
        }
        out.push_str(rest);
    }
    out
}
