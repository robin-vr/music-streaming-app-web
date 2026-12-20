'use strict';
/* Browser implementation of the `api` that the desktop build gets from Electron.
   Everything lives in this browser's IndexedDB: nothing is uploaded anywhere. */
(() => {
  const AUDIO_EXT = ['.mp3', '.m4a', '.aac', '.flac', '.wav', '.ogg', '.oga', '.opus', '.webm', '.wma'];
  const extOf = (n) => { const i = n.lastIndexOf('.'); return i < 0 ? '' : n.slice(i).toLowerCase(); };
  const baseOf = (n) => { const i = n.lastIndexOf('.'); return i < 0 ? n : n.slice(0, i); };
  const isAudio = (f) => AUDIO_EXT.includes(extOf(f.name)) || /^audio\//.test(f.type);

  const handlers = {};
  const emit = (ch, ...a) => (handlers[ch] || []).forEach(cb => cb(...a));

  /* ---------- tiny IndexedDB helpers ---------- */
  let dbp;
  function openDb() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open('sonora-web', 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('tracks', { keyPath: 'id' }); d.createObjectStore('blobs'); d.createObjectStore('kv'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  const rq = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  async function run(stores, mode, fn) {
    const db = await openDb();
    return new Promise((res, rej) => {
      const t = db.transaction(stores, mode);
      const done = new Promise((ok, no) => { t.oncomplete = ok; t.onerror = () => no(t.error); t.onabort = () => no(t.error); });
      const work = Promise.resolve(fn(...[].concat(stores).map(s => t.objectStore(s))));
      Promise.all([work, done]).then(([v]) => res(v), rej);
    });
  }
  const kvGet = (k, d) => run('kv', 'readonly', s => rq(s.get(k))).then(v => v === undefined ? d : v);
  const kvSet = (k, v) => run('kv', 'readwrite', s => rq(s.put(v, k)));

  /* ---------- object URLs ---------- */
  const urls = new Map();
  function urlFor(key, blob) {
    const u = urls.get(key);
    if (u && u.blob === blob) return u.url;
    if (u) URL.revokeObjectURL(u.url);
    const url = URL.createObjectURL(blob);
    urls.set(key, { blob, url });
    return url;
  }
  function dropUrl(key) { const u = urls.get(key); if (u) { URL.revokeObjectURL(u.url); urls.delete(key); } }

  function publicTrack(t, audio, art) {
    return { ...t, url: urlFor('audio:' + t.id, audio), art: art ? urlFor('art:' + t.id, art) : null };
  }
  async function loadTrack(id) {
    return run(['tracks', 'blobs'], 'readonly', async (ts, bs) => {
      const t = await rq(ts.get(id)); if (!t) return null;
      const [audio, art] = await Promise.all([rq(bs.get('audio:' + id)), rq(bs.get('art:' + id))]);
      return audio ? publicTrack(t, audio, art) : null;
    });
  }

  /* ---------- file picking ---------- */
  function pick({ dir = false, accept = '', multiple = true } = {}) {
    return new Promise((res) => {
      const i = document.createElement('input');
      i.type = 'file'; i.multiple = multiple; if (dir) i.webkitdirectory = true; if (accept) i.accept = accept;
      i.style.display = 'none';
      const finish = (v) => { res(v); setTimeout(() => i.remove(), 0); };
      i.onchange = () => finish(Array.from(i.files));
      i.oncancel = () => finish(null);
      document.body.appendChild(i);
      i.click();
    });
  }

  async function fingerprint(file) {
    const N = 262144;
    const parts = [file.slice(0, N), file.slice(Math.max(0, file.size - N))];
    const buf = await new Blob([...parts, String(file.size)]).arrayBuffer();
    const h = await crypto.subtle.digest('SHA-1', buf);
    return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
  }

  /* ---------- importing ---------- */
  async function importFiles(list) {
    const all = Array.from(list);
    const files = all.filter(isAudio);
    const lrcs = new Map(all.filter(f => extOf(f.name) === '.lrc').map(f => [baseOf(f.name).toLowerCase(), f]));
    const existing = new Set((await run('tracks', 'readonly', s => rq(s.getAll()))).map(t => t.hash));
    let added = 0, skipped = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        const hash = await fingerprint(f);
        if (existing.has(hash)) { skipped++; }
        else {
          let meta = { common: {}, format: {} };
          try { meta = await SonoraMM.parseBlob(f, { duration: true }); } catch { /* unreadable tags */ }
          const c = meta.common || {};
          const id = crypto.randomUUID();
          const base = baseOf(f.name);
          let title = c.title, artist = c.artist;
          if (!title) { const m = base.match(/^(.+?)\s+-\s+(.+)$/); if (m && !artist) { artist = m[1]; title = m[2]; } else title = base; }
          let lyrics = Array.isArray(c.lyrics) ? c.lyrics.map(l => (typeof l === 'string' ? l : l.text || '')).join('\n') : '';
          const lrc = lrcs.get(base.toLowerCase());
          if (lrc) { try { lyrics = await lrc.text(); } catch { } }
          const pic = c.picture && c.picture[0];
          const artBlob = pic && pic.data ? new Blob([pic.data], { type: pic.format || 'image/jpeg' }) : null;
          const track = {
            id, hash, file: f.name, artFile: artBlob ? id : null,
            title: title.trim(), artist: (artist || 'Unknown Artist').trim(), album: (c.album || 'Unknown Album').trim(),
            albumArtist: c.albumartist || artist || 'Unknown Artist', genre: (c.genre && c.genre[0]) || '', year: c.year || null,
            trackNo: (c.track && c.track.no) || null, duration: (meta.format && meta.format.duration) || 0,
            lyrics, addedAt: Date.now(), plays: 0, lastPlayed: null
          };
          await run(['tracks', 'blobs'], 'readwrite', (ts, bs) => {
            ts.put(track); bs.put(f, 'audio:' + id); if (artBlob) bs.put(artBlob, 'art:' + id);
          });
          existing.add(hash); added++;
        }
      } catch (e) { console.warn('import failed', f.name, e); skipped++; }
      emit('import-progress', { done: i + 1, total: files.length, name: f.name });
    }
    return { added, skipped, total: files.length };
  }

  async function walkEntry(entry, out) {
    if (entry.isFile) { await new Promise(r => entry.file(f => { out.push(f); r(); }, r)); return; }
    if (!entry.isDirectory) return;
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((r) => reader.readEntries(r, () => r([])));
      if (!batch.length) break;
      for (const e of batch) await walkEntry(e, out);
    }
  }

  /* ---------- misc helpers ---------- */
  function download(name, text, type = 'audio/x-mpegurl') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  async function imageToDataUrl(file, max = 512) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.88);
  }

  window.api = {
    isWeb: true,

    async getDb() {
      const [tracks, playlists, liked, history, settings] = await Promise.all([
        run(['tracks', 'blobs'], 'readonly', async (ts, bs) => {
          const list = await rq(ts.getAll());
          const out = await Promise.all(list.map(async t => {
            const [audio, art] = await Promise.all([rq(bs.get('audio:' + t.id)), rq(bs.get('art:' + t.id))]);
            return audio ? publicTrack(t, audio, art) : null;
          }));
          return out.filter(Boolean);
        }),
        kvGet('playlists', []), kvGet('liked', []), kvGet('history', []), kvGet('settings', {})
      ]);
      return { tracks, playlists, liked, history, settings };
    },

    async importDialog(kind) {
      const files = await pick(kind === 'folder' ? { dir: true } : { accept: 'audio/*,.mp3,.m4a,.aac,.flac,.wav,.ogg,.oga,.opus,.webm,.wma,.lrc' });
      return files ? importFiles(files) : null;
    },
    importFiles: (files) => importFiles(files),
    importDrop(dt) {
      // read the entries synchronously: a DataTransfer is only valid during the drop event
      const entries = Array.from(dt.items || []).map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
      const loose = Array.from(dt.files || []);
      return (async () => {
        let files = [];
        if (entries.length) for (const e of entries) await walkEntry(e, files); else files = loose;
        return importFiles(files);
      })();
    },

    async updateTrack(id, patch) {
      await run('tracks', 'readwrite', async (s) => {
        const t = await rq(s.get(id)); if (!t) return;
        for (const k of ['title', 'artist', 'album', 'genre', 'year', 'lyrics']) if (k in patch) t[k] = patch[k];
        s.put(t);
      });
      return loadTrack(id);
    },
    async setTrackArt(id) {
      const f = await pick({ accept: 'image/*', multiple: false });
      if (!f || !f[0]) return null;
      await run(['tracks', 'blobs'], 'readwrite', async (ts, bs) => {
        const t = await rq(ts.get(id)); if (!t) return;
        t.artFile = id; ts.put(t); bs.put(f[0], 'art:' + id);
      });
      return loadTrack(id);
    },
    async deleteTracks(ids) {
      await run(['tracks', 'blobs'], 'readwrite', (ts, bs) => { for (const id of ids) { ts.delete(id); bs.delete('audio:' + id); bs.delete('art:' + id); } });
      ids.forEach(id => { dropUrl('audio:' + id); dropUrl('art:' + id); });
      return true;
    },
    async played(id) {
      await run('tracks', 'readwrite', async (s) => { const t = await rq(s.get(id)); if (t) { t.plays = (t.plays || 0) + 1; t.lastPlayed = Date.now(); s.put(t); } });
      const h = await kvGet('history', []);
      h.unshift({ id, at: Date.now() });
      await kvSet('history', h.slice(0, 500));
    },
    reveal() { },
    setLiked: (ids) => kvSet('liked', ids),
    setPlaylists: (p) => kvSet('playlists', JSON.parse(JSON.stringify(p))),
    setSettings: (s) => kvSet('settings', JSON.parse(JSON.stringify(s))),
    clearHistory: () => kvSet('history', []),
    async playlistCover() {
      const f = await pick({ accept: 'image/*', multiple: false });
      return f && f[0] ? imageToDataUrl(f[0]) : null;
    },
    async exportPlaylist(name, ids) {
      const all = await run('tracks', 'readonly', s => rq(s.getAll()));
      const by = new Map(all.map(t => [t.id, t]));
      const lines = ['#EXTM3U'];
      for (const id of ids) { const t = by.get(id); if (t) { lines.push(`#EXTINF:${Math.round(t.duration)},${t.artist} - ${t.title}`, t.file); } }
      download(name.replace(/[\\/:*?"<>|]/g, '_') + '.m3u', lines.join('\r\n'));
      return true;
    },
    openLibraryFolder() { },
    win() { }, setPlaying() { }, setProgress() { }, setTitle() { },
    on(ch, cb) { (handlers[ch] = handlers[ch] || []).push(cb); }
  };

  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => { });
})();
