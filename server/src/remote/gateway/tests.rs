use super::*;

fn link() -> String {
    format!(
        "dnsh://pair?v=1&k={}&s={}&n=Desk%20PC&a=192.168.1.5:9000&r=https%3A%2F%2Frelay.example%2Fhub",
        URL_SAFE_NO_PAD.encode([5; 32]),
        URL_SAFE_NO_PAD.encode([7; 16])
    )
}

#[test]
fn matches_agent_host_commands_and_clear_semantics() {
    assert_eq!(command("remote/gatewayStatus", &json!({})).unwrap(), None);
    let request = |action: &str, params| command(action, &params).unwrap().unwrap();
    assert_eq!(
        request(
            "remote/gatewayPair",
            json!({"action":"join","token":"never"})
        ),
        json!({"action":"pair"})
    );
    assert_eq!(
        request("remote/gatewayCancel", json!({})),
        json!({"action":"cancel"})
    );
    assert_eq!(
        request("remote/gatewayRename", json!({"name":" Work "})),
        json!({"action":"rename","name":"Work"})
    );
    assert_eq!(
        request(
            "remote/gatewayJoin",
            json!({"link":link(),"relayToken":"test"})
        ),
        json!({"action":"join","link":link(),"relayToken":"test"})
    );
    assert_eq!(
        request("remote/gatewayRelay", json!({"enabled":true})),
        json!({"action":"relay","enabled":true})
    );
    assert_eq!(
        request("remote/gatewayRelay", json!({"url":null,"token":null})),
        json!({"action":"relay","url":null,"token":null})
    );
    assert!(command("remote/gatewayOther", &json!({})).is_err());
    assert!(command("remote/gatewayForget", &json!({"id":" "})).is_err());
    assert!(command("remote/gatewayRelay", &json!({"enabled":"true"})).is_err());
}

#[test]
fn rejects_invalid_or_credential_bearing_links_before_join() {
    let full = link();
    let only_lan = full.split_once("&r=").unwrap().0;
    assert!(valid_link(only_lan));
    assert!(valid_link(&full.replace("192.168.1.5:9000", "")));
    assert!(valid_link(
        &only_lan.replace("192.168.1.5:9000", "[::1]:9000")
    ));
    for malformed in [
        full.replace("v=1", "v=2"),
        full.replace("k=", "k=bad&k="),
        full.replace("s=", "s=%21"),
        format!("{full}&token=not-permitted"),
        full.replace("relay.example", "user@relay.example"),
        only_lan.replace(":9000", ":0"),
        only_lan.replace(":9000", ":99999"),
        "dshnsh://pair?endpoint=http://localhost&token=test".to_owned(),
    ] {
        assert!(command("remote/gatewayJoin", &json!({"link":malformed})).is_err());
    }
    for url in [
        "http://public.example",
        "https://user:pass@relay.example",
        "https://@relay.example",
        "https://relay.example?token=test",
    ] {
        assert!(command("remote/gatewayRelay", &json!({"url":url})).is_err());
    }
    for url in [
        "https://relay.example/path",
        "wss://relay.example",
        "ws://[::1]",
        "http://192.168.6.1",
    ] {
        assert!(command("remote/gatewayRelay", &json!({"url":url})).is_ok());
    }
}

#[test]
fn projects_only_public_state_and_qr_modules_for_the_unmodified_link() {
    let expires = now_ms() + 60_000;
    let mut reply = json!({"v":1,"id":"host","name":"Local PC","listening":true,"port":9000,
        "addresses":["192.168.1.5:9000"],"firewall":"allowed","token":"not-for-ui",
        "pairing":{"link":link(),"expires":expires,"secret":"not-for-ui"},
        "relay":{"enabled":true,"url":"https://relay.example/hub","status":"error","hasToken":true,"token":"not-for-ui","error":"not-for-ui"},
        "devices":[{"id":"desktop","name":"PC","kind":"computer","online":true,"path":"p2p","lastSeen":1000,"relayToken":"not-for-ui"},
                   {"id":"phone","name":"Phone","kind":"mobile","path":"invalid","online":false}]});
    let view = state(reply.clone()).unwrap();
    assert!(!view.to_string().contains("not-for-ui"));
    assert_eq!(view["devices"][0]["computer"], true);
    assert_eq!(view["devices"][0]["path"], "p2p");
    assert_eq!(view["devices"][1]["computer"], false);
    assert!(view["devices"][1]["path"].is_null());
    assert_eq!(view["relay"]["hasToken"], true);
    assert_eq!(view["relay"]["error"], "relay-error");
    assert_eq!(view["pairing"]["expires"], expires);
    assert_eq!(view["pairing"]["link"], link());
    let qr = QrCode::new(link().as_bytes()).unwrap();
    let rows = view["pairing"]["qrRows"].as_array().unwrap();
    assert_eq!(rows.len(), qr.width());
    for (y, row) in rows.iter().enumerate() {
        let row = row.as_str().unwrap();
        assert_eq!(row.len(), qr.width());
        for (x, cell) in row.bytes().enumerate() {
            assert_eq!(
                cell,
                if qr[(x, y)] == Color::Dark {
                    b'1'
                } else {
                    b'0'
                }
            );
        }
    }
    reply["pairing"]["expires"] = json!(1000);
    assert!(state(reply.clone()).unwrap()["pairing"].is_null());
    reply["pairing"] = json!({"link":"not-a-link", "expires":expires});
    assert!(state(reply).is_err());
    assert!(state(json!({"ok":true})).is_err());
}

#[test]
fn validates_iroh_and_custom_tunnel_links() {
    let endpoint_id = "0123456789abcdef".repeat(4);
    let iroh = format!("iroh://{endpoint_id}");
    assert_eq!(
        tunnel_url(&format!("iroh://{}", endpoint_id.to_uppercase())).unwrap(),
        iroh
    );
    assert!(custom_tunnel_url(&iroh).is_err());
    assert!(iroh_hints("10.2.3.4:3123,aps1-1.relay.n0.iroh.link.").is_ok());
    for bad in [
        "",
        "127.0.0.1:80",
        "192.168.1.1:0",
        "evil.relay.n0.iroh.link.",
        "1.2.3.4:53",
    ] {
        assert!(iroh_hints(bad).is_err());
    }
    assert_eq!(
        custom_tunnel_url("https://desk.example.com").unwrap(),
        "wss://desk.example.com/"
    );
    assert_eq!(
        custom_tunnel_url("tcp://desk.example.com:9443").unwrap(),
        "tcp://desk.example.com:9443"
    );
    for bad in [
        "iroh://short",
        &format!("iroh://{endpoint_id}:1234"),
        &format!("iroh://{endpoint_id}/path"),
        &format!("iroh://{}g", &endpoint_id[..63]),
        &format!("iroh://{endpoint_id}?relay=https://example.com"),
    ] {
        assert!(tunnel_url(bad).is_err(), "expected invalid: {bad}");
    }

    let base = json!({"link": link(), "expires": now_ms() + 60_000});
    let paired = tunnel_pairing(&base, &iroh).unwrap();
    let paired_link = paired["link"].as_str().unwrap();
    assert!(valid_link(paired_link));
    assert!(
        paired["qrRows"]
            .as_array()
            .is_some_and(|rows| !rows.is_empty())
    );
    // Desktop-to-desktop join rejects iroh links (mobile-only).
    assert!(
        command("remote/gatewayJoin", &json!({"link": paired_link}))
            .unwrap_err()
            .to_string()
            .starts_with("gateway/iroh-mobile-only:")
    );
    // Mixed LAN + iroh link is invalid.
    assert!(!valid_link(&format!("{paired_link}&a=192.168.1.5:9000")));
}
