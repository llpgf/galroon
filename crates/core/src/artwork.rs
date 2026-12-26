use crate::{
    artwork_cache::{Cache, Image, MAX_IMAGE_BYTES},
    ApiError, App,
};
use axum::{
    extract::{Query, State},
    http::{header, HeaderMap},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
static DOWNLOAD: std::sync::OnceLock<crate::artwork_queue::Queue> = std::sync::OnceLock::new();
#[derive(Deserialize)]
pub struct Request {
    url: String,
}
pub(crate) fn allowed(value: &str) -> bool {
    // Only immutable raster paths on trusted provider hosts, or permanent local uploaded covers. Never follow redirects.
    crate::re!(r"^https://lain\.bgm\.tv/(?:pic/cover/(?:l|c|m|s|g)/[0-9a-f/]+(?:_[A-Za-z0-9]+)?|img/no_icon_subject)\.(?:jpg|png|webp)$").is_match(value)
  || crate::re!(r"^https://lain\.bgm\.tv/r/400/pic/crt/l/[0-9a-f]{2}/[0-9a-f]{2}/[0-9]+(?:_[A-Za-z0-9]+)+\.(?:jpg|png|webp)$").is_match(value)
  || crate::re!(r"^https://t\.vndb\.org/(cv|ch|sf)(\.t)?/[0-9]{2}/[0-9]+\.(jpg|png|webp)$").is_match(value)
  || crate::re!(r"^https://img\.dlsite\.jp/modpub/images2/work/(?:doujin|professional)/[A-Z]{2}\d+/[A-Z]{2}\d+_img_main\.(?:jpg|png|webp)$").is_match(value)
  || crate::re!(r"^https://shared\.akamai\.steamstatic\.com/store_item_assets/steam/apps/[0-9]{1,10}/(?:[0-9a-f]{40}/)?(?:header|library_600x900(?:_2x)?)\.jpg$").is_match(value)
  || crate::re!(r"^local://artwork/[0-9a-f]{64}\.(?:jpg|png|webp)$").is_match(value)
}
pub(crate) fn referenced(value: &serde_json::Value, url: &str) -> bool {
    fn walk(value: &serde_json::Value, url: &str, depth: usize) -> bool {
        if depth > 32 {
            return false;
        }
        match value {
            serde_json::Value::Object(object) => {
                object.get("image").and_then(|image| image.get("url")).and_then(|v| v.as_str()) == Some(url)
                    || object.values().any(|v| walk(v, url, depth + 1))
            }
            serde_json::Value::Array(values) => values.iter().any(|v| walk(v, url, depth + 1)),
            _ => false,
        }
    }
    walk(value, url, 0)
}
async fn known(a: &App, url: &str) -> Result<bool, ApiError> {
    let db = a.db.clone();
    let target = url.to_owned();
    let stored = tokio::task::spawn_blocking(move || -> Result<bool, String> {
        let c = db.read();
        if c.query_row(
            "SELECT EXISTS(SELECT 1 FROM works WHERE cover=?1 AND merged_into IS NULL)",
            [&target],
            |r| r.get::<_, bool>(0),
        )
        .map_err(|e| e.to_string())?
        {
            return Ok(true);
        }
        let referred = c
            .query_row("SELECT EXISTS(SELECT 1 FROM artwork_references WHERE url=?1)", [&target], |r| {
                r.get::<_, bool>(0)
            })
            .map_err(|e| e.to_string())?;
        Ok(referred || crate::bangumi::favourites::pictured(&c, &target).map_err(|e| e.to_string())?)
    })
    .await
    .map_err(|e| ApiError(e.to_string()))?
    .map_err(ApiError)?;
    Ok(stored
        || a.finder.shows(url)
        || crate::artwork_library::contains(&a.state_dir, url)?
        || crate::release_calendar::references(&a.state_dir, url).map_err(ApiError)?
        || crate::matching::known_artwork(url).await)
}
async fn cached(base: std::path::PathBuf, url: String) -> Result<Option<Image>, ApiError> {
    tokio::task::spawn_blocking(move || match crate::artwork_library::image(&base, &url)? {
        Some(image) => Ok(Some(image)),
        None => Cache::open(&base)?.get(&url),
    })
    .await
    .map_err(|e| ApiError(e.to_string()))?
    .map_err(ApiError)
}
fn response(image: Image) -> Response {
    (
        [
            (header::CONTENT_TYPE, image.mime),
            (header::CACHE_CONTROL, "private, no-store".into()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        ],
        image.bytes,
    )
        .into_response()
}
pub async fn stats(
    State(a): State<App>,
    h: HeaderMap,
) -> Result<axum::Json<crate::artwork_cache::Stats>, ApiError> {
    manage(a, h, false).await
}
pub async fn clear(
    State(a): State<App>,
    h: HeaderMap,
) -> Result<axum::Json<crate::artwork_cache::Stats>, ApiError> {
    manage(a, h, true).await
}
async fn manage(
    a: App,
    h: HeaderMap,
    clear: bool,
) -> Result<axum::Json<crate::artwork_cache::Stats>, ApiError> {
    if crate::access::authenticate(&a, &h)?.role != "owner" {
        return Err(ApiError(crate::say::OWNER_ONLY.into()));
    }
    let result = tokio::task::spawn_blocking(move || {
        let mut cache = Cache::open(&a.state_dir)?;
        if clear {
            cache.clear()
        } else {
            cache.stats()
        }
    })
    .await
    .map_err(|e| ApiError(e.to_string()))?
    .map_err(ApiError)?;
    Ok(axum::Json(result))
}
async fn download(url: &str) -> Result<Vec<u8>, ApiError> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| ApiError(e.to_string()))?;
    let mut remote =
        client.get(url).send().await.map_err(|_| ApiError(crate::say::ARTWORK_UNAVAILABLE.into()))?;
    if !remote.status().is_success() {
        return Err(ApiError(crate::say::ARTWORK_FAILED.into()));
    }
    if remote.content_length().is_some_and(|n| n > MAX_IMAGE_BYTES as u64) {
        return Err(ApiError(crate::say::ARTWORK_TOO_LARGE.into()));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) =
        remote.chunk().await.map_err(|_| ApiError(crate::say::ARTWORK_INTERRUPTED.into()))?
    {
        if chunk.len() > MAX_IMAGE_BYTES - bytes.len() {
            return Err(ApiError(crate::say::ARTWORK_TOO_LARGE.into()));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}
pub async fn read(
    State(a): State<App>,
    h: HeaderMap,
    Query(q): Query<Request>,
) -> Result<Response, ApiError> {
    crate::access::authenticate(&a, &h)?;
    if !allowed(&q.url) {
        return Err(ApiError("Unsupported artwork URL".into()));
    }
    if !known(&a, &q.url).await? {
        return Err(ApiError("Artwork is not referenced by this Core".into()));
    }
    Ok(response(fetch(&a, &q.url).await?))
}
pub(crate) async fn fetch(a: &App, url: &str) -> Result<Image, ApiError> {
    if !allowed(url) {
        return Err(ApiError("Unsupported artwork URL".into()));
    }
    let q = Request { url: url.to_owned() };
    if let Some(image) = cached(a.state_dir.clone(), q.url.clone()).await? {
        return Ok(image);
    }
    if q.url.starts_with("local://artwork/") {
        return Err(ApiError("Saved custom artwork not found".into()));
    }
    let key = format!("{}:{}", a.state_dir.display(), Cache::key(&q.url));
    let _permit = DOWNLOAD
        .get_or_init(|| crate::artwork_queue::Queue::new(4, 64))
        .enter(key)
        .await
        .map_err(ApiError)?;
    if let Some(image) = cached(a.state_dir.clone(), q.url.clone()).await? {
        return Ok(image);
    }
    let started = std::time::Instant::now();
    crate::diagnostics::record("info", "artwork.download.started", "Artwork download started", None);
    let downloaded = download(&q.url).await;
    crate::diagnostics::record(
        if downloaded.is_ok() { "info" } else { "error" },
        if downloaded.is_ok() { "artwork.download.completed" } else { "artwork.download.failed" },
        &format!("Artwork download ended after {} ms", started.elapsed().as_millis()),
        None,
    );
    let bytes = downloaded?;
    let base = a.state_dir.clone();
    let url = q.url;
    let image = tokio::task::spawn_blocking(move || {
        let mut cache = Cache::open(&base)?;
        cache.put(&url, &bytes)?;
        cache.get(&url)?.ok_or_else(|| "Artwork cache write unavailable".to_string())
    })
    .await
    .map_err(|e| ApiError(e.to_string()))?
    .map_err(ApiError)?;
    Ok(image)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UploadCover {
    pub data_base64: String,
}
fn decode_base64_bounded(input: &str, limit: usize) -> Result<Vec<u8>, String> {
    let trimmed = input.trim();
    let raw = if let Some((_, rest)) = trimmed.split_once(";base64,") { rest } else { trimmed };
    let mut out = Vec::with_capacity((raw.len() * 3 / 4).min(limit));
    let mut buf = 0u32;
    let mut bits = 0u8;
    for b in raw.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if b == b'=' {
            break;
        }
        let v = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return Err("Invalid base64 image data".into()),
        };
        buf = (buf << 6) | (v as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            if out.len() >= limit {
                return Err(crate::say::COVER_TOO_LARGE.into());
            }
            out.push((buf >> bits) as u8);
            buf &= (1 << bits) - 1;
        }
    }
    if out.is_empty() {
        return Err(crate::say::IMAGE_EMPTY.into());
    }
    Ok(out)
}
pub async fn upload_work_cover(
    State(a): State<App>,
    h: HeaderMap,
    axum::extract::Path(id): axum::extract::Path<String>,
    axum::Json(v): axum::Json<UploadCover>,
) -> Result<axum::Json<serde_json::Value>, ApiError> {
    if crate::access::authenticate(&a, &h)?.role == "web" {
        return Err(ApiError(crate::say::DESKTOP_ONLY.into()));
    }
    let exists: bool = a.db.lock().map_err(|e| ApiError(e.to_string()))?.query_row(
        "SELECT EXISTS(SELECT 1 FROM works WHERE id=?1 AND merged_into IS NULL)",
        [&id],
        |r| r.get(0),
    )?;
    if !exists {
        return Err(ApiError(crate::say::WORK_NOT_FOUND.into()));
    }
    keep_upload(&a, v).await
}
/// Keeps a picture for good, under an address made from what is in it.
pub(crate) async fn keep_upload(a: &App, v: UploadCover) -> Result<axum::Json<serde_json::Value>, ApiError> {
    let base = a.state_dir.clone();
    let raw = v.data_base64;
    let stored = tokio::task::spawn_blocking(move || -> Result<(String, String, usize), String> {
        use sha2::{Digest, Sha256};
        let bytes = decode_base64_bounded(&raw, MAX_IMAGE_BYTES)?;
        let kind = crate::artwork_cache::mime(&bytes).ok_or_else(|| crate::say::IMAGE_TYPE.to_string())?;
        let ext = match kind {
            "image/png" => "png",
            "image/jpeg" => "jpg",
            "image/webp" => "webp",
            _ => "bin",
        };
        let hash = hex::encode(Sha256::digest(&bytes));
        let url = format!("local://artwork/{hash}.{ext}");
        let len = bytes.len();
        crate::artwork_library::Library::open(&base)?.put(&url, &Image { mime: kind.into(), bytes })?;
        Ok((url, kind.into(), len))
    })
    .await
    .map_err(|e| ApiError(e.to_string()))?
    .map_err(ApiError)?;
    Ok(axum::Json(serde_json::json!({"url":stored.0,"mime":stored.1,"bytes":stored.2})))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn references_only_accept_typed_image_fields() {
        let url = "https://t.vndb.org/cv/01/1.jpg";
        assert!(referenced(&serde_json::json!({"results":[{"image":{"url":url}}]}), url));
        assert!(!referenced(&serde_json::json!({"description":url,"extlinks":[{"url":url}]}), url));
    }
    async fn serve(bytes: Vec<u8>) -> (String, tokio::task::JoinHandle<()>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/image", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0u8; 4096];
            let _ = socket.read(&mut request).await;
            let _ = socket.write_all(&bytes).await;
        });
        (url, task)
    }
    #[tokio::test]
    async fn downloader_rejects_redirect_status_and_truncated_body() {
        for (raw, expected) in [
            (
                "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/forbidden\r\nContent-Length: 0\r\n\r\n",
                "Artwork download failed",
            ),
            ("HTTP/1.1 503 Unavailable\r\nContent-Length: 0\r\n\r\n", "Artwork download failed"),
            ("HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nshort", "Artwork download interrupted"),
        ] {
            let (url, task) = serve(raw.as_bytes().to_vec()).await;
            let result = download(&url).await.map_err(|e| e.0);
            assert_eq!(result.unwrap_err(), expected);
            task.await.unwrap();
        }
    }
    #[tokio::test]
    async fn downloader_preserves_large_cover_with_declared_or_streamed_length() {
        let mut image = vec![7u8; 10_369_393];
        image[..3].copy_from_slice(b"\xff\xd8\xff");
        for chunked in [false, true] {
            let mut raw = if chunked {
                format!("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n", image.len())
                    .into_bytes()
            } else {
                format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", image.len()).into_bytes()
            };
            raw.extend_from_slice(&image);
            if chunked {
                raw.extend_from_slice(b"\r\n0\r\n\r\n");
            }
            let (url, task) = serve(raw).await;
            assert_eq!(download(&url).await.map_err(|e| e.0).unwrap(), image);
            task.await.unwrap();
        }
    }
    #[tokio::test]
    async fn downloader_bounds_declared_and_chunked_sizes_and_accepts_exact_payload() {
        let raw = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", MAX_IMAGE_BYTES + 1);
        let (url, task) = serve(raw.into_bytes()).await;
        assert_eq!(download(&url).await.map_err(|e| e.0).unwrap_err(), "Artwork exceeds size limit");
        task.await.unwrap();
        let mut raw =
            format!("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n", MAX_IMAGE_BYTES + 1)
                .into_bytes();
        raw.extend(vec![1; MAX_IMAGE_BYTES + 1]);
        raw.extend_from_slice(b"\r\n0\r\n\r\n");
        let (url, task) = serve(raw).await;
        assert_eq!(download(&url).await.map_err(|e| e.0).unwrap_err(), "Artwork exceeds size limit");
        task.await.unwrap();
        let (url, task) = serve(b"HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nabc".to_vec()).await;
        assert_eq!(download(&url).await.map_err(|e| e.0).unwrap(), b"abc");
        task.await.unwrap();
    }
    #[test]
    fn provider_raster_paths_only() {
        for url in [
   "https://t.vndb.org/cv/01/123.jpg",
   "https://t.vndb.org/ch.t/12/345.png",
   "https://t.vndb.org/sf/00/99.webp",
   "https://lain.bgm.tv/r/400/pic/crt/l/8c/3a/5020_prsn_tP7Ll.jpg",
   "https://lain.bgm.tv/r/400/pic/crt/l/5c/8e/3894_seiyu_anidb.jpg",
   "https://img.dlsite.jp/modpub/images2/work/doujin/RJ352000/RJ351325_img_main.jpg",
   "https://img.dlsite.jp/modpub/images2/work/professional/VJ01002000/VJ01001192_img_main.png",
   "local://artwork/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.png",
   "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1069730/library_600x900_2x.jpg",
   "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/730/162664aa5da85f418105350c5d67ca565f6c3713/header.jpg",
  ]{assert!(allowed(url),"{url}");}
        for url in [
            "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/730/header.jpg?t=1",
            "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/730/../header.jpg",
            "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/730/page_bg.jpg",
            "http://shared.akamai.steamstatic.com/store_item_assets/steam/apps/730/header.jpg",
            "https://store.akamai.steamstatic.com/images/storepagebackground/app/730",
        ] {
            assert!(!allowed(url), "{url}");
        }
        for url in [
            "http://t.vndb.org/cv/01/1.jpg",
            "https://t.vndb.org.evil/cv/01/1.jpg",
            "https://user@t.vndb.org/cv/01/1.jpg",
            "https://t.vndb.org:443/cv/01/1.jpg",
            "https://t.vndb.org/cv/01/1.jpg?token=secret",
            "https://lain.bgm.tv/r/400/pic/crt/l/8c/3a/5020_prsn_tP7Ll.jpg?r=1",
            "https://lain.bgm.tv/pic/user/l/000/00/00/1.jpg",
            "https://t.vndb.org/cv/01/1.svg",
            "https://127.0.0.1/a.png",
            "file:///C:/secret",
            "https://t.vndb.org/cv/01/../1.jpg",
            "https://img.dlsite.jp/modpub/images2/work/doujin/RJ1/evil.svg",
            "local://artwork/not-a-hash.png",
            "local://artwork/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.svg",
        ] {
            assert!(!allowed(url), "{url}");
        }
    }
    #[tokio::test]
    async fn authenticated_cached_image_needs_no_network() {
        use tower::ServiceExt;
        let t = tempfile::tempdir().unwrap();
        let a = crate::initialize(t.path().to_path_buf()).unwrap();
        let token = a.token.clone();
        let url = "https://t.vndb.org/cv/01/123.jpg";
        let bytes = b"\xff\xd8\xfffixture";
        Cache::open(t.path()).unwrap().put(url, bytes).unwrap();
        a.db.lock()
            .unwrap()
            .execute(
                "INSERT INTO works(id,title,original_title,cover) VALUES('w','Fixture','Fixture',?1)",
                [url],
            )
            .unwrap();
        let app = axum::Router::new().route("/art", axum::routing::get(read)).with_state(a);
        let path = format!("/art?url={url}");
        let denied = app
            .clone()
            .oneshot(axum::http::Request::builder().uri(&path).body(axum::body::Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(denied.status(), 401);
        let ok = app
            .oneshot(
                axum::http::Request::builder()
                    .uri(path)
                    .header("Authorization", format!("Bearer {token}"))
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(ok.status(), 200);
        assert_eq!(ok.headers()[header::CONTENT_TYPE], "image/jpeg");
        assert_eq!(ok.headers()[header::CACHE_CONTROL], "private, no-store");
        assert_eq!(&axum::body::to_bytes(ok.into_body(), MAX_IMAGE_BYTES).await.unwrap()[..], bytes);
    }
    #[tokio::test]
    async fn upload_custom_cover_stores_permanently_and_serves_via_artwork() {
        use tower::ServiceExt;
        let t = tempfile::tempdir().unwrap();
        let a = crate::initialize(t.path().to_path_buf()).unwrap();
        let token = a.token.clone();
        a.db.lock()
            .unwrap()
            .execute(
                "INSERT INTO works(id,title,original_title) VALUES('w1','Manual Game','Manual Game')",
                [],
            )
            .unwrap();
        let router = crate::router(a.clone());
        let b64 = "iVBORw0KGgoKaGVsbG8=";
        let req = axum::http::Request::builder()
            .method("POST")
            .uri("/api/works/w1/cover")
            .header("Host", "localhost")
            .header("Content-Type", "application/json")
            .header("Authorization", format!("Bearer {token}"))
            .body(axum::body::Body::from(serde_json::json!({"data_base64":b64}).to_string()))
            .unwrap();
        let resp = router.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), 200);
        let body: serde_json::Value =
            serde_json::from_slice(&axum::body::to_bytes(resp.into_body(), 4096).await.unwrap()).unwrap();
        let url = body["url"].as_str().unwrap().to_owned();
        assert!(url.starts_with("local://artwork/") && url.ends_with(".png"), "{url}");
        let get_req = axum::http::Request::builder()
            .uri(format!("/api/artwork?url={url}"))
            .header("Host", "localhost")
            .header("Authorization", format!("Bearer {token}"))
            .body(axum::body::Body::empty())
            .unwrap();
        let get_resp = router.clone().oneshot(get_req).await.unwrap();
        assert_eq!(get_resp.status(), 200);
        assert_eq!(get_resp.headers()[header::CONTENT_TYPE], "image/png");
        let bad_req = axum::http::Request::builder()
            .method("POST")
            .uri("/api/works/w1/cover")
            .header("Host", "localhost")
            .header("Content-Type", "application/json")
            .header("Authorization", format!("Bearer {token}"))
            .body(axum::body::Body::from(serde_json::json!({"data_base64":"PHN2Zz48L3N2Zz4="}).to_string()))
            .unwrap();
        assert_eq!(router.oneshot(bad_req).await.unwrap().status(), 400);
    }
}
