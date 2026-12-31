use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::{
    body::{Body, Bytes},
    extract::{Path, State},
    http::{header, HeaderMap, HeaderName, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, options},
    Json, Router,
};
use futures_util::stream;
use futures_util::StreamExt;
use tokio::sync::{Mutex, Notify};

use crate::innertube::{self, ResolvedStream};

const CACHE_TTL: Duration = Duration::from_secs(20 * 60);
const HEAD_BYTES: usize = 512 * 1024; // Pre-buffer first 512 KiB (~32s of 128kbps AAC)
const MAX_HEAD_ENTRIES: usize = 12;
const MAX_FULL_ENTRIES: usize = 4;

#[derive(Clone)]
pub struct CachedStream {
    pub resolved: ResolvedStream,
    pub resolved_at: Instant,
    pub head: Option<Bytes>,
    pub total_size: Option<u64>,
}

#[derive(Clone)]
pub struct ProxyState {
    pub http: reqwest::Client,
    pub visitor_data: Arc<Mutex<String>>,
    pub cache: Arc<Mutex<HashMap<String, CachedStream>>>,
    pub head_order: Arc<Mutex<VecDeque<String>>>,
    pub full_cache: Arc<Mutex<HashMap<String, (Vec<u8>, String)>>>,
    pub full_order: Arc<Mutex<VecDeque<String>>>,
    pub inflight: Arc<Mutex<HashMap<String, Arc<Notify>>>>,
    pub pending_auth: Arc<Mutex<Option<(String, String)>>>,
}

impl ProxyState {
    pub fn new(http: reqwest::Client) -> Self {
        Self {
            http,
            visitor_data: Arc::new(Mutex::new(String::new())),
            cache: Arc::new(Mutex::new(HashMap::new())),
            head_order: Arc::new(Mutex::new(VecDeque::new())),
            full_cache: Arc::new(Mutex::new(HashMap::new())),
            full_order: Arc::new(Mutex::new(VecDeque::new())),
            inflight: Arc::new(Mutex::new(HashMap::new())),
            pending_auth: Arc::new(Mutex::new(None)),
        }
    }
}

pub async fn start(state: ProxyState) -> u16 {
    let app = Router::new()
        .route("/stream/{video_id}", get(stream_handler))
        .route(
            "/auth/callback",
            options(auth_callback_options).post(auth_callback_post),
        )
        .with_state(state.clone());

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("failed to bind local stream proxy");
    let port = listener.local_addr().unwrap().port();

    // Pre-warm visitorData and TLS connection on startup
    tokio::spawn(async move {
        let vd = innertube::fetch_visitor_data(&state.http).await;
        if !vd.is_empty() {
            *state.visitor_data.lock().await = vd;
        }
    });

    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    port
}

pub async fn get_or_resolve(state: &ProxyState, video_id: &str) -> anyhow::Result<CachedStream> {
    loop {
        if let Some(entry) = state.cache.lock().await.get(video_id).cloned() {
            if entry.resolved_at.elapsed() < CACHE_TTL {
                return Ok(entry);
            }
        }

        // Deduplicate concurrent resolves for the same video_id
        let notify = {
            let mut inflight = state.inflight.lock().await;
            if let Some(existing) = inflight.get(video_id) {
                Some((existing.clone(), false))
            } else {
                let n = Arc::new(Notify::new());
                inflight.insert(video_id.to_owned(), n.clone());
                Some((n, true))
            }
        };

        if let Some((n, is_owner)) = notify {
            if !is_owner {
                n.notified().await;
                continue;
            }

            let res = async {
                let vd = {
                    let mut guard = state.visitor_data.lock().await;
                    if guard.is_empty() {
                        *guard = innertube::fetch_visitor_data(&state.http).await;
                    }
                    guard.clone()
                };
                let mut resolved = match innertube::resolve_audio(&state.http, video_id, &vd).await {
                    Ok(r) => r,
                    Err(_) => {
                        let fresh_vd = innertube::fetch_visitor_data(&state.http).await;
                        if !fresh_vd.is_empty() {
                            *state.visitor_data.lock().await = fresh_vd.clone();
                        }
                        innertube::resolve_audio(&state.http, video_id, &fresh_vd).await?
                    }
                };
                let total_size = resolved.content_length;
                let head = resolved.initial_head.take().map(Bytes::from);
                let has_head = head.is_some();
                let entry = CachedStream {
                    resolved,
                    resolved_at: Instant::now(),
                    head,
                    total_size,
                };
                state
                    .cache
                    .lock()
                    .await
                    .insert(video_id.to_owned(), entry.clone());
                if has_head {
                    let mut order = state.head_order.lock().await;
                    order.retain(|id| id != video_id);
                    order.push_back(video_id.to_owned());
                    if order.len() > MAX_HEAD_ENTRIES {
                        if let Some(evicted) = order.pop_front() {
                            if let Some(old) = state.cache.lock().await.get_mut(&evicted) {
                                old.head = None;
                            }
                        }
                    }
                }
                Ok::<_, anyhow::Error>(entry)
            }
            .await;

            state.inflight.lock().await.remove(video_id);
            n.notify_waiters();
            return res;
        }
    }
}

/// Resolves the stream URL and pre-buffers the opening 512 KiB in RAM for instant start.
pub async fn prefetch(state: &ProxyState, video_id: &str) -> anyhow::Result<()> {
    let entry = get_or_resolve(state, video_id).await?;
    if entry.head.is_some() {
        return Ok(());
    }

    let end = HEAD_BYTES.saturating_sub(1);
    let resp = state
        .http
        .get(&entry.resolved.url)
        .header(reqwest::header::USER_AGENT, &entry.resolved.user_agent)
        .header(reqwest::header::RANGE, format!("bytes=0-{end}"))
        .send()
        .await?;

    if !resp.status().is_success() {
        return Ok(());
    }

    let total_size = parse_total_size(resp.headers()).or(entry.total_size);
    let bytes = resp.bytes().await?;
    if bytes.is_empty() {
        return Ok(());
    }

    {
        let mut cache = state.cache.lock().await;
        if let Some(c) = cache.get_mut(video_id) {
            c.head = Some(bytes);
            if total_size.is_some() {
                c.total_size = total_size;
            }
        }
    }

    // Evict oldest head buffers if over cap
    let mut order = state.head_order.lock().await;
    order.retain(|id| id != video_id);
    order.push_back(video_id.to_owned());
    while order.len() > MAX_HEAD_ENTRIES {
        if let Some(old_id) = order.pop_front() {
            if let Some(c) = state.cache.lock().await.get_mut(&old_id) {
                c.head = None;
            }
        }
    }

    Ok(())
}

/// Downloads the full audio track in Rust (reusing `head` if already prefetched)
/// using parallel Range chunks for fast playback on platforms where WebView
/// `<audio>` blocks localhost HTTP (e.g., Android).
pub async fn fetch_full_audio(
    state: &ProxyState,
    video_id: &str,
) -> anyhow::Result<(Vec<u8>, String)> {
    if let Some(hit) = state.full_cache.lock().await.get(video_id).cloned() {
        return Ok(hit);
    }
    let entry = get_or_resolve(state, video_id).await?;
    let mime = entry.resolved.mime_type.clone();
    let url = entry.resolved.url.clone();
    let ua = entry.resolved.user_agent.clone();

    let (prefix, start_offset) = if let Some(ref head) = entry.head {
        (Some(head.clone()), head.len() as u64)
    } else {
        (None, 0u64)
    };

    if let Some(total) = entry.total_size {
        if let Some(ref head) = prefix {
            if total <= start_offset {
                let res = (head.to_vec(), mime);
                cache_full(state, video_id, &res).await;
                return Ok(res);
            }
        }
        let remaining = total.saturating_sub(start_offset);
        if remaining > 512 * 1024 {
            let chunk_count = 6u64;
            let chunk_size = (remaining + chunk_count - 1) / chunk_count;
            let mut tasks = Vec::new();
            let mut offset = start_offset;
            while offset < total {
                let end = (offset + chunk_size - 1).min(total - 1);
                let http = state.http.clone();
                let u = url.clone();
                let agent = ua.clone();
                tasks.push(async move {
                    let resp = http
                        .get(&u)
                        .header(reqwest::header::USER_AGENT, &agent)
                        .header(reqwest::header::RANGE, format!("bytes={offset}-{end}"))
                        .send()
                        .await?
                        .error_for_status()?;
                    resp.bytes().await
                });
                offset = end + 1;
            }
            if let Ok(chunks) = futures_util::future::try_join_all(tasks).await {
                let mut out = Vec::with_capacity(total as usize);
                if let Some(head) = prefix {
                    out.extend_from_slice(&head);
                }
                for c in chunks {
                    out.extend_from_slice(&c);
                }
                let res = (out, mime);
                cache_full(state, video_id, &res).await;
                return Ok(res);
            }
        }
    }

    if let Some(head) = prefix {
        if let Ok(tail_resp) = state
            .http
            .get(&url)
            .header(reqwest::header::USER_AGENT, &ua)
            .header(reqwest::header::RANGE, format!("bytes={start_offset}-"))
            .send()
            .await
            .and_then(|r| r.error_for_status())
        {
            if let Ok(tail) = tail_resp.bytes().await {
                let mut out = Vec::with_capacity(head.len() + tail.len());
                out.extend_from_slice(&head);
                out.extend_from_slice(&tail);
                let res = (out, mime);
                cache_full(state, video_id, &res).await;
                return Ok(res);
            }
        }
    }

    let resp = match state
        .http
        .get(&url)
        .header(reqwest::header::USER_AGENT, &ua)
        .send()
        .await
        .and_then(|r| r.error_for_status())
    {
        Ok(r) => r,
        Err(err) => {
            state.cache.lock().await.remove(video_id);
            return Err(err.into());
        }
    };
    let bytes = resp.bytes().await?;
    let res = (bytes.to_vec(), mime);
    cache_full(state, video_id, &res).await;
    Ok(res)
}

async fn cache_full(state: &ProxyState, video_id: &str, data: &(Vec<u8>, String)) {
    state
        .full_cache
        .lock()
        .await
        .insert(video_id.to_owned(), data.clone());
    let mut order = state.full_order.lock().await;
    order.retain(|id| id != video_id);
    order.push_back(video_id.to_owned());
    if order.len() > MAX_FULL_ENTRIES {
        if let Some(evicted) = order.pop_front() {
            state.full_cache.lock().await.remove(&evicted);
        }
    }
}

fn parse_total_size(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    if let Some(cr) = headers
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
    {
        if let Some((_, total)) = cr.split_once('/') {
            if let Ok(n) = total.trim().parse::<u64>() {
                return Some(n);
            }
        }
    }
    headers
        .get(reqwest::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<u64>().ok())
}

fn parse_range(range_hdr: Option<&str>) -> Option<(u64, Option<u64>)> {
    let s = range_hdr?.trim().strip_prefix("bytes=")?;
    let (start_s, end_s) = s.split_once('-')?;
    let start = start_s.parse::<u64>().ok()?;
    let end = if end_s.is_empty() {
        None
    } else {
        Some(end_s.parse::<u64>().ok()?)
    };
    Some((start, end))
}

async fn stream_handler(
    Path(video_id): Path<String>,
    State(state): State<ProxyState>,
    headers: HeaderMap,
) -> Response {
    let entry = match get_or_resolve(&state, &video_id).await {
        Ok(s) => s,
        Err(err) => {
            return (StatusCode::BAD_GATEWAY, format!("Stream error: {err}")).into_response();
        }
    };

    let range_str = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let parsed_range = parse_range(range_str);

    // Fast path: serve directly from pre-buffered head bytes in RAM (< 1ms)
    if let Some(ref head) = entry.head {
        let head_len = head.len() as u64;
        let total = entry.total_size.unwrap_or(head_len);

        // Case 1: WebKit probe like `bytes=0-1` or any sub-range fully inside `head`
        if let Some((start, Some(end))) = parsed_range {
            if start <= end && end < head_len {
                let slice = head.slice((start as usize)..=(end as usize));
                return Response::builder()
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .header(header::ACCEPT_RANGES, "bytes")
                    .header(header::CONTENT_TYPE, &entry.resolved.mime_type)
                    .header(header::CONTENT_LENGTH, slice.len().to_string())
                    .header(
                        header::CONTENT_RANGE,
                        format!("bytes {start}-{end}/{total}"),
                    )
                    .body(Body::from(slice))
                    .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
            }
        }

        // Case 2: Open-ended `bytes=0-` or no Range header -> yield `head` immediately, then chain tail
        let is_from_zero_open = matches!(parsed_range, None | Some((0, None)));
        if is_from_zero_open && total > head_len {
            let head_chunk = head.clone();
            if let Ok(tail_resp) = state
                .http
                .get(&entry.resolved.url)
                .header(reqwest::header::USER_AGENT, &entry.resolved.user_agent)
                .header(reqwest::header::RANGE, format!("bytes={head_len}-"))
                .send()
                .await
            {
                if tail_resp.status().is_success() {
                    let status = if parsed_range.is_some() {
                        StatusCode::PARTIAL_CONTENT
                    } else {
                        StatusCode::OK
                    };
                    let mut builder = Response::builder()
                        .status(status)
                        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                        .header(header::ACCEPT_RANGES, "bytes")
                        .header(header::CONTENT_TYPE, &entry.resolved.mime_type)
                        .header(header::CONTENT_LENGTH, total.to_string());
                    if parsed_range.is_some() {
                        builder = builder.header(
                            header::CONTENT_RANGE,
                            format!("bytes 0-{}/{total}", total - 1),
                        );
                    }
                    let combined = stream::once(async move { Ok::<Bytes, reqwest::Error>(head_chunk) })
                        .chain(tail_resp.bytes_stream());
                    return builder
                        .body(Body::from_stream(combined))
                        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
                }
            }
        }
    }

    // Standard upstream stream path
    let mut req = state
        .http
        .get(&entry.resolved.url)
        .header(reqwest::header::USER_AGENT, &entry.resolved.user_agent);

    if let Some(range) = range_str {
        req = req.header(reqwest::header::RANGE, range);
    }

    let upstream = match req.send().await {
        Ok(r) => r,
        Err(err) => {
            return (StatusCode::BAD_GATEWAY, format!("Upstream error: {err}")).into_response();
        }
    };

    // If URL expired or 403, evict cache and retry once
    let upstream = if upstream.status() == reqwest::StatusCode::FORBIDDEN
        || upstream.status() == reqwest::StatusCode::GONE
    {
        state.cache.lock().await.remove(&video_id);
        match get_or_resolve(&state, &video_id).await {
            Ok(fresh) => {
                let mut retry = state
                    .http
                    .get(&fresh.resolved.url)
                    .header(reqwest::header::USER_AGENT, &fresh.resolved.user_agent);
                if let Some(range) = range_str {
                    retry = retry.header(reqwest::header::RANGE, range);
                }
                match retry.send().await {
                    Ok(r) => r,
                    Err(e) => return (StatusCode::BAD_GATEWAY, e.to_string()).into_response(),
                }
            }
            Err(e) => return (StatusCode::BAD_GATEWAY, e.to_string()).into_response(),
        }
    } else {
        upstream
    };

    let status = StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::OK);
    let mut builder = Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_TYPE, entry.resolved.mime_type);

    if let Some(len) = upstream.headers().get(reqwest::header::CONTENT_LENGTH) {
        if let Ok(v) = len.to_str() {
            builder = builder.header(header::CONTENT_LENGTH, v);
        }
    }
    if let Some(range) = upstream.headers().get(reqwest::header::CONTENT_RANGE) {
        if let Ok(v) = range.to_str() {
            builder = builder.header(header::CONTENT_RANGE, v);
        }
    }

    let stream = upstream.bytes_stream();
    builder
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

#[derive(serde::Deserialize)]
struct AuthCallbackPayload {
    access_token: String,
    refresh_token: String,
}

async fn auth_callback_options() -> Response {
    Response::builder()
        .status(StatusCode::NO_CONTENT)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "POST, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Content-Type")
        .header(
            HeaderName::from_static("access-control-allow-private-network"),
            "true",
        )
        .body(Body::empty())
        .unwrap_or_else(|_| StatusCode::NO_CONTENT.into_response())
}

async fn auth_callback_post(
    State(state): State<ProxyState>,
    Json(payload): Json<AuthCallbackPayload>,
) -> Response {
    if payload.access_token.is_empty() || payload.refresh_token.is_empty() {
        return (StatusCode::BAD_REQUEST, "Missing tokens").into_response();
    }
    *state.pending_auth.lock().await = Some((payload.access_token, payload.refresh_token));
    Response::builder()
        .status(StatusCode::OK)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(
            HeaderName::from_static("access-control-allow-private-network"),
            "true",
        )
        .body(Body::from("ok"))
        .unwrap_or_else(|_| StatusCode::OK.into_response())
}
