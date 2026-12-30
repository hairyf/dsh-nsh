use super::*;
use roxmltree::{Document, Node, ParsingOptions};

const XML_BUDGET: usize = 12 * 1024 * 1024;

// Bound inflated bytes across the entire preview. Never extract ZIP paths to disk,
// resolve external links, or expand a DTD from a document supplied in chat.
fn xml(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    path: &str,
    remaining: &mut usize,
) -> Result<String> {
    let part = archive.by_name(path)?;
    ensure!(part.size() <= *remaining as u64, "preview/too-large");
    let mut text = String::new();
    part.take(*remaining as u64 + 1).read_to_string(&mut text)?;
    *remaining = remaining
        .checked_sub(text.len())
        .context("preview/too-large")?;
    Ok(text)
}

fn parse(text: &str) -> Result<Document<'_>> {
    Ok(Document::parse_with_options(
        text,
        ParsingOptions {
            nodes_limit: 180_000,
            ..Default::default()
        },
    )?)
}

fn paragraph_text(node: Node<'_, '_>, output: &mut String, open_document: bool) {
    for child in node.descendants() {
        if child.is_text()
            && (open_document
                || child
                    .parent()
                    .is_some_and(|parent| parent.has_tag_name("t")))
        {
            output.push_str(child.text().unwrap_or_default());
        } else if child.has_tag_name("tab") {
            output.push('\t');
        } else if child.has_tag_name("br")
            || child.has_tag_name("line-break")
            || child.has_tag_name("cr")
        {
            output.push('\n');
        }
    }
}

fn word_heading(line: Node<'_, '_>) -> usize {
    let style = line
        .children()
        .find(|n| n.has_tag_name("pPr"))
        .and_then(|p| p.children().find(|n| n.has_tag_name("pStyle")))
        .and_then(|s| s.attributes().find(|a| a.name() == "val"))
        .map(|a| a.value().replace(' ', "").to_ascii_lowercase())
        .unwrap_or_default();
    match style.as_str() {
        "title" | "标题" => 1,
        "subtitle" | "副标题" => 2,
        _ => style
            .strip_prefix("heading")
            .or_else(|| style.strip_prefix("标题"))
            .unwrap_or(&style)
            .parse::<usize>()
            .ok()
            .filter(|n| (1..=6).contains(n))
            .unwrap_or(0),
    }
}

fn word_table(table: Node<'_, '_>, output: &mut String) {
    let width = table
        .children()
        .filter(|n| n.has_tag_name("tr"))
        .map(|row| row.children().filter(|n| n.has_tag_name("tc")).count())
        .max()
        .unwrap_or(0)
        .min(COLUMNS);
    if width == 0 {
        return;
    }
    for (index, row) in table
        .children()
        .filter(|n| n.has_tag_name("tr"))
        .enumerate()
    {
        let mut cells = row.children().filter(|n| n.has_tag_name("tc"));
        output.push('|');
        for _ in 0..width {
            let mut content = String::new();
            if let Some(cell) = cells.next() {
                for line in cell.descendants().filter(|n| n.has_tag_name("p")) {
                    paragraph_text(line, &mut content, false);
                    content.push('\n');
                }
            }
            output.push(' ');
            output.push_str(
                &content
                    .trim()
                    .replace('\\', "\\\\")
                    .replace('|', "\\|")
                    .replace(['\n', '\r'], " "),
            );
            output.push_str(" |");
        }
        output.push('\n');
        if index == 0 {
            output.push('|');
            output.push_str(&" --- |".repeat(width));
            output.push('\n');
        }
        if output.len() > TEXT_LIMIT {
            break;
        }
    }
    output.push('\n');
}

pub(super) fn read(ext: &str, bytes: &[u8], result: &mut Value) -> Result<()> {
    let mut archive = ZipArchive::new(Cursor::new(bytes))?;
    let mut remaining = XML_BUDGET;
    if matches!(ext, "xlsx" | "xlsm" | "ods") {
        return workbook(&mut archive, ext, result);
    }
    let open_document = matches!(ext, "odt" | "odp" | "ods" | "epub");
    let mut parts = match ext {
        "docx" | "docm" => vec!["word/document.xml".to_owned()],
        "odt" | "odp" | "ods" => vec!["content.xml".to_owned()],
        "epub" => archive
            .file_names()
            .filter(|path| path.ends_with(".xhtml") || path.ends_with(".html"))
            .map(str::to_owned)
            .collect(),
        _ => archive
            .file_names()
            .filter(|path| path.starts_with("ppt/slides/slide") && path.ends_with(".xml"))
            .map(str::to_owned)
            .collect(),
    };
    ensure!(!parts.is_empty(), "preview/no-document");
    parts.sort_by_cached_key(|path| (path.len(), path.clone()));
    let mut output = String::new();
    for (index, path) in parts.iter().take(ROWS).enumerate() {
        let text = xml(&mut archive, path, &mut remaining)?;
        let doc = parse(&text)?;
        if parts.len() > 1 {
            output.push_str(&format!("## {}\n\n", index + 1));
        }
        let mut nodes = doc.descendants();
        while let Some(line) = nodes.next() {
            if output.len() > TEXT_LIMIT {
                break;
            }
            if line.has_tag_name("tbl") && matches!(ext, "docx" | "docm") {
                word_table(line, &mut output);
                // Paragraphs in a cell are already part of its Markdown row.
                nodes
                    .by_ref()
                    .take(line.descendants().len() - 1)
                    .for_each(drop);
            } else if line.has_tag_name("p") || line.has_tag_name("h") {
                let mut text = String::new();
                paragraph_text(line, &mut text, open_document);
                if text.trim().is_empty() {
                    continue;
                }
                let level = word_heading(line);
                if level > 0 {
                    output.push_str(&"#".repeat(level));
                    output.push(' ');
                }
                output.push_str(&text);
                output.push_str("\n\n");
            }
        }
        if output.len() > TEXT_LIMIT {
            break;
        }
    }
    result["truncated"] = json!(output.len() > TEXT_LIMIT || parts.len() > ROWS);
    output.truncate(output.floor_char_boundary(TEXT_LIMIT));
    result["content"] = json!(output.trim_end());
    result["kind"] = json!("document");
    result["mediaType"] = json!("text/markdown");
    Ok(())
}

fn workbook(archive: &mut ZipArchive<Cursor<&[u8]>>, ext: &str, result: &mut Value) -> Result<()> {
    let mut budget = XML_BUDGET;
    let mut remaining = TEXT_LIMIT;
    let mut sheets = Vec::new();
    const MAX_SHEETS: usize = 16;
    if ext == "ods" {
        let content = xml(archive, "content.xml", &mut budget)?;
        let doc = parse(&content)?;
        for table in doc.descendants().filter(|n| n.has_tag_name("table")) {
            if sheets.len() == MAX_SHEETS || remaining == 0 {
                result["truncated"] = json!(true);
                break;
            }
            let name = table.attributes().find(|a| a.name() == "name").map(|a| a.value());
            let rows = spreadsheet(table, &[], result, &mut remaining)?;
            sheets.push(json!({"name":name, "rows":rows}));
        }
    } else {
        let shared = if archive.index_for_name("xl/sharedStrings.xml").is_some() {
            xml(archive, "xl/sharedStrings.xml", &mut budget)?
        } else {
            "<sst/>".to_owned()
        };
        let strings = parse(&shared)?
        .descendants()
        .filter(|n| n.has_tag_name("si"))
        .map(|n| {
            let mut value = String::new();
            paragraph_text(n, &mut value, false);
            value
        })
        .collect::<Vec<_>>();
        let mut parts = Vec::new();
        if archive.index_for_name("xl/workbook.xml").is_some() && archive.index_for_name("xl/_rels/workbook.xml.rels").is_some() {
            let book = xml(archive, "xl/workbook.xml", &mut budget)?;
            let rels = xml(archive, "xl/_rels/workbook.xml.rels", &mut budget)?;
            let rels = parse(&rels)?;
            let targets = rels.descendants().filter_map(|rel| {
                let path = rel.attribute("Target")?;
                let path = path.strip_prefix("/xl/").unwrap_or(path);
                if !path.starts_with("worksheets/") || !path.ends_with(".xml") { return None; }
                Some((rel.attribute("Id")?, format!("xl/{path}")))
            }).collect::<std::collections::HashMap<_, _>>();
            for sheet in parse(&book)?.descendants().filter(|node| node.has_tag_name("sheet")) {
                let id = sheet.attributes().find(|a| a.name() == "id").map(|a| a.value());
                if let Some(path) = id.and_then(|id| targets.get(id)) {
                    parts.push((path.clone(), sheet.attribute("name").map(str::to_owned)));
                }
            }
        }
        if parts.is_empty() {
            parts.extend(archive.file_names().filter(|path| path.starts_with("xl/worksheets/sheet") && path.ends_with(".xml")).map(|p| (p.to_owned(), None)));
            parts.sort_by_cached_key(|(path, _)| (path.len(), path.clone()));
        }
        for (path, name) in parts {
            if sheets.len() == MAX_SHEETS || remaining == 0 {
                result["truncated"] = json!(true);
                break;
            }
            let text = xml(archive, &path, &mut budget)?;
            let rows = spreadsheet(parse(&text)?.root(), &strings, result, &mut remaining)?;
            sheets.push(json!({"name":name, "rows":rows}));
        }
    }
    ensure!(!sheets.is_empty(), "preview/no-document");
    result["kind"] = json!("table");
    result["rows"] = sheets[0]["rows"].clone();
    if sheets.len() > 1 { result["sheets"] = Value::Array(sheets); }
    Ok(())
}

fn spreadsheet(doc: Node<'_, '_>, strings: &[String], result: &mut Value, budget: &mut usize) -> Result<Vec<Vec<String>>> {
    let mut rows = Vec::new();
    let mut remaining = *budget;
    for row in doc
        .descendants()
        .filter(|n| n.has_tag_name("row") || n.has_tag_name("table-row"))
    {
        if rows.len() == ROWS || remaining == 0 {
            result["truncated"] = json!(true);
            break;
        }
        let mut cells = Vec::new();
        for cell in row
            .children()
            .filter(|n| n.has_tag_name("c") || n.has_tag_name("table-cell"))
        {
            if let Some(reference) = cell.attribute("r") {
                let column = reference
                    .bytes()
                    .take_while(u8::is_ascii_uppercase)
                    .take(3)
                    .fold(0usize, |c, b| c * 26 + usize::from(b - b'A' + 1));
                while cells.len() + 1 < column && cells.len() < COLUMNS {
                    cells.push(String::new());
                }
            }
            if cells.len() == COLUMNS {
                result["truncated"] = json!(true);
                break;
            }
            let mut value = String::new();
            if let Some(raw) = cell
                .children()
                .find(|n| n.has_tag_name("v"))
                .and_then(|n| n.text())
            {
                let text = if cell.attribute("t") == Some("s") {
                    strings
                        .get(raw.parse::<usize>()?)
                        .context("preview/bad-cell")?
                        .as_str()
                } else {
                    raw
                };
                value.push_str(&text[..text.floor_char_boundary(remaining)]);
                if text.len() > remaining {
                    result["truncated"] = json!(true);
                }
            } else {
                paragraph_text(cell, &mut value, cell.has_tag_name("table-cell"));
            }
            if value.len() > remaining {
                value.truncate(value.floor_char_boundary(remaining));
                result["truncated"] = json!(true);
            }
            remaining -= value.len();
            cells.push(value);
            if remaining == 0 {
                result["truncated"] = json!(true);
                break;
            }
        }
        rows.push(cells);
    }
    *budget = remaining;
    Ok(rows)
}
