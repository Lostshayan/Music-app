"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Disc3,
  Heart,
  Home,
  ListMusic,
  Loader2,
  Mic2,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { activeLyricIndex, LyricLine, parseLrc } from "@/lib/lrc";
import {
  extractYouTubeId,
  fetchHomeFeed,
  fetchLyrics,
  fetchRadio,
  fetchSponsorBlock,
  getStreamUrl,
  isTauri,
  LyricsResult,
  searchSongs,
  Shelf,
  SponsorSegment,
  Track,
} from "@/lib/tauri";

type Tab = "home" | "search" | "lyrics" | "queue" | "liked";
type RepeatMode = "off" | "all" | "one";

function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "0:00";
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export default function App() {
  const [inTauri, setInTauri] = useState(true);
  const [tab, setTab] = useState<Tab>("home");

  // Data
  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [homeLoading, setHomeLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [searching, setSearching] = useState(false);

  // Playback & Queue
  const [queue, setQueue] = useState<Track[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>("off");

  // Extras
  const [liked, setLiked] = useState<Track[]>([]);
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [segments, setSegments] = useState<SponsorSegment[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeLyricRef = useRef<HTMLParagraphElement | null>(null);
  const skippedRef = useRef<Set<string>>(new Set());

  const currentTrack = currentIndex >= 0 ? queue[currentIndex] ?? null : null;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  // Load liked songs from localStorage & Home feed from Tauri
  useEffect(() => {
    try {
      const saved = localStorage.getItem("ytm_next_liked");
      if (saved) setLiked(JSON.parse(saved));
    } catch {
      // ignore
    }

    const tauri = isTauri();
    setInTauri(tauri);
    if (!tauri) {
      setHomeLoading(false);
      return;
    }

    fetchHomeFeed()
      .then((data) => setShelves(data))
      .catch((err) => showToast(`Home feed error: ${err}`))
      .finally(() => setHomeLoading(false));
  }, [showToast]);

  const toggleLike = useCallback((track: Track) => {
    setLiked((prev) => {
      const exists = prev.some((t) => t.id === track.id);
      const next = exists ? prev.filter((t) => t.id !== track.id) : [track, ...prev];
      try {
        localStorage.setItem("ytm_next_liked", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const isLiked = useCallback(
    (id: string) => liked.some((t) => t.id === id),
    [liked]
  );

  // Load lyrics & SponsorBlock whenever track changes
  useEffect(() => {
    if (!currentTrack || !inTauri) {
      setLyrics(null);
      setSegments([]);
      return;
    }
    skippedRef.current.clear();
    setLyricsLoading(true);
    fetchLyrics(currentTrack)
      .then((res) => setLyrics(res))
      .catch(() => setLyrics(null))
      .finally(() => setLyricsLoading(false));

    fetchSponsorBlock(currentTrack.id)
      .then((segs) => setSegments(segs))
      .catch(() => setSegments([]));
  }, [currentTrack, inTauri]);

  // Play a specific index in the queue
  const loadAndPlay = useCallback(
    async (track: Track) => {
      if (!audioRef.current) return;
      if (!inTauri) {
        showToast("Open via Tauri (`npm run tauri dev`) to stream audio.");
        return;
      }
      setIsBuffering(true);
      setCurrentTime(0);
      setDuration(track.durationSecs ?? 0);
      try {
        const streamUrl = await getStreamUrl(track.id);
        audioRef.current.src = streamUrl;
        audioRef.current.volume = muted ? 0 : volume;
        await audioRef.current.play();
        setIsPlaying(true);
      } catch (err) {
        setIsPlaying(false);
        showToast(`Playback failed: ${err}`);
      } finally {
        setIsBuffering(false);
      }
    },
    [inTauri, muted, showToast, volume]
  );

  const playTrack = useCallback(
    async (track: Track, list?: Track[]) => {
      if (list && list.length > 0) {
        const idx = list.findIndex((t) => t.id === track.id);
        setQueue(list);
        setCurrentIndex(idx >= 0 ? idx : 0);
      } else {
        setQueue([track]);
        setCurrentIndex(0);
        if (inTauri) {
          fetchRadio(track.id)
            .then((radio) => {
              if (radio.length > 1) {
                setQueue((prev) => {
                  const seen = new Set(prev.map((t) => t.id));
                  const extra = radio.filter((t) => !seen.has(t.id));
                  return [...prev, ...extra];
                });
              }
            })
            .catch(() => {});
        }
      }
      await loadAndPlay(track);
    },
    [inTauri, loadAndPlay]
  );

  const playAtIndex = useCallback(
    async (idx: number) => {
      if (idx < 0 || idx >= queue.length) return;
      setCurrentIndex(idx);
      await loadAndPlay(queue[idx]);
    },
    [loadAndPlay, queue]
  );

  const handleNext = useCallback(() => {
    if (queue.length === 0) return;
    if (repeat === "one" && audioRef.current) {
      audioRef.current.currentTime = 0;
      audioRef.current.play();
      return;
    }
    if (shuffle && queue.length > 1) {
      let nextIdx = currentIndex;
      while (nextIdx === currentIndex) {
        nextIdx = Math.floor(Math.random() * queue.length);
      }
      playAtIndex(nextIdx);
      return;
    }
    if (currentIndex + 1 < queue.length) {
      playAtIndex(currentIndex + 1);
    } else if (repeat === "all") {
      playAtIndex(0);
    } else {
      setIsPlaying(false);
    }
  }, [currentIndex, playAtIndex, queue.length, repeat, shuffle]);

  const handlePrev = useCallback(() => {
    if (audioRef.current && audioRef.current.currentTime > 3) {
      audioRef.current.currentTime = 0;
      return;
    }
    if (currentIndex > 0) {
      playAtIndex(currentIndex - 1);
    } else if (repeat === "all" && queue.length > 0) {
      playAtIndex(queue.length - 1);
    }
  }, [currentIndex, playAtIndex, queue.length, repeat]);

  const togglePlayPause = useCallback(() => {
    if (!audioRef.current || !currentTrack) return;
    if (audioRef.current.paused) {
      audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      audioRef.current.pause();
      setIsPlaying(false);
    }
  }, [currentTrack]);

  // Sync volume
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = muted ? 0 : volume;
    }
  }, [volume, muted]);

  // OS Media Session integration
  useEffect(() => {
    if (!currentTrack || typeof navigator === "undefined" || !("mediaSession" in navigator)) {
      return;
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentTrack.title,
      artist: currentTrack.artist,
      album: currentTrack.album ?? undefined,
      artwork: currentTrack.thumb ? [{ src: currentTrack.thumb }] : [],
    });
    navigator.mediaSession.setActionHandler("play", togglePlayPause);
    navigator.mediaSession.setActionHandler("pause", togglePlayPause);
    navigator.mediaSession.setActionHandler("previoustrack", handlePrev);
    navigator.mediaSession.setActionHandler("nexttrack", handleNext);
  }, [currentTrack, handleNext, handlePrev, togglePlayPause]);

  // Search handler (also supports pasting YouTube URLs)
  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;

    const ytId = extractYouTubeId(q);
    if (ytId) {
      const directTrack: Track = {
        id: ytId,
        title: `YouTube Track (${ytId})`,
        artist: "Direct Link",
        thumb: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      };
      await playTrack(directTrack);
      return;
    }

    if (!inTauri) {
      showToast("Search requires the Tauri desktop shell.");
      return;
    }

    setTab("search");
    setSearching(true);
    try {
      const results = await searchSongs(q);
      setSearchResults(results);
    } catch (err) {
      showToast(`Search failed: ${err}`);
    } finally {
      setSearching(false);
    }
  };

  const parsedLyrics: LyricLine[] = useMemo(() => {
    if (!lyrics?.synced) return [];
    return parseLrc(lyrics.synced);
  }, [lyrics]);

  const activeLine = useMemo(
    () => activeLyricIndex(parsedLyrics, currentTime),
    [parsedLyrics, currentTime]
  );

  useEffect(() => {
    if (tab === "lyrics" && activeLyricRef.current) {
      activeLyricRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeLine, tab]);

  const addToQueue = (track: Track) => {
    setQueue((prev) => [...prev, track]);
    showToast(`Added "${track.title}" to queue`);
  };

  return (
    <div className="relative flex h-screen w-screen flex-col bg-zinc-950 text-zinc-100">
      {/* Hidden native audio element streaming from Rust localhost proxy */}
      <audio
        ref={audioRef}
        onTimeUpdate={() => {
          if (!audioRef.current) return;
          const t = audioRef.current.currentTime;
          setCurrentTime(t);
          // SponsorBlock auto-skip
          for (const seg of segments) {
            const key = `${seg.start}-${seg.end}`;
            if (t >= seg.start && t < seg.end - 0.5 && !skippedRef.current.has(key)) {
              skippedRef.current.add(key);
              audioRef.current.currentTime = seg.end;
              showToast(`Skipped ${seg.category.replace("_", " ")} segment`);
              break;
            }
          }
        }}
        onLoadedMetadata={() => {
          if (audioRef.current && Number.isFinite(audioRef.current.duration)) {
            setDuration(audioRef.current.duration);
          }
        }}
        onEnded={handleNext}
        onWaiting={() => setIsBuffering(true)}
        onPlaying={() => {
          setIsBuffering(false);
          setIsPlaying(true);
        }}
        onPause={() => setIsPlaying(false)}
      />

      {/* Ambient background glow from current track */}
      {currentTrack?.thumb && (
        <div
          className="pointer-events-none absolute inset-0 opacity-20 blur-3xl transition-all duration-1000"
          style={{
            backgroundImage: `url(${currentTrack.thumb})`,
            backgroundSize: "cover",
            backgroundPosition: "center",
          }}
        />
      )}

      {/* Main Workspace */}
      <div className="relative z-10 flex min-h-0 flex-1">
        {/* Sidebar */}
        <aside className="flex w-56 shrink-0 flex-col border-r border-white/10 bg-zinc-950/80 p-4 backdrop-blur-md">
          <div className="mb-6 flex items-center gap-2.5 px-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-500 text-white shadow-lg shadow-red-500/20">
              <Disc3 className="h-5 w-5" />
            </div>
            <span className="text-base font-semibold tracking-tight">YT Music Next</span>
          </div>

          <nav className="flex flex-col gap-1">
            {(
              [
                { id: "home", label: "Home", icon: Home },
                { id: "search", label: "Search", icon: Search },
                { id: "lyrics", label: "Lyrics", icon: Mic2 },
                { id: "queue", label: `Queue (${queue.length})`, icon: ListMusic },
                { id: "liked", label: `Liked (${liked.length})`, icon: Heart },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  tab === id
                    ? "bg-white/10 text-white"
                    : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{label}</span>
              </button>
            ))}
          </nav>

          <div className="mt-auto rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs text-zinc-400">
            <p className="font-medium text-zinc-200">Ad-Free Engine</p>
            <p className="mt-1 leading-relaxed">
              Streams via Rust InnerTube + localhost Range proxy with SponsorBlock.
            </p>
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex min-w-0 flex-1 flex-col bg-zinc-950/60">
          {/* Top Search Bar */}
          <header className="flex items-center gap-4 border-b border-white/10 px-6 py-3.5">
            <form onSubmit={handleSearch} className="relative flex-1 max-w-xl">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search songs or paste a YouTube link..."
                className="w-full rounded-full border border-white/10 bg-white/5 py-2 pl-10 pr-4 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-red-500/60 focus:bg-white/10"
              />
            </form>
            {!inTauri && (
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs text-amber-300">
                Browser Preview (run <code className="font-mono">npm run tauri dev</code> for audio)
              </span>
            )}
          </header>

          {/* Scrollable View */}
          <div className="flex-1 overflow-y-auto p-6">
            {tab === "home" && (
              <div className="space-y-8">
                {homeLoading ? (
                  <div className="flex h-64 items-center justify-center text-zinc-400">
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    Loading YouTube Music feed...
                  </div>
                ) : shelves.length === 0 ? (
                  <div className="rounded-xl border border-white/10 bg-white/[0.02] p-8 text-center text-zinc-400">
                    <p className="text-base font-medium text-zinc-200">Ready to play</p>
                    <p className="mt-1 text-sm">
                      Search for any song above or paste a YouTube URL to start streaming without ads.
                    </p>
                  </div>
                ) : (
                  shelves.map((shelf) => (
                    <section key={shelf.title}>
                      <h2 className="mb-3 text-lg font-semibold tracking-tight">{shelf.title}</h2>
                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                        {shelf.tracks.slice(0, 10).map((track) => (
                          <div
                            key={track.id}
                            onClick={() => playTrack(track, shelf.tracks)}
                            className="group cursor-pointer rounded-xl border border-white/5 bg-white/[0.03] p-3 transition hover:border-white/15 hover:bg-white/[0.07]"
                          >
                            <div className="relative aspect-square overflow-hidden rounded-lg bg-zinc-900">
                              {track.thumb && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={track.thumb}
                                  alt={track.title}
                                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                                />
                              )}
                              <div className="absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-full bg-red-500 text-white opacity-0 shadow-lg transition group-hover:opacity-100">
                                <Play className="h-4 w-4 fill-current" />
                              </div>
                            </div>
                            <p className="mt-2.5 truncate text-sm font-medium text-zinc-100">
                              {track.title}
                            </p>
                            <p className="truncate text-xs text-zinc-400">{track.artist}</p>
                          </div>
                        ))}
                      </div>
                    </section>
                  ))
                )}
              </div>
            )}

            {tab === "search" && (
              <div>
                <h2 className="mb-4 text-lg font-semibold">
                  {query ? `Results for "${query}"` : "Search"}
                </h2>
                {searching ? (
                  <div className="flex h-48 items-center justify-center text-zinc-400">
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    Searching YouTube Music...
                  </div>
                ) : searchResults.length === 0 ? (
                  <p className="text-sm text-zinc-400">
                    Type a song name or paste a YouTube link in the search bar and press Enter.
                  </p>
                ) : (
                  <TrackList
                    tracks={searchResults}
                    currentId={currentTrack?.id}
                    isPlaying={isPlaying}
                    isLiked={isLiked}
                    onPlay={(t) => playTrack(t, searchResults)}
                    onLike={toggleLike}
                    onQueue={addToQueue}
                  />
                )}
              </div>
            )}

            {tab === "lyrics" && (
              <div className="mx-auto max-w-2xl py-4">
                {!currentTrack ? (
                  <p className="text-center text-sm text-zinc-400">
                    Play a song to view synced lyrics.
                  </p>
                ) : lyricsLoading ? (
                  <div className="flex h-48 items-center justify-center text-zinc-400">
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    Fetching lyrics...
                  </div>
                ) : parsedLyrics.length > 0 ? (
                  <div className="space-y-4 py-8 text-center">
                    {parsedLyrics.map((line, i) => {
                      const active = i === activeLine;
                      return (
                        <p
                          key={`${line.time}-${i}`}
                          ref={active ? activeLyricRef : null}
                          onClick={() => {
                            if (audioRef.current) audioRef.current.currentTime = line.time;
                          }}
                          className={`cursor-pointer text-xl font-semibold transition-all duration-300 ${
                            active
                              ? "scale-105 text-white"
                              : "text-zinc-500 hover:text-zinc-300"
                          }`}
                        >
                          {line.text}
                        </p>
                      );
                    })}
                  </div>
                ) : lyrics?.plain ? (
                  <pre className="whitespace-pre-wrap text-center font-sans text-base leading-loose text-zinc-300">
                    {lyrics.plain}
                  </pre>
                ) : (
                  <p className="text-center text-sm text-zinc-400">
                    No lyrics found for &ldquo;{currentTrack.title}&rdquo;.
                  </p>
                )}
              </div>
            )}

            {tab === "queue" && (
              <div>
                <h2 className="mb-4 text-lg font-semibold">Up Next</h2>
                {queue.length === 0 ? (
                  <p className="text-sm text-zinc-400">Your queue is empty.</p>
                ) : (
                  <div className="space-y-1">
                    {queue.map((t, idx) => (
                      <div
                        key={`${t.id}-${idx}`}
                        onClick={() => playAtIndex(idx)}
                        className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 transition ${
                          idx === currentIndex
                            ? "bg-white/10 text-white"
                            : "hover:bg-white/5 text-zinc-300"
                        }`}
                      >
                        <span className="w-6 text-center text-xs text-zinc-500">
                          {idx === currentIndex && isPlaying ? "▶" : idx + 1}
                        </span>
                        {t.thumb && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={t.thumb} alt="" className="h-10 w-10 rounded object-cover" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{t.title}</p>
                          <p className="truncate text-xs text-zinc-400">{t.artist}</p>
                        </div>
                        <span className="text-xs text-zinc-500">{t.duration ?? ""}</span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setQueue((prev) => prev.filter((_, i) => i !== idx));
                            if (idx < currentIndex) setCurrentIndex((c) => c - 1);
                          }}
                          className="rounded p-1.5 text-zinc-500 hover:bg-white/10 hover:text-zinc-200"
                          title="Remove from queue"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === "liked" && (
              <div>
                <h2 className="mb-4 text-lg font-semibold">Liked Songs</h2>
                {liked.length === 0 ? (
                  <p className="text-sm text-zinc-400">Songs you like will appear here.</p>
                ) : (
                  <TrackList
                    tracks={liked}
                    currentId={currentTrack?.id}
                    isPlaying={isPlaying}
                    isLiked={isLiked}
                    onPlay={(t) => playTrack(t, liked)}
                    onLike={toggleLike}
                    onQueue={addToQueue}
                  />
                )}
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Bottom Player Bar */}
      <footer className="relative z-20 flex h-20 shrink-0 items-center justify-between border-t border-white/10 bg-zinc-950/90 px-5 backdrop-blur-xl">
        {/* Track Info */}
        <div className="flex w-72 min-w-0 items-center gap-3">
          {currentTrack ? (
            <>
              {currentTrack.thumb && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={currentTrack.thumb}
                  alt={currentTrack.title}
                  className="h-12 w-12 shrink-0 rounded-md object-cover shadow"
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-white">{currentTrack.title}</p>
                <p className="truncate text-xs text-zinc-400">{currentTrack.artist}</p>
              </div>
              <button
                onClick={() => toggleLike(currentTrack)}
                className={`rounded-full p-1.5 transition ${
                  isLiked(currentTrack.id)
                    ? "text-red-500"
                    : "text-zinc-400 hover:text-white"
                }`}
                title="Like"
              >
                <Heart
                  className={`h-4 w-4 ${isLiked(currentTrack.id) ? "fill-current" : ""}`}
                />
              </button>
            </>
          ) : (
            <p className="text-xs text-zinc-500">Nothing playing</p>
          )}
        </div>

        {/* Playback Controls + Seekbar */}
        <div className="flex max-w-xl flex-1 flex-col items-center gap-1.5 px-6">
          <div className="flex items-center gap-4">
            <button
              onClick={() => setShuffle((s) => !s)}
              className={`rounded p-1 transition ${
                shuffle ? "text-red-400" : "text-zinc-400 hover:text-white"
              }`}
              title="Shuffle"
            >
              <Shuffle className="h-4 w-4" />
            </button>
            <button
              onClick={handlePrev}
              className="rounded p-1 text-zinc-300 transition hover:text-white"
              title="Previous"
            >
              <SkipBack className="h-5 w-5 fill-current" />
            </button>
            <button
              onClick={togglePlayPause}
              disabled={!currentTrack}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black transition hover:scale-105 disabled:opacity-40"
              title={isPlaying ? "Pause" : "Play"}
            >
              {isBuffering ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 translate-x-0.5 fill-current" />
              )}
            </button>
            <button
              onClick={handleNext}
              className="rounded p-1 text-zinc-300 transition hover:text-white"
              title="Next"
            >
              <SkipForward className="h-5 w-5 fill-current" />
            </button>
            <button
              onClick={() =>
                setRepeat((r) => (r === "off" ? "all" : r === "all" ? "one" : "off"))
              }
              className={`rounded p-1 transition ${
                repeat !== "off" ? "text-red-400" : "text-zinc-400 hover:text-white"
              }`}
              title={`Repeat: ${repeat}`}
            >
              {repeat === "one" ? (
                <Repeat1 className="h-4 w-4" />
              ) : (
                <Repeat className="h-4 w-4" />
              )}
            </button>
          </div>

          <div className="flex w-full items-center gap-2.5 text-xs text-zinc-400">
            <span className="w-10 text-right tabular-nums">{formatTime(currentTime)}</span>
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.1}
              value={Math.min(currentTime, duration || 100)}
              onChange={(e) => {
                const val = parseFloat(e.target.value);
                setCurrentTime(val);
                if (audioRef.current) audioRef.current.currentTime = val;
              }}
              className="h-1 flex-1 cursor-pointer accent-red-500"
            />
            <span className="w-10 tabular-nums">{formatTime(duration)}</span>
          </div>
        </div>

        {/* Volume */}
        <div className="flex w-44 items-center justify-end gap-2">
          <button
            onClick={() => setMuted((m) => !m)}
            className="rounded p-1 text-zinc-400 hover:text-white"
            title={muted ? "Unmute" : "Mute"}
          >
            {muted || volume === 0 ? (
              <VolumeX className="h-4 w-4" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={muted ? 0 : volume}
            onChange={(e) => {
              setMuted(false);
              setVolume(parseFloat(e.target.value));
            }}
            className="h-1 w-24 cursor-pointer accent-white"
          />
        </div>
      </footer>

      {/* Toast */}
      {toast && (
        <div className="pointer-events-none fixed bottom-24 right-6 z-50 rounded-lg border border-white/10 bg-zinc-900/95 px-4 py-2 text-xs text-zinc-200 shadow-xl backdrop-blur">
          {toast}
        </div>
      )}
    </div>
  );
}

function TrackList({
  tracks,
  currentId,
  isPlaying,
  isLiked,
  onPlay,
  onLike,
  onQueue,
}: {
  tracks: Track[];
  currentId?: string;
  isPlaying: boolean;
  isLiked: (id: string) => boolean;
  onPlay: (t: Track) => void;
  onLike: (t: Track) => void;
  onQueue: (t: Track) => void;
}) {
  return (
    <div className="space-y-1">
      {tracks.map((track) => {
        const active = track.id === currentId;
        return (
          <div
            key={track.id}
            onClick={() => onPlay(track)}
            className={`group flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 transition ${
              active ? "bg-white/10 text-white" : "hover:bg-white/5 text-zinc-200"
            }`}
          >
            <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded bg-zinc-900">
              {track.thumb && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={track.thumb} alt="" className="h-full w-full object-cover" />
              )}
              <div
                className={`absolute inset-0 flex items-center justify-center bg-black/50 transition ${
                  active ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                }`}
              >
                {active && isPlaying ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="h-4 w-4 fill-current" />
                )}
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <p className={`truncate text-sm font-medium ${active ? "text-red-400" : ""}`}>
                {track.title}
              </p>
              <p className="truncate text-xs text-zinc-400">
                {track.artist}
                {track.album ? ` • ${track.album}` : ""}
              </p>
            </div>
            <span className="text-xs text-zinc-500">{track.duration ?? ""}</span>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onQueue(track);
              }}
              className="rounded p-1.5 text-zinc-400 opacity-0 transition hover:bg-white/10 hover:text-white group-hover:opacity-100"
              title="Add to queue"
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onLike(track);
              }}
              className={`rounded p-1.5 transition ${
                isLiked(track.id)
                  ? "text-red-500 opacity-100"
                  : "text-zinc-400 opacity-0 hover:text-white group-hover:opacity-100"
              }`}
              title="Like"
            >
              <Heart className={`h-4 w-4 ${isLiked(track.id) ? "fill-current" : ""}`} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
