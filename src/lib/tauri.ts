import { invoke } from "@tauri-apps/api/core";

export interface Track {
  id: string;
  title: string;
  artist: string;
  album?: string | null;
  duration?: string | null;
  durationSecs?: number | null;
  thumb?: string | null;
}

export interface Shelf {
  title: string;
  tracks: Track[];
}

export interface SponsorSegment {
  start: number;
  end: number;
  category: string;
}

export interface LyricsResult {
  synced?: string | null;
  plain?: string | null;
}

export interface SearchSuggestions {
  suggestions: string[];
  hits: Track[];
}

export interface ImportedPlaylist {
  name: string;
  tracks: Track[];
}

export function highResThumb(url?: string | null, size = 800): string | undefined {
  if (!url) return undefined;
  if (url.includes("googleusercontent.com") || url.includes("ggpht.com")) {
    return url.replace(/=w\d+-h\d+[^&]*/i, `=w${size}-h${size}-l90-rj`);
  }
  return url;
}

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function isAndroid(): boolean {
  return typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);
}

export function extractYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  const shortMatch = trimmed.match(/youtu\.be\/([A-Za-z0-9_-]{11})/);
  if (shortMatch) return shortMatch[1];
  const watchMatch = trimmed.match(/[?&]v=([A-Za-z0-9_-]{11})/);
  if (watchMatch) return watchMatch[1];
  const pathMatch = trimmed.match(/\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/);
  if (pathMatch) return pathMatch[1];
  return null;
}

export async function fetchHomeFeed(): Promise<Shelf[]> {
  return invoke<Shelf[]>("home_feed");
}

export async function searchSongs(query: string): Promise<Track[]> {
  return invoke<Track[]>("search_songs", { query });
}

export async function fetchSearchSuggestions(input: string): Promise<SearchSuggestions> {
  return invoke<SearchSuggestions>("search_suggestions", { input });
}

export async function fetchRadio(videoId: string): Promise<Track[]> {
  return invoke<Track[]>("get_radio", { videoId });
}

export async function getStreamUrl(videoId: string): Promise<string> {
  return invoke<string>("get_stream_url", { videoId });
}

export async function getAudioBlobUrl(videoId: string): Promise<string> {
  const buf = await invoke<ArrayBuffer>("get_audio_bytes", { videoId });
  const blob = new Blob([buf], { type: "audio/mp4" });
  return URL.createObjectURL(blob);
}

export async function getTrackDuration(videoId: string): Promise<number | null> {
  return invoke<number | null>("get_track_duration", { videoId });
}

const prefetchedIds = new Set<string>();

export function prefetchStream(videoId: string): void {
  if (!isTauri() || !videoId || prefetchedIds.has(videoId)) return;
  prefetchedIds.add(videoId);
  invoke("prefetch_stream", { videoId }).catch(() => {
    prefetchedIds.delete(videoId);
  });
}

export async function fetchLyrics(track: Track): Promise<LyricsResult> {
  return invoke<LyricsResult>("get_lyrics", { track });
}

export async function fetchSponsorBlock(videoId: string): Promise<SponsorSegment[]> {
  return invoke<SponsorSegment[]>("get_sponsorblock", { videoId });
}

export async function importPlaylistLink(url: string): Promise<ImportedPlaylist> {
  return invoke<ImportedPlaylist>("import_playlist_link", { url });
}

export async function getProxyPort(): Promise<number> {
  return invoke<number>("get_proxy_port");
}

export async function takePendingAuth(): Promise<[string, string] | null> {
  return invoke<[string, string] | null>("take_pending_auth");
}
