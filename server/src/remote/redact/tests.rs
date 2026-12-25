use super::{scrub, text};
use crate::{remote::build_share_replay, types::TranscriptState};
use serde_json::json;
use sha2::{Digest, Sha256};

#[test]
fn replay_hash_and_title_use_only_the_sanitized_copy() {
    let mut source = TranscriptState {
        title: "password=hunter22".into(),
        cwd: Some("/home/alice/project".into()),
        turn_error: Some("Authorization: Bearer opaque".into()),
        ..Default::default()
    };
    source.items.push(serde_json::from_value(json!({
        "id":"msg-1", "role":"assistant", "seq":1, "turn":1, "streaming":false,
        "text":"<dsh-note>private</dsh-note>\n![chart](https://invalid/image)",
        "reasoning":"/Users/alice", "reasoningTranslated":"password=hunter22",
        "attachments":[{"id":"a","name":"a","mediaType":"image/png","path":"/private","sizeBytes":3}],
        "dshUiBlocks":["private"], "dshAppBlocks":["private"],
        "timestamp":0, "inputTokens":0, "outputTokens":0, "cacheReadTokens":0,
        "durationMs":0, "versionIndex":0, "versionCount":1,
        "tools":[{"callId":"a", "name":"bash", "status":"ok", "summary":"/home/alice",
            "argsPreview":"{\"token\":\"hunter22\"}", "outputPreview":"Authorization: Basic opaque",
            "diff":[], "cardKind":"tool", "metadata":{"nested":[{"token":"private"}]},
            "resultMeta":{"Proxy-Authorization":"Basic opaque"}}]
    })).unwrap());
    let original = serde_json::to_value(&source).unwrap();
    let package = build_share_replay(&source, 3).unwrap();
    assert_eq!(original, serde_json::to_value(&source).unwrap());
    assert_eq!(package.title, "password=••••••");
    assert_eq!(package.transcript.items[0].text, "〔chart〕");
    assert_eq!(package.transcript.cwd.as_deref(), Some("~/project"));
    let exported = serde_json::to_string(&package).unwrap();
    for hidden in ["hunter22", "private", "opaque", "alice", "https://invalid"] {
        assert!(!exported.contains(hidden), "leaked {hidden}");
    }
    let bytes = serde_json::to_vec(&package.transcript).unwrap();
    let digest = format!("{:x}", Sha256::digest(bytes));
    assert_eq!(package.checksum_sha256, digest);
    assert_eq!(package.id, format!("share-{}", &digest[..12]));
    source.title = "password=changed".into();
    assert_eq!(build_share_replay(&source, 3).unwrap().id, package.id);
}

#[test]
fn credentials_paths_and_placeholders() {
    for (input, expected) in [
        ("proxy-authorization: bAsIc YTpiY2Q=", "proxy-authorization: bAsIc ••••••"),
        (r#""Authorization": "Bearer abc.DEF_123-~+/=""#, r#""Authorization": "Bearer ••••••""#),
        ("export OPENAI_API_KEY=abcdef123456789", "export OPENAI_API_KEY=abcd••••••"),
        ("TOKEN=$GITHUB_TOKEN maxTokens: 4096", "TOKEN=$GITHUB_TOKEN maxTokens: 4096"),
        ("https://user:密码@host", "https://user:••@host"),
        (r"/home/alice/src /Users/bob C:\Users\Carol\x", r"~/src ~ ~\x"),
        ("/data/user/0/com.app/a /data/data/pkg /root", "…/a … /root"),
    ] {
        assert_eq!(text(input), expected);
    }
    for secret in ["sk-0123456789abcdef0123456789", "ghp_012345678901234567890123456789012345",
        "eyJabcdefgh.eyJabcdefgh.abcdefgh", "AKIA1234567890123456"] {
        assert_eq!(text(secret), format!("{}{}", &secret[..8], "•".repeat(secret.len() - 8)));
    }
    let pem = "-----BEGIN RSA PRIVATE KEY-----\nprivate\n-----END RSA PRIVATE KEY-----";
    assert_eq!(text(pem), pem.replace("private", "•••••••"));
}

#[test]
fn images_respect_matching_fences_and_nested_parentheses() {
    let code = "````md\n```\n![keep](diagram.png)\n```\n````";
    assert_eq!(text(&format!("{code}\n![ a ](a(b).png \"title\") and ![](z)")),
        format!("{code}\n〔a〕 and "));
}

#[test]
fn bounded_metadata_preserves_unicode_and_both_ends() {
    let mut data = json!({"list":vec![1; 201], "text":"😀".repeat(2001)});
    scrub(&mut data, true);
    assert_eq!(data["list"].as_array().unwrap().len(), 200);
    assert_eq!(data["text"], format!("{}\n…\n{}", "😀".repeat(1200), "😀".repeat(800)));
}
