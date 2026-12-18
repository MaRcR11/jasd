<p align="center"><img src="assets/logo-text.svg" height="42" alt="JASD"/></p>

<p align="center">JASD is just a simple downloader for videos and audio from YouTube and hundreds of other sites.</p>

https://github.com/user-attachments/assets/2ba0d699-f57b-410b-bb67-f38a038792f2

- **Video + Audio** or **audio only** download
- **Download queue** with a steady progress and ETA; pause and resume any download
- **Track lists**: download tracks by artist and title from a file you keep
- **Proxy** support for fetching and downloading
- **30 languages** with auto-detection

---

## Platform Support

| Platform | Minimum Version | Architecture | Package |
|----------|----------------|-------------|---------|
| **Windows** | Windows 10 | x64 | NSIS installer (`.exe`) |
| **macOS** | macOS 10.15 Catalina | x64 (Intel), arm64 (Apple Silicon) | DMG (`.dmg`) |
| **Linux** | Ubuntu 18.04 / Fedora 32 / Debian 10 | x64 | AppImage (`.AppImage`), Debian package (`.deb`) |

> Windows 7, 8, and 8.1 are **not supported** — Electron 23+ requires Windows 10 or later.

---

## Quick Start

### 1. Dependencies

- **yt-dlp** — bundled in releases; for dev builds place the binary in `bin/` or have it on your PATH — [github.com/yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp)
- **ffmpeg** — must be on your PATH — [ffmpeg.org](https://ffmpeg.org/download.html)

### 2. Run

```bash
npm install
npm start
```

### 3. Build

```bash
npm run build          # current platform
npm run build:win      # Windows NSIS installer
npm run build:mac      # macOS DMG (universal)
npm run build:linux    # AppImage + deb
```

The demo video at the top is recorded with `npm run demo:video` (needs ffmpeg and yt-dlp on PATH and a network connection). It plays a fixed scene in a fresh profile and writes `dist/demo.mp4`; upload that file to the README on GitHub to replace the video.

On Windows, development runs use a separate taskbar app ID so Electron's icon is not associated with the installed JASD app. If an existing taskbar pin still shows Electron after updating, unpin it, launch JASD from the Start menu, and pin the running JASD window again.

### Updates

JASD checks GitHub for a new release and can install it from Settings. On Windows the installer runs silently as an update: same folder, shortcuts stay where they are (a removed one is not brought back), settings and queue are kept, and JASD starts again on its own. The AppImage replaces itself in place. On macOS and for the .deb package the button opens the release page. Every download is checked against the size and SHA-256 that GitHub lists for the file before anything runs.

---

## Download Options

The same options are used on the Download page and for track lists. Each page remembers its own choices.

| Option | Description |
|--------|-------------|
| **Video Quality** | Best, or a maximum resolution (the ones the video offers, after fetch) |
| **Container** | MP4, MKV, WebM, MOV |
| **Audio Quality** | VBR 0 (best) to 5, or fixed bitrate (128K / 192K / 320K) |
| **Audio Only** | MP3 / AAC / FLAC / Opus / WAV / M4A |
| **Embed Thumbnail** | Attach cover art to file |
| **Embed Metadata** | Add title, artist, album tags; track list downloads use the list's artist, title, album and year |
| **Embed Chapters** | Keep the video's chapters in the file |
| **Embed Subtitles** | Subtitles and auto captions, optionally only some languages (`en,de`, `all`) |
| **SponsorBlock** | Mark sponsor segments as chapters, or cut sponsors, self promotion and non music parts out |
| **Clip** | Download only a part of a single video (`0:30` to `1:45`) |
| **Rate Limit** | Throttle bandwidth (e.g. `2M`, `500K`) |
| **Playlist Items** | Specific items only: `1-5`, `1,3,7` |
| **Custom Filename** | Override the auto title-based filename |

Settings that apply to every download:

| Setting | Description |
|---------|-------------|
| **Output Folder** | Where finished files go |
| **Parallel Downloads** | 1 to 10 downloads at once |
| **Fragments per Download** | Download parts of one video in parallel (`--concurrent-fragments`) |
| **Skip Already Downloaded** | Keeps an archive and skips videos downloaded before |
| **Prefer Opus Audio** | Use Opus stream instead of AAC (re-encoded to AAC for compatibility) |
| **Cookies** | Import cookies.txt, or read cookies from an installed browser, for restricted content |
| **Proxy** | HTTP, HTTPS or SOCKS proxy for all requests |
| **Notifications** | Turn messages off completely, or by kind: finished downloads (once at the end, for every download, or off), errors, track list changes, other messages, and a system notification when JASD is in the background |

### Queue

Downloads can be paused and resumed one by one, per playlist or all at once. A paused download keeps its partial file and continues where it stopped. Finished, failed, cancelled and paused entries can be removed from the queue. The queue survives a restart: downloads that were running or waiting come back paused and continue from their partial file when resumed.

When a site limits requests (HTTP 429), the download waits and tries again up to three times (after 30 s, 1 min and 2 min). Failed downloads show the reason in the queue, for example a private, age restricted or region locked video, a bot check that needs cookies, a missing ffmpeg or a full disk. yt-dlp itself can be updated from Settings.

## Track Lists

The **Lists** view links a file with tracks and downloads them by artist and title (no link needed: the best fitting video is picked from the first search results, so versions like *Slowed & Reverb*, *Live* or *Remix* are respected). JASD reads and writes the file itself, so it can be kept and edited anywhere else too.

- **Live**: changes made in the app are saved to the file right away, and changes made to the file elsewhere show up in the app.
- **Table**: sort by any column, click rows to select them (`Ctrl+A` selects all matching, `Esc` clears, `F2` edits, `Delete` deletes), double-click a row to download it. Tracks can be added, edited and deleted; deleting can be undone.
- **Search and filters**: search across all columns, and filter each column (artist, title, album, year, section) with operators like *contains*, *is any of*, *starts with*, *between* or *is empty*. Filters, search and sort are kept between sessions.
- **Fast**: lists with tens of thousands of tracks load, filter and save in milliseconds, and lines that are not changed stay exactly as they were.
- **Downloads**: the download options (format, quality, tags and the rest) are set in the list's own options dialog; several tracks go to the queue as one group.

### Supported files

| File | Source | In JASD |
|------|--------|---------|
| `.txt` | One track per line, `Artist - Title (Year)`, sections like `### Rock ###`, other lines are kept as notes | Editable |
| `.csv` / `.tsv` | Columns by header (`artist`, `title`, `album`, `year`, `section`, …), also exports from Exportify, TuneMyMusic, Soundiiz and similar tools | Editable |
| `.txt` (tab separated) | Apple Music / iTunes "Export as text" (UTF-16) | Editable |
| `.xml` | Apple Music / iTunes library or playlist export | Read-only |
| `.json` | Spotify account data (`Playlist1.json`, `YourLibrary.json`) | Read-only |
| `.m3u` / `.m3u8`, `.pls`, `.xspf` | Playlists from players and from SoundCloud and other download tools | Read-only |

Read-only playlists can be downloaded right away, or saved as a `.txt` or `.csv` list to edit them. The file's encoding (UTF-8, UTF-16, Latin-1), byte order mark and line endings are kept when saving.

---

## License

Free for private personal use. Any other use requires a commercial license — see [LICENSE](LICENSE) for details.
