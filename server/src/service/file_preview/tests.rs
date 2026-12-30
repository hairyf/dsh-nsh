use super::*;
use crate::service::host_tests::{attach, create_route, service, with_snapshot};
use crate::types::ServerEvent;
use std::io::Write;
use tokio::time::{Duration, timeout};
use zip::{ZipWriter, write::SimpleFileOptions};

fn archive(parts: &[(&str, &str)]) -> Vec<u8> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, text) in parts {
        zip.start_file(*name, SimpleFileOptions::default()).unwrap();
        zip.write_all(text.as_bytes()).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn docx() -> Vec<u8> {
    archive(&[(
        "word/document.xml",
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
    <w:p><w:r><w:t>中文</w:t></w:r><w:r><w:t> &amp; English</w:t><w:br/><w:t>下一行</w:t></w:r></w:p>
    <w:p><w:r><w:t>第二段</w:t></w:r></w:p></w:body></w:document>"#,
    )])
}

#[tokio::test]
async fn file_preview_uses_live_session_and_checks_local_object_integrity() {
    let (dir, svc) = service();
    let bytes = docx();
    let hash = format!("{:x}", Sha256::digest(&bytes));
    let id = format!("sha256:{hash}");
    let name = "中文 测试.docx";
    let root = dir
        .path()
        .join("attachments/v1/files")
        .join(&hash[..2])
        .join(&hash);
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join(name), &bytes).unwrap();
    let attachment = json!({"attachmentId":id,"name":name,"bytes":bytes.len()});
    let records = json!([{"event":{"seq":1,"type":"user/message","data":{"source":{"kind":"user"},
        "content":[{"type":"file","attachment":attachment}]}}}]);
    let handle = attach(
        &svc,
        with_snapshot(
            create_route(),
            json!({"type":"snapshot","cursor":1,"records":records}),
        ),
    )
    .await;
    let mut events = svc.subscribe();
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    let get = |id: &str| {
        svc.dispatch(
            "files/preview",
            json!({"sessionId":"real", "attachmentId":id, "name":"lie.txt"}),
        )
    };
    assert!(get(&id).await.is_err());
    let _ = svc.load_session("real").await;
    timeout(Duration::from_secs(5), async {
        loop {
            if let ServerEvent::TranscriptUpdated { transcript } = events.recv().await.unwrap()
                && transcript.cursor == 1
            {
                break;
            }
        }
    })
    .await
    .unwrap();
    let preview = get(&id).await.unwrap();
    assert_eq!(preview["name"], name);
    assert_eq!(preview["content"], "中文 & English\n下一行\n\n第二段");
    assert_eq!(preview["kind"], "document");
    let original = svc.dispatch("files/download", json!({"sessionId":"real", "attachmentId":id})).await.unwrap();
    assert_eq!(original["data"], STANDARD.encode(&bytes));
    assert!(get("unknown").await.is_err());
    std::fs::write(root.join(name), vec![0; bytes.len()]).unwrap();
    assert_eq!(
        get(&id).await.unwrap_err().to_string(),
        "attachment/mismatch"
    );
    svc.reset_session_watches();
    assert!(get(&id).await.is_err());
    handle.abort();
}

#[tokio::test]
async fn drafts_and_workspace_files_share_bounded_preview() {
    let (dir, svc) = service();
    let name = "中文.docx";
    let file = dir.path().join(name);
    let bytes = docx();
    std::fs::write(&file, &bytes).unwrap();
    let preview = svc
        .dispatch(
            "files/preview",
            json!({"name":name,"data":STANDARD.encode(&bytes)}),
        )
        .await
        .unwrap();
    for path in [file.to_str().unwrap(), name] {
        let workspace = svc
            .dispatch("files/preview", json!({"cwd":dir.path(),"path":path}))
            .await
            .unwrap();
        assert_eq!(workspace, preview);
    }
    for params in [
        json!({"cwd":dir.path(),"path":"../outside"}),
        json!({"name":"../fake", "data":"YWJj"}),
        json!({"sessionId":"forged","attachmentId":"forged","path":file}),
        json!({"name":"empty.docx","data":"YWJj"}),
    ] {
        assert!(svc.dispatch("files/preview", params).await.is_err());
    }
    std::fs::File::create(&file)
        .unwrap()
        .set_len(LIMIT as u64 + 1)
        .unwrap();
    assert!(
        svc.dispatch("files/preview", json!({"cwd":dir.path(),"path":file}))
            .await
            .is_err()
    );
    let text = "中".repeat(LIMIT / 3 + 1);
    std::fs::write(dir.path().join("日志.log"), &text).unwrap();
    let preview = svc
        .dispatch("files/preview", json!({"cwd":dir.path(),"path":"日志.log"}))
        .await
        .unwrap();
    assert_eq!(preview["size"], text.len());
    assert_eq!(preview["truncated"], true);
    assert_eq!(preview["content"], &text[..TEXT_LIMIT - 1]);
    assert!(svc.dispatch("files/download", json!({"cwd":dir.path(),"path":"日志.log"})).await.is_err());
    assert!(svc.dispatch("files/openAttachment", json!({"name":"a.exe", "data":"TVo="})).await.is_err());
}

#[test]
fn word_preserves_headings_and_table_cells() {
    let bytes = archive(&[(
        "word/document.xml",
        r#"<w:document xmlns:w="urn:word"><w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading 2"/></w:pPr><w:r><w:t>简历</w:t></w:r></w:p><w:p/>
        <w:tbl><w:tr><w:tc><w:p><w:t>姓名</w:t></w:p></w:tc><w:tc><w:p><w:t>技能</w:t></w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p><w:t>李林</w:t></w:p></w:tc><w:tc><w:p><w:t>A|B</w:t></w:p><w:p><w:t>中文</w:t></w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p/></w:tc><w:tc><w:p><w:t>备注</w:t></w:p></w:tc></w:tr></w:tbl>
        <w:p><w:t>结尾</w:t></w:p></w:body></w:document>"#,
    )]);
    assert_eq!(
        render("简历.docx", &bytes).unwrap()["content"],
        "## 简历\n\n| 姓名 | 技能 |\n| --- | --- |\n| 李林 | A\\|B 中文 |\n|  | 备注 |\n\n结尾"
    );
}

#[test]
fn workbook_uses_relationship_order_and_preserves_sheet_names() {
    let xlsx = archive(&[
        ("xl/workbook.xml", r#"<workbook xmlns:r="rels"><sheet name="预算" r:id="b"/><sheet name="明细" r:id="a"/></workbook>"#),
        ("xl/_rels/workbook.xml.rels", r#"<Relationships><Relationship Id="a" Target="worksheets/sheet1.xml"/><Relationship Id="b" Target="/xl/worksheets/sheet2.xml"/></Relationships>"#),
        ("xl/worksheets/sheet1.xml", "<worksheet><row><c><v>1</v></c></row></worksheet>"),
        ("xl/worksheets/sheet2.xml", "<worksheet><row><c><v>2</v></c></row></worksheet>"),
    ]);
    let preview = render("book.xlsx", &xlsx).unwrap();
    assert_eq!(preview["rows"], json!([["2"]]));
    assert_eq!(preview["sheets"][0]["name"], "预算");
    assert_eq!(preview["sheets"][1]["rows"], json!([["1"]]));
    let ods = archive(&[("content.xml", r#"<document><table name="A"><table-row><table-cell>1</table-cell></table-row></table><table name="B"><table-row><table-cell>2</table-cell></table-row></table></document>"#)]);
    let preview = render("book.ods", &ods).unwrap();
    assert_eq!(preview["sheets"][1]["name"], "B");
    assert_eq!(preview["sheets"][1]["rows"], json!([["2"]]));
}

#[test]
fn previews_preserve_tables_media_and_unicode_boundaries() {
    let xlsx = archive(&[
        ("xl/sharedStrings.xml", "<sst><si><t>中文</t></si></sst>"),
        (
            "xl/worksheets/sheet1.xml",
            r#"<worksheet><row><c t="s"><v>0</v></c><c r="C1"><v>13</v></c></row></worksheet>"#,
        ),
    ]);
    assert_eq!(
        render("表格.xlsx", &xlsx).unwrap()["rows"],
        json!([["中文", "", "13"]])
    );
    assert_eq!(
        render("数据.csv", "\"a,b\",中文\n".as_bytes()).unwrap()["rows"],
        json!([["a,b", "中文"]])
    );
    assert_eq!(
        render("数据.zip", &xlsx).unwrap()["archiveEntries"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let pptx = archive(&[
        ("ppt/slides/slide10.xml", "<p><t>十</t></p>"),
        ("ppt/slides/slide2.xml", "<p><t>二</t></p>"),
    ]);
    assert_eq!(
        render("演示.pptx", &pptx).unwrap()["content"],
        "## 1\n\n二\n\n## 2\n\n十"
    );
    let long = render("文本.md", "字".repeat(TEXT_LIMIT / 3 + 1).as_bytes()).unwrap();
    assert_eq!(long["kind"], "markdown");
    assert_eq!(long["truncated"], true);
    assert_eq!(long["content"].as_str().unwrap().len(), TEXT_LIMIT - 1);
    assert_eq!(render("a.pdf", b"%PDF-1.5").unwrap()["kind"], "pdf");
    assert_eq!(
        render("a.png", b"\x89PNG\r\n\x1a\n").unwrap()["kind"],
        "image"
    );
    assert_eq!(render("a.bin", b"\0\xff").unwrap()["kind"], "binary");
}
