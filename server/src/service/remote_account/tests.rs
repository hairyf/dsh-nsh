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
