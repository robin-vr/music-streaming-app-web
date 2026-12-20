# Sonora Music (web)

A music player that runs in your browser, so there's nothing to install. It has two looks you can switch between: **YouTube Music** and **Spotify**.
Open the site, click **Upload music**, and play your own files.

This is the website version of the Windows app in
[music-streaming-app-for-windows](https://github.com/robin-vr/music-streaming-app-for-windows). Both share the same code.

## Your music stays on your device

Songs are stored inside your browser (IndexedDB) and are never uploaded to a server.
That also means your library only exists in that browser on that device, and clearing the site's data deletes it.
You can also add the site to your desktop or phone as an app (the browser's "Install" button) and it will work offline.

## Features

Playlists, liked songs, queue, radio and autoplay, synced lyrics (add an `.lrc` file with the same name as the song), crossfade, a 10-band equalizer, a sleep timer, playback speed, a full-screen player with a visualizer, search, listening stats, album and artist pages, and keyboard shortcuts.
Switch looks in **Settings → Look**, or from the **Upload music** menu.
Uploading reads MP3, M4A/AAC, FLAC, WAV, OGG, Opus and WebM files, along with their tags and cover art. You can pick files or a folder, or drag them onto the page.

## Put it online (GitHub Pages)

1. Open this repository on GitHub, then **Settings → Pages**.
2. Under **Build and deployment**, choose **Deploy from a branch**, pick `main` and `/ (root)`, and save.
3. After a minute the site is live at `https://<your-username>.github.io/<this-repo-name>/`.

GitHub Pages on a private repository needs a paid GitHub plan. On a free plan, make the repository public.
Any static host (Netlify, Cloudflare Pages, a plain web server) works too: just serve this folder. Open it over `https://` or `localhost`, not by double-clicking `index.html`, because browsers block storage and offline mode on `file://` pages.

To try it locally:

```
python3 -m http.server 8000
```

then open http://localhost:8000.

## Updating

These files are generated from the desktop app's repository (`npm run build:web` there). Don't edit them by hand.
