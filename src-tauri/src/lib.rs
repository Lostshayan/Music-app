mod innertube;
mod model;
mod proxy;
mod ytm;

use std::collections::HashMap;
use std::sync::Arc;

use tauri::State;
use tokio::sync::Mutex;

use model::{LyricsResult, Shelf, SponsorSegment, Track};
use proxy::ProxyState;

struct AppState {
    http: reqwest::Client,
    proxy_port: u16,
}

#[tauri::command]
async fn search_songs(state: State<'_, AppState>, query: String) -> Result<Vec<Track>, String> {
    ytm::search_songs(&state.http, &query)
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
fn get_stream_url(state: State<'_, AppState>, video_id: String) -> String {
    format!("http://127.0.0.1:{}/stream/{}", state.proxy_port, video_id)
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let http = reqwest::Client::builder()
        .build()
        .expect("failed to build HTTP client");

    let proxy_state = ProxyState {
        http: http.clone(),
        visitor_data: Arc::new(Mutex::new(String::new())),
        cache: Arc::new(Mutex::new(HashMap::new())),
    };

    let rt = tokio::runtime::Runtime::new().expect("failed to create tokio runtime");
    let proxy_port = rt.block_on(proxy::start(proxy_state));

    tauri::Builder::default()
        .manage(AppState { http, proxy_port })
        .invoke_handler(tauri::generate_handler![
            search_songs,
            home_feed,
            get_radio,
            get_stream_url,
            get_lyrics,
            get_sponsorblock,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
