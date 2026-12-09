mod innertube;
mod model;
mod proxy;
mod ytm;

use tauri::State;

use model::{ImportedPlaylist, LyricsResult, SearchSuggestions, Shelf, SponsorSegment, Track};
use proxy::ProxyState;

struct AppState {
    http: reqwest::Client,
    proxy_port: u16,
    proxy_state: ProxyState,
    _rt: tokio::runtime::Runtime,
}

#[tauri::command]
async fn search_songs(state: State<'_, AppState>, query: String) -> Result<Vec<Track>, String> {
    ytm::search_songs(&state.http, &query)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn search_suggestions(
    state: State<'_, AppState>,
    input: String,
) -> Result<SearchSuggestions, String> {
    ytm::search_suggestions(&state.http, &input)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn home_feed(state: State<'_, AppState>) -> Result<Vec<Shelf>, String> {
    ytm::home_feed(&state.http)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_radio(state: State<'_, AppState>, video_id: String) -> Result<Vec<Track>, String> {
    ytm::get_radio(&state.http, &video_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_stream_url(state: State<'_, AppState>, video_id: String) -> Result<String, String> {
    proxy::get_or_resolve(&state.proxy_state, &video_id)
        .await
        .map_err(|e| format!("Resolve failed: {e}"))?;
    Ok(format!(
        "http://127.0.0.1:{}/stream/{}",
        state.proxy_port, video_id
    ))
}

#[tauri::command]
async fn get_audio_bytes(
    state: State<'_, AppState>,
    video_id: String,
) -> Result<tauri::ipc::Response, String> {
    let (bytes, _mime) = proxy::fetch_full_audio(&state.proxy_state, &video_id)
        .await
        .map_err(|e| format!("Audio fetch failed: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
async fn get_track_duration(
    state: State<'_, AppState>,
    video_id: String,
) -> Result<Option<f64>, String> {
    let entry = proxy::get_or_resolve(&state.proxy_state, &video_id)
        .await
        .map_err(|e| e.to_string())?;
    Ok(entry.resolved.duration_secs)
}

#[tauri::command]
async fn prefetch_stream(state: State<'_, AppState>, video_id: String) -> Result<(), String> {
    proxy::prefetch(&state.proxy_state, &video_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_lyrics(state: State<'_, AppState>, track: Track) -> Result<LyricsResult, String> {
    ytm::get_lyrics(&state.http, &track)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_sponsorblock(
    state: State<'_, AppState>,
    video_id: String,
) -> Result<Vec<SponsorSegment>, String> {
    ytm::get_sponsorblock(&state.http, &video_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn import_playlist_link(
    state: State<'_, AppState>,
    url: String,
) -> Result<ImportedPlaylist, String> {
    ytm::import_playlist_link(&state.http, &url)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_proxy_port(state: State<'_, AppState>) -> u16 {
    state.proxy_port
}

#[tauri::command]
async fn take_pending_auth(state: State<'_, AppState>) -> Result<Option<(String, String)>, String> {
    Ok(state.proxy_state.pending_auth.lock().await.take())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let http = reqwest::Client::builder()
        .tcp_nodelay(true)
        .pool_max_idle_per_host(8)
        .build()
        .expect("failed to build HTTP client");

    let proxy_state = ProxyState::new(http.clone());

    let rt = tokio::runtime::Runtime::new().expect("failed to create tokio runtime");
    let proxy_port = rt.block_on(proxy::start(proxy_state.clone()));

    tauri::Builder::default()
        .manage(AppState {
            http,
            proxy_port,
            proxy_state,
            _rt: rt,
        })
        .invoke_handler(tauri::generate_handler![
            search_songs,
            search_suggestions,
            home_feed,
            get_radio,
            get_stream_url,
            get_audio_bytes,
            get_track_duration,
            get_proxy_port,
            take_pending_auth,
            prefetch_stream,
            get_lyrics,
            get_sponsorblock,
            import_playlist_link,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
