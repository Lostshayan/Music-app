use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::{
    body::Body,
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use tokio::sync::Mutex;

use crate::innertube::{self, ResolvedStream};

const CACHE_TTL: Duration = Duration::from_secs(20 * 60);

#[derive(Clone)]
pub struct ProxyState {
    pub http: reqwest::Client,
    pub visitor_data: Arc<Mutex<String>>,
    pub cache: Arc<Mutex<HashMap<String, (ResolvedStream, Instant)>>>,
}

pub async fn start(state: ProxyState) -> u16 {
    let app = Router::new()
        .route("/stream/{video_id}", get(stream_handler))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("failed to bind local stream proxy");
    let port = listener.local_addr().unwrap().port();

    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    port
}

async fn get_or_resolve(state: &ProxyState, video_id: &str) -> anyhow::Result<ResolvedStream> {
    {
        let cache = state.cache.lock().await;
        if let Some((stream, at)) = cache.get(video_id) {
            if at.elapsed() < CACHE_TTL {
                return Ok(stream.clone());
            }
        }
    }

    let vd = {
        let mut guard = state.visitor_data.lock().await;
        if guard.is_empty() {
            *guard = innertube::fetch_visitor_data(&state.http).await;
        }
        guard.clone()
    };

    let stream = innertube::resolve_audio(&state.http, video_id, &vd).await?;
    let mut cache = state.cache.lock().await;
    cache.insert(video_id.to_owned(), (stream.clone(), Instant::now()));
    Ok(stream)
}

async fn stream_handler(
    Path(video_id): Path<String>,
    State(state): State<ProxyState>,
    headers: HeaderMap,
) -> Response {
    let resolved = match get_or_resolve(&state, &video_id).await {
        Ok(s) => s,
        Err(err) => {
            return (StatusCode::BAD_GATEWAY, format!("Stream error: {err}")).into_response();
        }
    };

    let mut req = state
        .http
        .get(&resolved.url)
        .header(reqwest::header::USER_AGENT, &resolved.user_agent);

    if let Some(range) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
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
                    .get(&fresh.url)
                    .header(reqwest::header::USER_AGENT, &fresh.user_agent);
                if let Some(range) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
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
        .header(header::CONTENT_TYPE, resolved.mime_type);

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
