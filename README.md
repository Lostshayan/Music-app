<div align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="Music App Logo" width="96" height="96" />
  <h1>Music</h1>
  <p>
    <strong>A sleek, cross-platform music streaming client for macOS, Windows, and Android.</strong><br />
    Powered by Tauri v2, Rust, and Next.js 14 — with synced lyrics, voice search, playlist imports, and cloud sync.
  </p>

  <p>
    <a href="https://github.com/Lostshayan/Music-app/releases/latest">
      <img src="https://img.shields.io/github/v/release/Lostshayan/Music-app?style=for-the-badge&color=8b5cf6&label=Latest%20Release" alt="Latest Release" />
    </a>
    <img src="https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%20%7C%20Android-22c55e?style=for-the-badge" alt="Platforms" />
    <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?style=for-the-badge&logo=tauri&logoColor=white" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/Next.js-14-000000?style=for-the-badge&logo=next.js&logoColor=white" alt="Next.js 14" />
    <img src="https://img.shields.io/badge/Rust-Backend-DEA584?style=for-the-badge&logo=rust&logoColor=black" alt="Rust" />
  </p>

  <p>
    <a href="https://lostshayan.github.io/Music-app/"><strong>Download Page</strong></a>
    &nbsp;&middot;&nbsp;
    <a href="https://github.com/Lostshayan/Music-app/releases"><strong>All Releases</strong></a>
    &nbsp;&middot;&nbsp;
    <a href="https://github.com/Lostshayan/Music-app/issues"><strong>Report a Bug</strong></a>
  </p>
</div>

<br />

<div align="center">
  <img src="docs/assets/preview.jpg" alt="Music App Desktop Preview" width="92%" />
</div>

<br />

## Features

- **Native Cross-Platform Experience** — Built with **Tauri v2** and a **Rust** backend for lightweight performance on **macOS (Apple Silicon)**, **Windows (x64)**, and **Android (ARM64)**.
- **Direct Audio Streaming & Local Proxy** — Resolves YouTube audio streams in Rust and serves them through an in-app HTTP range proxy for instant seeking, smooth playback, and accurate track durations.
- **Synced Lyrics & Ambient UI** — Live time-synced lyrics with a Spotify-style expandable lyrics view and dynamic ambient gradients extracted from each track's cover art.
- **Voice Search & Mood Discovery** — Search by voice right from the search bar, browse mood filters (*Energize, Workout, Feel good, Commute, Relax, Party, Romance, Sad, Focus, Sleep*), and jump back into **Recently Played**, **Your Playlists**, and **Top Picks** on Home.
- **Import Spotify & YouTube Music Playlists** — Paste any public Spotify or YouTube Music playlist link in the Library tab to import all its tracks straight into your app.
- **Cloud Sync & Accounts** — Optional per-user sign-in powered by **Supabase** to sync liked songs and custom playlists across all your devices, plus local persistence so your queue and last played track stay ready on restart.
- **Background Playback & Media Controls** — Native media session metadata, mobile lock-screen/notification playback controls, Android back-button minimization, **SponsorBlock** auto-skip, and a **Winter Snow** visual toggle.

---

## Downloads

Grab the latest installer for your device from the [**Download Page**](https://lostshayan.github.io/Music-app/) or directly below:

| Platform | Architecture | Download |
| :--- | :--- | :--- |
| **Android** | ARM64 (`.apk`) | [Music-android-arm64.apk](https://github.com/Lostshayan/Music-app/releases/latest/download/Music-android-arm64.apk) |
| **macOS** | Apple Silicon (`.dmg`) | [Music-macos-arm64.dmg](https://github.com/Lostshayan/Music-app/releases/latest/download/Music-macos-arm64.dmg) |
| **Windows** | x64 Installer (`.exe`) | [Music-windows-x64-setup.exe](https://github.com/Lostshayan/Music-app/releases/latest/download/Music-windows-x64-setup.exe) |

> **macOS Note:** If macOS Gatekeeper warns that the app cannot be opened or is damaged when downloaded from the internet, run:
> ```bash
> xattr -cr /Applications/Music.app
> ```

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Desktop & Mobile Shell** | [Tauri v2](https://v2.tauri.app/) (macOS, Windows, Android) |
| **Frontend** | [Next.js 14](https://nextjs.org/) (Static Export), React 18, TypeScript, Tailwind CSS, Lucide Icons |
| **Native Backend** | Rust (`reqwest`, `tokio`, local HTTP stream proxy, InnerTube & playlist resolvers) |
| **Auth & Cloud Sync** | [Supabase](https://supabase.com/) (`@supabase/supabase-js`) |
| **CI/CD** | GitHub Actions automated builds on `v*` tags |

---

## Project Structure

```text
yt-music-next/
├── src/
│   ├── app/              # Next.js App Router UI, player, lyrics, search, library
│   └── lib/              # Tauri IPC wrappers & Supabase client
├── src-tauri/
│   ├── src/              # Rust backend (InnerTube resolver, HTTP proxy, commands)
│   ├── icons/            # App icons for macOS, Windows, Android, iOS
│   └── tauri.conf.json   # Tauri v2 configuration
├── supabase/             # Database schema for cloud-synced playlists & likes
├── docs/                 # GitHub Pages download site & preview assets
└── .github/workflows/    # Automated multi-platform release workflow
```

---

## Local Development

### Prerequisites

- **Node.js** 18+ (20+ recommended)
- **Rust** & **Cargo** (`rustup`)
- **Tauri CLI** prerequisites for your OS ([Tauri v2 Guide](https://v2.tauri.app/start/prerequisites/))

### Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/Lostshayan/Music-app.git
   cd Music-app
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **(Optional) Configure Supabase Cloud Sync**
   Copy `.env.example` to `.env.local` and add your Supabase project credentials, then run `supabase/schema.sql` in your Supabase SQL editor:
   ```bash
   cp .env.example .env.local
   ```

4. **Run the app**
   ```bash
   # Desktop development window (Next.js + Tauri)
   npm run tauri dev

   # Or frontend-only dev server on http://localhost:3145
   npm run dev
   ```

5. **Build for production**
   ```bash
   npm run build
   npm run tauri build
   ```

---

<div align="center">
  <p><strong>Made by Shayan</strong></p>
  <p>
    <a href="https://github.com/Lostshayan">
      <img src="https://img.shields.io/badge/GitHub-Lostshayan-181717?style=flat-square&logo=github" alt="GitHub" />
    </a>
    <a href="https://www.linkedin.com/in/shayan-chokraborty/">
      <img src="https://img.shields.io/badge/LinkedIn-Shayan%20Chokraborty-0A66C2?style=flat-square&logo=linkedin" alt="LinkedIn" />
    </a>
    <a href="mailto:shayanc976@gmail.com">
      <img src="https://img.shields.io/badge/Email-shayanc976%40gmail.com-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email" />
    </a>
  </p>
</div>
