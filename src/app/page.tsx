"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Compass,
  Eye,
  EyeOff,
  FolderPlus,
  Heart,
  Home,
  Library,
  Link2,
  ListMusic,
  ListPlus,
  Loader2,
  LogOut,
  Maximize2,
  Menu,
  Mic,
  Mic2,
  Minimize2,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  RotateCw,
  Search,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Snowflake,
  Trash2,
  User as UserIcon,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { AppLogo } from "@/components/AppLogo";
import { PlayerBarSnow, SnowOverlay } from "@/components/SnowEffect";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { activeLyricIndex, LyricLine, parseLrc } from "@/lib/lrc";
import { supabase } from "@/lib/supabase";
import {
  extractYouTubeId,
  fetchHomeFeed,
  fetchLyrics,
  fetchRadio,
  fetchSearchSuggestions,
  fetchSponsorBlock,
  getAudioBlobUrl,
  getStreamUrl,
  getTrackDuration,
  highResThumb,
  importPlaylistLink,
  isAndroid,
  isTauri,
  LyricsResult,
  prefetchStream,
  searchSongs,
  Shelf,
  SponsorSegment,
  Track,
} from "@/lib/tauri";

type Tab = "home" | "explore" | "library" | "search" | "queue" | "settings";
type RepeatMode = "off" | "all" | "one";

interface AndroidAudioBridge {
  playTrack: (
    url: string,
    title: string,
    artist: string,
    thumbUrl: string,
    durationMs: number,
    crossfadeSecs: number
  ) => void;
  togglePlayPause: () => void;
  pause: () => void;
  resume: () => void;
  seekTo: (secs: number) => void;
  setVolume: (vol: number) => void;
}

interface AndroidAudioEvent {
  type: "timeupdate" | "play" | "pause" | "ended" | "next" | "prev" | "error";
  currentTime?: number;
  duration?: number;
  message?: string;
}

function getAndroidAudio(): AndroidAudioBridge | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { AndroidAudio?: AndroidAudioBridge }).AndroidAudio ?? null;
}

interface Playlist {
  id: string;
  name: string;
  tracks: Track[];
  createdAt: number;
}

const MOODS = [
  "Energize",
  "Workout",
  "Feel good",
  "Commute",
  "Relax",
  "Party",
  "Romance",
  "Sad",
  "Focus",
  "Sleep",
];

function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "0:00";
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export default function App() {
  const [inTauri, setInTauri] = useState(true);
  const [tab, setTab] = useState<Tab>("home");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);

  // Data
  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [homeLoading, setHomeLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [activeMood, setActiveMood] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestedHits, setSuggestedHits] = useState<Track[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);
  const [searching, setSearching] = useState(false);
  const [listening, setListening] = useState(false);
  const searchSeqRef = useRef(0);
  const recognitionRef = useRef<unknown>(null);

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

  // Library & Playlists
  const [liked, setLiked] = useState<Track[]>([]);
  const [recentlyPlayed, setRecentlyPlayed] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [newPlaylistOpen, setNewPlaylistOpen] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [importLinkOpen, setImportLinkOpen] = useState(false);
  const [importUrl, setImportUrl] = useState("");
  const [importingPlaylist, setImportingPlaylist] = useState(false);
  const [playlistPickerTrack, setPlaylistPickerTrack] = useState<Track | null>(null);
  const [pickerNewName, setPickerNewName] = useState("");

  // Auth & Cloud Sync (Supabase)
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authDismissed, setAuthDismissed] = useState(false);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authPasswordConfirm, setAuthPasswordConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordConfirm, setShowPasswordConfirm] = useState(false);
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [authBusy, setAuthBusy] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaResetKey, setCaptchaResetKey] = useState(0);
  const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";

  const passwordChecks = useMemo(() => {
    const p = authPassword;
    return {
      minLength: p.length >= 8,
      hasLetter: /[A-Za-z]/.test(p),
      hasDigit: /[0-9]/.test(p),
      hasSpecial: /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?~`]/.test(p),
    };
  }, [authPassword]);

  const passwordValid =
    passwordChecks.minLength &&
    passwordChecks.hasLetter &&
    passwordChecks.hasDigit &&
    passwordChecks.hasSpecial;

  const switchAuthMode = (nextMode: "signin" | "signup") => {
    setAuthMode(nextMode);
    setAuthPassword("");
    setAuthPasswordConfirm("");
    setShowPassword(false);
    setShowPasswordConfirm(false);
    setCaptchaToken("");
    setCaptchaResetKey((k) => k + 1);
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;

    if (turnstileSiteKey && !captchaToken) {
      showToast("Please complete the CAPTCHA verification");
      return;
    }

    if (authMode === "signup") {
      if (!passwordValid) {
        showToast("Password must meet all requirements below");
        return;
      }
      if (authPassword !== authPasswordConfirm) {
        showToast("Passwords do not match");
        return;
      }
    }

    setAuthBusy(true);
    try {
      const options = captchaToken ? { captchaToken } : undefined;
      const { error } =
        authMode === "signin"
          ? await supabase.auth.signInWithPassword({
              email: authEmail.trim(),
              password: authPassword,
              options,
            })
          : await supabase.auth.signUp({
              email: authEmail.trim(),
              password: authPassword,
              options,
            });
      if (error) throw error;
      showToast(authMode === "signin" ? "Signed in & synced" : "Account created & synced!");
      setAuthPassword("");
      setAuthPasswordConfirm("");
      setShowPassword(false);
      setShowPasswordConfirm(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Authentication failed";
      showToast(msg);
    } finally {
      setAuthBusy(false);
      if (turnstileSiteKey) {
        setCaptchaToken("");
        setCaptchaResetKey((k) => k + 1);
      }
    }
  };

  const authSubmitLabel = authBusy
    ? "Please wait..."
    : authMode === "signin"
      ? "Sign in"
      : "Create account";

  const renderAuthFields = (compact = false) => {
    const inputClass = compact
      ? "apple-glass-pill w-full rounded-xl px-3.5 py-2 text-[13px] text-white placeholder-white/45 outline-none focus:ring-1 focus:ring-white/30"
      : "apple-glass-pill w-full rounded-xl px-4 py-2.5 text-[13.5px] text-white placeholder-white/45 outline-none focus:ring-1 focus:ring-white/30";

    if (authMode === "signin") {
      return (
        <>
          <input
            type="email"
            required
            value={authEmail}
            onChange={(e) => setAuthEmail(e.target.value)}
            placeholder="Email address"
            className={inputClass}
          />
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              required
              minLength={6}
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              placeholder="Password"
              className={`${inputClass} pr-10`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-white/55 hover:text-white"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <TurnstileWidget
            siteKey={turnstileSiteKey}
            resetKey={captchaResetKey}
            onToken={setCaptchaToken}
          />
        </>
      );
    }

    return (
      <div className="space-y-2.5">
        <input
          type="email"
          required
          value={authEmail}
          onChange={(e) => setAuthEmail(e.target.value)}
          placeholder="Email address"
          className={inputClass}
        />
        <div className="relative">
          <input
            type={showPassword ? "text" : "password"}
            required
            minLength={8}
            value={authPassword}
            onChange={(e) => setAuthPassword(e.target.value)}
            placeholder="Create password"
            className={`${inputClass} pr-10`}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-white/55 hover:text-white"
          >
            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
        <div className="relative">
          <input
            type={showPasswordConfirm ? "text" : "password"}
            required
            minLength={8}
            value={authPasswordConfirm}
            onChange={(e) => setAuthPasswordConfirm(e.target.value)}
            placeholder="Confirm password"
            className={`${inputClass} pr-10`}
          />
          <button
            type="button"
            onClick={() => setShowPasswordConfirm((v) => !v)}
            aria-label={showPasswordConfirm ? "Hide password" : "Show password"}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-white/55 hover:text-white"
          >
            {showPasswordConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
        <div className="rounded-xl bg-white/[0.04] p-2.5 text-[11.5px] text-white/65 space-y-1">
          <p className={passwordChecks.minLength ? "text-emerald-300" : ""}>
            {passwordChecks.minLength ? "✓" : "•"} At least 8 characters
          </p>
          <p className={passwordChecks.hasLetter ? "text-emerald-300" : ""}>
            {passwordChecks.hasLetter ? "✓" : "•"} Letters (A–Z, a–z)
          </p>
          <p className={passwordChecks.hasDigit ? "text-emerald-300" : ""}>
            {passwordChecks.hasDigit ? "✓" : "•"} Digits (0–9)
          </p>
          <p className={passwordChecks.hasSpecial ? "text-emerald-300" : ""}>
            {passwordChecks.hasSpecial ? "✓" : "•"} Special character (! @ # $ % ^ &amp; * _ + - =)
          </p>
          <p className="pt-1 text-[11px] font-medium text-amber-300/90">
            Important: Please do not forget your password — you&apos;ll need it to sign in on other devices.
          </p>
        </div>
        <TurnstileWidget
          siteKey={turnstileSiteKey}
          resetKey={captchaResetKey}
          onToken={setCaptchaToken}
        />
      </div>
    );
  };

  // Extras
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsExpanded, setLyricsExpanded] = useState(false);
  const [lyricsOffset, setLyricsOffset] = useState(0);
  const [segments, setSegments] = useState<SponsorSegment[]>([]);
  const [sponsorBlockEnabled, setSponsorBlockEnabled] = useState(true);
  const [snowEnabled, setSnowEnabled] = useState(true);
  const [crossfadeSecs, setCrossfadeSecs] = useState(4);
  const [toast, setToast] = useState<string | null>(null);

  const deckARef = useRef<HTMLAudioElement | null>(null);
  const deckBRef = useRef<HTMLAudioElement | null>(null);
  const activeDeckRef = useRef<"A" | "B">("A");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlsRef = useRef<{ A: string | null; B: string | null }>({ A: null, B: null });
  const fadeTimerRef = useRef<number | null>(null);
  const crossfadeTriggeredRef = useRef(false);
  const trueDurationRef = useRef<number | null>(null);
  const nativeLoadedRef = useRef(false);
  const activeLyricRef = useRef<HTMLParagraphElement | null>(null);
  const skippedRef = useRef<Set<string>>(new Set());

  const seekTo = useCallback((secs: number) => {
    setCurrentTime(secs);
    const androidAudio = getAndroidAudio();
    if (androidAudio && nativeLoadedRef.current) {
      androidAudio.seekTo(secs);
      return;
    }
    if (audioRef.current) {
      audioRef.current.currentTime = secs;
    }
  }, []);

  const cancelFade = useCallback(() => {
    if (fadeTimerRef.current !== null) {
      window.clearInterval(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
  }, []);

  const currentTrack = currentIndex >= 0 ? queue[currentIndex] ?? null : null;
  const selectedPlaylist = useMemo(
    () => playlists.find((p) => p.id === selectedPlaylistId) ?? null,
    [playlists, selectedPlaylistId]
  );

  const toggleSnow = useCallback(() => {
    setSnowEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("ytm_next_snow", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  const loadHome = useCallback(() => {
    if (!isTauri()) {
      setHomeLoading(false);
      return;
    }
    setHomeLoading(true);
    fetchHomeFeed()
      .then((data) => {
        setShelves(data);
        // Pre-warm the first few visible tracks for instant first click
        data[0]?.tracks.slice(0, 3).forEach((t) => prefetchStream(t.id));
      })
      .catch((err) => showToast(`Feed error: ${err}`))
      .finally(() => setHomeLoading(false));
  }, [showToast]);

  useEffect(() => {
    try {
      const savedLiked = localStorage.getItem("ytm_next_liked");
      if (savedLiked) setLiked(JSON.parse(savedLiked));
      const savedPlaylists = localStorage.getItem("ytm_next_playlists");
      if (savedPlaylists) setPlaylists(JSON.parse(savedPlaylists));
      const savedRecent = localStorage.getItem("ytm_next_recent");
      if (savedRecent) {
        const recentList = JSON.parse(savedRecent) as Track[];
        setRecentlyPlayed(recentList);
        if (recentList.length > 0) {
          setQueue(recentList);
          setCurrentIndex(0);
          if (recentList[0].durationSecs) {
            setDuration(recentList[0].durationSecs);
          }
          if (isTauri()) recentList.slice(0, 3).forEach((t) => prefetchStream(t.id));
        }
      }
      const savedSnow = localStorage.getItem("ytm_next_snow");
      if (savedSnow !== null) setSnowEnabled(savedSnow === "true");
      const savedFade = localStorage.getItem("ytm_next_crossfade");
      if (savedFade !== null) {
        const parsed = Number(savedFade);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 12) {
          setCrossfadeSecs(parsed);
        }
      }
    } catch {
      // ignore
    }

    const tauri = isTauri();
    setInTauri(tauri);
    if (!tauri) {
      setHomeLoading(false);
      return;
    }
    loadHome();
  }, [loadHome]);

  // Load & subscribe to Supabase Auth + per-user Cloud Library
  useEffect(() => {
    if (!supabase) return;
    const client = supabase;

    const loadCloudLibrary = async (u: User) => {
      const { data, error } = await client
        .from("user_library")
        .select("playlists, liked")
        .eq("user_id", u.id)
        .maybeSingle();

      if (error) return;
      if (data) {
        const cloudPlaylists = (data.playlists as Playlist[]) ?? [];
        const cloudLiked = (data.liked as Track[]) ?? [];
        setPlaylists(cloudPlaylists);
        setLiked(cloudLiked);
        try {
          localStorage.setItem("ytm_next_playlists", JSON.stringify(cloudPlaylists));
          localStorage.setItem("ytm_next_liked", JSON.stringify(cloudLiked));
        } catch {
          // ignore
        }
      } else {
        // Seed new user's cloud row from current local library
        const localPl = JSON.parse(localStorage.getItem("ytm_next_playlists") || "[]");
        const localLk = JSON.parse(localStorage.getItem("ytm_next_liked") || "[]");
        await client.from("user_library").upsert({
          user_id: u.id,
          playlists: localPl,
          liked: localLk,
          updated_at: new Date().toISOString(),
        });
      }
    };

    client.auth
      .getSession()
      .then(({ data }) => {
        const u = data.session?.user ?? null;
        setUser(u);
        if (u) loadCloudLibrary(u);
      })
      .finally(() => setAuthChecked(true));

    const { data: sub } = client.auth.onAuthStateChange((_event, session) => {
      const u = session?.user ?? null;
      setUser(u);
      if (u) loadCloudLibrary(u);
    });

    return () => sub.subscription.unsubscribe();
  }, []);

  const syncCloud = useCallback(
    (nextPlaylists: Playlist[], nextLiked: Track[]) => {
      if (!supabase || !user) return;
      supabase
        .from("user_library")
        .upsert({
          user_id: user.id,
          playlists: nextPlaylists,
          liked: nextLiked,
          updated_at: new Date().toISOString(),
        })
        .then(() => {});
    },
    [user]
  );

  const savePlaylists = useCallback(
    (next: Playlist[]) => {
      setPlaylists(next);
      try {
        localStorage.setItem("ytm_next_playlists", JSON.stringify(next));
      } catch {
        // ignore
      }
      syncCloud(next, liked);
    },
    [liked, syncCloud]
  );

  const createPlaylist = useCallback(
    (name: string, initialTrack?: Track) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const created: Playlist = {
        id: `pl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: trimmed,
        tracks: initialTrack ? [initialTrack] : [],
        createdAt: Date.now(),
      };
      savePlaylists([created, ...playlists]);
      showToast(
        initialTrack
          ? "Song uploaded"
          : `Created playlist "${trimmed}"`
      );
    },
    [playlists, savePlaylists, showToast]
  );

  const toggleTrackInPlaylist = useCallback(
    (playlistId: string, track: Track) => {
      const next = playlists.map((p) => {
        if (p.id !== playlistId) return p;
        const exists = p.tracks.some((t) => t.id === track.id);
        showToast(
          exists
            ? `Removed from "${p.name}"`
            : "Song uploaded"
        );
        return {
          ...p,
          tracks: exists
            ? p.tracks.filter((t) => t.id !== track.id)
            : [...p.tracks, track],
        };
      });
      savePlaylists(next);
    },
    [playlists, savePlaylists, showToast]
  );

  const deletePlaylist = useCallback(
    (playlistId: string) => {
      const target = playlists.find((p) => p.id === playlistId);
      savePlaylists(playlists.filter((p) => p.id !== playlistId));
      if (selectedPlaylistId === playlistId) setSelectedPlaylistId(null);
      if (target) showToast(`Deleted "${target.name}"`);
    },
    [playlists, savePlaylists, selectedPlaylistId, showToast]
  );

  const toggleLike = useCallback(
    (track: Track) => {
      setLiked((prev) => {
        const exists = prev.some((t) => t.id === track.id);
        const next = exists ? prev.filter((t) => t.id !== track.id) : [track, ...prev];
        try {
          localStorage.setItem("ytm_next_liked", JSON.stringify(next));
        } catch {
          // ignore
        }
        syncCloud(playlists, next);
        return next;
      });
    },
    [playlists, syncCloud]
  );

  const isLiked = useCallback(
    (id: string) => liked.some((t) => t.id === id),
    [liked]
  );

  useEffect(() => {
    if (!currentTrack || !inTauri) {
      setLyrics(null);
      setSegments([]);
      return;
    }
    skippedRef.current.clear();
    setLyricsOffset(0);
    setLyricsLoading(true);
    fetchLyrics({
      ...currentTrack,
      durationSecs:
        currentTrack.durationSecs ??
        (trueDurationRef.current && trueDurationRef.current > 0
          ? Math.round(trueDurationRef.current)
          : undefined),
    })
      .then((res) => setLyrics(res))
      .catch(() => setLyrics(null))
      .finally(() => setLyricsLoading(false));

    fetchSponsorBlock(currentTrack.id)
      .then((segs) => setSegments(segs))
      .catch(() => setSegments([]));

    // Prefetch next 2 tracks in queue for instant skips / gapless transitions
    for (let offset = 1; offset <= 2; offset++) {
      const next = queue[currentIndex + offset];
      if (next) prefetchStream(next.id);
    }
  }, [currentIndex, currentTrack, inTauri, queue]);

  const loadAndPlay = useCallback(
    async (track: Track) => {
      const currentDeck = activeDeckRef.current;
      const currentAudio = currentDeck === "A" ? deckARef.current : deckBRef.current;
      if (!currentAudio) return;
      if (!inTauri) {
        showToast("Open via Tauri (`npm run tauri dev`) to stream audio.");
        return;
      }
      cancelFade();
      crossfadeTriggeredRef.current = false;
      const shouldCrossfade =
        crossfadeSecs > 0 && !currentAudio.paused && Boolean(currentAudio.src);
      const nextDeck: "A" | "B" = shouldCrossfade
        ? currentDeck === "A"
          ? "B"
          : "A"
        : currentDeck;
      const targetAudio = nextDeck === "A" ? deckARef.current : deckBRef.current;
      if (!targetAudio) return;

      setIsBuffering(true);
      setCurrentTime(0);
      trueDurationRef.current = track.durationSecs ?? null;
      setDuration(track.durationSecs ?? 0);
      try {
        const androidAudio = getAndroidAudio();
        if (androidAudio) {
          const [streamUrl, resolvedDur] = await Promise.all([
            getStreamUrl(track.id),
            getTrackDuration(track.id).catch(() => null),
          ]);
          const effectiveDur =
            resolvedDur && resolvedDur > 0 ? resolvedDur : track.durationSecs ?? 0;
          if (effectiveDur > 0) {
            trueDurationRef.current = effectiveDur;
            setDuration(effectiveDur);
          }
          nativeLoadedRef.current = true;
          androidAudio.setVolume(muted ? 0 : volume);
          androidAudio.playTrack(
            streamUrl,
            track.title,
            track.artist,
            highResThumb(track.thumb, 512) ?? track.thumb ?? "",
            Math.round(effectiveDur * 1000),
            crossfadeSecs
          );
          setIsPlaying(true);
          setRecentlyPlayed((prev) => {
            const next = [track, ...prev.filter((t) => t.id !== track.id)].slice(0, 20);
            try {
              localStorage.setItem("ytm_next_recent", JSON.stringify(next));
            } catch {
              // ignore
            }
            return next;
          });
          return;
        }

        const [streamUrl, resolvedDur] = await Promise.all([
          isAndroid() ? getAudioBlobUrl(track.id) : getStreamUrl(track.id),
          getTrackDuration(track.id).catch(() => null),
        ]);
        if (resolvedDur && resolvedDur > 0) {
          trueDurationRef.current = resolvedDur;
          setDuration(resolvedDur);
        }
        if (blobUrlsRef.current[nextDeck]) {
          URL.revokeObjectURL(blobUrlsRef.current[nextDeck]!);
          blobUrlsRef.current[nextDeck] = null;
        }
        if (streamUrl.startsWith("blob:")) {
          blobUrlsRef.current[nextDeck] = streamUrl;
        }

        const targetVol = muted ? 0 : volume;
        targetAudio.src = streamUrl;
        targetAudio.volume = shouldCrossfade ? 0 : targetVol;

        try {
          await targetAudio.play();
        } catch {
          // Fallback to IPC Blob if localhost HTTP stream failed
          if (!streamUrl.startsWith("blob:")) {
            const fallbackUrl = await getAudioBlobUrl(track.id);
            blobUrlsRef.current[nextDeck] = fallbackUrl;
            targetAudio.src = fallbackUrl;
            await targetAudio.play();
          } else {
            throw new Error("Could not decode audio stream");
          }
        }

        activeDeckRef.current = nextDeck;
        audioRef.current = targetAudio;

        if (shouldCrossfade && currentAudio !== targetAudio) {
          const outDeck = currentDeck;
          const outStartVol = currentAudio.volume;
          const steps = Math.max(10, Math.round((crossfadeSecs * 1000) / 50));
          let step = 0;
          fadeTimerRef.current = window.setInterval(() => {
            step += 1;
            const ratio = Math.min(1, step / steps);
            targetAudio.volume = targetVol * ratio;
            currentAudio.volume = outStartVol * (1 - ratio);
            if (ratio >= 1) {
              cancelFade();
              currentAudio.pause();
              currentAudio.removeAttribute("src");
              currentAudio.load();
              if (blobUrlsRef.current[outDeck]) {
                URL.revokeObjectURL(blobUrlsRef.current[outDeck]!);
                blobUrlsRef.current[outDeck] = null;
              }
            }
          }, 50);
        } else {
          const otherDeck: "A" | "B" = nextDeck === "A" ? "B" : "A";
          const otherAudio = otherDeck === "A" ? deckARef.current : deckBRef.current;
          if (otherAudio) {
            otherAudio.pause();
            otherAudio.removeAttribute("src");
            otherAudio.load();
          }
        }

        setIsPlaying(true);
        setRecentlyPlayed((prev) => {
          const next = [track, ...prev.filter((t) => t.id !== track.id)].slice(0, 20);
          try {
            localStorage.setItem("ytm_next_recent", JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      } catch (err) {
        setIsPlaying(false);
        showToast(`Playback failed: ${err}`);
      } finally {
        setIsBuffering(false);
      }
    },
    [cancelFade, crossfadeSecs, inTauri, muted, showToast, volume]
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
    if (repeat === "one") {
      const androidAudio = getAndroidAudio();
      if (androidAudio && nativeLoadedRef.current) {
        seekTo(0);
        androidAudio.resume();
        return;
      }
      if (audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current.play();
        return;
      }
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
  }, [currentIndex, playAtIndex, queue.length, repeat, seekTo, shuffle]);

  const handlePrev = useCallback(() => {
    const androidAudio = getAndroidAudio();
    if (androidAudio && nativeLoadedRef.current) {
      if (currentTime > 3) {
        seekTo(0);
        return;
      }
    } else if (audioRef.current && audioRef.current.currentTime > 3) {
      audioRef.current.currentTime = 0;
      return;
    }
    if (currentIndex > 0) {
      playAtIndex(currentIndex - 1);
    } else if (repeat === "all" && queue.length > 0) {
      playAtIndex(queue.length - 1);
    }
  }, [currentIndex, currentTime, playAtIndex, queue.length, repeat, seekTo]);

  const togglePlayPause = useCallback(() => {
    if (!currentTrack) return;
    const androidAudio = getAndroidAudio();
    if (androidAudio) {
      if (!nativeLoadedRef.current) {
        loadAndPlay(currentTrack);
        return;
      }
      androidAudio.togglePlayPause();
      return;
    }
    if (!audioRef.current) return;
    if (!audioRef.current.src) {
      loadAndPlay(currentTrack);
      return;
    }
    if (audioRef.current.paused) {
      audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      cancelFade();
      audioRef.current.pause();
      const other = activeDeckRef.current === "A" ? deckBRef.current : deckARef.current;
      other?.pause();
      setIsPlaying(false);
    }
  }, [cancelFade, currentTrack, loadAndPlay]);

  useEffect(() => {
    cancelFade();
    const vol = muted ? 0 : volume;
    const androidAudio = getAndroidAudio();
    if (androidAudio) {
      androidAudio.setVolume(vol);
    }
    if (audioRef.current) {
      audioRef.current.volume = vol;
    }
  }, [cancelFade, volume, muted]);

  const handleNextRef = useRef(handleNext);
  handleNextRef.current = handleNext;
  const handlePrevRef = useRef(handlePrev);
  handlePrevRef.current = handlePrev;

  useEffect(() => {
    if (!getAndroidAudio()) return;
    const win = window as unknown as {
      __androidAudioEvent?: (ev: AndroidAudioEvent) => void;
    };
    win.__androidAudioEvent = (ev: AndroidAudioEvent) => {
      if (ev.type === "timeupdate") {
        const t = ev.currentTime ?? 0;
        setCurrentTime(t);
        const evDur = ev.duration ?? 0;
        const known = trueDurationRef.current;
        if (known && known > 0) {
          setDuration(known);
        } else if (evDur > 0) {
          setDuration(evDur);
        }
        if (sponsorBlockEnabled) {
          for (const seg of segments) {
            const key = `${seg.start}-${seg.end}`;
            if (t >= seg.start && t < seg.end - 0.5 && !skippedRef.current.has(key)) {
              skippedRef.current.add(key);
              seekTo(seg.end);
              showToast(`Skipped ${seg.category.replace("_", " ")}`);
              break;
            }
          }
        }
        const effectiveDur = known && known > 0 ? known : evDur;
        if (
          crossfadeSecs > 0 &&
          repeat !== "one" &&
          !crossfadeTriggeredRef.current &&
          effectiveDur > crossfadeSecs + 4 &&
          t >= effectiveDur - crossfadeSecs
        ) {
          crossfadeTriggeredRef.current = true;
          handleNextRef.current();
        }
      } else if (ev.type === "play") {
        setIsBuffering(false);
        setIsPlaying(true);
      } else if (ev.type === "pause") {
        setIsPlaying(false);
      } else if (ev.type === "ended" || ev.type === "next") {
        handleNextRef.current();
      } else if (ev.type === "prev") {
        handlePrevRef.current();
      } else if (ev.type === "error") {
        setIsPlaying(false);
        setIsBuffering(false);
        showToast(ev.message || "Playback error");
      }
    };
    return () => {
      delete win.__androidAudioEvent;
    };
  }, [crossfadeSecs, repeat, seekTo, segments, showToast, sponsorBlockEnabled]);

  useEffect(() => {
    if (!currentTrack || typeof navigator === "undefined" || !("mediaSession" in navigator)) {
      return;
    }
    const thumb = currentTrack.thumb
      ? highResThumb(currentTrack.thumb, 512) ?? currentTrack.thumb
      : undefined;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentTrack.title,
      artist: currentTrack.artist,
      album: currentTrack.album ?? undefined,
      artwork: thumb ? [{ src: thumb, sizes: "512x512", type: "image/jpeg" }] : [],
    });
    navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
    navigator.mediaSession.setActionHandler("play", togglePlayPause);
    navigator.mediaSession.setActionHandler("pause", togglePlayPause);
    navigator.mediaSession.setActionHandler("previoustrack", handlePrev);
    navigator.mediaSession.setActionHandler("nexttrack", handleNext);
    navigator.mediaSession.setActionHandler("seekto", (details) => {
      if (details.seekTime !== undefined && audioRef.current) {
        audioRef.current.currentTime = details.seekTime;
        setCurrentTime(details.seekTime);
      }
    });
  }, [currentTrack, handleNext, handlePrev, isPlaying, togglePlayPause]);

  // Android hardware/gesture Back button support via History API
  const hasSubView = Boolean(
    playlistPickerTrack ||
      lyricsExpanded ||
      nowPlayingOpen ||
      selectedPlaylistId ||
      tab !== "home"
  );
  const backSentinelRef = useRef(false);

  useEffect(() => {
    if (hasSubView && !backSentinelRef.current) {
      window.history.pushState({ ytmSubView: true }, "");
      backSentinelRef.current = true;
    } else if (!hasSubView) {
      backSentinelRef.current = false;
    }
  }, [hasSubView]);

  useEffect(() => {
    const onPopState = () => {
      backSentinelRef.current = false;
      if (playlistPickerTrack) {
        setPlaylistPickerTrack(null);
      } else if (lyricsExpanded) {
        setLyricsExpanded(false);
      } else if (nowPlayingOpen) {
        setNowPlayingOpen(false);
      } else if (selectedPlaylistId) {
        setSelectedPlaylistId(null);
      } else if (tab !== "home") {
        setTab("home");
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [lyricsExpanded, nowPlayingOpen, playlistPickerTrack, selectedPlaylistId, tab]);

  // Global Spacebar play/pause shortcut (ignored when typing in inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      togglePlayPause();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePlayPause]);

  const runSearch = useCallback(
    async (term: string, switchTab = true) => {
      const q = term.trim();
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
        if (switchTab) showToast("Search requires the Tauri desktop shell.");
        return;
      }

      const seq = ++searchSeqRef.current;
      if (switchTab) {
        setNowPlayingOpen(false);
        setTab("search");
      }
      setSearching(true);
      try {
        const [results, sug] = await Promise.all([
          searchSongs(q),
          fetchSearchSuggestions(q).catch(() => ({ suggestions: [], hits: [] })),
        ]);
        if (seq !== searchSeqRef.current) return;
        setSearchResults(results);
        setSuggestions(sug.suggestions);
        setSuggestedHits(sug.hits);
        results.slice(0, 2).forEach((t) => prefetchStream(t.id));
      } catch (err) {
        if (seq === searchSeqRef.current && switchTab) {
          showToast(`Search failed: ${err}`);
        }
      } finally {
        if (seq === searchSeqRef.current) setSearching(false);
      }
    },
    [inTauri, playTrack, showToast]
  );

  // Live debounced search + recommendations as user types
  useEffect(() => {
    const q = query.trim();
    if (!q || extractYouTubeId(q)) {
      setSuggestions([]);
      setSuggestedHits([]);
      return;
    }
    if (!inTauri || q.length < 2) return;

    const timer = setTimeout(() => {
      runSearch(q, true);
    }, 260);
    return () => clearTimeout(timer);
  }, [inTauri, query, runSearch]);

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActiveMood(null);
    setSearchFocused(false);
    await runSearch(query, true);
  };

  const handleMoodClick = async (mood: string) => {
    setActiveMood(mood);
    setQuery(`${mood} music`);
    await runSearch(`${mood} music`);
  };

  const toggleVoiceSearch = useCallback(() => {
    type SpeechRecCtor = new () => {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: (() => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecCtor;
      webkitSpeechRecognition?: SpeechRecCtor;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast("Voice search is not supported on this device");
      return;
    }

    if (listening && recognitionRef.current) {
      (recognitionRef.current as { stop: () => void }).stop();
      setListening(false);
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = "en-US";
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.onresult = (event) => {
        let transcript = "";
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        if (transcript.trim()) {
          setQuery(transcript.trim());
        }
      };
      rec.onerror = () => {
        setListening(false);
        showToast("Could not access microphone");
      };
      rec.onend = () => {
        setListening(false);
      };
      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      showToast("Voice search unavailable");
    }
  }, [listening, showToast]);

  const parsedLyrics: LyricLine[] = useMemo(() => {
    if (!lyrics?.synced) return [];
    return parseLrc(lyrics.synced);
  }, [lyrics]);

  const activeLine = useMemo(
    () => activeLyricIndex(parsedLyrics, currentTime + lyricsOffset),
    [parsedLyrics, currentTime, lyricsOffset]
  );

  useEffect(() => {
    if (nowPlayingOpen && activeLyricRef.current) {
      activeLyricRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeLine, nowPlayingOpen]);

  const addToQueue = (track: Track) => {
    setQueue((prev) => [...prev, track]);
    showToast(`Added "${track.title}" to queue`);
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#080b14] text-white">
      {/* Hidden dual-deck audio elements for gapless crossfade */}
      {(["A", "B"] as const).map((deck) => (
        <audio
          key={deck}
          ref={(el) => {
            if (deck === "A") {
              deckARef.current = el;
              if (activeDeckRef.current === "A") audioRef.current = el;
            } else {
              deckBRef.current = el;
              if (activeDeckRef.current === "B") audioRef.current = el;
            }
          }}
          onTimeUpdate={(e) => {
            if (activeDeckRef.current !== deck) return;
            const el = e.currentTarget;
            const t = el.currentTime;
            setCurrentTime(t);
            if (sponsorBlockEnabled) {
              for (const seg of segments) {
                const key = `${seg.start}-${seg.end}`;
                if (t >= seg.start && t < seg.end - 0.5 && !skippedRef.current.has(key)) {
                  skippedRef.current.add(key);
                  el.currentTime = seg.end;
                  showToast(`Skipped ${seg.category.replace("_", " ")}`);
                  break;
                }
              }
            }
            if (
              crossfadeSecs > 0 &&
              repeat !== "one" &&
              !crossfadeTriggeredRef.current &&
              duration > crossfadeSecs + 4 &&
              t >= duration - crossfadeSecs
            ) {
              crossfadeTriggeredRef.current = true;
              handleNext();
            }
          }}
          onLoadedMetadata={(e) => {
            if (activeDeckRef.current !== deck) return;
            const el = e.currentTarget;
            if (!Number.isFinite(el.duration)) return;
            const mediaDur = el.duration;
            const known = trueDurationRef.current;
            // Ignore 2x container duration bug on YouTube DASH AAC streams
            if (known && known > 0 && mediaDur > known * 1.35) {
              setDuration(known);
            } else {
              setDuration(mediaDur);
            }
          }}
          onEnded={() => {
            if (activeDeckRef.current === deck) handleNext();
          }}
          onWaiting={() => {
            if (activeDeckRef.current === deck) setIsBuffering(true);
          }}
          onPlaying={() => {
            if (activeDeckRef.current === deck) {
              setIsBuffering(false);
              setIsPlaying(true);
            }
          }}
          onPause={() => {
            if (activeDeckRef.current === deck) setIsPlaying(false);
          }}
        />
      ))}

      {/* Rich Luminous Ambient Backdrop (feeds Apple vibrancy glass) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 14% 84%, rgba(210, 92, 52, 0.52), transparent 48%), radial-gradient(circle at 86% 18%, rgba(42, 108, 224, 0.58), transparent 52%), radial-gradient(circle at 50% 50%, rgba(124, 58, 237, 0.22), transparent 60%), linear-gradient(135deg, #090e1c 0%, #101b36 50%, #1d1218 100%)",
          }}
        />
        {currentTrack?.thumb && (
          <div
            className="absolute inset-0 scale-125 opacity-60 blur-[100px] saturate-[1.8] transition-all duration-1000"
            style={{
              backgroundImage: `url(${highResThumb(currentTrack.thumb, 600)})`,
              backgroundSize: "cover",
              backgroundPosition: "center",
            }}
          />
        )}
        <div className="absolute inset-0 bg-black/20" />
      </div>

      {/* Falling Snow Particles */}
      <SnowOverlay enabled={snowEnabled} />

      {/* Main Window Area (Sidebar + Content) */}
      <div className="relative z-10 flex min-h-0 flex-1">
        {/* Apple Vibrancy Sidebar (Desktop) */}
        <aside
          className={`apple-glass-sidebar hidden shrink-0 flex-col transition-all duration-200 md:flex ${
            sidebarOpen ? "w-52 px-3 py-3.5" : "w-16 items-center px-2 py-3.5"
          }`}
        >
          {/* Brand Row */}
          <div
            className={`mb-5 flex items-center gap-2.5 px-1.5 ${
              sidebarOpen ? "" : "justify-center"
            }`}
            data-tauri-drag-region
          >
            <button
              onClick={() => setSidebarOpen((o) => !o)}
              className="rounded-lg p-1.5 text-white/75 transition hover:bg-white/10 hover:text-white"
              title="Toggle sidebar"
            >
              <Menu className="h-4 w-4" />
            </button>
            <AppLogo className="h-6 w-6 shrink-0 drop-shadow-md" />
            {sidebarOpen && (
              <span className="text-[15px] font-semibold tracking-tight text-white">
                Music
              </span>
            )}
          </div>

          {/* Primary Nav */}
          <nav className="space-y-1">
            {(
              [
                { id: "home", label: "Home", icon: Home },
                { id: "explore", label: "Explore", icon: Compass },
                { id: "library", label: "Library", icon: Library },
                { id: "queue", label: "Up Next", icon: ListMusic },
              ] as const
            ).map(({ id, label, icon: Icon }) => {
              const active = !nowPlayingOpen && tab === id;
              return (
                <button
                  key={id}
                  onClick={() => {
                    setNowPlayingOpen(false);
                    if (id === "library") setSelectedPlaylistId(null);
                    setTab(id);
                  }}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-medium transition ${
                    active
                      ? "apple-glass-pill text-white"
                      : "text-white/65 hover:bg-white/[0.07] hover:text-white"
                  } ${sidebarOpen ? "" : "justify-center px-0"}`}
                  title={label}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {sidebarOpen && <span>{label}</span>}
                </button>
              );
            })}
          </nav>

          {/* Quick Playlist List in Sidebar */}
          {sidebarOpen && playlists.length > 0 && (
            <div className="mt-6 min-h-0 flex-1 overflow-y-auto">
              <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-white/35">
                Playlists
              </p>
              <div className="space-y-0.5">
                {playlists.map((pl) => {
                  const active =
                    !nowPlayingOpen && tab === "library" && selectedPlaylistId === pl.id;
                  return (
                    <button
                      key={pl.id}
                      onClick={() => {
                        setNowPlayingOpen(false);
                        setSelectedPlaylistId(pl.id);
                        setTab("library");
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-left text-[12.5px] transition ${
                        active
                          ? "bg-white/[0.12] font-medium text-white"
                          : "text-white/60 hover:bg-white/[0.06] hover:text-white"
                      }`}
                    >
                      <Music2 className="h-3.5 w-3.5 shrink-0 text-white/45" />
                      <span className="truncate">{pl.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bottom Account & Settings */}
          <div className="mt-auto space-y-1 pt-4">
            <button
              onClick={() => {
                setNowPlayingOpen(false);
                setTab("settings");
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-medium transition ${
                sidebarOpen ? "" : "justify-center px-0"
              } text-white/60 hover:bg-white/[0.07] hover:text-white`}
              title={user?.email ?? "Sign in"}
            >
              <UserIcon className="h-4 w-4 shrink-0" />
              {sidebarOpen && (
                <span className="truncate">
                  {user ? user.email : "Sign in"}
                </span>
              )}
            </button>
            <button
              onClick={() => {
                setNowPlayingOpen(false);
                setTab("settings");
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-medium transition ${
                !nowPlayingOpen && tab === "settings"
                  ? "apple-glass-pill text-white"
                  : "text-white/60 hover:bg-white/[0.07] hover:text-white"
              } ${sidebarOpen ? "" : "justify-center px-0"}`}
              title="Settings"
            >
              <Settings className="h-4 w-4 shrink-0" />
              {sidebarOpen && <span>Settings</span>}
            </button>
          </div>
        </aside>

        {/* Right Area: Top Bar + Browse Content */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          {/* Top Navigation + Frosted Pill Search Bar */}
          <header
            data-tauri-drag-region
            className="flex shrink-0 items-center justify-between gap-2 px-4 pt-[max(2.25rem,env(safe-area-inset-top))] pb-2.5 md:h-14 md:px-6 md:py-0"
          >
            <div className="flex flex-1 items-center gap-2.5 md:gap-3">
              <div className="flex items-center gap-2 md:hidden">
                <AppLogo className="h-6 w-6 shrink-0" />
              </div>
              <div className="hidden items-center gap-1 text-white/65 md:flex">
                <button
                  onClick={() => setTab("home")}
                  className="rounded-full p-1.5 transition hover:bg-white/10 hover:text-white"
                  title="Back"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  onClick={() => setTab("search")}
                  className="rounded-full p-1.5 transition hover:bg-white/10 hover:text-white"
                  title="Forward"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
                <button
                  onClick={loadHome}
                  className="rounded-full p-1.5 transition hover:bg-white/10 hover:text-white"
                  title="Refresh"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                </button>
              </div>

              <form onSubmit={handleSearchSubmit} className="relative w-full max-w-md">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/55" />
                <input
                  type="text"
                  value={query}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setTimeout(() => setSearchFocused(false), 160)}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search songs, albums, artists"
                  className="apple-glass-pill w-full rounded-full py-1.5 pl-9 pr-14 text-[13px] text-white placeholder-white/50 outline-none transition focus:bg-white/[0.14] focus:ring-1 focus:ring-white/30"
                />
                <button
                  type="button"
                  onClick={toggleVoiceSearch}
                  className={`absolute top-1/2 -translate-y-1/2 rounded-full p-1 transition ${
                    query ? "right-8" : "right-2.5"
                  } ${
                    listening
                      ? "animate-pulse bg-[#fa2d48]/20 text-[#fa2d48]"
                      : "text-white/50 hover:text-white"
                  }`}
                  title={listening ? "Stop listening" : "Voice search"}
                  aria-label="Voice search"
                >
                  <Mic className="h-3.5 w-3.5" />
                </button>
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setSuggestions([]);
                      setSuggestedHits([]);
                      setSearchResults([]);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-white/45 hover:text-white"
                    aria-label="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}

                {/* Search Recommendations Dropdown */}
                {searchFocused &&
                  query.trim().length >= 2 &&
                  (suggestions.length > 0 || suggestedHits.length > 0) && (
                    <div className="apple-glass-modal absolute left-0 right-0 top-10 z-50 overflow-hidden rounded-2xl p-2">
                      {suggestions.slice(0, 5).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setQuery(s);
                            setSearchFocused(false);
                            runSearch(s, true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] text-white/85 transition hover:bg-white/[0.1] hover:text-white"
                        >
                          <Search className="h-3.5 w-3.5 shrink-0 text-white/45" />
                          <span className="truncate">{s}</span>
                        </button>
                      ))}
                      {suggestedHits.length > 0 && (
                        <div className="mt-1 border-t border-white/10 pt-1">
                          {suggestedHits.slice(0, 2).map((hit) => (
                            <button
                              key={hit.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setSearchFocused(false);
                                playTrack(hit);
                              }}
                              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-1.5 text-left transition hover:bg-white/[0.1]"
                            >
                              {hit.thumb && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={highResThumb(hit.thumb, 120)}
                                  alt=""
                                  className="h-8 w-8 rounded-md object-cover"
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-[12.5px] font-medium text-white">
                                  {hit.title}
                                </p>
                                <p className="truncate text-[11px] text-white/55">
                                  {hit.artist}
                                </p>
                              </div>
                              <Play className="h-3.5 w-3.5 shrink-0 fill-current text-white/60" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
              </form>
            </div>

            {!inTauri && (
              <span className="apple-glass-pill rounded-full px-3 py-1 text-[11px] text-amber-200">
                Preview Mode — run <code className="font-mono">npm run tauri dev</code>
              </span>
            )}
          </header>

          {/* Main Scrollable Content */}
          <main className="flex-1 overflow-y-auto px-4 pb-6 md:px-6 md:pb-8">
            {tab === "home" && (
              <div className="space-y-7">
                {/* Mood Filter Pills */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {MOODS.map((mood) => {
                    const active = activeMood === mood;
                    return (
                      <button
                        key={mood}
                        onClick={() => handleMoodClick(mood)}
                        className={`apple-glass-pill rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                          active
                            ? "bg-white/25 text-white ring-1 ring-white/35"
                            : "text-white/80 hover:bg-white/[0.16] hover:text-white"
                        }`}
                      >
                        {mood}
                      </button>
                    );
                  })}
                </div>

                {/* Recently Played Shelf (All Platforms) */}
                {recentlyPlayed.length > 0 && (
                  <ShelfCarousel
                    shelf={{ title: "Recently Played", tracks: recentlyPlayed }}
                    onPlay={(track) => playTrack(track, recentlyPlayed)}
                  />
                )}

                {/* User Playlists Shelf (All Platforms) */}
                {playlists.length > 0 && (
                  <section>
                    <h2 className="mb-3 text-[20px] font-bold tracking-tight text-white">
                      Your Playlists
                    </h2>
                    <div
                      className="flex gap-4 overflow-x-auto pb-2"
                      style={{ scrollbarWidth: "none" }}
                    >
                      {playlists.map((pl) => (
                        <div
                          key={pl.id}
                          onClick={() => {
                            setSelectedPlaylistId(pl.id);
                            setTab("library");
                          }}
                          className="group w-40 shrink-0 cursor-pointer"
                        >
                          <div className="apple-glass-surface relative aspect-square overflow-hidden rounded-2xl">
                            {pl.tracks[0]?.thumb ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={highResThumb(pl.tracks[0].thumb, 400)}
                                alt={pl.name}
                                className="h-full w-full object-cover transition duration-300 group-hover:scale-105 group-hover:brightness-75"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center">
                                <Music2 className="h-10 w-10 text-white/35" />
                              </div>
                            )}
                            {pl.tracks.length > 0 && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  playTrack(pl.tracks[0], pl.tracks);
                                }}
                                className="absolute bottom-2.5 right-2.5 flex h-9 w-9 items-center justify-center rounded-full bg-white text-black opacity-0 shadow-xl transition duration-200 group-hover:opacity-100"
                                title="Play playlist"
                              >
                                <Play className="h-4 w-4 translate-x-0.5 fill-current" />
                              </button>
                            )}
                          </div>
                          <p className="mt-2 truncate text-[13px] font-semibold text-white">
                            {pl.name}
                          </p>
                          <p className="truncate text-[12px] text-white/55">
                            {pl.tracks.length}{" "}
                            {pl.tracks.length === 1 ? "song" : "songs"}
                          </p>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {homeLoading ? (
                  <div className="flex h-64 items-center justify-center text-white/65">
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    Loading your music feed...
                  </div>
                ) : shelves.length === 0 ? (
                  <div className="apple-glass-surface rounded-2xl p-10 text-center">
                    <AppLogo className="mx-auto mb-3 h-12 w-12" />
                    <p className="text-[16px] font-semibold text-white">Ready to play</p>
                    <p className="mt-1 text-[13px] text-white/60">
                      Search for any song above, pick a mood chip, or paste a YouTube URL.
                    </p>
                  </div>
                ) : (
                  shelves.map((shelf) => (
                    <ShelfCarousel
                      key={shelf.title}
                      shelf={shelf}
                      onPlay={(track) => playTrack(track, shelf.tracks)}
                    />
                  ))
                )}
              </div>
            )}

            {tab === "explore" && (
              <div className="space-y-6 pt-2">
                <h1 className="text-[24px] font-bold tracking-tight">Explore Moods</h1>
                <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-5">
                  {MOODS.map((mood) => (
                    <button
                      key={mood}
                      onClick={() => handleMoodClick(mood)}
                      className="apple-glass-surface rounded-2xl px-4 py-5 text-left text-[14px] font-semibold text-white transition hover:scale-[1.02] hover:bg-white/[0.14]"
                    >
                      {mood}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {tab === "library" && (
              <div className="space-y-8 pt-2">
                {selectedPlaylist ? (
                  /* Playlist Detail View */
                  <div className="space-y-6">
                    <button
                      onClick={() => setSelectedPlaylistId(null)}
                      className="apple-glass-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium text-white/85 transition hover:bg-white/15 hover:text-white"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      All Playlists
                    </button>

                    <div className="apple-glass-surface flex flex-wrap items-end justify-between gap-6 rounded-2xl p-6">
                      <div className="flex items-center gap-5">
                        <div className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/10 shadow-xl ring-1 ring-white/15">
                          {selectedPlaylist.tracks[0]?.thumb ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={highResThumb(selectedPlaylist.tracks[0].thumb, 400)}
                              alt={selectedPlaylist.name}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <Music2 className="h-10 w-10 text-white/40" />
                          )}
                        </div>
                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-white/50">
                            Playlist
                          </p>
                          <h1 className="mt-1 text-[28px] font-bold tracking-tight text-white">
                            {selectedPlaylist.name}
                          </h1>
                          <p className="mt-1 text-[13px] text-white/60">
                            {selectedPlaylist.tracks.length}{" "}
                            {selectedPlaylist.tracks.length === 1 ? "song" : "songs"}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5">
                        {selectedPlaylist.tracks.length > 0 && (
                          <button
                            onClick={() =>
                              playTrack(selectedPlaylist.tracks[0], selectedPlaylist.tracks)
                            }
                            className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2 text-[13px] font-semibold text-black shadow-lg transition hover:scale-105"
                          >
                            <Play className="h-4 w-4 fill-current" />
                            Play
                          </button>
                        )}
                        <button
                          onClick={() => deletePlaylist(selectedPlaylist.id)}
                          className="apple-glass-pill inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-medium text-red-300 transition hover:bg-red-500/20"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </button>
                      </div>
                    </div>

                    {selectedPlaylist.tracks.length === 0 ? (
                      <div className="apple-glass-surface rounded-2xl p-8 text-center text-[13px] text-white/60">
                        This playlist is empty. Click the{" "}
                        <ListPlus className="mx-1 inline h-4 w-4 text-white" /> button next to
                        any song to add it here.
                      </div>
                    ) : (
                      <TrackList
                        tracks={selectedPlaylist.tracks}
                        currentId={currentTrack?.id}
                        isPlaying={isPlaying}
                        isLiked={isLiked}
                        onPlay={(t) => playTrack(t, selectedPlaylist.tracks)}
                        onLike={toggleLike}
                        onAddToPlaylist={(t) => setPlaylistPickerTrack(t)}
                        onQueue={addToQueue}
                        onRemove={(t) => toggleTrackInPlaylist(selectedPlaylist.id, t)}
                      />
                    )}
                  </div>
                ) : (
                  /* Library Overview: Playlists + Liked Songs */
                  <>
                    <section>
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                        <h1 className="text-[24px] font-bold tracking-tight">Playlists</h1>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              setImportLinkOpen((o) => !o);
                              setNewPlaylistOpen(false);
                            }}
                            className="apple-glass-pill inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-white transition hover:bg-white/[0.16]"
                          >
                            <Link2 className="h-3.5 w-3.5" />
                            Import Link
                          </button>
                          <button
                            onClick={() => {
                              setNewPlaylistOpen((o) => !o);
                              setImportLinkOpen(false);
                            }}
                            className="apple-glass-pill inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-white transition hover:bg-white/[0.16]"
                          >
                            <FolderPlus className="h-3.5 w-3.5" />
                            New Playlist
                          </button>
                        </div>
                      </div>

                      {importLinkOpen && (
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const link = importUrl.trim();
                            if (!link || importingPlaylist) return;
                            if (!inTauri) {
                              showToast("Playlist import requires the Music app.");
                              return;
                            }
                            setImportingPlaylist(true);
                            try {
                              const imported = await importPlaylistLink(link);
                              const created: Playlist = {
                                id: `pl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                                name: imported.name,
                                tracks: imported.tracks,
                                createdAt: Date.now(),
                              };
                              savePlaylists([created, ...playlists]);
                              setImportUrl("");
                              setImportLinkOpen(false);
                              showToast(
                                `Imported "${imported.name}" (${imported.tracks.length} songs)`
                              );
                            } catch (err) {
                              showToast(`Import failed: ${err}`);
                            } finally {
                              setImportingPlaylist(false);
                            }
                          }}
                          className="apple-glass-surface mb-5 flex items-center gap-2.5 rounded-2xl p-3"
                        >
                          <Link2 className="ml-1 h-4 w-4 shrink-0 text-white/55" />
                          <input
                            type="url"
                            autoFocus
                            required
                            value={importUrl}
                            onChange={(e) => setImportUrl(e.target.value)}
                            placeholder="Paste Spotify or YouTube Music playlist link..."
                            className="min-w-0 flex-1 bg-transparent px-1 text-[13px] text-white placeholder-white/45 outline-none"
                          />
                          <button
                            type="submit"
                            disabled={importingPlaylist || !importUrl.trim()}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-black transition hover:opacity-90 disabled:opacity-50"
                          >
                            {importingPlaylist ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Importing...
                              </>
                            ) : (
                              "Import"
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setImportLinkOpen(false)}
                            className="rounded-full p-1.5 text-white/55 hover:bg-white/10 hover:text-white"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </form>
                      )}

                      {newPlaylistOpen && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            createPlaylist(newPlaylistName);
                            setNewPlaylistName("");
                            setNewPlaylistOpen(false);
                          }}
                          className="apple-glass-surface mb-5 flex items-center gap-2.5 rounded-2xl p-3"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={newPlaylistName}
                            onChange={(e) => setNewPlaylistName(e.target.value)}
                            placeholder="Playlist name..."
                            className="flex-1 bg-transparent px-2 text-[13px] text-white placeholder-white/45 outline-none"
                          />
                          <button
                            type="submit"
                            className="rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-black transition hover:opacity-90"
                          >
                            Create
                          </button>
                          <button
                            type="button"
                            onClick={() => setNewPlaylistOpen(false)}
                            className="rounded-full p-1.5 text-white/55 hover:bg-white/10 hover:text-white"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </form>
                      )}

                      {playlists.length === 0 ? (
                        <div className="apple-glass-surface rounded-2xl p-7 text-center text-[13px] text-white/60">
                          No playlists yet. Click <strong>New Playlist</strong> above or use{" "}
                          <ListPlus className="mx-1 inline h-4 w-4 text-white" /> next to any
                          song.
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                          {playlists.map((pl) => (
                            <div
                              key={pl.id}
                              onClick={() => setSelectedPlaylistId(pl.id)}
                              className="apple-glass-surface group cursor-pointer rounded-2xl p-3 transition hover:scale-[1.02]"
                            >
                              <div className="relative aspect-square overflow-hidden rounded-xl bg-white/[0.06] ring-1 ring-white/10">
                                {pl.tracks[0]?.thumb ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={highResThumb(pl.tracks[0].thumb, 400)}
                                    alt={pl.name}
                                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                                  />
                                ) : (
                                  <div className="flex h-full w-full items-center justify-center">
                                    <Music2 className="h-10 w-10 text-white/30" />
                                  </div>
                                )}
                                {pl.tracks.length > 0 && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      playTrack(pl.tracks[0], pl.tracks);
                                    }}
                                    className="absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-full bg-white text-black opacity-0 shadow-xl transition group-hover:opacity-100"
                                    title="Play playlist"
                                  >
                                    <Play className="h-4 w-4 translate-x-0.5 fill-current" />
                                  </button>
                                )}
                              </div>
                              <p className="mt-2.5 truncate text-[13px] font-semibold text-white">
                                {pl.name}
                              </p>
                              <p className="text-[11.5px] text-white/55">
                                {pl.tracks.length}{" "}
                                {pl.tracks.length === 1 ? "song" : "songs"}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    <section>
                      <h2 className="mb-3 text-[20px] font-bold tracking-tight">
                        Liked Songs
                      </h2>
                      {liked.length === 0 ? (
                        <p className="text-[13px] text-white/55">
                          Click the heart on any song to save it here.
                        </p>
                      ) : (
                        <TrackList
                          tracks={liked}
                          currentId={currentTrack?.id}
                          isPlaying={isPlaying}
                          isLiked={isLiked}
                          onPlay={(t) => playTrack(t, liked)}
                          onLike={toggleLike}
                          onAddToPlaylist={(t) => setPlaylistPickerTrack(t)}
                          onQueue={addToQueue}
                        />
                      )}
                    </section>
                  </>
                )}
              </div>
            )}

            {tab === "search" && (
              <div className="space-y-4 pt-2">
                <div className="flex items-center gap-3">
                  <h1 className="text-[24px] font-bold tracking-tight">
                    {query ? `Results for "${query}"` : "Search"}
                  </h1>
                  {searching && (
                    <Loader2 className="h-4 w-4 animate-spin text-white/60" />
                  )}
                </div>

                {suggestions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {suggestions.slice(0, 6).map((s) => (
                      <button
                        key={s}
                        onClick={() => {
                          setQuery(s);
                          runSearch(s, true);
                        }}
                        className="apple-glass-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] text-white/80 transition hover:bg-white/[0.16] hover:text-white"
                      >
                        <Search className="h-3 w-3 text-white/45" />
                        {s}
                      </button>
                    ))}
                  </div>
                )}

                {searchResults.length === 0 ? (
                  searching ? (
                    <div className="flex h-48 items-center justify-center text-white/60">
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                      Searching YouTube Music...
                    </div>
                  ) : (
                    <p className="text-[13px] text-white/55">
                      Start typing a song, artist, or paste a YouTube link in the top search bar.
                    </p>
                  )
                ) : (
                  <TrackList
                    tracks={searchResults}
                    currentId={currentTrack?.id}
                    isPlaying={isPlaying}
                    isLiked={isLiked}
                    onPlay={(t) => playTrack(t, searchResults)}
                    onLike={toggleLike}
                    onAddToPlaylist={(t) => setPlaylistPickerTrack(t)}
                    onQueue={addToQueue}
                  />
                )}
              </div>
            )}

            {tab === "queue" && (
              <div className="pt-2">
                <h1 className="mb-4 text-[24px] font-bold tracking-tight">Up Next</h1>
                {queue.length === 0 ? (
                  <p className="text-[13px] text-white/55">Your queue is empty.</p>
                ) : (
                  <div className="space-y-1.5">
                    {queue.map((t, idx) => (
                      <div
                        key={`${t.id}-${idx}`}
                        onClick={() => playAtIndex(idx)}
                        className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 transition ${
                          idx === currentIndex
                            ? "apple-glass-surface text-white"
                            : "text-white/80 hover:bg-white/[0.07]"
                        }`}
                      >
                        <span className="w-6 text-center text-xs text-white/45">
                          {idx === currentIndex && isPlaying ? "▶" : idx + 1}
                        </span>
                        {t.thumb && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={highResThumb(t.thumb, 200)}
                            alt=""
                            className="h-10 w-10 rounded-md object-cover"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-medium text-white">
                            {t.title}
                          </p>
                          <p className="truncate text-[12px] text-white/55">{t.artist}</p>
                        </div>
                        <span className="text-xs text-white/45">{t.duration ?? ""}</span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setQueue((prev) => prev.filter((_, i) => i !== idx));
                            if (idx < currentIndex) setCurrentIndex((c) => c - 1);
                          }}
                          className="rounded-lg p-1.5 text-white/40 hover:bg-white/10 hover:text-white"
                          title="Remove"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === "settings" && (
              <div className="max-w-lg space-y-4 pt-2">
                <h1 className="text-[24px] font-bold tracking-tight">Settings</h1>

                {/* Account & Cloud Sync */}
                <div className="apple-glass-surface rounded-2xl p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Cloud className="h-4 w-4 text-white/75" />
                      <p className="text-[14px] font-semibold text-white">
                        Cloud Sync &amp; Account
                      </p>
                    </div>
                    {user && (
                      <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                        Synced
                      </span>
                    )}
                  </div>

                  {!supabase ? (
                    <p className="text-[12px] leading-relaxed text-white/55">
                      To enable per-user cloud sync for playlists and liked songs, add{" "}
                      <code className="font-mono text-white/80">NEXT_PUBLIC_SUPABASE_URL</code>{" "}
                      and{" "}
                      <code className="font-mono text-white/80">
                        NEXT_PUBLIC_SUPABASE_ANON_KEY
                      </code>{" "}
                      to <code className="font-mono text-white/80">.env.local</code> and run{" "}
                      <code className="font-mono text-white/80">supabase/schema.sql</code>.
                    </p>
                  ) : user ? (
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-white">
                          {user.email}
                        </p>
                        <p className="text-[11.5px] text-white/55">
                          Playlists and liked songs sync automatically across devices.
                        </p>
                      </div>
                      <button
                        onClick={async () => {
                          await supabase?.auth.signOut();
                          showToast("Signed out");
                        }}
                        className="apple-glass-pill inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-white/15"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        Sign out
                      </button>
                    </div>
                  ) : (
                    <form
                      onSubmit={handleAuthSubmit}
                      className="space-y-2.5"
                    >
                      {renderAuthFields(true)}
                      <div className="flex items-center justify-between pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            switchAuthMode(authMode === "signin" ? "signup" : "signin")
                          }
                          className="text-[12px] text-white/60 hover:text-white"
                        >
                          {authMode === "signin"
                            ? "Need an account? Sign up"
                            : "Already have an account? Sign in"}
                        </button>
                        <button
                          type="submit"
                          disabled={authBusy}
                          className="rounded-full bg-white px-4 py-1.5 text-[12.5px] font-semibold text-black transition hover:opacity-90 disabled:opacity-50"
                        >
                          {authSubmitLabel}
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                <div className="apple-glass-surface rounded-2xl p-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[14px] font-medium text-white">Crossfade</p>
                      <p className="text-[12px] text-white/60">
                        Smoothly blend the end of one song into the next.
                      </p>
                    </div>
                    <span className="text-[12.5px] font-semibold text-white/85">
                      {crossfadeSecs === 0 ? "Off" : `${crossfadeSecs}s`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={12}
                    step={1}
                    value={crossfadeSecs}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setCrossfadeSecs(val);
                      try {
                        localStorage.setItem("ytm_next_crossfade", String(val));
                      } catch {
                        // ignore
                      }
                    }}
                    className="mt-3 w-full accent-white"
                  />
                </div>

                <div className="apple-glass-surface rounded-2xl p-4">
                  <label className="flex cursor-pointer items-center justify-between gap-4">
                    <div>
                      <p className="text-[14px] font-medium text-white">SponsorBlock</p>
                      <p className="text-[12px] text-white/60">
                        Automatically skip non-music intros, skits, and sponsor segments.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={sponsorBlockEnabled}
                      onChange={(e) => setSponsorBlockEnabled(e.target.checked)}
                      className="h-4 w-4 accent-white"
                    />
                  </label>
                </div>

                <div className="apple-glass-surface rounded-2xl p-4">
                  <label className="flex cursor-pointer items-center justify-between gap-4">
                    <div>
                      <p className="text-[14px] font-medium text-white">Winter Snow</p>
                      <p className="text-[12px] text-white/60">
                        Falling snow and frost on the music player bar.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={snowEnabled}
                      onChange={toggleSnow}
                      className="h-4 w-4 accent-white"
                    />
                  </label>
                </div>
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Now Playing Full-Window Apple Vibrancy Overlay */}
      {nowPlayingOpen && (
        <div className="apple-glass-sidebar absolute inset-x-0 bottom-0 top-0 z-50 flex flex-col pt-[env(safe-area-inset-top)] md:bottom-[68px] md:z-30 md:pt-0">
          <div
            data-tauri-drag-region
            className="flex h-14 shrink-0 items-center justify-between px-4 md:px-6"
          >
            <button
              onClick={() => {
                if (lyricsExpanded) {
                  setLyricsExpanded(false);
                } else {
                  setNowPlayingOpen(false);
                }
              }}
              className="rounded-full p-2 text-white/75 transition hover:bg-white/10 hover:text-white"
              title={lyricsExpanded ? "Back to Now Playing" : "Close Now Playing"}
            >
              <ChevronDown className="h-5 w-5" />
            </button>

            {lyricsExpanded && currentTrack && (
              <div className="min-w-0 px-3 text-center">
                <p className="truncate text-[13px] font-semibold text-white">
                  {currentTrack.title}
                </p>
                <p className="truncate text-[11px] text-white/55">
                  {currentTrack.artist}
                </p>
              </div>
            )}

            <button
              onClick={() => {
                setLyricsExpanded(false);
                setNowPlayingOpen(false);
                setTab("queue");
              }}
              className="rounded-full p-2 text-white/75 transition hover:bg-white/10 hover:text-white"
              title="View Queue"
            >
              <MoreHorizontal className="h-5 w-5" />
            </button>
          </div>

          <div
            className={`mx-auto w-full flex-1 overflow-y-auto px-5 pb-6 md:px-12 md:pb-8 ${
              lyricsExpanded
                ? "flex max-w-3xl flex-col items-center justify-center"
                : "grid max-w-6xl grid-cols-1 items-center gap-6 md:grid-cols-2 md:gap-12 md:overflow-hidden"
            }`}
          >
            {/* Left: Large High-Res Album Art + Title/Artist + Heart & Add-to-Playlist */}
            {!lyricsExpanded && (
              <div className="flex flex-col items-center justify-center md:items-start">
                {currentTrack ? (
                  <div className="w-full max-w-[300px] md:max-w-[380px]">
                    <div className="aspect-square w-full overflow-hidden rounded-2xl bg-white/5 shadow-2xl ring-1 ring-white/20">
                      {currentTrack.thumb ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={highResThumb(currentTrack.thumb, 1000)}
                          alt={currentTrack.title}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          <AppLogo className="h-24 w-24" />
                        </div>
                      )}
                    </div>
                    <div className="mt-4 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="truncate text-[18px] font-bold tracking-tight text-white md:text-[20px]">
                          {currentTrack.title}
                        </h2>
                        <p className="truncate text-[14px] text-white/70 md:text-[15px]">
                          {currentTrack.artist}
                        </p>
                      </div>
                      <div className="mt-1 flex shrink-0 items-center gap-1">
                        <button
                          onClick={() => toggleLike(currentTrack)}
                          className={`rounded-full p-1.5 transition ${
                            isLiked(currentTrack.id)
                              ? "text-white"
                              : "text-white/50 hover:text-white"
                          }`}
                          title="Like"
                        >
                          <Heart
                            className={`h-5 w-5 ${
                              isLiked(currentTrack.id) ? "fill-current" : ""
                            }`}
                          />
                        </button>
                        <button
                          onClick={() => setPlaylistPickerTrack(currentTrack)}
                          className="rounded-full p-1.5 text-white/50 transition hover:bg-white/10 hover:text-white"
                          title="Add to playlist"
                        >
                          <ListPlus className="h-5 w-5" />
                        </button>
                      </div>
                    </div>

                    {/* Mobile-only full scrubber + transport inside Now Playing */}
                    <div className="mt-5 space-y-3 md:hidden">
                      <div>
                        <input
                          type="range"
                          min={0}
                          max={duration || 100}
                          step={0.1}
                          value={Math.min(currentTime, duration || 100)}
                          onChange={(e) => seekTo(parseFloat(e.target.value))}
                          className="apple-slider w-full"
                          aria-label="Seek"
                        />
                        <div className="mt-1 flex justify-between text-[11px] tabular-nums text-white/55">
                          <span>{formatTime(currentTime)}</span>
                          <span>{formatTime(duration)}</span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between px-2">
                        <button
                          onClick={() => setShuffle((s) => !s)}
                          className={`p-2 ${shuffle ? "text-white" : "text-white/45"}`}
                        >
                          <Shuffle className="h-4 w-4" />
                        </button>
                        <button onClick={handlePrev} className="p-2 text-white">
                          <SkipBack className="h-6 w-6 fill-current" />
                        </button>
                        <button
                          onClick={togglePlayPause}
                          className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-black shadow-lg"
                        >
                          {isBuffering ? (
                            <Loader2 className="h-5 w-5 animate-spin" />
                          ) : isPlaying ? (
                            <Pause className="h-5 w-5 fill-current" />
                          ) : (
                            <Play className="h-5 w-5 translate-x-0.5 fill-current" />
                          )}
                        </button>
                        <button onClick={handleNext} className="p-2 text-white">
                          <SkipForward className="h-6 w-6 fill-current" />
                        </button>
                        <button
                          onClick={() =>
                            setRepeat((r) => (r === "off" ? "all" : r === "all" ? "one" : "off"))
                          }
                          className={`p-2 ${repeat !== "off" ? "text-white" : "text-white/45"}`}
                        >
                          {repeat === "one" ? (
                            <Repeat1 className="h-4 w-4" />
                          ) : (
                            <Repeat className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-white/50">No track playing</p>
                )}
              </div>
            )}

            {/* Mobile Spotify-style Lyrics Preview Card (tap to expand to center) */}
            {!lyricsExpanded && currentTrack && (
              <div
                onClick={() => setLyricsExpanded(true)}
                className="apple-glass-surface mx-auto w-full max-w-[340px] cursor-pointer rounded-2xl p-4 transition active:scale-[0.99] md:hidden"
              >
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-[12px] font-semibold uppercase tracking-wider text-white/75">
                    Lyrics
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white/85">
                    <Maximize2 className="h-3 w-3" />
                    Expand
                  </span>
                </div>
                {lyricsLoading ? (
                  <div className="flex items-center py-3 text-[13px] text-white/60">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Loading lyrics...
                  </div>
                ) : parsedLyrics.length > 0 ? (
                  <div className="space-y-1.5">
                    {parsedLyrics
                      .slice(Math.max(0, activeLine), Math.max(0, activeLine) + 4)
                      .map((line, idx) => (
                        <p
                          key={`${line.time}-${idx}`}
                          className={`text-[16px] font-bold leading-snug ${
                            idx === 0 ? "text-white" : "text-white/45"
                          }`}
                        >
                          {line.text}
                        </p>
                      ))}
                  </div>
                ) : lyrics?.plain ? (
                  <p className="line-clamp-4 text-[14px] leading-relaxed text-white/75">
                    {lyrics.plain}
                  </p>
                ) : (
                  <p className="text-[13px] text-white/50">
                    No lyrics available for this track.
                  </p>
                )}
              </div>
            )}

            {/* Right (Desktop) / Fullscreen Centered (Expanded): Synced Lyrics Container */}
            <div
              className={`${
                lyricsExpanded
                  ? "flex h-[76vh] w-full flex-col"
                  : "hidden md:flex md:h-[70vh] md:flex-col"
              } apple-glass-surface relative overflow-hidden rounded-3xl p-5`}
            >
              <div className="mb-3 flex shrink-0 items-center justify-between gap-2 px-2">
                <span className="text-[12px] font-semibold uppercase tracking-wider text-white/60">
                  Lyrics
                </span>
                <div className="flex items-center gap-1.5">
                  {parsedLyrics.length > 0 && (
                    <div className="apple-glass-pill inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-white/80">
                      <button
                        type="button"
                        onClick={() => setLyricsOffset((o) => Number((o - 0.5).toFixed(1)))}
                        className="px-1 hover:text-white"
                        title="Delay lyrics (-0.5s)"
                      >
                        -0.5s
                      </button>
                      <button
                        type="button"
                        onClick={() => setLyricsOffset(0)}
                        className="px-1 text-white/55 hover:text-white"
                        title="Reset lyrics sync offset"
                      >
                        {lyricsOffset === 0 ? "Sync" : `${lyricsOffset > 0 ? "+" : ""}${lyricsOffset}s`}
                      </button>
                      <button
                        type="button"
                        onClick={() => setLyricsOffset((o) => Number((o + 0.5).toFixed(1)))}
                        className="px-1 hover:text-white"
                        title="Advance lyrics (+0.5s)"
                      >
                        +0.5s
                      </button>
                    </div>
                  )}
                  <button
                    onClick={() => setLyricsExpanded((e) => !e)}
                    className="apple-glass-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium text-white/85 transition hover:bg-white/15 hover:text-white"
                    title={lyricsExpanded ? "Collapse lyrics" : "Expand lyrics"}
                  >
                  {lyricsExpanded ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" />
                      Collapse
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" />
                      Expand
                    </>
                  )}
                </button>
                </div>
              </div>

              <div
                className="flex-1 overflow-y-auto px-3 [&::-webkit-scrollbar]:hidden"
                style={{
                  scrollbarWidth: "none",
                  maskImage:
                    "linear-gradient(to bottom, transparent 0%, black 10%, black 90%, transparent 100%)",
                  WebkitMaskImage:
                    "linear-gradient(to bottom, transparent 0%, black 10%, black 90%, transparent 100%)",
                }}
              >
                {!currentTrack ? null : lyricsLoading ? (
                  <div className="flex h-full items-center justify-center text-white/55">
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    Loading lyrics...
                  </div>
                ) : parsedLyrics.length > 0 ? (
                  <div
                    className={`space-y-6 py-20 ${
                      lyricsExpanded ? "text-center" : "text-left"
                    }`}
                  >
                    {parsedLyrics.map((line, i) => {
                      const active = i === activeLine;
                      return (
                        <p
                          key={`${line.time}-${i}`}
                          ref={active ? activeLyricRef : null}
                          onClick={() => seekTo(line.time)}
                          className={`${
                            lyricsExpanded ? "origin-center text-[26px] md:text-[32px]" : "origin-left text-[26px]"
                          } cursor-pointer font-bold leading-snug tracking-tight transition-all duration-300 ${
                            active
                              ? "scale-[1.03] text-white drop-shadow-sm"
                              : "text-white/30 blur-[0.4px] hover:text-white/65 hover:blur-0"
                          }`}
                        >
                          {line.text}
                        </p>
                      );
                    })}
                  </div>
                ) : lyrics?.plain ? (
                  <pre
                    className={`whitespace-pre-wrap py-8 font-sans text-[18px] font-semibold leading-loose text-white/80 ${
                      lyricsExpanded ? "text-center" : "text-left"
                    }`}
                  >
                    {lyrics.plain}
                  </pre>
                ) : (
                  <div className="flex h-full items-center justify-center text-[15px] text-white/45">
                    No synced lyrics found for this track.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Mini-Player + Bottom Tab Bar (Android / Phone) */}
      <div className="relative z-30 flex flex-col md:hidden">
        {currentTrack && (
          <div
            onClick={() => setNowPlayingOpen(true)}
            className="apple-glass-surface mx-2 mb-1.5 flex items-center gap-3 rounded-2xl px-3 py-2"
          >
            {currentTrack.thumb ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={highResThumb(currentTrack.thumb, 200)}
                alt={currentTrack.title}
                className="h-10 w-10 shrink-0 rounded-lg object-cover ring-1 ring-white/15"
              />
            ) : (
              <AppLogo className="h-10 w-10 shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold text-white">
                {currentTrack.title}
              </p>
              <p className="truncate text-[11.5px] text-white/60">
                {currentTrack.artist}
              </p>
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                toggleLike(currentTrack);
              }}
              className={`p-1.5 ${isLiked(currentTrack.id) ? "text-white" : "text-white/55"}`}
              aria-label="Like"
            >
              <Heart className={`h-4 w-4 ${isLiked(currentTrack.id) ? "fill-current" : ""}`} />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                setPlaylistPickerTrack(currentTrack);
              }}
              className="p-1.5 text-white/60"
              aria-label="Add to playlist"
            >
              <ListPlus className="h-4 w-4" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                togglePlayPause();
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-black"
              aria-label={isPlaying ? "Pause" : "Play"}
            >
              {isBuffering ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 translate-x-0.5 fill-current" />
              )}
            </button>
          </div>
        )}

        {/* Mobile / Android Bottom Navigation Bar */}
        <nav className="apple-glass-bar flex items-center justify-around border-t border-white/[0.08] px-2 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
          {(
            [
              { id: "home", label: "Home", icon: Home },
              { id: "explore", label: "Explore", icon: Compass },
              { id: "library", label: "Library", icon: Library },
              { id: "queue", label: "Queue", icon: ListMusic },
              { id: "settings", label: "Settings", icon: Settings },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = !nowPlayingOpen && tab === id;
            return (
              <button
                key={id}
                onClick={() => {
                  setNowPlayingOpen(false);
                  if (id === "library") setSelectedPlaylistId(null);
                  setTab(id);
                }}
                className={`flex flex-col items-center gap-0.5 px-3 py-1 text-[10px] font-medium transition ${
                  active ? "text-white" : "text-white/50"
                }`}
              >
                <Icon className="h-5 w-5" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Apple-Grade Glassmorphic Player Bar (Desktop) */}
      <footer className="apple-glass-bar relative z-40 hidden h-[68px] shrink-0 items-center justify-between px-5 md:flex">
        <PlayerBarSnow enabled={snowEnabled} />
        {/* Top-edge full-width seekbar */}
        <div className="group/seek absolute inset-x-0 -top-[2px] h-[5px] cursor-pointer">
          <div className="h-[2px] w-full bg-white/15 transition-all group-hover/seek:h-[4px]">
            <div
              className="h-full bg-white transition-[width] duration-100"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={duration || 100}
            step={0.1}
            value={Math.min(currentTime, duration || 100)}
            onChange={(e) => seekTo(parseFloat(e.target.value))}
            className="absolute inset-0 h-3 w-full cursor-pointer opacity-0"
            aria-label="Seek"
          />
        </div>

        {/* Left: Transport Controls */}
        <div className="flex w-60 items-center gap-3">
          <button
            onClick={togglePlayPause}
            disabled={!currentTrack}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black shadow-lg transition hover:scale-105 disabled:opacity-40"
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
            onClick={handlePrev}
            className="rounded-full p-1.5 text-white/75 transition hover:text-white"
            title="Previous"
          >
            <SkipBack className="h-4 w-4 fill-current" />
          </button>
          <button
            onClick={handleNext}
            className="rounded-full p-1.5 text-white/75 transition hover:text-white"
            title="Next"
          >
            <SkipForward className="h-4 w-4 fill-current" />
          </button>
          <button
            onClick={() =>
              setRepeat((r) => (r === "off" ? "all" : r === "all" ? "one" : "off"))
            }
            className={`rounded-full p-1.5 transition ${
              repeat !== "off" ? "text-white" : "text-white/45 hover:text-white"
            }`}
            title={`Repeat: ${repeat}`}
          >
            {repeat === "one" ? (
              <Repeat1 className="h-4 w-4" />
            ) : (
              <Repeat className="h-4 w-4" />
            )}
          </button>
          <button
            onClick={() => setShuffle((s) => !s)}
            className={`rounded-full p-1.5 transition ${
              shuffle ? "text-white" : "text-white/45 hover:text-white"
            }`}
            title="Shuffle"
          >
            <Shuffle className="h-4 w-4" />
          </button>
        </div>

        {/* Center: Track Info + Heart + Add to Playlist */}
        <div className="flex max-w-md items-center gap-2">
          <div
            onClick={() => currentTrack && setNowPlayingOpen((o) => !o)}
            className={`flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-1 transition ${
              currentTrack ? "cursor-pointer hover:bg-white/[0.08]" : ""
            }`}
          >
            {currentTrack ? (
              <>
                {currentTrack.thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={highResThumb(currentTrack.thumb, 200)}
                    alt={currentTrack.title}
                    className="h-10 w-10 shrink-0 rounded-md object-cover ring-1 ring-white/20"
                  />
                ) : (
                  <AppLogo className="h-10 w-10 shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold text-white">
                    {currentTrack.title}
                  </p>
                  <p className="truncate text-[12px] text-white/60">
                    {currentTrack.artist}
                  </p>
                </div>
              </>
            ) : (
              <span className="text-[12px] text-white/45">Select a song to play</span>
            )}
          </div>

          {currentTrack && (
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                onClick={() => toggleLike(currentTrack)}
                className={`rounded-full p-1.5 transition hover:bg-white/10 ${
                  isLiked(currentTrack.id)
                    ? "text-white"
                    : "text-white/50 hover:text-white"
                }`}
                title="Like"
              >
                <Heart
                  className={`h-4 w-4 ${isLiked(currentTrack.id) ? "fill-current" : ""}`}
                />
              </button>
              <button
                onClick={() => setPlaylistPickerTrack(currentTrack)}
                className="rounded-full p-1.5 text-white/50 transition hover:bg-white/10 hover:text-white"
                title="Add to playlist"
              >
                <ListPlus className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>

        {/* Right: Time, Volume, Lyrics, Queue */}
        <div className="flex w-72 items-center justify-end gap-3">
          <span className="text-[11px] tabular-nums text-white/60">
            {formatTime(currentTime)} / {formatTime(duration)}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setMuted((m) => !m)}
              className="rounded p-1 text-white/70 hover:text-white"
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
              className="apple-slider w-16"
              aria-label="Volume"
            />
          </div>
          <button
            onClick={() => setNowPlayingOpen((o) => !o)}
            className={`rounded-lg p-1.5 transition ${
              nowPlayingOpen
                ? "apple-glass-pill text-white"
                : "text-white/65 hover:bg-white/10 hover:text-white"
            }`}
            title="Lyrics & Now Playing"
          >
            <Mic2 className="h-4 w-4" />
          </button>
          <button
            onClick={() => {
              setNowPlayingOpen(false);
              setTab((t) => (t === "queue" ? "home" : "queue"));
            }}
            className={`rounded-lg p-1.5 transition ${
              !nowPlayingOpen && tab === "queue"
                ? "apple-glass-pill text-white"
                : "text-white/65 hover:bg-white/10 hover:text-white"
            }`}
            title="Queue"
          >
            <ListMusic className="h-4 w-4" />
          </button>
          <button
            onClick={toggleSnow}
            className={`rounded-lg p-1.5 transition ${
              snowEnabled
                ? "apple-glass-pill text-sky-200"
                : "text-white/45 hover:bg-white/10 hover:text-white"
            }`}
            title={snowEnabled ? "Hide snow" : "Show snow"}
          >
            <Snowflake className="h-4 w-4" />
          </button>
        </div>
      </footer>

      {/* Add-to-Playlist Apple Glass Modal */}
      {playlistPickerTrack && (
        <div
          onClick={() => {
            setPlaylistPickerTrack(null);
            setPickerNewName("");
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="apple-glass-modal w-full max-w-sm rounded-3xl p-5"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-white">Add to Playlist</h3>
              <button
                onClick={() => {
                  setPlaylistPickerTrack(null);
                  setPickerNewName("");
                }}
                className="rounded-full p-1 text-white/55 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 flex items-center gap-3 rounded-2xl bg-white/[0.06] p-2.5 ring-1 ring-white/10">
              {playlistPickerTrack.thumb && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={highResThumb(playlistPickerTrack.thumb, 200)}
                  alt=""
                  className="h-10 w-10 rounded-lg object-cover"
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold text-white">
                  {playlistPickerTrack.title}
                </p>
                <p className="truncate text-[11.5px] text-white/55">
                  {playlistPickerTrack.artist}
                </p>
              </div>
            </div>

            {/* Existing Playlists */}
            <div className="mb-4 max-h-48 space-y-1.5 overflow-y-auto">
              {playlists.length === 0 ? (
                <p className="py-2 text-center text-[12px] text-white/45">
                  No playlists yet — create one below.
                </p>
              ) : (
                playlists.map((pl) => {
                  const has = pl.tracks.some((t) => t.id === playlistPickerTrack.id);
                  return (
                    <button
                      key={pl.id}
                      onClick={() => toggleTrackInPlaylist(pl.id, playlistPickerTrack)}
                      className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-[13px] transition ${
                        has
                          ? "bg-white/15 font-medium text-white ring-1 ring-white/20"
                          : "bg-white/[0.05] text-white/80 hover:bg-white/[0.11]"
                      }`}
                    >
                      <span className="truncate">{pl.name}</span>
                      <span className="flex items-center gap-2 text-[11px] text-white/50">
                        {pl.tracks.length}
                        {has && <Check className="h-4 w-4 text-white" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Create New Playlist & Add */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!pickerNewName.trim()) return;
                createPlaylist(pickerNewName, playlistPickerTrack);
                setPickerNewName("");
                setPlaylistPickerTrack(null);
              }}
              className="flex items-center gap-2 border-t border-white/10 pt-3.5"
            >
              <input
                type="text"
                value={pickerNewName}
                onChange={(e) => setPickerNewName(e.target.value)}
                placeholder="New playlist name..."
                className="apple-glass-pill flex-1 rounded-full px-3.5 py-1.5 text-[12.5px] text-white placeholder-white/45 outline-none focus:ring-1 focus:ring-white/30"
              />
              <button
                type="submit"
                disabled={!pickerNewName.trim()}
                className="rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-black transition hover:opacity-90 disabled:opacity-40"
              >
                Create
              </button>
            </form>
          </div>
        </div>
      )}

      {/* First-Launch Sign-In Screen (when user is not logged in) */}
      {supabase && authChecked && !user && !authDismissed && (
        <div className="apple-glass-sidebar fixed inset-0 z-50 flex items-center justify-center p-6">
          <div className="apple-glass-modal w-full max-w-sm rounded-3xl p-6">
            <div className="mb-5 flex flex-col items-center text-center">
              <AppLogo className="mb-3 h-14 w-14 drop-shadow-lg" />
              <h1 className="text-[22px] font-bold tracking-tight text-white">
                {authMode === "signin" ? "Sign in to Music" : "Create your account"}
              </h1>
              <p className="mt-1 text-[13px] text-white/60">
                Sync your playlists and liked songs across Desktop and Android.
              </p>
            </div>

            <form
              onSubmit={handleAuthSubmit}
              className="space-y-3"
            >
              {renderAuthFields(false)}
              <button
                type="submit"
                disabled={authBusy}
                className="w-full rounded-full bg-white py-2.5 text-[13.5px] font-semibold text-black shadow-lg transition hover:opacity-90 disabled:opacity-50"
              >
                {authSubmitLabel}
              </button>
            </form>

            <div className="mt-4 flex flex-col items-center gap-2 text-[12.5px]">
              <button
                type="button"
                onClick={() =>
                  switchAuthMode(authMode === "signin" ? "signup" : "signin")
                }
                className="text-white/75 hover:text-white"
              >
                {authMode === "signin"
                  ? "Need an account? Sign up"
                  : "Already have an account? Sign in"}
              </button>
              <button
                type="button"
                onClick={() => setAuthDismissed(true)}
                className="text-white/45 hover:text-white/75"
              >
                Continue without signing in
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spotify-style Bottom-Center Prompt Box */}
      {toast && (
        <div className="apple-glass-pill pointer-events-none fixed bottom-20 left-1/2 z-50 flex max-w-[90vw] -translate-x-1/2 items-center gap-2 rounded-lg px-4 py-2.5 text-[13px] font-medium text-white shadow-2xl sm:max-w-lg">
          <Check className="h-4 w-4 shrink-0 text-emerald-400" />
          <span className="line-clamp-2 break-all">{toast}</span>
        </div>
      )}
    </div>
  );
}

function ShelfCarousel({
  shelf,
  onPlay,
}: {
  shelf: Shelf;
  onPlay: (t: Track) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  const scroll = (dir: -1 | 1) => {
    if (!scrollerRef.current) return;
    scrollerRef.current.scrollBy({ left: dir * 480, behavior: "smooth" });
  };

  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[20px] font-bold tracking-tight text-white">{shelf.title}</h2>
        <div className="flex items-center gap-1">
          <button
            onClick={() => scroll(-1)}
            className="rounded-full p-1 text-white/55 transition hover:bg-white/10 hover:text-white"
            aria-label="Scroll left"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            onClick={() => scroll(1)}
            className="rounded-full p-1 text-white/55 transition hover:bg-white/10 hover:text-white"
            aria-label="Scroll right"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div
        ref={scrollerRef}
        className="flex gap-4 overflow-x-auto pb-2"
        style={{ scrollbarWidth: "none" }}
      >
        {shelf.tracks.map((track) => (
          <div
            key={track.id}
            onMouseEnter={() => prefetchStream(track.id)}
            onPointerDown={() => prefetchStream(track.id)}
            onClick={() => onPlay(track)}
            className="group w-40 shrink-0 cursor-pointer"
          >
            <div className="apple-glass-surface relative aspect-square overflow-hidden rounded-2xl">
              {track.thumb && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={highResThumb(track.thumb, 400)}
                  alt={track.title}
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105 group-hover:brightness-75"
                />
              )}
              <div className="absolute bottom-2.5 right-2.5 flex h-9 w-9 items-center justify-center rounded-full bg-white text-black opacity-0 shadow-xl transition duration-200 group-hover:opacity-100">
                <Play className="h-4 w-4 translate-x-0.5 fill-current" />
              </div>
            </div>
            <p className="mt-2 truncate text-[13px] font-semibold text-white">
              {track.title}
            </p>
            <p className="truncate text-[12px] text-white/55">{track.artist}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function TrackList({
  tracks,
  currentId,
  isPlaying,
  isLiked,
  onPlay,
  onLike,
  onAddToPlaylist,
  onQueue,
  onRemove,
}: {
  tracks: Track[];
  currentId?: string;
  isPlaying: boolean;
  isLiked: (id: string) => boolean;
  onPlay: (t: Track) => void;
  onLike: (t: Track) => void;
  onAddToPlaylist: (t: Track) => void;
  onQueue: (t: Track) => void;
  onRemove?: (t: Track) => void;
}) {
  return (
    <div className="space-y-1.5">
      {tracks.map((track) => {
        const active = track.id === currentId;
        return (
          <div
            key={track.id}
            onMouseEnter={() => prefetchStream(track.id)}
            onPointerDown={() => prefetchStream(track.id)}
            onClick={() => onPlay(track)}
            className={`group flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 transition ${
              active
                ? "apple-glass-surface text-white"
                : "text-white/85 hover:bg-white/[0.08]"
            }`}
          >
            <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-white/5 ring-1 ring-white/15">
              {track.thumb && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={highResThumb(track.thumb, 200)}
                  alt=""
                  className="h-full w-full object-cover"
                />
              )}
              <div
                className={`absolute inset-0 flex items-center justify-center bg-black/50 transition ${
                  active ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                }`}
              >
                {active && isPlaying ? (
                  <Pause className="h-4 w-4 fill-current text-white" />
                ) : (
                  <Play className="h-4 w-4 translate-x-0.5 fill-current text-white" />
                )}
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold text-white">
                {track.title}
              </p>
              <p className="truncate text-[12px] text-white/55">
                {track.artist}
                {track.album ? ` • ${track.album}` : ""}
              </p>
            </div>
            <span className="text-[12px] tabular-nums text-white/45">
              {track.duration ?? ""}
            </span>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onQueue(track);
              }}
              className="rounded-lg p-1.5 text-white/45 opacity-0 transition hover:bg-white/10 hover:text-white group-hover:opacity-100"
              title="Add to queue"
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onLike(track);
              }}
              className={`rounded-lg p-1.5 transition ${
                isLiked(track.id)
                  ? "text-white opacity-100"
                  : "text-white/55 opacity-100 md:opacity-0 md:hover:text-white md:group-hover:opacity-100"
              }`}
              title="Like"
            >
              <Heart className={`h-4 w-4 ${isLiked(track.id) ? "fill-current" : ""}`} />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onAddToPlaylist(track);
              }}
              className="rounded-lg p-1.5 text-white/55 opacity-100 transition hover:bg-white/10 hover:text-white md:opacity-0 md:group-hover:opacity-100"
              title="Add to playlist"
            >
              <ListPlus className="h-4 w-4" />
            </button>
            {onRemove && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(track);
                }}
                className="rounded-lg p-1.5 text-white/45 opacity-0 transition hover:bg-red-500/20 hover:text-red-300 group-hover:opacity-100"
                title="Remove from playlist"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
