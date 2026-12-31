use super::*;
use axum::{
    Json, Router,
    http::{HeaderMap, StatusCode},
    routing::{delete, get, post},
};
use std::sync::atomic::{AtomicUsize, Ordering};

fn service() -> (tempfile::TempDir, DshNshService) {
    let dir = tempfile::tempdir().unwrap();
    let service = DshNshService::new(dir.path().into(), "test".into(), 4820).unwrap();
    (dir, service)
}

async fn settle(service: &DshNshService) -> Value {
    tokio::time::timeout(Duration::from_secs(4), async {
        loop {
            let s = service
                .remote_account("remote/accountStatus", json!({}))
                .await
                .unwrap();
            if s["busy"].is_null() {
                return s;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap()
}

#[test]
fn origins_reject_credentials_paths_and_public_http() {
    for value in [
        "http://example.com",
        "https://key@example.com",
        "https://example.com/api",
        "http://localhost?query",
        "https://example.com/../",
        "file://localhost",
    ] {
        assert_eq!(origin(value), Err("INVALID_SERVER"));
    }
    assert_eq!(
        origin("  Example.com:443// ").unwrap(),
        "https://example.com"
    );
    assert_eq!(origin("http://[::1]:8888").unwrap(), "http://[::1]:8888");
    assert_eq!(origin("http://192.168.8.1/").unwrap(), "http://192.168.8.1");
}

fn pair(label: &str) -> Json<Value> {
    Json(
        json!({"accessToken":format!("fixture-access-{label}"),"refreshToken":format!("fixture-refresh-{label}"),
        "accessTokenExpiresAt":now_ms()+120_000,"refreshTokenExpiresAt":now_ms()+360_000}),
    )
}

#[tokio::test]
async fn login_two_factor_rotate_list_and_revoke_only_this_device() {
    let (_dir, svc) = service();
    let revokes = Arc::new(AtomicUsize::new(0));
    let seen = revokes.clone();
    let app = Router::new()
        .route("/api/v1/auth/login", post(|Json(body):Json<Value>| async move {
            assert_eq!(body,json!({"email":"demo@example.test","password":" test only "}));
            Json(json!({"challenge":"fixture-challenge"}))
        }))
        .route("/api/v1/auth/2fa/verify", post(|Json(body):Json<Value>| async move {
            assert_eq!(body,json!({"challenge":"fixture-challenge","code":"123456"}));
            Json(json!({"account":"demo", "token":"fixture-login-token"}))
        }))
        .route("/api/v1/devices/register", post(|headers:HeaderMap, Json(body):Json<Value>| async move {
            assert_eq!(headers["Authorization"], "Bearer fixture-login-token");
            assert_eq!(body["v"],1);
            let d = &body["device"];
            assert_eq!(d["role"], "client");
            assert_eq!(d["identityKey"].as_str().unwrap().len(), 43);
            assert_eq!(uuid::Uuid::parse_str(d["deviceId"].as_str().unwrap()).unwrap().get_version_num(),7);
            pair("old")
        }))
        .route("/api/v1/devices", get(|headers:HeaderMap| async move {
            if headers["Authorization"] == "Bearer fixture-access-old" { return (StatusCode::UNAUTHORIZED,Json(json!({}))); }
            assert_eq!(headers["Authorization"], "Bearer fixture-access-new");
            (StatusCode::OK,Json(json!({"items":[{"role":"client"},{"role":"host","deviceId":"host","name":"Mac","platform":"darwin","online":true,"membershipId":"one","token":"fixture-extra"}]})))
        }))
        .route("/api/v1/auth/refresh", post(|Json(body):Json<Value>| async move {
            assert_eq!(body["refreshToken"],"fixture-refresh-old");
            pair("new")
        }))
        .route("/api/v1/devices/self", delete(move |headers:HeaderMap| async move {
            assert_eq!(headers["Authorization"],"Bearer fixture-access-new");
            seen.fetch_add(1,Ordering::SeqCst);
            StatusCode::NO_CONTENT
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    svc.remote_account(
        "remote/accountLogin",
        json!({"serverUrl":url,"email":" demo@example.test ","password":" test only "}),
    )
    .await
    .unwrap();
    let snapshot = settle(&svc).await;
    assert_eq!(snapshot["needs2fa"], true);
    assert!(!snapshot.to_string().contains("fixture"));
    svc.remote_account("remote/accountVerify", json!({"code":"123456"}))
        .await
        .unwrap();
    let snapshot = settle(&svc).await;
    assert_eq!(snapshot["account"], "demo");
    assert_eq!(snapshot["hosts"].as_array().unwrap().len(), 1);
    assert_eq!(snapshot["hosts"][0]["name"], "Mac");
    assert!(!snapshot.to_string().contains("fixture"));
    assert!(
        svc.remote_account(
            "remote/accountSetServer",
            json!({"serverUrl":"https://other.test"})
        )
        .await
        .is_err()
    );
    // An automatic credential refresh can begin between a status poll and
    // the user's sign-out. The pending rotation must not swallow that tap.
    let refreshing = svc
        .remote_account("remote/accountRefresh", json!({}))
        .await
        .unwrap();
    assert_eq!(refreshing["busy"], "refresh");
    svc.remote_account("remote/accountLogout", json!({}))
        .await
        .unwrap();
    let snapshot = settle(&svc).await;
    assert_eq!(snapshot["signedIn"], false);
    assert_eq!(snapshot["hosts"], json!([]));
    assert_eq!(revokes.load(Ordering::SeqCst), 1);
    handle.abort();
}

#[tokio::test]
async fn resolve_authorized_gateway_or_legacy_origin() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let api = Api::new(url.clone()).unwrap();
    let app = Router::new().route("/api/v1/routing/hosts/{id}", get(|headers:HeaderMap, axum::extract::Path(id):axum::extract::Path<String>| async move {
        assert_eq!(headers["Authorization"], "Bearer fixture-device");
        let route = match id.as_str() {
            "old" => return (StatusCode::NOT_FOUND, Json(json!({"code":"METHOD_NOT_FOUND"}))),
            "missing" => return (StatusCode::NOT_FOUND, Json(json!({"code":"DEVICE_NOT_FOUND"}))),
            "legacy" => json!({"lane":"standard"}),
            "bad" => json!({"lane":"pro","apiBaseUrl":"https://relay.test", "deviceWsUrl":"wss://wrong.test/ws/v1/connect"}),
            "plain" => json!({"lane":"standard","apiBaseUrl":"http://localhost", "deviceWsUrl":"ws://localhost/ws/v1/connect"}),
            _ => json!({"lane":"pro","apiBaseUrl":"https://relay.test", "deviceWsUrl":"wss://relay.test/ws/v1/connect"}),
        };
        (StatusCode::OK, Json(route))
    }));
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    for id in ["old", "legacy"] {
        assert_eq!(api.gateway("fixture-device", id).await.unwrap(), url);
    }
    for id in ["bad", "plain", "missing"] {
        assert!(api.gateway("fixture-device", id).await.is_err());
    }
    assert_eq!(
        api.gateway("fixture-device", "current").await.unwrap(),
        "https://relay.test"
    );
    handle.abort();
}

#[tokio::test]
async fn host_discovery_uses_host_scope_and_outage_preserves_offline_rows() {
    let (_dir, svc) = service();
    let calls = Arc::new(AtomicUsize::new(0));
    let seen = calls.clone();
    let app = Router::new()
        .route("/api/v1/auth/login", post(|| async {
            Json(json!({"account":"demo", "token":"fixture-account-token"}))
        }))
        .route("/api/v1/devices/register", post(|Json(body):Json<Value>| async move {
            pair(body["device"]["role"].as_str().unwrap())
        }))
        .route("/api/v1/routing/host", get(move |headers:HeaderMap| {
            let seen = seen.clone();
            async move {
                assert_eq!(headers["Authorization"], "Bearer fixture-access-host");
                assert_eq!(headers["X-DSH-Shared-Gateway"], "1");
                assert_eq!(headers["Cache-Control"], "no-store");
                if seen.fetch_add(1, Ordering::SeqCst) == 0 {
                    return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({})));
                }
                (StatusCode::OK, Json(json!({"lane":"standard"})))
            }
        }))
        .route("/api/v1/devices", get(|headers:HeaderMap| async move {
            assert_eq!(headers["Authorization"], "Bearer fixture-access-client");
            Json(json!({"items":[{"role":"host","deviceId":"other","name":"Hairy","platform":"win32","membershipId":"fixture","online":true}]}))
        }))
        .route("/api/v1/devices/other", get(|| async {
            (StatusCode::CONFLICT, Json(json!({"error":{"code":"HOST_OFFLINE"}})))
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let worker = Worker {
        shared: svc.remote_account.0.clone(),
        generation: 0,
        server: url.clone(),
        root: svc.store.root().to_owned(),
        host_name: Some("Hairy".into()),
        gateway: Default::default(),
    };
    assert_eq!(
        worker.run(Operation::Login(json!({}))).await,
        Err("GATEWAY_FAILED")
    );
    let state = settle(&svc).await;
    assert_eq!(state["signedIn"], true);
    assert_eq!(state["hosts"][0]["online"], false);
    assert_eq!(state["hosts"][0]["deviceId"], "other");
    let api = Api::new(url.clone()).unwrap();
    assert_eq!(api.host_gateway("fixture-access-host").await.unwrap(), url);
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    handle.abort();
}

#[tokio::test]
async fn revoked_host_stops_publishing_without_losing_the_client_or_reenrolling() {
    let (_dir, svc) = service();
    let routes = Arc::new(AtomicUsize::new(0));
    let seen = routes.clone();
    let revokes = Arc::new(AtomicUsize::new(0));
    let deleted = revokes.clone();
    let app = Router::new()
        .route("/api/v1/auth/login", post(|| async {
            Json(json!({"account":"demo", "token":"fixture-account-token"}))
        }))
        .route("/api/v1/devices/register", post(|Json(body):Json<Value>| async move {
            pair(body["device"]["role"].as_str().unwrap())
        }))
        .route("/api/v1/routing/host", get(move || async move {
            seen.fetch_add(1, Ordering::SeqCst);
            (StatusCode::UNAUTHORIZED, Json(json!({"code":"TOKEN_EXPIRED"})))
        }))
        .route("/api/v1/auth/refresh", post(|Json(body): Json<Value>| async move {
            assert_eq!(body["refreshToken"], "fixture-refresh-host");
            (StatusCode::FORBIDDEN, Json(json!({"code":"DEVICE_REVOKED"})))
        }))
        .route("/api/v1/devices", get(|| async {
            Json(json!({"items":[{"role":"host","deviceId":"other","name":"Hairy","platform":"win32","membershipId":"other","online":false}]}))
        }))
        .route("/api/v1/devices/self", delete(move |headers:HeaderMap| async move {
            assert_eq!(headers["Authorization"], "Bearer fixture-access-client");
            deleted.fetch_add(1, Ordering::SeqCst);
            StatusCode::NO_CONTENT
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let worker = Worker {
        shared: svc.remote_account.0.clone(),
        generation: 0,
        server: url.clone(),
        root: svc.store.root().to_owned(),
        host_name: Some("Hairy".into()),
        gateway: Default::default(),
    };
    worker.shared.lock().unwrap().server = Some(url);
    worker.run(Operation::Login(json!({}))).await.unwrap();
    assert_eq!(settle(&svc).await["hostError"], "HOST_REVOKED");
    svc.remote_account("remote/accountRefresh", json!({}))
        .await
        .unwrap();
    let state = settle(&svc).await;
    assert_eq!(state["hostError"], "HOST_REVOKED");
    assert_eq!(state["signedIn"], true);
    assert_eq!(state["hosting"], false);
    assert_eq!(state["hosts"][0]["deviceId"], "other");
    assert_eq!(routes.load(Ordering::SeqCst), 1);
    svc.remote_account("remote/accountLogout", json!({}))
        .await
        .unwrap();
    let state = settle(&svc).await;
    assert!(state["error"].is_null() && state["hostError"].is_null());
    assert_eq!(revokes.load(Ordering::SeqCst), 1);
    handle.abort();
}

#[tokio::test]
async fn logout_before_maintenance_recognizes_a_revoked_host_and_revokes_the_client() {
    let (_dir, svc) = service();
    let deletes = Arc::new(AtomicUsize::new(0));
    let seen = deletes.clone();
    let app = Router::new()
        .route(
            "/api/v1/devices/register",
            post(|Json(body): Json<Value>| async move {
                pair(body["device"]["role"].as_str().unwrap())
            }),
        )
        .route(
            "/api/v1/devices/self",
            delete(move |headers: HeaderMap| async move {
                seen.fetch_add(1, Ordering::SeqCst);
                if headers["Authorization"] == "Bearer fixture-access-host" {
                    return (
                        StatusCode::UNAUTHORIZED,
                        Json(json!({"code":"AUTH_INVALID"})),
                    );
                }
                assert_eq!(headers["Authorization"], "Bearer fixture-access-client");
                (StatusCode::OK, Json(json!({"status":"revoked"})))
            }),
        )
        .route(
            "/api/v1/auth/refresh",
            post(|Json(body): Json<Value>| async move {
                assert_eq!(body["refreshToken"], "fixture-refresh-host");
                (
                    StatusCode::FORBIDDEN,
                    Json(json!({"code":"DEVICE_REVOKED"})),
                )
            }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let worker = Worker {
        shared: svc.remote_account.0.clone(),
        generation: 0,
        server: url.clone(),
        root: svc.store.root().to_owned(),
        host_name: Some("Hairy".into()),
        gateway: Default::default(),
    };
    let device = Device::register(
        &Api::new(url).unwrap(),
        &json!({"account":"demo", "token":"fixture-account-token"}),
        "password".into(),
        &worker,
    )
    .await
    .unwrap();
    worker.run(Operation::Logout(device)).await.unwrap();
    assert_eq!(deletes.load(Ordering::SeqCst), 2);
    handle.abort();
}

#[tokio::test]
async fn lost_delete_response_is_reconciled_once_against_the_raw_directory() {
    let (_dir, svc) = service();
    let deletions = Arc::new(AtomicUsize::new(0));
    let seen = deletions.clone();
    let current = deletions.clone();
    let app = Router::new()
        .route("/api/v1/auth/login", post(|| async {
            Json(json!({"account":"demo", "token":"fixture-account-token"}))
        }))
        .route("/api/v1/devices/register", post(|| async {pair("client")}))
        .route("/api/v1/devices", get(move |headers:HeaderMap| {
            let count = current.load(Ordering::SeqCst);
            async move {
                assert_eq!(headers["Authorization"], "Bearer fixture-access-client");
                let mut items = vec![json!({"role":"host","deviceId":"new","name":"Hairy","platform":"windows","membershipId":"a"})];
                if count == 0 {
                    items.push(json!({"role":"host","deviceId":"old","name":"Hairy","platform":"windows","membershipId":"b"}));
                }
                Json(json!({"items":items,"nextCursor":null}))
            }
        }))
        .route("/api/v1/devices/old", get(|| async {
            Json(json!({"role":"host","deviceId":"old","membershipId":"b"}))
        }))
        .route("/api/v1/account/devices/old", delete(move |headers:HeaderMap| {
            seen.fetch_add(1, Ordering::SeqCst);
            async move {
                assert_eq!(headers["Authorization"], "Bearer fixture-account-token");
                StatusCode::BAD_GATEWAY
            }
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    svc.remote_account(
        "remote/accountLogin",
        json!({"serverUrl":url,"email":"test@example.test","password":"test"}),
    )
    .await
    .unwrap();
    assert_eq!(settle(&svc).await["hosts"].as_array().unwrap().len(), 2);
    let action = "remote/accountRemoveHost";
    let target = json!({"deviceId":"old", "membershipId":"b"});
    let (first, duplicate) = tokio::join!(
        svc.remote_account(action, target.clone()),
        svc.remote_account(action, target)
    );
    for result in [first, duplicate] {
        let state = result.unwrap();
        assert!(state["error"].is_null());
        assert_eq!(state["hosts"].as_array().unwrap().len(), 1);
        assert_eq!(state["hosts"][0]["deviceId"], "new");
    }
    assert_eq!(deletions.load(Ordering::SeqCst), 1);
    handle.abort();
}

#[tokio::test]
async fn live_presence_and_account_delete_are_scoped_to_the_confirmed_host() {
    let (_dir, svc) = service();
    let deletions = Arc::new(AtomicUsize::new(0));
    let seen = deletions.clone();
    let app = Router::new()
        .route("/api/v1/auth/login", post(|| async {
            Json(json!({"account":"demo", "token":"fixture-account-token"}))
        }))
        .route("/api/v1/devices/register", post(|| async {pair("client")}))
        .route("/api/v1/devices", get(|| async {
            Json(json!({"items":[
                {"role":"host","deviceId":"new","name":"Hairy","platform":"windows","membershipId":"a","online":false},
                {"role":"host","deviceId":"old","name":"Hairy","platform":"win32","membershipId":"b","online":true}
            ]}))
        }))
        .route("/api/v1/devices/new", get(|| async {
            Json(json!({"role":"host","deviceId":"new","membershipId":"a","clientVersion":"1+dsh-nsh.1"}))
        }))
        .route("/api/v1/devices/new/presence", get(|| async {
            Json(json!({"deviceId":"new","online":true}))
        }))
        .route("/api/v1/devices/old", get(|headers:HeaderMap| async move {
            assert_eq!(headers["Authorization"], "Bearer fixture-access-client");
            Json(json!({"role":"host","deviceId":"old","membershipId":"b","online":false}))
        }))
        .route("/api/v1/account/devices/old", delete(move |headers:HeaderMap| async move {
            assert_eq!(headers["Authorization"], "Bearer fixture-account-token");
            match seen.fetch_add(1, Ordering::SeqCst) {
                0 => (StatusCode::UNAUTHORIZED, Json(json!({"code":"ACCOUNT_AUTH_REQUIRED"}))),
                1 => (StatusCode::SERVICE_UNAVAILABLE, Json(json!({}))),
                _ => (StatusCode::OK, Json(json!({"status":"revoked"}))),
            }
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    svc.remote_account(
        "remote/accountLogin",
        json!({"serverUrl":url,"email":"test@example.test","password":"test"}),
    )
    .await
    .unwrap();
    let state = settle(&svc).await;
    assert_eq!(state["hosts"][0]["online"], true);
    assert_eq!(state["hosts"][0]["clientVersion"], "1+dsh-nsh.1");
    assert_eq!(state["hosts"][1]["online"], false);
    assert!(!state.to_string().contains("fixture"));
    let remove = "remote/accountRemoveHost";
    for invalid in [
        json!({"deviceId":"old","membershipId":"a"}),
        json!({"deviceId":state["deviceId"],"membershipId":"b"}),
        json!({"deviceId":"../self","membershipId":"b"}),
    ] {
        assert_eq!(
            svc.remote_account(remove, invalid).await.unwrap()["error"],
            "REMOVE_FAILED"
        );
    }
    assert_eq!(deletions.load(Ordering::SeqCst), 0);
    let target = json!({"deviceId":"old","membershipId":"b"});
    for reason in ["REMOVE_LOGIN_REQUIRED", "REMOVE_FAILED"] {
        let state = svc.remote_account(remove, target.clone()).await.unwrap();
        assert_eq!(state["error"], reason);
        assert_eq!(state["signedIn"], true);
        assert_eq!(state["hosts"].as_array().unwrap().len(), 2);
    }
    svc.remote_account("remote/accountRefresh", json!({}))
        .await
        .unwrap();
    let state = svc.remote_account(remove, target).await.unwrap();
    assert!(state["error"].is_null());
    assert_eq!(state["hosts"].as_array().unwrap().len(), 1);
    assert_eq!(state["hosts"][0]["deviceId"], "new");
    assert_eq!(deletions.load(Ordering::SeqCst), 3);
    handle.abort();
}

#[tokio::test]
async fn reject_off_origin_browser_login_and_hide_untrusted_server_errors() {
    let (_dir, svc) = service();
    let app = Router::new()
        .route("/api/v1/auth/oauth/providers", get(|| async {
            Json(json!({"items":[{"id":"github","displayName":"GitHub","startUrl":"/api/v1/auth/oauth/start","qrStartUrl":"/api/v1/auth/oauth/qr/start"}]}))
        }))
        .route("/api/v1/auth/oauth/qr/start", post(|| async {
            Json(json!({"scanUrl":"https://other.test/scan","qrId":"fixture-oauth-request-id","expiresIn":90}))
        }))
        .route("/api/v1/auth/login", post(|| async {
            (StatusCode::TOO_MANY_REQUESTS, Json(json!({"error":{"message":"not-for-display","code":"DEVICE_REVOKED"}})))
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    svc.remote_account("remote/accountSetServer", json!({"serverUrl":url}))
        .await
        .unwrap();
    assert_eq!(settle(&svc).await["providers"][0]["id"], "github");
    svc.remote_account(
        "remote/accountOAuth",
        json!({"serverUrl":url,"providerId":"github"}),
    )
    .await
    .unwrap();
    let failed = settle(&svc).await;
    assert_eq!(failed["error"], "INVALID_MESSAGE");
    assert!(!failed.to_string().contains("other.test"));
    assert!(
        svc.remote_account("remote/accountOpen", json!({}))
            .await
            .is_err()
    );
    svc.remote_account(
        "remote/accountLogin",
        json!({"serverUrl":url,"email":"demo@example.test","password":"test only"}),
    )
    .await
    .unwrap();
    let limited = settle(&svc).await;
    assert_eq!(limited["error"], "RATE_LIMITED");
    assert!(!limited.to_string().contains("not-for-display"));
    handle.abort();
}
