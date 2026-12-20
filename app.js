'use strict';
/* =========================================================================
   Sonora — renderer
   ========================================================================= */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (sec) => { sec = Math.max(0, Math.floor(sec || 0)); const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`; };
const fmtLong = (sec) => { const h = Math.floor(sec / 3600), m = Math.round(sec / 60) % 60; return h ? `${h} hr ${m} min` : `${Math.max(1, Math.round(sec / 60))} min`; };
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const shuffleArr = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const hashStr = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const relDate = (ts) => {
  if (!ts) return '';
  const d = (Date.now() - ts) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} hr ago`;
  if (d < 86400 * 7) return `${Math.floor(d / 86400)} days ago`;
  return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/* ---------------- State ---------------- */
const S = {
  tracks: new Map(),
  playlists: [],
  liked: [],          // ids, newest first
  likedAt: {},        // id -> timestamp
  history: [],
  settings: {},
};
const DEFAULT_SETTINGS = {
  volume: 0.8, muted: false, shuffle: false, repeat: 'off', speed: 1,
  eq: { enabled: false, preset: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0 },
  crossfade: 0, autoplay: true, normalize: false, accent: '#ff0000', theme: 'ytm', sideCollapsed: false,
  sideWidth: 300, rightOpen: false, rightTab: 'now', libChip: 'playlists', libSort: 'recent',
  recentCtx: [], recentSearches: [], libView: 'list', visualizer: true, likedAt: {}
};

const ACCENTS = ['#ff0000', '#ff4d6d', '#7c5cff', '#2f8fff', '#22d27a', '#ffb02e', '#14c8c8'];

function persistSettings() { api.setSettings(S.settings); }
function savePlaylists() { api.setPlaylists(S.playlists); renderSidebar(); }
function saveLiked() { S.settings.likedAt = S.likedAt; persistSettings(); api.setLiked(S.liked); }

/* ---------------- Helpers: tracks/albums/artists ---------------- */
const T = (id) => S.tracks.get(id);
const allTracks = () => Array.from(S.tracks.values());
const albumKey = (t) => (t.album + '\u0001' + (t.albumArtist || t.artist)).toLowerCase();
const isLiked = (id) => S.likedAt[id] != null;

function albums() {
  const m = new Map();
  for (const t of S.tracks.values()) {
    const k = albumKey(t);
    if (!m.has(k)) m.set(k, { key: k, name: t.album, artist: t.albumArtist || t.artist, year: t.year, art: t.art, tracks: [], addedAt: t.addedAt, lastPlayed: 0 });
    const a = m.get(k);
    a.tracks.push(t.id);
    if (!a.art && t.art) a.art = t.art;
    if (!a.year && t.year) a.year = t.year;
    a.addedAt = Math.max(a.addedAt, t.addedAt);
    a.lastPlayed = Math.max(a.lastPlayed, t.lastPlayed || 0);
  }
  for (const a of m.values()) a.tracks.sort((x, y) => (T(x).trackNo || 999) - (T(y).trackNo || 999) || T(x).title.localeCompare(T(y).title));
  return Array.from(m.values());
}
function splitArtists(s) { return String(s || '').split(/\s*(?:,|;|&|\/|\bfeat\.?|\bft\.?|\bx\b)\s*/i).map(x => x.trim()).filter(Boolean); }
function artists() {
  const m = new Map();
  for (const t of S.tracks.values()) {
    for (const name of splitArtists(t.artist)) {
      const k = name.toLowerCase();
      if (!m.has(k)) m.set(k, { key: k, name, tracks: [], art: null, plays: 0, addedAt: 0, lastPlayed: 0 });
      const a = m.get(k);
      a.tracks.push(t.id);
      if (!a.art && t.art) a.art = t.art;
      a.plays += t.plays || 0;
      a.addedAt = Math.max(a.addedAt, t.addedAt);
      a.lastPlayed = Math.max(a.lastPlayed, t.lastPlayed || 0);
    }
  }
  return Array.from(m.values());
}
function genres() {
  const m = new Map();
  for (const t of S.tracks.values()) {
    const g = (t.genre || '').trim();
    if (!g) continue;
    const k = g.toLowerCase();
    if (!m.has(k)) m.set(k, { key: k, name: g, tracks: [] });
    m.get(k).tracks.push(t.id);
  }
  return Array.from(m.values()).sort((a, b) => b.tracks.length - a.tracks.length);
}
function getArtist(key) { return artists().find(a => a.key === key); }
function getAlbum(key) { return albums().find(a => a.key === key); }
function playlistById(id) { return S.playlists.find(p => p.id === id); }
function totalDur(ids) { return ids.reduce((s, id) => s + (T(id)?.duration || 0), 0); }

/* ---------------- Covers ---------------- */
function genColors(seed) {
  const h = hashStr(seed) % 360;
  return [`hsl(${h},65%,45%)`, `hsl(${(h + 50) % 360},70%,25%)`];
}
function genCover(seed, label, cls = '', iconName = 'music') {
  const [a, b] = genColors(seed);
  return `<div class="cover cover-gen ${cls}" style="background:linear-gradient(135deg,${a},${b})">${ic(iconName, 28)}</div>`;
}
function imgCover(src, cls = '') { return `<img class="cover ${cls}" src="${esc(src)}" loading="lazy" draggable="false" alt="">`; }
function trackCover(t, cls = '') { return t && t.art ? imgCover(t.art, cls) : genCover(t ? t.album + t.artist : 'x', '', cls); }
function likedCover(cls = '') { return `<div class="cover cover-gen ${cls}" style="background:linear-gradient(135deg,#4c1fff,var(--accent))">${ic('heartFill', 26)}</div>`; }
function historyCover(cls = '') { return `<div class="cover cover-gen ${cls}" style="background:linear-gradient(135deg,#1e3264,#477d95)">${ic('history', 26)}</div>`; }
function allSongsCover(cls = '') { return `<div class="cover cover-gen ${cls}" style="background:linear-gradient(135deg,#af2896,#509bf5)">${ic('music', 26)}</div>`; }
function playlistCover(p, cls = '') {
  if (p.cover) return imgCover(p.cover, cls);
  const arts = [...new Set(p.tracks.map(id => T(id)?.art).filter(Boolean))];
  if (arts.length >= 4) return `<div class="cover ${cls}" style="display:grid;grid-template-columns:1fr 1fr;overflow:hidden">${arts.slice(0, 4).map(a => `<img src="${esc(a)}" style="width:100%;height:100%;object-fit:cover;display:block" draggable="false">`).join('')}</div>`;
  if (arts.length) return imgCover(arts[0], cls);
  return genCover(p.id, p.name, cls, 'music');
}
function mixCover(seedArt, title, color, cls = '') {
  return `<div class="cover ${cls}" style="position:relative;overflow:hidden;background:${color}">
    ${seedArt ? `<img src="${esc(seedArt)}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.85" draggable="false">` : ''}
    <div style="position:absolute;left:0;right:0;bottom:0;padding:10px 12px;background:linear-gradient(transparent,rgba(0,0,0,.8));font-weight:800;font-size:15px;color:#fff;text-align:left">${esc(title)}</div>
    <div style="position:absolute;left:0;top:0;bottom:0;width:6px;background:${color}"></div></div>`;
}

/* ---------------- Dynamic colour from artwork ---------------- */
const colorCache = new Map();
function artColor(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    if (colorCache.has(src)) return resolve(colorCache.get(src));
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 24;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0, 24, 24);
        const d = x.getImageData(0, 0, 24, 24).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const w = 1 + (mx - mn) / 32; // weight saturated pixels
          r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; n += w;
        }
        r /= n; g /= n; b /= n;
        const k = Math.min(1, 150 / Math.max(r, g, b, 1)); // keep it dark enough for white text
        const col = [Math.round(r * k), Math.round(g * k), Math.round(b * k)];
        colorCache.set(src, col); resolve(col);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
function hslToRgb(h, s, l) { s /= 100; l /= 100; const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)]; }
async function setViewColor(src, seed) {
  let col = await artColor(src);
  if (!col) col = hslToRgb(hashStr(seed || 'sonora') % 360, 45, 30);
  document.documentElement.style.setProperty('--dyn', col.join(','));
}

/* ---------------- Toast / modal / context menu ---------------- */
let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600); }

function openModal(html, onMount) {
  const m = $('#modal'), c = $('#modalCard');
  c.innerHTML = html;
  m.classList.remove('hidden');
  onMount && onMount(c);
  const f = c.querySelector('input,textarea'); f && setTimeout(() => f.focus(), 30);
}
function closeModal() { $('#modal').classList.add('hidden'); $('#modalCard').innerHTML = ''; }
$('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(); });

function confirmDialog(title, text, okLabel = 'Delete') {
  return new Promise((res) => {
    openModal(`<h2>${esc(title)}</h2><p style="color:var(--muted);line-height:1.5">${text}</p>
      <div class="modal-actions"><button class="pill-btn ghost" data-a="no">Cancel</button><button class="pill-btn accent" data-a="yes">${esc(okLabel)}</button></div>`, (c) => {
      c.querySelector('[data-a=no]').onclick = () => { closeModal(); res(false); };
      c.querySelector('[data-a=yes]').onclick = () => { closeModal(); res(true); };
    });
  });
}

let ctxSub = null;
function closeCtx() { $('#ctxMenu').classList.add('hidden'); if (ctxSub) { ctxSub.remove(); ctxSub = null; } }
function showCtx(x, y, items) {
  closeCtx();
  const m = $('#ctxMenu');
  m.innerHTML = '';
  for (const it of items) {
    if (!it) continue;
    if (it === '-') { m.insertAdjacentHTML('beforeend', '<div class="ctx-sep"></div>'); continue; }
    const b = document.createElement('button');
    b.className = 'ctx-item' + (it.danger ? ' danger' : '');
    b.innerHTML = `${ic(it.icon || 'music', 18)}<span>${esc(it.label)}</span>${it.sub ? `<span class="arrow">${ic('fwd', 14)}</span>` : ''}`;
    if (it.sub) {
      b.addEventListener('mouseenter', () => openSub(b, it.sub));
      b.addEventListener('click', (e) => { e.stopPropagation(); openSub(b, it.sub); });
    } else {
      b.addEventListener('mouseenter', () => { if (ctxSub) { ctxSub.remove(); ctxSub = null; $$('.ctx-item.open').forEach(x => x.classList.remove('open')); } });
      b.addEventListener('click', () => { closeCtx(); it.action(); });
    }
    m.appendChild(b);
  }
  m.classList.remove('hidden');
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = (y + r.height > innerHeight - 8 ? Math.max(8, y - r.height) : y) + 'px';
}
function openSub(anchor, subFn) {
  if (ctxSub && ctxSub.__anchor === anchor) return;
  if (ctxSub) ctxSub.remove();
  $$('.ctx-item.open').forEach(x => x.classList.remove('open'));
  anchor.classList.add('open');
  const sub = document.createElement('div');
  sub.className = 'ctx-sub';
  sub.__anchor = anchor;
  const { search, items } = subFn();
  const draw = (q = '') => {
    sub.querySelectorAll('.ctx-item,.ctx-sep').forEach(n => n.remove());
    for (const it of items) {
      if (it === '-') { sub.insertAdjacentHTML('beforeend', '<div class="ctx-sep"></div>'); continue; }
      if (q && !it.label.toLowerCase().includes(q.toLowerCase())) continue;
      const b = document.createElement('button');
      b.className = 'ctx-item';
      b.innerHTML = `${ic(it.icon || 'music', 18)}<span>${esc(it.label)}</span>`;
      b.onclick = () => { closeCtx(); it.action(); };
      sub.appendChild(b);
    }
  };
  if (search) {
    const inp = document.createElement('input');
    inp.className = 'ctx-search'; inp.placeholder = 'Find a playlist';
    inp.oninput = () => draw(inp.value);
    inp.onmousedown = (e) => e.stopPropagation();
    sub.appendChild(inp);
  }
  draw();
  document.body.appendChild(sub);
  ctxSub = sub;
  const ar = anchor.getBoundingClientRect(), r = sub.getBoundingClientRect();
  let left = ar.right + 2; if (left + r.width > innerWidth) left = ar.left - r.width - 2;
  sub.style.left = left + 'px';
  sub.style.top = Math.min(ar.top - 4, innerHeight - r.height - 8) + 'px';
}
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#ctxMenu') && !e.target.closest('.ctx-sub')) closeCtx(); });
window.addEventListener('blur', closeCtx);

/* ---------------- Track context menu ---------------- */
function addToPlaylistSub(ids) {
  return () => ({
    search: S.playlists.length > 6,
    items: [
      { label: 'New playlist', icon: 'plus', action: () => createPlaylist({ tracks: ids.slice() }) },
      '-',
      ...S.playlists.map(p => ({ label: p.name, icon: 'music', action: () => addToPlaylist(p.id, ids) }))
    ]
  });
}
function trackMenu(e, ids, opts = {}) {
  e.preventDefault();
  const one = ids.length === 1 ? T(ids[0]) : null;
  const allLiked = ids.every(isLiked);
  const items = [
    { label: 'Play next', icon: 'playnext', action: () => { playNext(ids); } },
    { label: 'Add to queue', icon: 'addq', action: () => { addToQueue(ids); } },
    { label: 'Add to playlist', icon: 'plus', sub: addToPlaylistSub(ids) },
    opts.playlistId ? { label: 'Remove from this playlist', icon: 'trash', action: () => removeFromPlaylist(opts.playlistId, ids) } : null,
    { label: allLiked ? 'Remove from Liked Songs' : 'Save to Liked Songs', icon: allLiked ? 'heartFill' : 'heart', action: () => setLiked(ids, !allLiked) },
    opts.queueIndex != null ? { label: 'Remove from queue', icon: 'close', action: () => removeFromQueue(opts.queueIndex, opts.queueKind) } : null,
    '-',
    one ? { label: 'Start radio', icon: 'radio', action: () => startRadio(one.id) } : null,
    one ? { label: 'Go to artist', icon: 'user', action: () => go('artist', { key: splitArtists(one.artist)[0].toLowerCase() }) } : null,
    one ? { label: 'Go to album', icon: 'album', action: () => go('album', { key: albumKey(one) }) } : null,
    '-',
    one ? { label: 'Edit song info', icon: 'edit', action: () => editTrack(one.id) } : null,
    one && !api.isWeb ? { label: 'Show in folder', icon: 'folder', action: () => api.reveal(one.id) } : null,
    { label: ids.length > 1 ? `Delete ${ids.length} songs from library` : 'Delete from library', icon: 'trash', danger: true, action: () => deleteTracks(ids) },
  ];
  showCtx(e.clientX, e.clientY, items);
}

/* ---------------- Liked ---------------- */
function setLiked(ids, on) {
  for (const id of ids) {
    if (on && !isLiked(id)) { S.likedAt[id] = Date.now(); S.liked.unshift(id); }
    else if (!on && isLiked(id)) { delete S.likedAt[id]; S.liked = S.liked.filter(x => x !== id); }
  }
  saveLiked();
  toast(on ? (ids.length > 1 ? `Added ${ids.length} songs to Liked Songs` : 'Added to Liked Songs') : 'Removed from Liked Songs');
  refreshLikes();
  renderSidebar();
  if (route.name === 'liked') render();
}
function toggleLike(id) { if (id) setLiked([id], !isLiked(id)); }
function refreshLikes() {
  $$('[data-like]').forEach(b => { const on = isLiked(b.dataset.like); b.classList.toggle('on', on); b.innerHTML = ic(on ? 'heartFill' : 'heart', b.dataset.size ? +b.dataset.size : 18); b.title = on ? 'Remove from Liked Songs' : 'Save to Liked Songs'; });
  const cur = player.current;
  const nb = $('#npLike');
  nb.classList.toggle('on', !!cur && isLiked(cur));
  nb.innerHTML = ic(cur && isLiked(cur) ? 'heartFill' : 'heart', 18);
}

/* ---------------- Playlists ---------------- */
function createPlaylist({ name, tracks = [], description = '' } = {}) {
  const n = S.playlists.length + 1;
  const p = { id: uid(), name: name || `My Playlist #${n}`, description, tracks: [], cover: null, createdAt: Date.now(), updatedAt: Date.now(), pinned: false };
  p.tracks = [...new Set(tracks)];
  S.playlists.unshift(p);
  savePlaylists();
  go('playlist', { id: p.id });
  toast(`Created "${p.name}"`);
  return p;
}
function addToPlaylist(pid, ids) {
  const p = playlistById(pid);
  if (!p) return;
  const fresh = ids.filter(id => !p.tracks.includes(id));
  if (!fresh.length) { toast(`Already in ${p.name}`); return; }
  p.tracks.push(...fresh);
  p.updatedAt = Date.now();
  savePlaylists();
  toast(`Added to ${p.name}`);
  if (route.name === 'playlist' && route.params.id === pid) render();
}
function removeFromPlaylist(pid, ids) {
  const p = playlistById(pid);
  if (!p) return;
  const set = new Set(ids);
  p.tracks = p.tracks.filter(id => !set.has(id));
  p.updatedAt = Date.now();
  savePlaylists();
  toast(`Removed from ${p.name}`);
  if (route.name === 'playlist' && route.params.id === pid) render();
}
async function deletePlaylist(pid) {
  const p = playlistById(pid);
  if (!p || !(await confirmDialog('Delete from Your Library?', `This will delete <b>${esc(p.name)}</b> from Your Library. Your songs stay in your library.`))) return;
  S.playlists = S.playlists.filter(x => x.id !== pid);
  savePlaylists();
  if (route.name === 'playlist' && route.params.id === pid) go('home');
  toast('Removed from Your Library');
}
function editPlaylist(pid) {
  const p = playlistById(pid);
  if (!p) return;
  let cover = p.cover;
  openModal(`<h2>Edit details <button class="icon-btn" data-a="x">${ic('close')}</button></h2>
    <div style="display:flex;gap:16px">
      <div id="plCoverPick" style="width:180px;flex-shrink:0;cursor:pointer;position:relative" title="Choose photo">${playlistCover(p, '')}</div>
      <div style="flex:1">
        <div class="field"><label>Name</label><input id="plName" value="${esc(p.name)}" maxlength="100"></div>
        <div class="field"><label>Description</label><textarea id="plDesc" rows="4" placeholder="Add an optional description" maxlength="300">${esc(p.description)}</textarea></div>
      </div>
    </div>
    <div class="modal-actions"><button class="pill-btn ghost" data-a="rmcover">Remove photo</button><button class="pill-btn" data-a="save">Save</button></div>`, (c) => {
    const pick = c.querySelector('#plCoverPick');
    pick.firstElementChild.style.cssText += ';width:180px;height:180px;border-radius:6px';
    pick.onclick = async () => { const u = await api.playlistCover(p.id); if (u) { cover = u; pick.innerHTML = imgCover(u); pick.firstElementChild.style.cssText = 'width:180px;height:180px;border-radius:6px'; } };
    c.querySelector('[data-a=x]').onclick = closeModal;
    c.querySelector('[data-a=rmcover]').onclick = () => { cover = null; pick.innerHTML = playlistCover({ ...p, cover: null }); pick.firstElementChild.style.cssText += ';width:180px;height:180px;border-radius:6px'; };
    const save = () => {
      p.name = c.querySelector('#plName').value.trim() || p.name;
      p.description = c.querySelector('#plDesc').value.trim();
      p.cover = cover;
      p.updatedAt = Date.now();
      savePlaylists(); closeModal(); render();
    };
    c.querySelector('[data-a=save]').onclick = save;
    c.querySelector('#plName').onkeydown = (e) => { if (e.key === 'Enter') save(); };
  });
}
function playlistMenu(e, pid) {
  e.preventDefault();
  const p = playlistById(pid);
  showCtx(e.clientX, e.clientY, [
    { label: 'Play', icon: 'play', action: () => playIds(p.tracks, 0, { type: 'playlist', id: pid, name: p.name }) },
    { label: 'Shuffle play', icon: 'shuffle', action: () => playIds(p.tracks, -1, { type: 'playlist', id: pid, name: p.name }, true) },
    { label: 'Add to queue', icon: 'addq', action: () => addToQueue(p.tracks) },
    '-',
    { label: 'Edit details', icon: 'edit', action: () => editPlaylist(pid) },
    { label: p.pinned ? 'Unpin playlist' : 'Pin playlist', icon: 'sparkle', action: () => { p.pinned = !p.pinned; savePlaylists(); } },
    { label: 'Duplicate', icon: 'copy', action: () => { const c = createPlaylist({ name: p.name + ' (copy)', tracks: p.tracks, description: p.description }); c.cover = p.cover; savePlaylists(); } },
    { label: 'Export as M3U', icon: 'download', action: async () => { if (await api.exportPlaylist(p.name, p.tracks)) toast('Playlist exported'); } },
    '-',
    { label: 'Delete', icon: 'trash', danger: true, action: () => deletePlaylist(pid) },
  ]);
}

/* ---------------- Library edits ---------------- */
async function deleteTracks(ids) {
  const what = ids.length === 1 ? `<b>${esc(T(ids[0]).title)}</b>` : `<b>${ids.length} songs</b>`;
  if (!(await confirmDialog('Delete from library?', `${what} will be removed from Sonora and its copy of the file deleted. Your original files are not touched.`))) return;
  await api.deleteTracks(ids);
  const set = new Set(ids);
  for (const id of ids) { S.tracks.delete(id); delete S.likedAt[id]; }
  S.liked = S.liked.filter(id => !set.has(id));
  S.playlists.forEach(p => p.tracks = p.tracks.filter(id => !set.has(id)));
  S.history = S.history.filter(h => !set.has(h.id));
  player.removeIds(set);
  toast(ids.length > 1 ? `Deleted ${ids.length} songs` : 'Song deleted');
  renderSidebar(); render(); renderRight();
}
function editTrack(id) {
  const t = T(id);
  openModal(`<h2>Edit song info <button class="icon-btn" data-a="x">${ic('close')}</button></h2>
    <div style="display:flex;gap:16px;margin-bottom:8px">
      <div id="trArt" style="width:140px;height:140px;flex-shrink:0;cursor:pointer" title="Change artwork">${trackCover(t)}</div>
      <div style="flex:1">
        <div class="field"><label>Title</label><input id="f-title" value="${esc(t.title)}"></div>
        <div class="field"><label>Artist</label><input id="f-artist" value="${esc(t.artist)}"></div>
      </div>
    </div>
    <div class="field"><label>Album</label><input id="f-album" value="${esc(t.album)}"></div>
    <div class="row2">
      <div class="field"><label>Genre</label><input id="f-genre" value="${esc(t.genre)}" list="genreList"><datalist id="genreList">${genres().map(g => `<option value="${esc(g.name)}">`).join('')}</datalist></div>
      <div class="field"><label>Year</label><input id="f-year" type="number" value="${esc(t.year || '')}"></div>
    </div>
    <div class="field"><label>Lyrics (plain text, or synced LRC like [01:23.45] line)</label><textarea id="f-lyrics" rows="7">${esc(t.lyrics || '')}</textarea></div>
    <div class="modal-actions"><button class="pill-btn ghost" data-a="x2">Cancel</button><button class="pill-btn" data-a="save">Save</button></div>`, (c) => {
    const art = c.querySelector('#trArt');
    art.firstElementChild.style.cssText += ';width:140px;height:140px;border-radius:6px';
    art.onclick = async () => {
      const nt = await api.setTrackArt(id);
      if (nt) { S.tracks.set(id, nt); art.innerHTML = trackCover(nt); art.firstElementChild.style.cssText += ';width:140px;height:140px;border-radius:6px'; updateNowPlaying(); }
    };
    c.querySelector('[data-a=x]').onclick = closeModal;
    c.querySelector('[data-a=x2]').onclick = closeModal;
    c.querySelector('[data-a=save]').onclick = async () => {
      const patch = {
        title: c.querySelector('#f-title').value.trim() || t.title,
        artist: c.querySelector('#f-artist').value.trim() || 'Unknown Artist',
        album: c.querySelector('#f-album').value.trim() || 'Unknown Album',
        genre: c.querySelector('#f-genre').value.trim(),
        year: parseInt(c.querySelector('#f-year').value, 10) || null,
        lyrics: c.querySelector('#f-lyrics').value,
      };
      const nt = await api.updateTrack(id, patch);
      if (nt) S.tracks.set(id, nt);
      closeModal(); toast('Song info saved');
      updateNowPlaying(); render(); renderSidebar(); renderRight();
    };
  });
}

/* =========================================================================
   Player engine: two <audio> elements routed through Web Audio for
   crossfade, a 10-band equalizer, volume normalisation and a visualizer.
   ========================================================================= */
const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const EQ_PRESETS = {
  'Flat': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Bass Boost': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  'Bass Reducer': [-6, -5, -4, -2, 0, 0, 0, 0, 0, 0],
  'Treble Boost': [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  'Vocal Boost': [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1],
  'Rock': [5, 4, 2, -1, -2, -1, 2, 3, 4, 5],
  'Pop': [-1, 1, 3, 4, 3, 0, -1, -1, 0, 1],
  'Electronic': [5, 4, 1, 0, -2, 1, 0, 2, 4, 5],
  'Hip-Hop': [5, 4, 2, 3, -1, -1, 1, 0, 2, 3],
  'Jazz': [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
  'Classical': [4, 3, 2, 1, -1, -1, 0, 2, 3, 4],
  'Acoustic': [4, 3, 2, 1, 2, 2, 3, 3, 2, 1],
  'Late Night': [3, 2, 1, 0, -1, 0, 1, 2, 2, 1],
  'Loudness': [6, 4, 0, 0, -2, 0, -1, -4, 5, 1],
};

const player = {
  els: [$('#audio'), Object.assign(new Audio(), { crossOrigin: 'anonymous', preload: 'auto' })],
  cur: 0,
  ctx: null, chain: null,
  current: null,          // track id
  context: { type: null, id: null, name: '', ids: [] },
  order: [], pos: -1,     // play order (possibly shuffled)
  manual: [],             // "Next in queue" (user-added)
  fading: false,
  sleepAt: null, sleepEndOfTrack: false, sleepTimer: null,
  countedPlay: false,

  get el() { return this.els[this.cur]; },
  get other() { return this.els[1 - this.cur]; },

  ensureAudio() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    const master = ctx.createGain();
    const pre = ctx.createGain();
    const filters = EQ_FREQS.map((f, i) => {
      const b = ctx.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f; b.Q.value = 1.1; b.gain.value = 0;
      return b;
    });
    const comp = ctx.createDynamicsCompressor(); // used for "normalize volume"
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256; analyser.smoothingTimeConstant = 0.8;
    const fades = this.els.map(el => {
      const src = ctx.createMediaElementSource(el);
      const g = ctx.createGain();
      src.connect(g); g.connect(pre);
      return g;
    });
    fades[1].gain.value = 0;
    this.els.forEach(e => e.volume = 1); // volume is handled by the master gain from now on
    let node = pre;
    for (const f of filters) { node.connect(f); node = f; }
    this.chain = { master, pre, filters, comp, analyser, fades, last: node };
    this.wireTail();
    this.applyEq();
    this.applyVolume();
  },
  wireTail() {
    const c = this.chain;
    try { c.last.disconnect(); c.comp.disconnect(); } catch { }
    if (S.settings.normalize) {
      c.comp.threshold.value = -24; c.comp.knee.value = 30; c.comp.ratio.value = 4; c.comp.attack.value = 0.01; c.comp.release.value = 0.25;
      c.last.connect(c.comp); c.comp.connect(c.master);
    } else c.last.connect(c.master);
    c.master.connect(c.analyser); c.analyser.connect(this.ctx.destination);
  },
  applyEq() {
    if (!this.chain) return;
    const eq = S.settings.eq;
    this.chain.filters.forEach((f, i) => f.gain.value = eq.enabled ? eq.gains[i] : 0);
    this.chain.pre.gain.value = eq.enabled ? Math.pow(10, (eq.preamp || 0) / 20) : 1;
  },
  applyVolume() {
    const v = S.settings.muted ? 0 : Math.pow(S.settings.volume, 2); // perceptual curve
    if (this.chain) this.chain.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
    else this.els.forEach(e => e.volume = v);
    updateVolumeUi();
  },

  load(id, { autoplay = true, startAt = 0 } = {}) {
    const t = T(id);
    if (!t) return;
    this.ensureAudio();
    this.current = id;
    this.countedPlay = false;
    const el = this.el;
    el.src = t.url;
    el.playbackRate = S.settings.speed;
    el.currentTime = startAt;
    if (this.chain) { this.chain.fades[this.cur].gain.cancelScheduledValues(0); this.chain.fades[this.cur].gain.value = 1; this.chain.fades[1 - this.cur].gain.value = 0; }
    this.other.pause();
    if (autoplay) el.play().catch(() => { });
    onTrackChange();
  },
  play() {
    if (!this.current) { const ids = allTracks().map(t => t.id); if (ids.length) playIds(ids, -1, { type: 'library', name: 'Your Library' }, true); return; }
    this.ensureAudio();
    this.el.play().catch(() => { });
  },
  pause() { this.el.pause(); },
  toggle() { this.el.paused ? this.play() : this.pause(); },
  seek(sec) { if (this.current) this.el.currentTime = Math.max(0, Math.min(sec, this.el.duration || 0)); },

  // Returns the id that would play next (without consuming the manual queue)
  peekNext() {
    if (S.settings.repeat === 'one') return this.current;
    if (this.manual.length) return this.manual[0];
    if (this.pos + 1 < this.order.length) return this.order[this.pos + 1];
    if (S.settings.repeat === 'all' && this.order.length) return this.order[0];
    return null;
  },
  advance(auto) {
    if (auto && S.settings.repeat === 'one') return this.current;
    if (this.manual.length) return this.manual.shift();
    if (this.pos + 1 < this.order.length) return this.order[++this.pos];
    if (S.settings.repeat === 'all' && this.order.length) {
      if (S.settings.shuffle) this.order = shuffleArr(this.context.ids);
      this.pos = 0;
      return this.order[0];
    }
    if (auto && S.settings.autoplay && this.current) {
      const more = radioFor(this.current, 20, new Set(this.order));
      if (more.length) { this.order.push(...more); toast('Autoplay: playing similar songs'); return this.order[++this.pos]; }
    }
    return null;
  },
  next(auto = false) {
    if (this.sleepEndOfTrack && auto) { this.finishSleep(); return; }
    const id = this.advance(auto);
    if (id) this.load(id);
    else { this.el.pause(); this.el.currentTime = 0; updatePlayUi(); }
  },
  prev() {
    if (this.el.currentTime > 3 || this.pos <= 0) { this.seek(0); return; }
    this.pos--;
    this.load(this.order[this.pos]);
  },
  crossfadeTo(id) {
    // start the next song on the idle element and fade between them
    const dur = S.settings.crossfade;
    const t = T(id);
    if (!t || !this.chain) return false;
    const now = this.ctx.currentTime;
    const outG = this.chain.fades[this.cur].gain, inG = this.chain.fades[1 - this.cur].gain;
    const old = this.el;
    this.cur = 1 - this.cur;
    const el = this.el;
    el.src = t.url; el.playbackRate = S.settings.speed; el.currentTime = 0;
    el.play().catch(() => { });
    outG.cancelScheduledValues(now); outG.setValueAtTime(outG.value, now); outG.linearRampToValueAtTime(0, now + dur);
    inG.cancelScheduledValues(now); inG.setValueAtTime(0, now); inG.linearRampToValueAtTime(1, now + dur);
    setTimeout(() => { if (old !== this.el) old.pause(); }, dur * 1000 + 200);
    this.current = id; this.countedPlay = false;
    onTrackChange();
    return true;
  },
  removeIds(set) {
    this.manual = this.manual.filter(id => !set.has(id));
    const cur = this.current;
    this.order = this.order.filter(id => !set.has(id) || id === cur);
    this.context.ids = this.context.ids.filter(id => !set.has(id));
    if (cur && set.has(cur)) {
      this.order = this.order.filter(id => id !== cur);
      this.el.pause(); this.el.removeAttribute('src'); this.current = null; this.pos = Math.min(this.pos, this.order.length - 1);
      onTrackChange();
    } else this.pos = this.order.indexOf(cur);
  },
  finishSleep() {
    // fade out then pause
    const el = this.el;
    if (this.chain) {
      const g = this.chain.master.gain, now = this.ctx.currentTime;
      g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + 4);
      setTimeout(() => { el.pause(); this.applyVolume(); }, 4100);
    } else el.pause();
    this.sleepAt = null; this.sleepEndOfTrack = false; clearInterval(this.sleepTimer);
    updateSleepUi();
    toast('Sleep timer ended — good night');
  },
};

for (const el of player.els) {
  el.addEventListener('timeupdate', () => {
    if (el !== player.el) return;
    updateProgress();
    // count a play after 30s or half the song
    if (!player.countedPlay && player.current && (el.currentTime > 30 || el.currentTime > (el.duration || 1e9) / 2)) {
      player.countedPlay = true;
      const t = T(player.current);
      if (t) { t.plays = (t.plays || 0) + 1; t.lastPlayed = Date.now(); }
      S.history.unshift({ id: player.current, at: Date.now() });
      api.played(player.current);
    }
    // crossfade trigger
    const cf = S.settings.crossfade;
    if (cf > 0 && !player.sleepEndOfTrack && S.settings.repeat !== 'one' && el.duration && el.duration > cf * 2 && el.duration - el.currentTime <= cf && !el.__xfaded) {
      el.__xfaded = true;
      const nid = player.advance(true);
      if (nid) player.crossfadeTo(nid);
    }
    updateLyricsSync();
  });
  el.addEventListener('loadedmetadata', () => { el.__xfaded = false; if (el === player.el) updateProgress(); });
  el.addEventListener('play', () => { if (el === player.el) updatePlayUi(); });
  el.addEventListener('pause', () => { if (el === player.el) updatePlayUi(); });
  el.addEventListener('ended', () => { if (el === player.el) player.next(true); });
  el.addEventListener('error', () => {
    if (el !== player.el || !el.getAttribute('src')) return;
    const t = T(player.current);
    toast(`Can't play "${t ? t.title : 'this file'}" — skipping`);
    setTimeout(() => player.next(true), 800);
  });
}

/* ---------------- Queue operations ---------------- */
function playIds(ids, startIndex = 0, ctx = {}, shuffle = null) {
  ids = ids.filter(id => S.tracks.has(id));
  if (!ids.length) { toast('Nothing to play yet'); return; }
  if (shuffle !== null && shuffle !== S.settings.shuffle) { S.settings.shuffle = shuffle; persistSettings(); updateModeUi(); }
  if (startIndex < 0) startIndex = Math.floor(Math.random() * ids.length);
  player.context = { type: ctx.type || null, id: ctx.id || null, name: ctx.name || '', ids: ids.slice() };
  const start = ids[startIndex];
  if (S.settings.shuffle) { player.order = [start, ...shuffleArr(ids.filter((_, i) => i !== startIndex))]; player.pos = 0; }
  else { player.order = ids.slice(); player.pos = startIndex; }
  player.load(start);
  if (ctx.type) noteRecentCtx(ctx);
}
function playNext(ids) { player.manual.unshift(...ids); if (!player.current) player.next(); toast(ids.length > 1 ? `${ids.length} songs will play next` : 'Will play next'); renderRight(); }
function addToQueue(ids) { player.manual.push(...ids); if (!player.current) player.next(); toast(ids.length > 1 ? `Added ${ids.length} songs to queue` : 'Added to queue'); renderRight(); }
function removeFromQueue(i, kind) {
  if (kind === 'manual') player.manual.splice(i, 1);
  else player.order.splice(i, 1);
  renderRight(); if (route.name === 'queue') render();
}
function toggleShuffle() {
  S.settings.shuffle = !S.settings.shuffle;
  const cur = player.current;
  if (player.context.ids.length) {
    if (S.settings.shuffle) { player.order = [cur, ...shuffleArr(player.context.ids.filter(id => id !== cur))].filter(Boolean); player.pos = cur ? 0 : -1; }
    else { player.order = player.context.ids.slice(); player.pos = player.order.indexOf(cur); }
  }
  persistSettings(); updateModeUi(); renderRight();
  toast(S.settings.shuffle ? 'Shuffle on' : 'Shuffle off');
}
function cycleRepeat() {
  const r = S.settings.repeat;
  S.settings.repeat = r === 'off' ? 'all' : r === 'all' ? 'one' : 'off';
  persistSettings(); updateModeUi();
  toast({ off: 'Repeat off', all: 'Repeat all', one: 'Repeat one' }[S.settings.repeat]);
}
function noteRecentCtx(ctx) {
  const key = ctx.type + ':' + (ctx.id || '');
  S.settings.recentCtx = [{ type: ctx.type, id: ctx.id, name: ctx.name, at: Date.now() }, ...S.settings.recentCtx.filter(c => c.type + ':' + (c.id || '') !== key)].slice(0, 20);
  persistSettings();
  renderSidebar();
}

/* Radio: songs similar to a seed, from your own library */
function radioFor(seedId, n = 25, exclude = new Set()) {
  const s = T(seedId);
  if (!s) return [];
  const sArtists = new Set(splitArtists(s.artist).map(a => a.toLowerCase()));
  const likedSet = new Set(S.liked);
  const scored = [];
  for (const t of S.tracks.values()) {
    if (t.id === seedId || exclude.has(t.id)) continue;
    let sc = Math.random() * 2;
    if (splitArtists(t.artist).some(a => sArtists.has(a.toLowerCase()))) sc += 4;
    if (t.genre && s.genre && t.genre.toLowerCase() === s.genre.toLowerCase()) sc += 3;
    if (albumKey(t) === albumKey(s)) sc += 1;
    if (t.year && s.year) sc += Math.max(0, 2 - Math.abs(t.year - s.year) / 5);
    if (likedSet.has(t.id)) sc += 1;
    sc += Math.min(2, (t.plays || 0) / 10);
    scored.push([sc, t.id]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  // interleave so the same artist doesn't play back-to-back too much
  return shuffleArr(scored.slice(0, n).map(x => x[1]));
}
function startRadio(id) {
  const t = T(id);
  const ids = [id, ...radioFor(id, 40)];
  const prevShuffle = S.settings.shuffle;
  S.settings.shuffle = false;
  playIds(ids, 0, { type: 'radio', id, name: `${t.title} Radio` });
  S.settings.shuffle = prevShuffle; updateModeUi();
  toast(`Started ${t.title} Radio`);
}

/* ---------------- Player UI ---------------- */
function updatePlayUi() {
  const playing = !player.el.paused && !!player.current;
  $('#playBtn').innerHTML = ic(playing ? 'pause' : 'play', 18);
  $('#playBtn').title = playing ? 'Pause (Space)' : 'Play (Space)';
  $('#miniPlay').innerHTML = ic(playing ? 'pause' : 'play', 18);
  $$('.eq-anim').forEach(e => e.classList.toggle('paused', !playing));
  $$('.fab[data-ctx]').forEach(b => { const on = isCtxPlaying(b.dataset.ctx) && playing; b.innerHTML = ic(on ? 'pause' : 'play', 22) + (b.classList.contains('big') ? `<span>${on ? 'Pause' : 'Play'}</span>` : ''); b.classList.toggle('playing', on); });
  api.setPlaying(playing);
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = player.current ? (playing ? 'playing' : 'paused') : 'none';
}
function isCtxPlaying(key) { if (!key || !player.context.type) return false; const [type, id = ''] = key.split(':'); return player.context.type === type && String(player.context.id || '') === id; }
function updateProgress() {
  const el = player.el, d = el.duration || (T(player.current)?.duration) || 0, c = el.currentTime || 0;
  if (!seekDrag) setSlider($('#seek'), d ? c / d : 0);
  $('#curTime').textContent = fmt(seekDrag ? seekDrag * d : c);
  $('#durTime').textContent = fmt(d);
  $('#miniFill').style.width = (d ? (c / d) * 100 : 0) + '%';
  api.setProgress(player.current && d ? c / d : -1);
  if ('mediaSession' in navigator && d && isFinite(d)) try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(c, d), playbackRate: el.playbackRate }); } catch { }
}
function updateModeUi() {
  const sh = $('#shuffleBtn'); sh.innerHTML = ic('shuffle', 18); sh.classList.toggle('on', S.settings.shuffle);
  const rp = $('#repeatBtn'); rp.innerHTML = ic(S.settings.repeat === 'one' ? 'repeat1' : 'repeat', 18); rp.classList.toggle('on', S.settings.repeat !== 'off');
  rp.title = { off: 'Enable repeat', all: 'Enable repeat one', one: 'Disable repeat' }[S.settings.repeat] + ' (Ctrl+R)';
  $('#speedBtn').textContent = S.settings.speed + 'x';
  $('#speedBtn').classList.toggle('on', S.settings.speed !== 1);
  $('#eqBtn').classList.toggle('on', S.settings.eq.enabled);
}
function updateVolumeUi() {
  const v = S.settings.muted ? 0 : S.settings.volume;
  setSlider($('#volume'), v);
  $('#muteBtn').innerHTML = ic(v === 0 ? 'vol0' : v < 0.5 ? 'vol1' : 'vol3', 18);
  $('#muteBtn').title = S.settings.muted ? 'Unmute (M)' : 'Mute (M)';
}
function updateSleepUi() {
  const b = $('#sleepBtn');
  b.classList.toggle('on', !!(player.sleepAt || player.sleepEndOfTrack));
  b.title = player.sleepEndOfTrack ? 'Sleep timer: end of track' : player.sleepAt ? `Sleep timer: ${Math.ceil((player.sleepAt - Date.now()) / 60000)} min left` : 'Sleep timer';
}
function setSlider(el, frac) {
  frac = Math.max(0, Math.min(1, frac || 0));
  el.querySelector('.fill').style.width = frac * 100 + '%';
  el.querySelector('.knob').style.left = frac * 100 + '%';
}
let seekDrag = null;
function bindSlider(el, onMove, onEnd) {
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    el.classList.add('drag');
    const r = el.getBoundingClientRect();
    const f = (ev) => Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
    onMove(f(e));
    const mm = (ev) => onMove(f(ev));
    const mu = (ev) => { el.classList.remove('drag'); document.removeEventListener('mousemove', mm); document.removeEventListener('mouseup', mu); onEnd && onEnd(f(ev)); };
    document.addEventListener('mousemove', mm); document.addEventListener('mouseup', mu);
  });
}
bindSlider($('#seek'), (f) => { if (!player.current) return; seekDrag = f; setSlider($('#seek'), f); updateProgress(); }, (f) => { if (!player.current) return; seekDrag = null; player.seek(f * (player.el.duration || 0)); });
bindSlider($('#volume'), (f) => { S.settings.volume = f; S.settings.muted = false; player.applyVolume(); }, () => persistSettings());
$('#volume').addEventListener('wheel', (e) => { e.preventDefault(); changeVolume(e.deltaY < 0 ? 0.05 : -0.05); });
function changeVolume(d) { S.settings.volume = Math.max(0, Math.min(1, S.settings.volume + d)); S.settings.muted = false; player.applyVolume(); persistSettings(); }

async function onTrackChange() {
  updateNowPlaying();
  updatePlayUi();
  renderRight();
  markPlayingRows();
  renderSidebar();
  if (!$('#fullPlayer').classList.contains('hidden')) renderFull();
}
function updateNowPlaying() {
  const t = T(player.current);
  $('#npArt').src = t ? (t.art || genCoverDataUrl(t)) : '';
  $('#npArt').style.visibility = t ? 'visible' : 'hidden';
  $('#npTitle').innerHTML = t ? `<span class="link" data-go-album="${esc(albumKey(t))}">${esc(t.title)}</span>` : '';
  $('#npArtist').innerHTML = !t ? '' : S.settings.theme === 'spotify' ? artistLinks(t.artist) : `${artistLinks(t.artist)} • ${esc(t.album)}${t.year ? ' • ' + t.year : ''}`;
  $('#npLike').style.visibility = t ? 'visible' : 'hidden';
  $('#miniArt').src = t ? (t.art || genCoverDataUrl(t)) : '';
  $('#miniTitle').textContent = t ? t.title : 'Nothing playing';
  $('#miniArtist').textContent = t ? t.artist : '';
  refreshLikes();
  api.setTitle(t ? `${t.title} · ${t.artist}` : 'Sonora');
  document.title = t ? `${t.title} · ${t.artist}` : 'Sonora';
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = t ? new MediaMetadata({
      title: t.title, artist: t.artist, album: t.album,
      artwork: t.art ? [{ src: t.art, sizes: '512x512' }] : []
    }) : null;
  }
  lyricsCache = null;
}
function artistLinks(str) {
  return splitArtists(str).map(a => `<span class="link" data-go-artist="${esc(a.toLowerCase())}">${esc(a)}</span>`).join(', ') || esc(str);
}
const genCache = new Map();
function genCoverDataUrl(t) {
  const k = t.album + t.artist;
  if (genCache.has(k)) return genCache.get(k);
  const [a, b] = genColors(k);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/><g transform="translate(32 32) scale(1.5)" fill="none" stroke="rgba(255,255,255,.85)" stroke-width="1.8">${ICONS.music.replace(/currentColor/g, 'rgba(255,255,255,.85)')}</g></svg>`;
  const u = 'data:image/svg+xml;base64,' + btoa(svg);
  genCache.set(k, u);
  return u;
}
function markPlayingRows() {
  const playing = !player.el.paused;
  $$('.tr[data-id]').forEach(r => {
    const on = r.dataset.id === player.current;
    r.classList.toggle('playing', on);
    const n = r.querySelector('.c-num');
    if (!n) return;
    const num = n.querySelector('.n-num'), eq = n.querySelector('.eq-anim');
    if (on && !eq) n.insertAdjacentHTML('afterbegin', `<span class="eq-anim ${playing ? '' : 'paused'}"><i></i><i></i><i></i></span>`);
    if (!on && eq) eq.remove();
    if (num) num.style.display = on ? 'none' : '';
  });
}

/* ---------------- Media session & OS media keys ---------------- */
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  ms.setActionHandler('play', () => player.play());
  ms.setActionHandler('pause', () => player.pause());
  ms.setActionHandler('previoustrack', () => player.prev());
  ms.setActionHandler('nexttrack', () => player.next());
  ms.setActionHandler('seekto', (d) => player.seek(d.seekTime));
  try { ms.setActionHandler('seekbackward', () => player.seek(player.el.currentTime - 10)); ms.setActionHandler('seekforward', () => player.seek(player.el.currentTime + 10)); } catch { }
}
api.on('media-cmd', (cmd) => {
  if (cmd === 'toggle') player.toggle();
  else if (cmd === 'next') player.next();
  else if (cmd === 'prev') player.prev();
  else if (cmd === 'stop') player.pause();
});

/* =========================================================================
   Router & views
   ========================================================================= */
let route = { name: 'home', params: {} };
const navStack = [], fwdStack = [];
function go(name, params = {}, { replace = false } = {}) {
  if (!replace && (route.name !== name || JSON.stringify(route.params) !== JSON.stringify(params))) { navStack.push({ ...route, scroll: $('#view').scrollTop }); fwdStack.length = 0; }
  route = { name, params };
  render(true);
}
function back() { if (!navStack.length) return; fwdStack.push({ ...route, scroll: $('#view').scrollTop }); route = navStack.pop(); render(true, route.scroll); }
function fwd() { if (!fwdStack.length) return; navStack.push({ ...route, scroll: $('#view').scrollTop }); route = fwdStack.pop(); render(true, route.scroll); }

const VIEWS = {};
function render(resetScroll = false, scrollTo = 0) {
  const v = $('#view');
  const keep = v.scrollTop;
  const fn = VIEWS[route.name] || VIEWS.home;
  v.innerHTML = '';
  const page = document.createElement('div');
  page.className = 'page';
  v.appendChild(page);
  fn(page, route.params);
  v.scrollTop = resetScroll ? scrollTo : keep;
  $('#navBack').disabled = !navStack.length;
  $('#navFwd').disabled = !fwdStack.length;
  if (route.name !== 'search') { $('#globalSearch').value = ''; $('#searchClear').classList.add('hidden'); }
  renderSidebarActive();
  markPlayingRows();
  updatePlayUi();
  refreshLikes();
}
function stickyHead(page, title, ctxKey, playFn) {
  const h = document.createElement('div');
  h.className = 'sticky-head';
  h.innerHTML = `${playFn ? `<button class="fab" style="width:40px;height:40px" data-ctx="${esc(ctxKey || '')}">${ic('play', 20)}</button>` : ''}<div class="sh-title">${esc(title)}</div>`;
  if (playFn) h.querySelector('.fab').onclick = playFn;
  page.appendChild(h);
  return h;
}
$('#view').addEventListener('scroll', () => {
  const h = $('.sticky-head'); if (h) h.classList.toggle('solid', $('#view').scrollTop > 230);
});

/* ---------- Track list component ---------- */
let selection = new Set();
let lastSel = null;
function trackList(ids, opts = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'tracks' + (opts.album === false ? ' no-album' : '') + (opts.compact ? ' compact' : '');
  const sortKey = opts.sort || null;
  const colDate = opts.dateLabel || 'Date added';
  if (opts.header !== false) {
    const s = (k) => sortKey && sortKey.key === k ? ` class="sorted"` : '';
    const arrow = (k) => sortKey && sortKey.key === k ? (sortKey.dir > 0 ? ' ▲' : ' ▼') : '';
    wrap.insertAdjacentHTML('beforeend', `<div class="tr head"><div style="text-align:right">#</div><div data-sort="title"${s('title')}>Title${arrow('title')}</div><div class="c-album" data-sort="album"${s('album')}>Album${arrow('album')}</div><div data-sort="added"${s('added')}>${esc(colDate)}${arrow('added')}</div><div class="c-plays" data-sort="plays"${s('plays')}>Plays${arrow('plays')}</div><div data-sort="duration"${s('duration')} style="text-align:right">${ic('clock', 16)}</div></div>`);
    if (opts.onSort) wrap.querySelectorAll('[data-sort]').forEach(d => d.onclick = () => opts.onSort(d.dataset.sort));
  }
  const frag = document.createDocumentFragment();
  ids.forEach((id, i) => {
    const t = T(id); if (!t) return;
    const r = document.createElement('div');
    r.className = 'tr';
    r.dataset.id = id; r.dataset.i = i;
    r.draggable = true;
    r.style.contentVisibility = 'auto';
    r.style.containIntrinsicSize = '56px';
    const added = opts.dates ? opts.dates(id) : t.addedAt;
    r.innerHTML = `
      <div class="c-num"><span class="n-num">${opts.numbers ? opts.numbers(t, i) : i + 1}</span><span class="n-play">${ic('play', 16)}</span></div>
      <div class="c-title">${opts.covers === false ? '' : trackCover(t)}<div class="t-text"><div class="t-title">${esc(t.title)}</div><div class="t-artist">${artistLinks(t.artist)}</div></div></div>
      <div class="c-album"><span class="link" data-go-album="${esc(albumKey(t))}">${esc(t.album)}</span></div>
      <div class="c-added">${esc(relDate(added))}</div>
      <div class="c-plays">${t.plays || ''}</div>
      <div class="c-dur"><button class="icon-btn like" data-like="${id}"></button><span>${fmt(t.duration)}</span><button class="icon-btn more" title="More options">${ic('more', 16)}</button></div>`;
    frag.appendChild(r);
  });
  wrap.appendChild(frag);
  const rowIds = () => $$('.tr[data-id]', wrap).map(r => r.dataset.id);
  const sel = (r, e) => {
    const id = r.dataset.id;
    if (e.shiftKey && lastSel) {
      const all = rowIds(), a = all.indexOf(lastSel), b = all.indexOf(id);
      if (!e.ctrlKey) selection.clear();
      for (let k = Math.min(a, b); k <= Math.max(a, b); k++) selection.add(all[k]);
    } else if (e.ctrlKey) { selection.has(id) ? selection.delete(id) : selection.add(id); lastSel = id; }
    else { selection = new Set([id]); lastSel = id; }
    $$('.tr[data-id]', wrap).forEach(x => x.classList.toggle('selected', selection.has(x.dataset.id)));
  };
  wrap.addEventListener('click', (e) => {
    const r = e.target.closest('.tr[data-id]'); if (!r) return;
    if (e.target.closest('[data-like]')) { toggleLike(r.dataset.id); return; }
    if (e.target.closest('.more')) { if (!selection.has(r.dataset.id)) sel(r, {}); trackMenu(e, [...selection], opts.menu || {}); return; }
    if (e.target.closest('.n-play')) { opts.play(+r.dataset.i); return; }
    if (e.target.closest('.link')) return;
    sel(r, e);
  });
  wrap.addEventListener('dblclick', (e) => { const r = e.target.closest('.tr[data-id]'); if (r && !e.target.closest('button,.link')) opts.play(+r.dataset.i); });
  wrap.addEventListener('contextmenu', (e) => {
    const r = e.target.closest('.tr[data-id]'); if (!r) return;
    if (!selection.has(r.dataset.id)) sel(r, {});
    trackMenu(e, rowIds().filter(id => selection.has(id)), opts.menu || {});
  });
  // drag: to sidebar playlists, or reorder inside a playlist
  wrap.addEventListener('dragstart', (e) => {
    const r = e.target.closest('.tr[data-id]'); if (!r) return;
    if (!selection.has(r.dataset.id)) sel(r, {});
    const ids = rowIds().filter(id => selection.has(id));
    dragPayload = { ids, from: opts.reorder ? 'list' : null, index: +r.dataset.i };
    e.dataTransfer.setData('text/plain', ids.map(id => T(id).title).join('\n'));
    e.dataTransfer.effectAllowed = 'copyMove';
    const g = document.createElement('div');
    g.textContent = ids.length > 1 ? `${ids.length} songs` : T(ids[0]).title;
    g.style.cssText = 'position:fixed;top:-100px;padding:8px 14px;background:#282828;color:#fff;border-radius:6px;font:600 14px Segoe UI';
    document.body.appendChild(g); e.dataTransfer.setDragImage(g, 10, 10); setTimeout(() => g.remove(), 0);
  });
  wrap.addEventListener('dragend', () => { dragPayload = null; $$('.drag-over').forEach(x => x.classList.remove('drag-over')); });
  if (opts.reorder) {
    wrap.addEventListener('dragover', (e) => {
      if (!dragPayload || dragPayload.from !== 'list') return;
      const r = e.target.closest('.tr[data-id]'); if (!r) return;
      e.preventDefault();
      $$('.drag-over', wrap).forEach(x => x.classList.remove('drag-over'));
      r.classList.add('drag-over');
    });
    wrap.addEventListener('drop', (e) => {
      if (!dragPayload || dragPayload.from !== 'list') return;
      const r = e.target.closest('.tr[data-id]'); if (!r) return;
      e.preventDefault();
      opts.reorder(dragPayload.ids, +r.dataset.i);
    });
  }
  return wrap;
}
let dragPayload = null;

function fabFor(ctxKey, onPlay, big = false) {
  const b = document.createElement('button');
  b.className = 'fab' + (big ? ' big' : '');
  b.dataset.ctx = ctxKey;
  b.innerHTML = big ? ic('play', 22) + '<span>Play</span>' : ic('play', 22);
  b.title = 'Play';
  b.onclick = (e) => { e.stopPropagation(); if (isCtxPlaying(ctxKey)) player.toggle(); else onPlay(); };
  return b;
}

function heroBlock(page, { type, title, cover, desc, info, artist, onCover, onTitle }) {
  const h = document.createElement('div');
  h.className = 'hero' + (artist ? ' artist' : '');
  h.innerHTML = `${cover}<div class="h-meta"><div class="h-type">${esc(type)}</div><h1>${esc(title)}</h1>${desc ? `<div class="h-desc">${esc(desc)}</div>` : ''}<div class="h-info">${info || ''}</div></div>`;
  if (onCover) { const c = h.querySelector('.cover'); c.classList.add('editable'); c.onclick = onCover; c.title = 'Edit details'; }
  if (onTitle) { const t = h.querySelector('h1'); t.classList.add('editable'); t.onclick = onTitle; }
  page.appendChild(h);
  return h;
}

function actionBar(page, { ctxKey, onPlay, onShuffle, like, menu, extra }) {
  const a = document.createElement('div');
  a.className = 'action-bar';
  a.appendChild(fabFor(ctxKey, onPlay, true));
  if (onShuffle) {
    const s = document.createElement('button'); s.className = 'icon-btn'; s.title = 'Shuffle play'; s.innerHTML = ic('shuffle', 28); s.onclick = onShuffle; a.appendChild(s);
  }
  if (like) a.appendChild(like);
  if (menu) { const m = document.createElement('button'); m.className = 'icon-btn'; m.title = 'More options'; m.innerHTML = ic('more', 28); m.onclick = menu; a.appendChild(m); }
  const sp = document.createElement('div'); sp.className = 'spacer'; a.appendChild(sp);
  if (extra) a.appendChild(extra);
  page.appendChild(a);
  return a;
}

function sortIds(ids, sort, dateOf = (id) => T(id).addedAt) {
  if (!sort) return ids;
  const k = sort.key, d = sort.dir;
  const val = (id) => { const t = T(id); return k === 'title' ? t.title.toLowerCase() : k === 'album' ? t.album.toLowerCase() : k === 'artist' ? t.artist.toLowerCase() : k === 'added' ? dateOf(id) : k === 'plays' ? (t.plays || 0) : t.duration; };
  return ids.slice().sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * d; });
}
const sortState = {};
function nextSort(view, key) {
  const s = sortState[view];
  if (!s || s.key !== key) sortState[view] = { key, dir: key === 'added' || key === 'plays' ? -1 : 1 };
  else if (s.dir === (key === 'added' || key === 'plays' ? -1 : 1)) s.dir = -s.dir;
  else delete sortState[view];
  render();
}

function emptyLibrary(page) {
  page.insertAdjacentHTML('beforeend', `<div class="empty">${ic('upload', 64)}<h2>Your library is empty</h2><p>Upload your music files (MP3, M4A, FLAC, WAV, OGG, Opus…) or drag them anywhere in this window.</p>
    <div style="display:flex;gap:12px;justify-content:center"><button class="pill-btn" id="emptyFiles">Upload files</button><button class="pill-btn ghost" id="emptyFolder">Upload a folder</button></div></div>`);
  $('#emptyFiles', page).onclick = () => doImport('files');
  $('#emptyFolder', page).onclick = () => doImport('folder');
}

/* ---------- Card helpers ---------- */
function card({ cover, title, sub, onClick, ctxKey, onPlay, artist = false, onMenu }) {
  const c = document.createElement('div');
  c.className = 'card' + (artist ? ' artist' : '');
  c.innerHTML = `<div class="cover-wrap">${cover}</div><div class="c-title">${esc(title)}</div><div class="c-sub">${sub || ''}</div>`;
  if (onPlay) c.querySelector('.cover-wrap').appendChild(fabFor(ctxKey, onPlay));
  c.onclick = (e) => { if (!e.target.closest('.link')) onClick(); };
  if (onMenu) c.oncontextmenu = onMenu;
  return c;
}
function section(page, title, items, { onAll, sub, grid = false, kicker } = {}) {
  if (!items.length) return;
  const s = document.createElement('div');
  s.className = 'section';
  const more = S.settings.theme === 'spotify' ? 'Show all' : 'More';
  s.innerHTML = `<div class="section-head"><div>${kicker ? `<div class="kicker">${esc(kicker)}</div>` : ''}<h2>${esc(title)}</h2>${sub ? `<div class="section-sub">${esc(sub)}</div>` : ''}</div><div class="sh-actions">${onAll ? `<button class="show-all">${more}</button>` : ''}${grid ? '' : `<button class="icon-btn car" data-d="-1">${ic('back', 18)}</button><button class="icon-btn car" data-d="1">${ic('fwd', 18)}</button>`}</div></div>`;
  if (onAll) { s.querySelector('h2').onclick = onAll; s.querySelector('.show-all').onclick = onAll; }
  else s.querySelector('h2').style.pointerEvents = 'none';
  const row = document.createElement('div');
  row.className = grid ? 'card-grid' : 'shelf';
  items.forEach(i => row.appendChild(i));
  s.appendChild(row);
  s.querySelectorAll('.car').forEach(b => b.onclick = () => row.scrollBy({ left: b.dataset.d * row.clientWidth * 0.8, behavior: 'smooth' }));
  page.appendChild(s);
}
const albumCard = (a) => card({ cover: a.art ? imgCover(a.art) : genCover(a.name + a.artist), title: a.name, sub: `${a.year ? a.year + ' • ' : ''}${esc(a.artist)}`, onClick: () => go('album', { key: a.key }), ctxKey: 'album:' + a.key, onPlay: () => playIds(a.tracks, 0, { type: 'album', id: a.key, name: a.name }) });
const artistCard = (a) => card({ cover: a.art ? imgCover(a.art) : genCover(a.name, '', '', 'user'), title: a.name, sub: 'Artist', artist: true, onClick: () => go('artist', { key: a.key }), ctxKey: 'artist:' + a.key, onPlay: () => playIds(artistTop(a), 0, { type: 'artist', id: a.key, name: a.name }) });
const playlistCard = (p) => card({ cover: playlistCover(p), title: p.name, sub: esc(p.description || `${plural(p.tracks.length, 'song')}`), onClick: () => go('playlist', { id: p.id }), ctxKey: 'playlist:' + p.id, onPlay: () => playIds(p.tracks, 0, { type: 'playlist', id: p.id, name: p.name }), onMenu: (e) => playlistMenu(e, p.id) });
const trackCard = (t, list, i, ctx) => card({ cover: trackCover(t), title: t.title, sub: artistLinks(t.artist), onClick: () => playIds(list, i, ctx), ctxKey: '', onPlay: () => playIds(list, i, ctx), onMenu: (e) => trackMenu(e, [t.id]) });
function artistTop(a) { return a.tracks.slice().sort((x, y) => (T(y).plays || 0) - (T(x).plays || 0) || T(y).addedAt - T(x).addedAt); }

/* ---------- Mixes (auto playlists from your listening) ---------- */
function buildMixes() {
  const mixes = [];
  const ars = artists().filter(a => a.key !== 'unknown artist').sort((a, b) => b.plays - a.plays || b.tracks.length - a.tracks.length).slice(0, 6);
  const palette = ['#e13300', '#1e3264', '#8d67ab', '#477d95', '#148a08', '#bc5900', '#e8115b', '#0d73ec'];
  ars.forEach((a, i) => {
    const seed = a.tracks[0];
    const ids = [...new Set([...a.tracks.slice(0, 15), ...radioFor(seed, 30)])].slice(0, 40);
    if (ids.length < 3) return;
    const sim = [...new Set(ids.map(id => splitArtists(T(id).artist)[0]).filter(n => n.toLowerCase() !== a.key && n !== 'Unknown Artist'))].slice(0, 3);
    mixes.push({ id: 'mix-artist-' + a.key, name: `${a.name} Mix`, desc: sim.length ? `${a.name}, ${sim.join(', ')} and more` : `Songs by ${a.name} and similar`, ids, art: a.art, color: palette[i % palette.length] });
  });
  genres().slice(0, 4).forEach((g, i) => {
    if (g.tracks.length < 3) return;
    mixes.push({ id: 'mix-genre-' + g.key, name: `${g.name} Mix`, desc: `The best of ${g.name} in your library`, ids: shuffleArr(g.tracks).slice(0, 50), art: T(g.tracks[0]).art, color: palette[(i + 3) % palette.length] });
  });
  return mixes;
}
let mixCache = null;
function getMixes() { if (!mixCache) mixCache = buildMixes(); return mixCache; }
const mixCard = (m) => card({ cover: mixCover(m.art, m.name, m.color), title: m.name, sub: esc(m.desc), onClick: () => go('mix', { id: m.id }), ctxKey: 'mix:' + m.id, onPlay: () => playIds(m.ids, 0, { type: 'mix', id: m.id, name: m.name }) });

/* ---------- looks: YouTube Music / Spotify ---------- */
function neutralBg(seed) { if (S.settings.theme === 'spotify') setViewColor(null, seed); else document.documentElement.style.setProperty('--dyn', '3,3,3'); }
function applyTheme() {
  const ytm = S.settings.theme !== 'spotify';
  document.body.classList.toggle('ytm', ytm);
  document.body.classList.toggle('web', !!api.isWeb);
  const right = $('.pl-right'), ctrls = $('.controls'), tl = $('.tb-left'), tc = $('.tb-center');
  if (ytm) { right.insertBefore($('#repeatBtn'), $('#miniBtn')); right.insertBefore($('#shuffleBtn'), $('#miniBtn')); tc.prepend($('#navFwd')); tc.prepend($('#navBack')); }
  else { ctrls.prepend($('#shuffleBtn')); ctrls.appendChild($('#repeatBtn')); tl.appendChild($('#navBack')); tl.appendChild($('#navFwd')); }
}
function setTheme(name) {
  S.settings.theme = name;
  S.settings.accent = name === 'spotify' ? '#22d27a' : '#ff0000';
  applyAccent(); applyTheme(); persistSettings();
  updateNowPlaying(); renderSidebar(); render(true); renderRight();
}

/* ---------- HOME ---------- */
VIEWS.home = (page) => (S.settings.theme === 'spotify' ? homeSpotify : homeYtm)(page);
function homeSpotify(page) {
  setViewColor(null, 'home' + new Date().getDate());
  const hr = new Date().getHours();
  page.insertAdjacentHTML('beforeend', `<h1 class="greet">${hr < 5 ? 'Good night' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening'}</h1>`);
  if (!S.tracks.size) { emptyLibrary(page); return; }
  const quick = [];
  quick.push({ cover: likedCover(), name: 'Liked Songs', ctx: 'liked:', go: () => go('liked'), play: () => playIds(S.liked, 0, { type: 'liked', name: 'Liked Songs' }) });
  for (const c of S.settings.recentCtx) {
    if (quick.length >= 8) break;
    const q = quickFromCtx(c); if (q && !quick.some(x => x.ctx === q.ctx)) quick.push(q);
  }
  for (const p of S.playlists) { if (quick.length >= 8) break; if (!quick.some(x => x.ctx === 'playlist:' + p.id)) quick.push(quickFromCtx({ type: 'playlist', id: p.id })); }
  const qg = document.createElement('div'); qg.className = 'quick-grid';
  quick.filter(Boolean).forEach(q => {
    const d = document.createElement('div'); d.className = 'quick';
    d.innerHTML = `${q.cover}<div class="q-name">${esc(q.name)}</div>`;
    d.appendChild(fabFor(q.ctx, q.play));
    d.onclick = q.go;
    qg.appendChild(d);
  });
  page.appendChild(qg);
  homeSections(page);
}
function homeYtm(page) {
  document.documentElement.style.setProperty('--dyn', '3,3,3');
  if (!S.tracks.size) { emptyLibrary(page); return; }

  // chips row (genres + shortcuts), like YouTube Music's mood chips
  const chipRow = document.createElement('div'); chipRow.className = 'home-chips';
  [...genres().slice(0, 8).map(g => ({ l: g.name, f: () => go('genre', { key: g.key }) })),
   { l: 'Liked songs', f: () => go('liked') }, { l: 'Recently played', f: () => go('history') }, { l: 'Your stats', f: () => go('stats') }]
    .forEach(c => { const b = document.createElement('button'); b.className = 'chip'; b.textContent = c.l; b.onclick = c.f; chipRow.appendChild(b); });
  page.appendChild(chipRow);

  // Quick picks: a grid of songs you can start with one click
  const pool = allTracks().sort((a, b) => (b.plays || 0) - (a.plays || 0) || b.addedAt - a.addedAt);
  const qp = [...new Set([...pool.slice(0, 8).map(t => t.id), ...shuffleArr(pool.map(t => t.id))])].slice(0, 20);
  const qs = document.createElement('div'); qs.className = 'section';
  qs.innerHTML = '<div class="section-head"><div><div class="kicker">START RADIO BASED ON A SONG</div><h2 style="pointer-events:none">Quick picks</h2></div></div>';
  const qg = document.createElement('div'); qg.className = 'qp-grid';
  qp.forEach((id, i) => {
    const t = T(id), r = document.createElement('div'); r.className = 'qp-row';
    r.innerHTML = `<div class="qp-cover">${trackCover(t)}<button class="qp-play">${ic('play', 22)}</button></div><div class="qp-meta"><div class="qp-t">${esc(t.title)}</div><div class="qp-a">${esc(t.artist)}</div></div><button class="icon-btn more">${ic('more', 18)}</button>`;
    r.onclick = (e) => { if (e.target.closest('.more')) { trackMenu(e, [id]); return; } playIds(qp, i, { type: 'quick', name: 'Quick picks' }); };
    r.oncontextmenu = (e) => trackMenu(e, [id]);
    qg.appendChild(r);
  });
  qs.appendChild(qg); page.appendChild(qs);

  homeSections(page);
}
function homeSections(page) {
  const ytm = S.settings.theme !== 'spotify';
  const mixes = getMixes();
  section(page, ytm ? 'Mixed for you' : 'Made for you', mixes.map(mixCard), ytm ? { kicker: 'MADE FROM YOUR LIBRARY' } : { sub: 'Mixes built from your own library and listening' });

  // Recently played (unique)
  const seen = new Set(), recent = [];
  for (const h of S.history) { if (!seen.has(h.id) && T(h.id)) { seen.add(h.id); recent.push(h.id); } if (recent.length >= 12) break; }
  section(page, ytm ? 'Listen again' : 'Recently played', recent.map((id, i) => trackCard(T(id), recent, i, { type: 'history', name: 'Recently played' })), { onAll: () => go('history') });

  const byAdded = allTracks().sort((a, b) => b.addedAt - a.addedAt);
  const recentAlbums = albums().sort((a, b) => b.addedAt - a.addedAt).slice(0, 12);
  section(page, 'Recently added', recentAlbums.map(albumCard), { onAll: () => go('library', { tab: 'albums' }) });

  const top = allTracks().filter(t => t.plays).sort((a, b) => b.plays - a.plays).slice(0, 12).map(t => t.id);
  section(page, 'Your top songs', top.map((id, i) => trackCard(T(id), top, i, { type: 'top', name: 'Your top songs' })), { onAll: () => go('stats') });

  const ars = artists().sort((a, b) => b.plays - a.plays || b.tracks.length - a.tracks.length).slice(0, 12);
  section(page, 'Your favourite artists', ars.map(artistCard), { onAll: () => go('library', { tab: 'artists' }) });

  // Forgotten favourites: played before but not in 2 weeks
  const forgot = allTracks().filter(t => t.plays >= 2 && t.lastPlayed && Date.now() - t.lastPlayed > 14 * 864e5).sort((a, b) => b.plays - a.plays).slice(0, 12).map(t => t.id);
  section(page, 'Forgotten favourites', forgot.map((id, i) => trackCard(T(id), forgot, i, { type: 'forgot', name: 'Forgotten favourites' })));

  // Never played
  const fresh = shuffleArr(byAdded.filter(t => !t.plays).map(t => t.id)).slice(0, 12);
  section(page, 'Discover in your library', fresh.map((id, i) => trackCard(T(id), fresh, i, { type: 'discover', name: 'Discover' })), { sub: 'Songs you haven\'t played yet' });

  section(page, 'Your playlists', S.playlists.slice(0, 12).map(playlistCard), { onAll: () => { S.settings.libChip = 'playlists'; go('library', { tab: 'playlists' }); } });
};
function quickFromCtx(c) {
  if (c.type === 'playlist') { const p = playlistById(c.id); if (!p) return null; return { cover: playlistCover(p), name: p.name, ctx: 'playlist:' + p.id, go: () => go('playlist', { id: p.id }), play: () => playIds(p.tracks, 0, { type: 'playlist', id: p.id, name: p.name }) }; }
  if (c.type === 'album') { const a = getAlbum(c.id); if (!a) return null; return { cover: a.art ? imgCover(a.art) : genCover(a.name), name: a.name, ctx: 'album:' + a.key, go: () => go('album', { key: a.key }), play: () => playIds(a.tracks, 0, { type: 'album', id: a.key, name: a.name }) }; }
  if (c.type === 'artist') { const a = getArtist(c.id); if (!a) return null; return { cover: a.art ? imgCover(a.art) : genCover(a.name, '', '', 'user'), name: a.name, ctx: 'artist:' + a.key, go: () => go('artist', { key: a.key }), play: () => playIds(artistTop(a), 0, { type: 'artist', id: a.key, name: a.name }) }; }
  if (c.type === 'mix') { const m = getMixes().find(x => x.id === c.id); if (!m) return null; return { cover: m.art ? imgCover(m.art) : genCover(m.name), name: m.name, ctx: 'mix:' + m.id, go: () => go('mix', { id: m.id }), play: () => playIds(m.ids, 0, { type: 'mix', id: m.id, name: m.name }) }; }
  if (c.type === 'library') return { cover: allSongsCover(), name: 'All songs', ctx: 'library:', go: () => go('library', { tab: 'songs' }), play: () => playIds(allTracks().map(t => t.id), 0, { type: 'library', name: 'Your Library' }) };
  return null;
}

/* ---------- SEARCH ---------- */
let searchFilter = 'all';
VIEWS.search = (page, { q = '' }) => {
  neutralBg('search');
  q = q.trim();
  if (!q) {
    if (S.settings.recentSearches.length) {
      page.insertAdjacentHTML('beforeend', `<div class="section"><div class="section-head"><h2 style="pointer-events:none">Recent searches</h2><button class="show-all" id="clrRecent">Clear</button></div><div class="tabs-row" id="recentS"></div></div>`);
      const rs = $('#recentS', page);
      S.settings.recentSearches.forEach(s => { const b = document.createElement('button'); b.className = 'chip'; b.textContent = s; b.onclick = () => { $('#globalSearch').value = s; go('search', { q: s }, { replace: route.name === 'search' }); }; rs.appendChild(b); });
      $('#clrRecent', page).onclick = () => { S.settings.recentSearches = []; persistSettings(); render(); };
    }
    page.insertAdjacentHTML('beforeend', '<div class="section"><div class="section-head"><h2 style="pointer-events:none">Browse all</h2></div><div class="genre-grid" id="gg"></div></div>');
    const gg = $('#gg', page);
    const tiles = [
      { name: 'All songs', color: '#e13300', art: allTracks()[0]?.art, fn: () => go('library', { tab: 'songs' }) },
      { name: 'Liked Songs', color: '#7358ff', art: T(S.liked[0])?.art, fn: () => go('liked') },
      { name: 'Recently played', color: '#1e3264', art: T(S.history[0]?.id)?.art, fn: () => go('history') },
      { name: 'Your stats', color: '#148a08', art: null, fn: () => go('stats') },
      ...genres().map(g => ({ name: g.name, color: `hsl(${hashStr(g.key) % 360},60%,38%)`, art: T(g.tracks.find(id => T(id).art))?.art, fn: () => go('genre', { key: g.key }) })),
      ...albums().filter(a => a.year).reduce((acc, a) => { const d = Math.floor(a.year / 10) * 10; if (!acc.some(x => x.d === d)) acc.push({ d }); return acc; }, []).sort((a, b) => b.d - a.d)
        .map(({ d }) => ({ name: `${d}s`, color: `hsl(${(d * 7) % 360},55%,40%)`, art: null, fn: () => go('decade', { d }) })),
    ];
    tiles.forEach(t => {
      const d = document.createElement('div'); d.className = 'genre'; d.style.background = t.color;
      d.innerHTML = `${esc(t.name)}${t.art ? `<img src="${esc(t.art)}" draggable="false">` : ''}`;
      d.onclick = t.fn; gg.appendChild(d);
    });
    return;
  }
  const ql = q.toLowerCase();
  const words = ql.split(/\s+/);
  const match = (s) => words.every(w => s.includes(w));
  const songScore = (t) => {
    const title = t.title.toLowerCase();
    let s = 0;
    if (title === ql) s += 100; else if (title.startsWith(ql)) s += 50; else if (title.includes(ql)) s += 30;
    if (t.artist.toLowerCase().includes(ql)) s += 20;
    if (t.album.toLowerCase().includes(ql)) s += 10;
    return s + Math.min(10, t.plays || 0);
  };
  const songs = allTracks().filter(t => match(`${t.title} ${t.artist} ${t.album} ${t.genre} ${t.year || ''}`.toLowerCase()) || (t.lyrics && t.lyrics.toLowerCase().includes(ql))).sort((a, b) => songScore(b) - songScore(a));
  const ars = artists().filter(a => match(a.name.toLowerCase()));
  const als = albums().filter(a => match(`${a.name} ${a.artist}`.toLowerCase()));
  const pls = S.playlists.filter(p => match(`${p.name} ${p.description}`.toLowerCase()));
  const chips = document.createElement('div'); chips.className = 'tabs-row';
  [['all', 'All'], ['songs', 'Songs'], ['artists', 'Artists'], ['albums', 'Albums'], ['playlists', 'Playlists']].forEach(([k, l]) => {
    const b = document.createElement('button'); b.className = 'chip' + (searchFilter === k ? ' active' : ''); b.textContent = l;
    b.onclick = () => { searchFilter = k; render(); }; chips.appendChild(b);
  });
  page.appendChild(chips);
  if (!songs.length && !ars.length && !als.length && !pls.length) {
    page.insertAdjacentHTML('beforeend', `<div class="empty">${ic('search', 56)}<h2>No results found for "${esc(q)}"</h2><p>Please make sure your words are spelled correctly, or use fewer or different keywords.</p></div>`);
    return;
  }
  const songIds = songs.map(t => t.id);
  const playSong = (i) => playIds(songIds, i, { type: 'search', name: `Search: ${q}` });
  if (searchFilter === 'all') {
    const tr = document.createElement('div'); tr.className = 'top-result';
    // top result: exact artist match beats song
    let top;
    const exactArtist = ars.find(a => a.key === ql);
    if (exactArtist || (!songs.length && ars.length)) {
      const a = exactArtist || ars[0];
      top = { cover: (a.art ? imgCover(a.art) : genCover(a.name, '', '', 'user')).replace('class="cover', 'style="border-radius:50%" class="cover'), title: a.name, sub: '<b>Artist</b>', go: () => go('artist', { key: a.key }), ctx: 'artist:' + a.key, play: () => playIds(artistTop(a), 0, { type: 'artist', id: a.key, name: a.name }) };
    } else if (songs.length) {
      const t = songs[0];
      top = { cover: trackCover(t), title: t.title, sub: `${artistLinks(t.artist)}<b>Song</b>`, go: () => playSong(0), ctx: '', play: () => playSong(0) };
    } else if (als.length) {
      const a = als[0];
      top = { cover: a.art ? imgCover(a.art) : genCover(a.name), title: a.name, sub: `${esc(a.artist)}<b>Album</b>`, go: () => go('album', { key: a.key }), ctx: 'album:' + a.key, play: () => playIds(a.tracks, 0, { type: 'album', id: a.key, name: a.name }) };
    } else {
      const p = pls[0];
      top = { cover: playlistCover(p), title: p.name, sub: '<b>Playlist</b>', go: () => go('playlist', { id: p.id }), ctx: 'playlist:' + p.id, play: () => playIds(p.tracks, 0, { type: 'playlist', id: p.id, name: p.name }) };
    }
    tr.innerHTML = `<div><div class="section-head"><h2 style="pointer-events:none">Top result</h2></div><div class="top-card">${top.cover}<div class="tc-title">${esc(top.title)}</div><div class="tc-sub">${top.sub}</div></div></div><div><div class="section-head"><h2 style="pointer-events:none">Songs</h2></div><div id="topSongs"></div></div>`;
    const tc = $('.top-card', tr); tc.onclick = (e) => { if (!e.target.closest('.fab,.link')) top.go(); }; tc.appendChild(fabFor(top.ctx, top.play));
    if (songs.length) $('#topSongs', tr).appendChild(trackList(songIds.slice(0, 4), { header: false, play: playSong, compact: true }));
    page.appendChild(tr);
    section(page, 'Artists', ars.slice(0, 12).map(artistCard));
    section(page, 'Albums', als.slice(0, 12).map(albumCard));
    section(page, 'Playlists', pls.slice(0, 12).map(playlistCard));
  } else if (searchFilter === 'songs') {
    page.appendChild(trackList(songIds, { play: playSong }));
  } else if (searchFilter === 'artists') section(page, 'Artists', ars.map(artistCard), { grid: true });
  else if (searchFilter === 'albums') section(page, 'Albums', als.map(albumCard), { grid: true });
  else section(page, 'Playlists', pls.map(playlistCard), { grid: true });
};
function noteSearch(q) {
  q = q.trim(); if (q.length < 2) return;
  S.settings.recentSearches = [q, ...S.settings.recentSearches.filter(s => s.toLowerCase() !== q.toLowerCase())].slice(0, 10);
  persistSettings();
}

/* ---------- LIBRARY ---------- */
VIEWS.library = (page, { tab = 'songs' }) => {
  neutralBg('library');
  stickyHead(page, 'Your Library');
  page.insertAdjacentHTML('beforeend', `<h1 class="greet" style="margin-top:-36px">Your Library</h1>`);
  if (!S.tracks.size) { emptyLibrary(page); return; }
  const chips = document.createElement('div'); chips.className = 'tabs-row';
  [['songs', `Songs · ${S.tracks.size}`], ['albums', 'Albums'], ['artists', 'Artists'], ['playlists', 'Playlists'], ['genres', 'Genres']].forEach(([k, l]) => {
    const b = document.createElement('button'); b.className = 'chip' + (tab === k ? ' active' : ''); b.textContent = l;
    b.onclick = () => go('library', { tab: k }, { replace: true }); chips.appendChild(b);
  });
  page.appendChild(chips);
  if (tab === 'songs') {
    const ids = sortIds(allTracks().sort((a, b) => b.addedAt - a.addedAt).map(t => t.id), sortState.library);
    const ctx = { type: 'library', name: 'Your Library' };
    actionBar(page, { ctxKey: 'library:', onPlay: () => playIds(ids, 0, ctx, false), onShuffle: () => playIds(ids, -1, ctx, true), extra: infoSpan(`${plural(ids.length, 'song')}, ${fmtLong(totalDur(ids))}`) });
    page.appendChild(trackList(ids, { play: (i) => playIds(ids, i, ctx), sort: sortState.library, onSort: (k) => nextSort('library', k) }));
  } else if (tab === 'albums') section(page, plural(albums().length, 'album'), albums().sort((a, b) => a.name.localeCompare(b.name)).map(albumCard), { grid: true });
  else if (tab === 'artists') section(page, plural(artists().length, 'artist'), artists().sort((a, b) => a.name.localeCompare(b.name)).map(artistCard), { grid: true });
  else if (tab === 'playlists') {
    const items = [card({ cover: likedCover(), title: 'Liked Songs', sub: plural(S.liked.length, 'song'), onClick: () => go('liked'), ctxKey: 'liked:', onPlay: () => playIds(S.liked, 0, { type: 'liked', name: 'Liked Songs' }) }), ...S.playlists.map(playlistCard)];
    const add = card({ cover: `<div class="cover cover-gen" style="background:#282828">${ic('plus', 48)}</div>`, title: 'Create playlist', sub: 'Build your own mix', onClick: () => createPlaylist() });
    section(page, 'Playlists', [...items, add], { grid: true });
  } else if (tab === 'genres') {
    const gs = genres();
    if (!gs.length) page.insertAdjacentHTML('beforeend', '<div class="empty"><p>No genre tags found. Add a genre with "Edit song info".</p></div>');
    section(page, 'Genres', gs.map(g => card({ cover: `<div class="cover cover-gen" style="background:hsl(${hashStr(g.key) % 360},60%,38%);font-size:22px">${esc(g.name.slice(0, 14))}</div>`, title: g.name, sub: plural(g.tracks.length, 'song'), onClick: () => go('genre', { key: g.key }), ctxKey: 'genre:' + g.key, onPlay: () => playIds(g.tracks, 0, { type: 'genre', id: g.key, name: g.name }) })), { grid: true });
  }
};
function infoSpan(text) { const s = document.createElement('span'); s.style.cssText = 'color:var(--muted);font-size:13px'; s.textContent = text; return s; }

/* ---------- LIKED ---------- */
VIEWS.liked = (page) => {
  document.documentElement.style.setProperty('--dyn', '80,56,160');
  const ids = sortIds(S.liked.filter(id => S.tracks.has(id)), sortState.liked, (id) => S.likedAt[id]);
  const ctx = { type: 'liked', name: 'Liked Songs' };
  stickyHead(page, 'Liked Songs', 'liked:', () => playIds(ids, 0, ctx));
  heroBlock(page, { type: 'Playlist', title: 'Liked Songs', cover: likedCover(), info: `<b>You</b> • ${plural(ids.length, 'song')}${ids.length ? ', ' + fmtLong(totalDur(ids)) : ''}` });
  if (!ids.length) { page.insertAdjacentHTML('beforeend', `<div class="empty">${ic('heart', 56)}<h2>Songs you like will appear here</h2><p>Save songs by tapping the heart icon.</p></div>`); return; }
  actionBar(page, { ctxKey: 'liked:', onPlay: () => playIds(ids, 0, ctx, false), onShuffle: () => playIds(ids, -1, ctx, true), menu: (e) => showCtx(e.clientX, e.clientY, [
    { label: 'Add to queue', icon: 'addq', action: () => addToQueue(ids) },
    { label: 'Add all to playlist', icon: 'plus', sub: addToPlaylistSub(ids) },
    { label: 'Export as M3U', icon: 'download', action: () => api.exportPlaylist('Liked Songs', ids) }]) });
  page.appendChild(trackList(ids, { play: (i) => playIds(ids, i, ctx), dates: (id) => S.likedAt[id], sort: sortState.liked, onSort: (k) => nextSort('liked', k) }));
};

/* ---------- HISTORY ---------- */
VIEWS.history = (page) => {
  document.documentElement.style.setProperty('--dyn', '30,50,100');
  const seen = new Set(), ids = [], when = {};
  for (const h of S.history) if (!seen.has(h.id) && T(h.id)) { seen.add(h.id); ids.push(h.id); when[h.id] = h.at; }
  const ctx = { type: 'history', name: 'Recently played' };
  stickyHead(page, 'Recently played', 'history:', () => playIds(ids, 0, ctx));
  heroBlock(page, { type: 'Collection', title: 'Recently played', cover: historyCover(), info: `${plural(ids.length, 'song')}` });
  if (!ids.length) { page.insertAdjacentHTML('beforeend', `<div class="empty"><p>Songs you listen to will show up here.</p></div>`); return; }
  actionBar(page, { ctxKey: 'history:', onPlay: () => playIds(ids, 0, ctx, false), onShuffle: () => playIds(ids, -1, ctx, true), menu: (e) => showCtx(e.clientX, e.clientY, [{ label: 'Clear listening history', icon: 'trash', danger: true, action: async () => { if (await confirmDialog('Clear history?', 'Your play counts stay, only the recently played list is cleared.', 'Clear')) { S.history = []; api.clearHistory(); render(); } } }]) });
  page.appendChild(trackList(ids, { play: (i) => playIds(ids, i, ctx), dates: (id) => when[id], dateLabel: 'Played' }));
};

/* ---------- PLAYLIST ---------- */
VIEWS.playlist = (page, { id }) => {
  const p = playlistById(id);
  if (!p) { page.innerHTML = '<div class="empty"><h2>Playlist not found</h2></div>'; return; }
  const firstArt = p.cover || T(p.tracks.find(x => T(x)?.art))?.art;
  setViewColor(firstArt, p.id);
  const ids = sortIds(p.tracks.filter(x => S.tracks.has(x)), sortState['pl' + id]);
  const ctx = { type: 'playlist', id, name: p.name };
  stickyHead(page, p.name, 'playlist:' + id, () => playIds(ids, 0, ctx));
  heroBlock(page, { type: 'Playlist', title: p.name, desc: p.description, cover: playlistCover(p), info: `<b>You</b> • ${plural(ids.length, 'song')}${ids.length ? ', ' + fmtLong(totalDur(ids)) : ''}`, onCover: () => editPlaylist(id), onTitle: () => editPlaylist(id) });
  actionBar(page, { ctxKey: 'playlist:' + id, onPlay: () => playIds(ids, 0, ctx, false), onShuffle: () => playIds(ids, -1, ctx, true), menu: (e) => playlistMenu(e, id) });
  if (ids.length) {
    page.appendChild(trackList(ids, {
      play: (i) => playIds(ids, i, ctx), menu: { playlistId: id }, sort: sortState['pl' + id], onSort: (k) => nextSort('pl' + id, k),
      reorder: sortState['pl' + id] ? null : (moved, to) => {
        const set = new Set(moved);
        const target = p.tracks[to];
        const rest = p.tracks.filter(x => !set.has(x));
        let at = set.has(target) ? to : rest.indexOf(target);
        if (at < 0) at = rest.length;
        rest.splice(at, 0, ...moved);
        p.tracks = rest; p.updatedAt = Date.now(); savePlaylists(); render();
      }
    }));
  } else {
    page.insertAdjacentHTML('beforeend', `<div style="border-top:1px solid #2a2a2a;padding-top:24px"><h2 style="margin:0 0 4px">Let's find something for your playlist</h2></div>`);
    const s = document.createElement('div'); s.className = 'searchbox'; s.style.cssText = 'max-width:400px;height:40px;background:#2a2a2a;margin:12px 0 8px';
    s.innerHTML = `${ic('search', 18)}<input placeholder="Search for songs" spellcheck="false">`;
    page.appendChild(s);
    const res = document.createElement('div'); page.appendChild(res);
    const inp = s.querySelector('input');
    inp.oninput = () => {
      const q = inp.value.toLowerCase().trim();
      res.innerHTML = '';
      if (!q) return;
      allTracks().filter(t => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)).slice(0, 20).forEach(t => res.appendChild(addRow(t, id)));
    };
  }
  // Recommended songs to add (based on what's in the playlist)
  const inSet = new Set(p.tracks);
  let rec = [];
  if (p.tracks.length) { const counts = new Map(); p.tracks.slice(-10).forEach(seed => radioFor(seed, 15, inSet).forEach(r => counts.set(r, (counts.get(r) || 0) + 1))); rec = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(x => x[0]).slice(0, 10); }
  else rec = shuffleArr(allTracks().map(t => t.id)).slice(0, 10);
  if (rec.length) {
    page.insertAdjacentHTML('beforeend', `<div class="section"><div class="section-head"><h2 style="pointer-events:none">Recommended</h2><button class="show-all" id="recRefresh">Refresh</button></div><div class="section-sub">Based on what's in this playlist</div></div>`);
    const box = document.createElement('div');
    rec.forEach(rid => box.appendChild(addRow(T(rid), id)));
    page.lastElementChild.appendChild(box);
    $('#recRefresh', page).onclick = () => render();
  }
};
function addRow(t, pid) {
  const r = document.createElement('div');
  r.className = 'tr'; r.dataset.id = t.id;
  r.style.gridTemplateColumns = '40px minmax(160px,4fr) minmax(100px,2fr) 100px';
  r.innerHTML = `<div></div><div class="c-title">${trackCover(t)}<div class="t-text"><div class="t-title">${esc(t.title)}</div><div class="t-artist">${esc(t.artist)}</div></div></div><div class="c-album">${esc(t.album)}</div><div style="text-align:right"><button class="pill-btn ghost" style="height:32px">Add</button></div>`;
  r.querySelector('.pill-btn').onclick = () => addToPlaylist(pid, [t.id]);
  r.ondblclick = () => playIds([t.id], 0);
  return r;
}

/* ---------- ALBUM ---------- */
VIEWS.album = (page, { key }) => {
  const a = getAlbum(key);
  if (!a) { page.innerHTML = '<div class="empty"><h2>Album not found</h2></div>'; return; }
  setViewColor(a.art, a.name);
  const ctx = { type: 'album', id: key, name: a.name };
  const ids = a.tracks;
  const allLiked = ids.every(isLiked);
  stickyHead(page, a.name, 'album:' + key, () => playIds(ids, 0, ctx));
  heroBlock(page, { type: 'Album', title: a.name, cover: a.art ? imgCover(a.art) : genCover(a.name + a.artist), info: `<b>${artistLinks(a.artist)}</b>${a.year ? ' • ' + a.year : ''} • ${plural(ids.length, 'song')}, ${fmtLong(totalDur(ids))}` });
  const like = document.createElement('button'); like.className = 'icon-btn' + (allLiked ? ' on' : ''); like.title = allLiked ? 'Remove all from Liked Songs' : 'Save all to Liked Songs'; like.innerHTML = ic(allLiked ? 'heartFill' : 'heart', 28);
  like.onclick = () => { setLiked(ids, !allLiked); render(); };
  actionBar(page, { ctxKey: 'album:' + key, onPlay: () => playIds(ids, 0, ctx, false), onShuffle: () => playIds(ids, -1, ctx, true), like, menu: (e) => showCtx(e.clientX, e.clientY, [
    { label: 'Add to queue', icon: 'addq', action: () => addToQueue(ids) },
    { label: 'Add to playlist', icon: 'plus', sub: addToPlaylistSub(ids) },
    { label: 'Go to artist', icon: 'user', action: () => go('artist', { key: splitArtists(a.artist)[0].toLowerCase() }) }]) });
  page.appendChild(trackList(ids, { play: (i) => playIds(ids, i, ctx), album: false, covers: false, numbers: (t, i) => t.trackNo || i + 1 }));
  const more = albums().filter(x => x.key !== key && splitArtists(x.artist).some(n => splitArtists(a.artist).map(s => s.toLowerCase()).includes(n.toLowerCase())));
  section(page, `More by ${a.artist}`, more.map(albumCard));
};

/* ---------- ARTIST ---------- */
VIEWS.artist = (page, { key }) => {
  const a = getArtist(key);
  if (!a) { page.innerHTML = '<div class="empty"><h2>Artist not found</h2></div>'; return; }
  setViewColor(a.art, a.name);
  const ctx = { type: 'artist', id: key, name: a.name };
  const top = artistTop(a);
  const totalPlays = a.tracks.reduce((s, id) => s + (T(id).plays || 0), 0);
  stickyHead(page, a.name, 'artist:' + key, () => playIds(top, 0, ctx));
  heroBlock(page, { type: 'Artist', title: a.name, artist: true, cover: a.art ? imgCover(a.art) : genCover(a.name, '', '', 'user'), info: `${plural(a.tracks.length, 'song')} in your library • ${plural(totalPlays, 'play')}` });
  const radio = document.createElement('button'); radio.className = 'pill-btn ghost'; radio.textContent = 'Artist radio';
  radio.onclick = () => startRadio(top[0]);
  actionBar(page, { ctxKey: 'artist:' + key, onPlay: () => playIds(top, 0, ctx, false), onShuffle: () => playIds(top, -1, ctx, true), extra: radio });
  page.insertAdjacentHTML('beforeend', '<div class="section-head"><h2 style="pointer-events:none">Popular</h2></div>');
  page.appendChild(trackList(top.slice(0, 10), { header: false, play: (i) => playIds(top, i, ctx) }));
  if (top.length > 10) {
    const b = document.createElement('button'); b.className = 'show-all'; b.style.cssText = 'color:var(--muted);font-weight:700;margin:12px 16px'; b.textContent = 'See all songs';
    b.onclick = () => { b.remove(); page.insertBefore(trackList(top.slice(10), { header: false, play: (i) => playIds(top, i + 10, ctx), numbers: (t, i) => i + 11 }), page.querySelector('.section')); refreshLikes(); markPlayingRows(); };
    page.appendChild(b);
  }
  const als = albums().filter(x => splitArtists(x.artist).some(n => n.toLowerCase() === key) || x.tracks.some(id => a.tracks.includes(id))).sort((x, y) => (y.year || 0) - (x.year || 0));
  section(page, 'Discography', als.map(albumCard));
  // Fans also like: artists sharing genres
  const myGenres = new Set(a.tracks.map(id => (T(id).genre || '').toLowerCase()).filter(Boolean));
  const similar = artists().filter(x => x.key !== key && x.tracks.some(id => myGenres.has((T(id).genre || '').toLowerCase()))).sort((x, y) => y.plays - x.plays).slice(0, 10);
  section(page, 'Fans also like', similar.map(artistCard));
  const pls = S.playlists.filter(p => p.tracks.some(id => a.tracks.includes(id)));
  section(page, `Featuring ${a.name}`, pls.map(playlistCard));
};

/* ---------- GENRE / DECADE / MIX ---------- */
function collectionView(page, { title, type, ids, ctx, cover, info }) {
  stickyHead(page, title, ctx.type + ':' + (ctx.id || ''), () => playIds(ids, 0, ctx));
  heroBlock(page, { type, title, cover, info: info || `${plural(ids.length, 'song')}, ${fmtLong(totalDur(ids))}` });
  actionBar(page, { ctxKey: ctx.type + ':' + (ctx.id || ''), onPlay: () => playIds(ids, 0, ctx, false), onShuffle: () => playIds(ids, -1, ctx, true), menu: (e) => showCtx(e.clientX, e.clientY, [
    { label: 'Add to queue', icon: 'addq', action: () => addToQueue(ids) },
    { label: 'Save as playlist', icon: 'plus', action: () => createPlaylist({ name: title, tracks: ids }) }]) });
  page.appendChild(trackList(ids, { play: (i) => playIds(ids, i, ctx) }));
}
VIEWS.genre = (page, { key }) => {
  const g = genres().find(x => x.key === key); if (!g) return;
  document.documentElement.style.setProperty('--dyn', hslToRgb(hashStr(key) % 360, 55, 32).join(','));
  const ids = g.tracks.slice().sort((a, b) => (T(b).plays || 0) - (T(a).plays || 0));
  collectionView(page, { title: g.name, type: 'Genre', ids, ctx: { type: 'genre', id: key, name: g.name }, cover: `<div class="cover cover-gen" style="background:hsl(${hashStr(key) % 360},60%,38%);font-size:30px;width:232px;height:232px">${esc(g.name.slice(0, 12))}</div>` });
};
VIEWS.decade = (page, { d }) => {
  document.documentElement.style.setProperty('--dyn', hslToRgb((d * 7) % 360, 55, 32).join(','));
  const ids = allTracks().filter(t => t.year >= d && t.year < d + 10).sort((a, b) => a.year - b.year).map(t => t.id);
  collectionView(page, { title: `${d}s`, type: 'Decade', ids, ctx: { type: 'decade', id: String(d), name: `${d}s` }, cover: `<div class="cover cover-gen" style="background:hsl(${(d * 7) % 360},60%,38%);font-size:48px;width:232px;height:232px">${d}s</div>` });
};
VIEWS.mix = (page, { id }) => {
  const m = getMixes().find(x => x.id === id); if (!m) { go('home', {}, { replace: true }); return; }
  setViewColor(m.art, m.name);
  collectionView(page, { title: m.name, type: 'Made for you', ids: m.ids, ctx: { type: 'mix', id, name: m.name }, cover: mixCover(m.art, m.name, m.color), info: `${esc(m.desc)} • ${plural(m.ids.length, 'song')}` });
};

/* ---------- QUEUE (full page) ---------- */
VIEWS.queue = (page) => {
  setViewColor(T(player.current)?.art, 'queue');
  page.insertAdjacentHTML('beforeend', '<h1 class="greet">Queue</h1>');
  page.appendChild(queueEl(true));
};

/* ---------- STATS ---------- */
VIEWS.stats = (page) => {
  document.documentElement.style.setProperty('--dyn', '20,110,60');
  page.insertAdjacentHTML('beforeend', '<h1 class="greet">Your listening stats</h1>');
  const ts = allTracks();
  const plays = ts.reduce((s, t) => s + (t.plays || 0), 0);
  const secs = ts.reduce((s, t) => s + (t.plays || 0) * t.duration, 0);
  const libSecs = ts.reduce((s, t) => s + t.duration, 0);
  page.insertAdjacentHTML('beforeend', `<div class="stats">
    <div class="stat"><div class="s-v">${ts.length}</div><div class="s-l">Songs in library</div></div>
    <div class="stat"><div class="s-v">${artists().length}</div><div class="s-l">Artists</div></div>
    <div class="stat"><div class="s-v">${albums().length}</div><div class="s-l">Albums</div></div>
    <div class="stat"><div class="s-v">${fmtLong(libSecs)}</div><div class="s-l">Of music</div></div>
    <div class="stat"><div class="s-v">${plays}</div><div class="s-l">Total plays</div></div>
    <div class="stat"><div class="s-v">${Math.round(secs / 60)}</div><div class="s-l">Minutes listened</div></div></div>`);
  const top = ts.filter(t => t.plays).sort((a, b) => b.plays - a.plays).slice(0, 20).map(t => t.id);
  if (top.length) {
    page.insertAdjacentHTML('beforeend', '<div class="section-head" style="margin-top:24px"><h2 style="pointer-events:none">Top songs</h2></div>');
    page.appendChild(trackList(top, { header: false, play: (i) => playIds(top, i, { type: 'top', name: 'Top songs' }) }));
    const sv = document.createElement('button'); sv.className = 'pill-btn ghost'; sv.style.margin = '12px 0'; sv.textContent = 'Save as playlist';
    sv.onclick = () => createPlaylist({ name: 'My Top Songs', tracks: top }); page.appendChild(sv);
  } else page.insertAdjacentHTML('beforeend', '<p style="color:var(--muted)">Play some music and your top songs will show up here.</p>');
  section(page, 'Top artists', artists().filter(a => a.plays).sort((a, b) => b.plays - a.plays).slice(0, 10).map(a => { const c = artistCard(a); c.querySelector('.c-sub').textContent = plural(a.plays, 'play'); return c; }));
  // Listening by hour of day
  const hours = new Array(24).fill(0);
  S.history.forEach(h => hours[new Date(h.at).getHours()]++);
  const mx = Math.max(1, ...hours);
  if (S.history.length) {
    page.insertAdjacentHTML('beforeend', `<div class="section"><div class="section-head"><h2 style="pointer-events:none">When you listen</h2></div>
      <div style="display:flex;align-items:flex-end;gap:4px;height:140px;padding:8px;background:#181818;border-radius:8px">${hours.map((h, i) => `<div title="${i}:00 — ${plural(h, 'play')}" style="flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;height:100%;justify-content:flex-end"><div style="width:100%;border-radius:3px 3px 0 0;background:var(--accent);opacity:${h ? 1 : .15};height:${Math.max(2, (h / mx) * 100)}%"></div><span style="font-size:10px;color:var(--dim)">${i % 3 === 0 ? i : ''}</span></div>`).join('')}</div></div>`);
  }
};

/* ---------- SETTINGS ---------- */
VIEWS.settings = (page) => {
  document.documentElement.style.setProperty('--dyn', '60,60,60');
  page.insertAdjacentHTML('beforeend', '<h1 class="greet">Settings</h1>');
  const box = document.createElement('div'); box.style.maxWidth = '760px';
  const sw = (label, sub, key) => `<div class="switch"><div><div class="sw-label">${label}</div><div class="sw-sub">${sub}</div></div><button class="toggle ${S.settings[key] ? 'on' : ''}" data-set="${key}"></button></div>`;
  box.innerHTML = `
    <h3>Playback</h3>
    <div class="switch"><div><div class="sw-label">Crossfade songs</div><div class="sw-sub">Blend the end of one song into the next: <b id="cfv">${S.settings.crossfade ? S.settings.crossfade + ' s' : 'off'}</b></div></div><input type="range" min="0" max="12" step="1" value="${S.settings.crossfade}" id="cfRange" style="accent-color:var(--accent);width:200px"></div>
    ${sw('Autoplay', 'When your music ends, keep playing similar songs from your library', 'autoplay')}
    ${sw('Normalize volume', 'Set the same volume level for all songs', 'normalize')}
    ${sw('Visualizer', 'Show the animated visualizer in the full screen player', 'visualizer')}
    <div class="switch"><div><div class="sw-label">Equalizer</div><div class="sw-sub">${S.settings.eq.enabled ? 'On — ' + esc(S.settings.eq.preset) : 'Off'}</div></div><button class="pill-btn ghost" id="openEq">Open equalizer</button></div>
    <h3 style="margin-top:28px">Appearance</h3>
    <div class="switch"><div><div class="sw-label">Look</div><div class="sw-sub">Switch between the YouTube Music and Spotify styles</div></div><div style="display:flex;gap:8px"><button class="chip ${S.settings.theme !== 'spotify' ? 'active' : ''}" data-theme="ytm">YouTube Music</button><button class="chip ${S.settings.theme === 'spotify' ? 'active' : ''}" data-theme="spotify">Spotify</button></div></div>
    <div class="switch"><div><div class="sw-label">Accent colour</div></div><div class="swatches">${ACCENTS.map(c => `<button class="swatch ${S.settings.accent === c ? 'on' : ''}" style="background:${c}" data-accent="${c}"></button>`).join('')}</div></div>
    <h3 style="margin-top:28px">Library</h3>
    ${api.isWeb ? '<div class="switch"><div><div class="sw-label">Where is my music?</div><div class="sw-sub">Songs are stored privately inside this browser (on this device only). Clearing site data removes them.</div></div></div>' : ''}
    ${api.isWeb ? '' : `<div class="switch"><div><div class="sw-label">Library folder</div><div class="sw-sub">Uploaded songs are copied here, so they keep working even if you move the originals</div></div><button class="pill-btn ghost" id="openLib">Show folder</button></div>`}
    <div class="switch"><div><div class="sw-label">Upload music</div><div class="sw-sub">MP3, M4A/AAC, FLAC, WAV, OGG, Opus, WebM. Tags, cover art and .lrc lyrics files are read automatically.</div></div><button class="pill-btn ghost" id="setUp">Upload</button></div>
    <h3 style="margin-top:28px">Keyboard shortcuts</h3>
    <div class="info-card" style="background:#181818"><div class="kv">
      <kbd>Space</kbd><b>Play / pause</b><kbd>Ctrl + →</kbd><b>Next song</b><kbd>Ctrl + ←</kbd><b>Previous song</b>
      <kbd>Shift + → / ←</kbd><b>Seek forward / back 10 s</b><kbd>Ctrl + ↑ / ↓</kbd><b>Volume up / down</b><kbd>M</kbd><b>Mute</b>
      <kbd>Ctrl + S</kbd><b>Shuffle</b><kbd>Ctrl + R</kbd><b>Repeat</b><kbd>Ctrl + L</kbd><b>Like current song</b>
      <kbd>Ctrl + F</kbd><b>Search</b><kbd>Ctrl + N</kbd><b>New playlist</b><kbd>Ctrl + O</kbd><b>Upload music</b><kbd>F</kbd><b>Full screen player</b>
      <kbd>Q</kbd><b>Queue</b><kbd>Alt + ← / →</kbd><b>Back / forward</b><kbd>Ctrl + A</kbd><b>Select all songs</b><kbd>Delete</kbd><b>Remove selected from playlist</b>
    </div></div>`;
  page.appendChild(box);
  box.querySelectorAll('[data-set]').forEach(b => b.onclick = () => {
    const k = b.dataset.set; S.settings[k] = !S.settings[k]; b.classList.toggle('on', S.settings[k]); persistSettings();
    if (k === 'normalize' && player.chain) player.wireTail();
  });
  box.querySelector('#cfRange').oninput = (e) => { S.settings.crossfade = +e.target.value; box.querySelector('#cfv').textContent = S.settings.crossfade ? S.settings.crossfade + ' s' : 'off'; persistSettings(); };
  box.querySelector('#openEq').onclick = openEq;
  const ol = box.querySelector('#openLib'); if (ol) ol.onclick = () => api.openLibraryFolder();
  box.querySelector('#setUp').onclick = () => doImport('files');
  box.querySelectorAll('[data-theme]').forEach(b => b.onclick = () => setTheme(b.dataset.theme));
  box.querySelectorAll('[data-accent]').forEach(b => b.onclick = () => { S.settings.accent = b.dataset.accent; applyAccent(); persistSettings(); render(); });
};
function applyAccent() {
  const c = S.settings.accent || ACCENTS[0];
  document.documentElement.style.setProperty('--accent', c);
  document.documentElement.style.setProperty('--accent-2', c);
}

/* =========================================================================
   Sidebar
   ========================================================================= */
function renderSidebar() {
  const list = $('#libList');
  const chip = S.settings.libChip;
  $$('#libChips .chip').forEach(c => c.classList.toggle('active', c.dataset.f === chip));
  const q = $('#libFilter').value.toLowerCase().trim();
  const sort = S.settings.libSort;
  const recentAt = (type, id) => { const c = S.settings.recentCtx.find(x => x.type === type && String(x.id || '') === String(id || '')); return c ? c.at : 0; };
  let items = [];
  const playingKey = player.context.type ? player.context.type + ':' + (player.context.id || '') : '';
  if (chip === 'playlists') {
    items.push({ key: 'liked:', name: 'Liked Songs', sub: `<span class="pin">${ic('sparkle', 12)}</span>Playlist • ${plural(S.liked.length, 'song')}`, cover: likedCover(), pinned: 2, at: recentAt('liked'), added: 0, route: ['liked', {}] });
    items.push({ key: 'library:', name: 'All songs', sub: `<span class="pin">${ic('sparkle', 12)}</span>${plural(S.tracks.size, 'song')}`, cover: allSongsCover(), pinned: 1, at: recentAt('library'), added: 0, route: ['library', { tab: 'songs' }] });
    items.push({ key: 'history:', name: 'Recently played', sub: 'Collection', cover: historyCover(), pinned: 0.5, at: recentAt('history'), added: 0, route: ['history', {}] });
    S.playlists.forEach(p => items.push({ key: 'playlist:' + p.id, pid: p.id, name: p.name, sub: `${p.pinned ? `<span class="pin">${ic('sparkle', 12)}</span>` : ''}Playlist • ${plural(p.tracks.length, 'song')}`, cover: playlistCover(p), pinned: p.pinned ? 0.2 : 0, at: Math.max(recentAt('playlist', p.id), p.updatedAt), added: p.createdAt, route: ['playlist', { id: p.id }] }));
  } else if (chip === 'artists') {
    artists().forEach(a => items.push({ key: 'artist:' + a.key, name: a.name, sub: 'Artist', cover: a.art ? imgCover(a.art, 'round') : genCover(a.name, '', 'round', 'user'), at: Math.max(recentAt('artist', a.key), a.lastPlayed), added: a.addedAt, route: ['artist', { key: a.key }] }));
  } else {
    albums().forEach(a => items.push({ key: 'album:' + a.key, name: a.name, sub: `Album • ${esc(a.artist)}`, cover: a.art ? imgCover(a.art) : genCover(a.name + a.artist), at: Math.max(recentAt('album', a.key), a.lastPlayed), added: a.addedAt, route: ['album', { key: a.key }] }));
  }
  if (q) items = items.filter(i => i.name.toLowerCase().includes(q));
  items.sort((a, b) => (b.pinned || 0) - (a.pinned || 0) || (sort === 'alpha' ? a.name.localeCompare(b.name) : sort === 'added' ? b.added - a.added : b.at - a.at));
  list.innerHTML = '';
  for (const it of items) {
    const d = document.createElement('div');
    d.className = 'lib-item' + (it.key === playingKey ? ' playing' : '');
    d.dataset.key = it.key;
    d.innerHTML = `${it.cover}<div class="li-meta"><div class="li-name">${esc(it.name)}</div><div class="li-sub">${it.sub}</div></div>${it.key === playingKey ? `<span class="eq-anim ${player.el.paused ? 'paused' : ''}"><i></i><i></i><i></i></span>` : ''}`;
    d.onclick = () => go(...it.route);
    if (it.pid) {
      d.oncontextmenu = (e) => playlistMenu(e, it.pid);
      d.addEventListener('dragover', (e) => { if (dragPayload) { e.preventDefault(); d.classList.add('drop'); } });
      d.addEventListener('dragleave', () => d.classList.remove('drop'));
      d.addEventListener('drop', (e) => { e.preventDefault(); d.classList.remove('drop'); if (dragPayload) addToPlaylist(it.pid, dragPayload.ids); });
    } else if (it.key === 'liked:') {
      d.addEventListener('dragover', (e) => { if (dragPayload) { e.preventDefault(); d.classList.add('drop'); } });
      d.addEventListener('dragleave', () => d.classList.remove('drop'));
      d.addEventListener('drop', (e) => { e.preventDefault(); d.classList.remove('drop'); if (dragPayload) setLiked(dragPayload.ids, true); });
    }
    list.appendChild(d);
  }
  if (chip === 'playlists' && !S.playlists.length) {
    list.insertAdjacentHTML('beforeend', `<div style="background:#1f1f1f;border-radius:8px;padding:16px;margin:8px"><b>Create your first playlist</b><p style="color:var(--muted);font-size:13px;margin:8px 0 16px">It's easy, we'll help you.</p><button class="pill-btn" id="sbCreate">Create playlist</button></div>`);
    $('#sbCreate').onclick = () => createPlaylist();
  }
  renderSidebarActive();
}
function renderSidebarActive() {
  const key = route.name === 'playlist' ? 'playlist:' + route.params.id : route.name === 'liked' ? 'liked:' : route.name === 'history' ? 'history:' : route.name === 'album' ? 'album:' + route.params.key : route.name === 'artist' ? 'artist:' + route.params.key : route.name === 'library' && route.params.tab === 'songs' ? 'library:' : '';
  $$('.lib-item').forEach(i => i.classList.toggle('active', i.dataset.key === key));
  const nav = route.name === 'home' ? 'home' : route.name === 'search' ? 'explore' : ['library', 'liked', 'history', 'playlist'].includes(route.name) ? 'library' : '';
  $$('.nav-item').forEach(i => i.classList.toggle('active', i.dataset.nav === nav));
}
$$('#libChips .chip').forEach(c => c.onclick = () => { S.settings.libChip = c.dataset.f; persistSettings(); renderSidebar(); });
$('#libFilter').oninput = renderSidebar;
$('#libSort').onchange = (e) => { S.settings.libSort = e.target.value; persistSettings(); renderSidebar(); };
$('#libTitle').onclick = () => go('library', { tab: 'songs' });
$('#newPlaylistBtn').onclick = (e) => showCtx(e.clientX, e.clientY, [
  { label: 'Create a new playlist', icon: 'music', action: () => createPlaylist() },
  { label: 'Upload music files', icon: 'upload', action: () => doImport('files') },
  { label: 'Upload a folder', icon: 'folder', action: () => doImport('folder') },
]);
// sidebar resize
(() => {
  const r = $('#sideResizer');
  r.addEventListener('mousedown', (e) => {
    const sx = e.clientX, sw = $('#sidebar').offsetWidth;
    const mm = (ev) => { const w = Math.max(220, Math.min(480, sw + ev.clientX - sx)); document.documentElement.style.setProperty('--side-w', w + 'px'); S.settings.sideWidth = w; };
    const mu = () => { document.removeEventListener('mousemove', mm); document.removeEventListener('mouseup', mu); persistSettings(); };
    document.addEventListener('mousemove', mm); document.addEventListener('mouseup', mu);
  });
})();

/* =========================================================================
   Right panel: now playing / up next / lyrics
   ========================================================================= */
function setRight(tab, open = true) {
  if (open && S.settings.rightOpen && S.settings.rightTab === tab) open = false;
  S.settings.rightOpen = open; if (open) S.settings.rightTab = tab;
  persistSettings();
  renderRight();
}
function renderRight() {
  const rp = $('#rightPanel');
  rp.classList.toggle('hidden', !S.settings.rightOpen);
  $('#queueBtn').classList.toggle('on', S.settings.rightOpen && S.settings.rightTab === 'queue');
  $('#lyricsBtn').classList.toggle('on', S.settings.rightOpen && S.settings.rightTab === 'lyrics');
  $('#nowBtn').classList.toggle('on', S.settings.rightOpen && S.settings.rightTab === 'now');
  if (!$('#fullPlayer').classList.contains('hidden')) renderFullBody();
  if (route.name === 'queue') { const p = $('#view .page'); if (p) { p.innerHTML = '<h1 class="greet">Queue</h1>'; p.appendChild(queueEl(true)); } }
  if (!S.settings.rightOpen) return;
  $$('.rp-tabs [data-rp]').forEach(b => b.classList.toggle('active', b.dataset.rp === S.settings.rightTab));
  const body = $('#rpBody');
  const st = body.scrollTop;
  body.innerHTML = '';
  const t = T(player.current);
  if (S.settings.rightTab === 'queue') body.appendChild(queueEl(false));
  else if (S.settings.rightTab === 'lyrics') { body.appendChild(lyricsEl(t)); }
  else {
    if (!t) { body.innerHTML = `<div class="lyrics-empty">${ic('music', 48)}<p>Play something and it will show up here.</p></div>`; return; }
    const d = document.createElement('div'); d.className = 'np-big';
    d.innerHTML = `${trackCover(t)}<div class="np-row"><div style="min-width:0"><div class="nb-title link" data-go-album="${esc(albumKey(t))}">${esc(t.title)}</div><div class="nb-artist">${artistLinks(t.artist)}</div></div><button class="icon-btn" data-like="${t.id}" data-size="22"></button></div>
      <div class="info-card"><h4>About this song</h4><div class="kv">
        <span>Album</span><b class="link" data-go-album="${esc(albumKey(t))}">${esc(t.album)}</b>
        ${t.year ? `<span>Year</span><b>${t.year}</b>` : ''}${t.genre ? `<span>Genre</span><b>${esc(t.genre)}</b>` : ''}
        <span>Plays</span><b>${t.plays || 0}</b><span>Added</span><b>${esc(relDate(t.addedAt))}</b>
        <span>Format</span><b>${esc(t.file.split('.').pop().toUpperCase())}</b></div></div>`;
    const nxt = player.peekNext();
    if (nxt && T(nxt)) {
      const card = document.createElement('div'); card.className = 'info-card';
      card.innerHTML = `<div class="q-label" style="margin:0 0 8px">Next in queue<button>Open queue</button></div>`;
      card.querySelector('button').onclick = () => setRight('queue');
      card.appendChild(qItem(T(nxt), {}));
      d.appendChild(card);
    }
    const ly = parseLyrics(t.lyrics);
    if (ly) {
      const c = document.createElement('div'); c.className = 'info-card'; c.style.cursor = 'pointer';
      c.innerHTML = `<h4>Lyrics</h4><div style="color:var(--muted);white-space:pre-wrap;max-height:120px;overflow:hidden;font-weight:600">${esc(ly.lines.slice(0, 5).map(l => l.text).join('\n'))}</div>`;
      c.onclick = () => setRight('lyrics');
      d.appendChild(c);
    }
    const r = radioFor(t.id, 6);
    if (r.length) {
      const c = document.createElement('div'); c.className = 'info-card';
      c.innerHTML = '<h4>You might also like</h4>';
      r.forEach(id => c.appendChild(qItem(T(id), { onClick: () => playIds([t.id, ...r], r.indexOf(id) + 1, { type: 'radio', id: t.id, name: `${t.title} Radio` }) })));
      d.appendChild(c);
    }
    body.appendChild(d);
  }
  body.scrollTop = st;
  refreshLikes();
}
function qItem(t, { current = false, onClick, onRemove, dragIndex, kind }) {
  const d = document.createElement('div');
  d.className = 'q-item' + (current ? ' current' : '');
  d.innerHTML = `${trackCover(t)}<div class="q-meta"><div class="q-t">${esc(t.title)}</div><div class="q-a">${esc(t.artist)}</div></div>${current ? `<span class="eq-anim ${player.el.paused ? 'paused' : ''}"><i></i><i></i><i></i></span>` : `<span class="q-d">${fmt(t.duration)}</span>`}${onRemove ? `<button class="icon-btn q-rm" title="Remove">${ic('close', 16)}</button>` : ''}`;
  if (onClick) d.onclick = (e) => { if (!e.target.closest('.q-rm')) onClick(); };
  if (onRemove) d.querySelector('.q-rm').onclick = onRemove;
  d.oncontextmenu = (e) => trackMenu(e, [t.id], dragIndex != null ? { queueIndex: dragIndex, queueKind: kind } : {});
  if (dragIndex != null) {
    d.draggable = true;
    d.addEventListener('dragstart', (e) => { dragPayload = { ids: [t.id], from: 'queue', kind, index: dragIndex }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.title); });
    d.addEventListener('dragend', () => { dragPayload = null; });
    d.addEventListener('dragover', (e) => { if (dragPayload && dragPayload.from === 'queue' && dragPayload.kind === kind) { e.preventDefault(); d.classList.add('drag-over'); } });
    d.addEventListener('dragleave', () => d.classList.remove('drag-over'));
    d.addEventListener('drop', (e) => {
      e.preventDefault(); d.classList.remove('drag-over');
      if (!dragPayload || dragPayload.from !== 'queue' || dragPayload.kind !== kind) return;
      const arr = kind === 'manual' ? player.manual : player.order;
      const [x] = arr.splice(dragPayload.index, 1);
      let to = dragIndex; if (dragPayload.index < dragIndex) to--;
      arr.splice(to, 0, x);
      renderRight();
    });
  }
  return d;
}
function queueEl(full) {
  const box = document.createElement('div');
  const t = T(player.current);
  if (!t && !player.manual.length) { box.innerHTML = `<div class="lyrics-empty">${ic('queue', 48)}<p>Your queue is empty.<br>Add songs with "Add to queue".</p></div>`; return box; }
  if (t) {
    box.insertAdjacentHTML('beforeend', '<div class="q-label">Now playing</div>');
    box.appendChild(qItem(t, { current: true }));
  }
  if (player.manual.length) {
    box.insertAdjacentHTML('beforeend', '<div class="q-label">Next in queue <button data-clear>Clear queue</button></div>');
    box.querySelector('[data-clear]').onclick = () => { player.manual = []; renderRight(); };
    player.manual.forEach((id, i) => { const tt = T(id); if (tt) box.appendChild(qItem(tt, { onClick: () => { player.manual.splice(i, 1); player.load(id); }, onRemove: () => removeFromQueue(i, 'manual'), dragIndex: i, kind: 'manual' })); });
  }
  const upcoming = player.order.slice(player.pos + 1);
  if (upcoming.length) {
    const name = player.context.name || 'your library';
    box.insertAdjacentHTML('beforeend', `<div class="q-label"><span>Next from: ${esc(name)}</span></div>`);
    upcoming.slice(0, full ? 500 : 100).forEach((id, k) => {
      const i = player.pos + 1 + k, tt = T(id);
      if (tt) box.appendChild(qItem(tt, { onClick: () => { player.pos = i; player.load(id); }, onRemove: () => removeFromQueue(i, 'order'), dragIndex: i, kind: 'order' }));
    });
  } else if (S.settings.autoplay && t) {
    box.insertAdjacentHTML('beforeend', `<div class="q-label" style="color:var(--muted);font-weight:500;font-size:13px">Autoplay is on — similar songs will play when your queue ends.</div>`);
  }
  return box;
}

/* ---------------- Lyrics ---------------- */
function parseLyrics(text) {
  if (!text || !text.trim()) return null;
  const lines = [];
  let synced = false;
  for (const raw of text.split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d{1,2}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    const content = raw.replace(/\[[^\]]*\]/g, '').trim();
    if (tags.length) {
      synced = true;
      for (const m of tags) lines.push({ time: +m[1] * 60 + parseFloat(m[2].replace(':', '.')), text: content });
    } else if (!/^\[[a-z]+:/i.test(raw)) lines.push({ time: null, text: raw });
  }
  if (synced) { const s = lines.filter(l => l.time != null).sort((a, b) => a.time - b.time); return { synced: true, lines: s }; }
  return { synced: false, lines };
}
let lyricsCache = null;
function lyricsEl(t) {
  const box = document.createElement('div');
  if (!t) { box.innerHTML = '<div class="lyrics-empty">Nothing playing</div>'; return box; }
  const ly = parseLyrics(t.lyrics);
  if (!ly) {
    box.innerHTML = `<div class="lyrics-empty">${ic('lyrics', 48)}<p>No lyrics for this song yet.</p><button class="pill-btn ghost">Add lyrics</button></div>`;
    box.querySelector('button').onclick = () => editTrack(t.id);
    return box;
  }
  const d = document.createElement('div'); d.className = 'lyrics';
  if (ly.synced) {
    ly.lines.forEach((l, i) => { const p = document.createElement('div'); p.className = 'ly-line'; p.dataset.i = i; p.textContent = l.text || '♪'; p.onclick = () => player.seek(l.time); d.appendChild(p); });
  } else d.textContent = ly.lines.map(l => l.text).join('\n');
  box.appendChild(d);
  if (!ly.synced) box.insertAdjacentHTML('beforeend', '<p style="color:var(--dim);font-size:12px;margin-top:24px">Tip: paste lyrics in LRC format ([mm:ss.xx] line) to get synced, karaoke-style lyrics.</p>');
  lyricsCache = null;
  return box;
}
function updateLyricsSync() {
  const t = T(player.current); if (!t) return;
  if (!lyricsCache || lyricsCache.id !== t.id) lyricsCache = { id: t.id, ly: parseLyrics(t.lyrics), last: -2 };
  const ly = lyricsCache.ly; if (!ly || !ly.synced) return;
  const now = player.el.currentTime + 0.25;
  let idx = -1;
  for (let i = 0; i < ly.lines.length; i++) { if (ly.lines[i].time <= now) idx = i; else break; }
  if (idx === lyricsCache.last) return;
  lyricsCache.last = idx;
  $$('.lyrics').forEach(box => {
    box.querySelectorAll('.ly-line').forEach(l => { const i = +l.dataset.i; l.classList.toggle('now', i === idx); l.classList.toggle('past', i < idx); });
    const cur = box.querySelector('.ly-line.now');
    if (cur) {
      const sc = box.closest('#rpBody,#fpBody');
      if (sc) sc.scrollTo({ top: cur.offsetTop - sc.clientHeight / 3, behavior: 'smooth' });
    }
  });
}

/* =========================================================================
   Full-screen player, visualizer, mini player
   ========================================================================= */
let fpTab = 'queue', vizRaf = null;
function openFull() {
  if (!player.current) { toast('Play something first'); return; }
  $('#fullPlayer').classList.remove('hidden');
  document.body.classList.add('fp-open');
  renderFull();
  startViz();
}
function closeFull() { $('#fullPlayer').classList.add('hidden'); document.body.classList.remove('fp-open'); cancelAnimationFrame(vizRaf); }
function renderFull() {
  const t = T(player.current); if (!t) return;
  const art = t.art || genCoverDataUrl(t);
  $('#fpArt').src = art;
  $('#fpBg').style.backgroundImage = `url("${art}")`;
  $('#viz').style.display = S.settings.visualizer ? '' : 'none';
  renderFullBody();
}
function renderFullBody() {
  const b = $('#fpBody'); b.innerHTML = '';
  $$('[data-fp]').forEach(x => x.classList.toggle('active', x.dataset.fp === fpTab));
  const t = T(player.current);
  if (fpTab === 'queue') b.appendChild(queueEl(false));
  else if (fpTab === 'lyrics') b.appendChild(lyricsEl(t));
  else if (t) {
    const r = radioFor(t.id, 20);
    b.insertAdjacentHTML('beforeend', `<div class="q-label">You might also like</div>`);
    r.forEach((id, i) => b.appendChild(qItem(T(id), { onClick: () => playIds([t.id, ...r], i + 1, { type: 'radio', id: t.id, name: `${t.title} Radio` }) })));
    const ar = getArtist(splitArtists(t.artist)[0].toLowerCase());
    if (ar) {
      b.insertAdjacentHTML('beforeend', `<div class="q-label">More from ${esc(ar.name)}</div>`);
      artistTop(ar).filter(id => id !== t.id).slice(0, 8).forEach(id => b.appendChild(qItem(T(id), { onClick: () => playIds(artistTop(ar), artistTop(ar).indexOf(id), { type: 'artist', id: ar.key, name: ar.name }) })));
    }
  }
}
function startViz() {
  const cv = $('#viz'), g = cv.getContext('2d');
  const draw = () => {
    vizRaf = requestAnimationFrame(draw);
    if (!player.chain || !S.settings.visualizer) return;
    const an = player.chain.analyser, n = an.frequencyBinCount, data = new Uint8Array(n);
    an.getByteFrequencyData(data);
    const W = cv.width = cv.clientWidth * devicePixelRatio, H = cv.height = cv.clientHeight * devicePixelRatio;
    g.clearRect(0, 0, W, H);
    const bars = 48, bw = W / bars;
    const acc = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    for (let i = 0; i < bars; i++) {
      const v = data[Math.floor(Math.pow(i / bars, 1.6) * n * 0.85)] / 255;
      const h = Math.max(2, v * H);
      g.fillStyle = acc; g.globalAlpha = 0.35 + v * 0.65;
      g.beginPath(); g.roundRect(i * bw + bw * 0.15, H - h, bw * 0.7, h, 3); g.fill();
    }
  };
  cancelAnimationFrame(vizRaf); draw();
}
$('#fpClose').innerHTML = ic('down', 28);
$('#fpClose').onclick = closeFull;
$$('[data-fp]').forEach(b => b.onclick = () => { fpTab = b.dataset.fp; renderFullBody(); });

api.on('mini', (on) => { document.body.classList.toggle('mini', on); $('#miniPlayer').classList.toggle('hidden', !on); });

/* =========================================================================
   Equalizer, sleep timer, speed
   ========================================================================= */
function openEq() {
  const eq = S.settings.eq;
  const labels = EQ_FREQS.map(f => f >= 1000 ? f / 1000 + 'k' : f);
  openModal(`<h2>Equalizer <button class="icon-btn" data-a="x">${ic('close')}</button></h2>
    <div class="switch"><div><div class="sw-label">Enable equalizer</div><div class="sw-sub">Adjust the sound to your headphones or speakers</div></div><button class="toggle ${eq.enabled ? 'on' : ''}" id="eqOn"></button></div>
    <div class="field" style="margin-top:12px"><label>Preset</label><select id="eqPreset">${Object.keys(EQ_PRESETS).concat(['Custom']).map(p => `<option ${eq.preset === p ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
    <div class="eq-wrap">${EQ_FREQS.map((f, i) => `<div class="eq-band"><span class="eq-v" id="eqv${i}">${eq.gains[i] > 0 ? '+' : ''}${eq.gains[i]}</span><input type="range" min="-12" max="12" step="1" value="${eq.gains[i]}" data-band="${i}"><span>${labels[i]}</span></div>`).join('')}</div>
    <div class="field"><label>Pre-amp: <span id="preV">${eq.preamp || 0} dB</span></label><input type="range" min="-12" max="6" step="1" value="${eq.preamp || 0}" id="eqPre" style="accent-color:var(--accent);padding:0"></div>
    <div class="modal-actions"><button class="pill-btn ghost" data-a="reset">Reset</button><button class="pill-btn" data-a="x2">Done</button></div>`, (c) => {
    const sync = () => { player.applyEq(); persistSettings(); updateModeUi(); };
    c.querySelector('#eqOn').onclick = (e) => { eq.enabled = !eq.enabled; e.target.classList.toggle('on', eq.enabled); player.ensureAudio(); sync(); };
    c.querySelector('#eqPreset').onchange = (e) => {
      eq.preset = e.target.value;
      if (EQ_PRESETS[eq.preset]) eq.gains = EQ_PRESETS[eq.preset].slice();
      c.querySelectorAll('[data-band]').forEach((s, i) => { s.value = eq.gains[i]; c.querySelector('#eqv' + i).textContent = (eq.gains[i] > 0 ? '+' : '') + eq.gains[i]; });
      if (!eq.enabled) { eq.enabled = true; c.querySelector('#eqOn').classList.add('on'); }
      sync();
    };
    c.querySelectorAll('[data-band]').forEach(s => s.oninput = () => {
      const i = +s.dataset.band; eq.gains[i] = +s.value; eq.preset = 'Custom';
      c.querySelector('#eqPreset').value = 'Custom';
      c.querySelector('#eqv' + i).textContent = (eq.gains[i] > 0 ? '+' : '') + eq.gains[i];
      if (!eq.enabled) { eq.enabled = true; c.querySelector('#eqOn').classList.add('on'); }
      sync();
    });
    c.querySelector('#eqPre').oninput = (e) => { eq.preamp = +e.target.value; c.querySelector('#preV').textContent = eq.preamp + ' dB'; sync(); };
    c.querySelector('[data-a=reset]').onclick = () => { eq.gains = EQ_PRESETS.Flat.slice(); eq.preset = 'Flat'; eq.preamp = 0; sync(); closeModal(); openEq(); };
    c.querySelector('[data-a=x]').onclick = closeModal; c.querySelector('[data-a=x2]').onclick = closeModal;
  });
}
function openSleep(e) {
  const opts = [5, 10, 15, 30, 45, 60, 90];
  showCtx(e.clientX, e.clientY, [
    ...opts.map(m => ({ label: `${m} minutes`, icon: 'clock', action: () => setSleep(m) })),
    { label: 'End of track', icon: 'music', action: () => { clearSleep(); player.sleepEndOfTrack = true; updateSleepUi(); toast('Sleep timer: music stops after this song'); } },
    (player.sleepAt || player.sleepEndOfTrack) ? { label: 'Turn off timer', icon: 'close', action: () => { clearSleep(); toast('Sleep timer off'); } } : null,
  ]);
}
function setSleep(min) {
  clearSleep();
  player.sleepAt = Date.now() + min * 60000;
  player.sleepTimer = setInterval(() => { if (Date.now() >= player.sleepAt) player.finishSleep(); updateSleepUi(); }, 5000);
  updateSleepUi();
  toast(`Sleep timer set for ${min} minutes`);
}
function clearSleep() { clearInterval(player.sleepTimer); player.sleepAt = null; player.sleepEndOfTrack = false; updateSleepUi(); }
function openSpeed(e) {
  const speeds = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2];
  showCtx(e.clientX, e.clientY, speeds.map(s => ({ label: (s === S.settings.speed ? '✓ ' : '') + s + 'x' + (s === 1 ? ' (normal)' : ''), icon: 'speed', action: () => { S.settings.speed = s; player.els.forEach(el => el.playbackRate = s); persistSettings(); updateModeUi(); } })));
}

/* =========================================================================
   Import
   ========================================================================= */
async function doImport(kind) {
  const r = await api.importDialog(kind);
  if (r) await afterImport(r);
}
async function afterImport(r) {
  $('#importToast').classList.add('hidden');
  if (!r) return;
  await reloadDb();
  if (r.added) toast(`Added ${plural(r.added, 'song')} to your library${r.skipped ? ` (${r.skipped} skipped — already added or unreadable)` : ''}`);
  else if (r.total) toast('Those songs are already in your library');
  else toast('No audio files found');
}
api.on('import-progress', ({ done, total, name }) => {
  const t = $('#importToast');
  t.classList.toggle('hidden', done >= total);
  $('.it-title', t).textContent = `Adding music… ${done} of ${total}`;
  $('.it-bar div', t).style.width = (done / total) * 100 + '%';
  $('.it-name', t).textContent = name;
});
$('#importBtn').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  showCtx(r.left, r.bottom + 6, [
    { label: 'Upload files', icon: 'music', action: () => doImport('files') },
    { label: 'Upload a folder', icon: 'folder', action: () => doImport('folder') },
    '-',
    { label: S.settings.theme === 'spotify' ? 'Switch to YouTube Music look' : 'Switch to Spotify look', icon: 'sparkle', action: () => setTheme(S.settings.theme === 'spotify' ? 'ytm' : 'spotify') },
    { label: 'Settings', icon: 'settings', action: () => go('settings') },
    { label: 'Your stats', icon: 'sparkle', action: () => go('stats') },
  ]);
};
// drag & drop files from Explorer
let dragDepth = 0;
const isFileDrag = (e) => e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
window.addEventListener('dragenter', (e) => { if (isFileDrag(e)) { dragDepth++; $('#dropOverlay').classList.remove('hidden'); } });
window.addEventListener('dragleave', (e) => { if (isFileDrag(e) && --dragDepth <= 0) { dragDepth = 0; $('#dropOverlay').classList.add('hidden'); } });
window.addEventListener('dragover', (e) => { if (isFileDrag(e)) e.preventDefault(); });
window.addEventListener('drop', async (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault(); dragDepth = 0; $('#dropOverlay').classList.add('hidden');
  const r = await (api.importDrop ? api.importDrop(e.dataTransfer) : api.importFiles(e.dataTransfer.files));
  await afterImport(r);
});

api.on('library-changed', (r) => afterImport(r));
async function reloadDb() {
  const db = await api.getDb();
  S.tracks = new Map(db.tracks.map(t => [t.id, t]));
  S.playlists = db.playlists || [];
  S.history = db.history || [];
  S.settings = Object.assign({}, DEFAULT_SETTINGS, db.settings || {});
  S.settings.eq = Object.assign({}, DEFAULT_SETTINGS.eq, S.settings.eq || {});
  if (!(db.settings && db.settings.theme)) { S.settings.theme = 'ytm'; S.settings.accent = '#ff0000'; persistSettings(); }
  applyTheme();
  S.likedAt = S.settings.likedAt || {};
  S.liked = (db.liked || []).filter(id => S.tracks.has(id));
  for (const id of S.liked) if (!S.likedAt[id]) S.likedAt[id] = Date.now();
  mixCache = null;
  renderSidebar();
  render();
}

/* =========================================================================
   Wiring: buttons, search, keyboard, global link clicks
   ========================================================================= */
function setIcons() {
  $('#navBack').innerHTML = ic('back', 18); $('#navFwd').innerHTML = ic('fwd', 18);
  $('#tbHome').innerHTML = ic('home', 24);
  $('.s-ico').innerHTML = ic('search', 22);
  $('#searchClear').innerHTML = ic('close', 20);
  $('.i-lib').innerHTML = ic('library', 24);
  $('#newPlaylistBtn').innerHTML = ic('plus', 18) + '<span>New playlist</span>';
  $('#menuBtn').innerHTML = ic('menu', 24);
  $$('[data-ico]').forEach(b => b.querySelector('.ni').innerHTML = ic(b.dataset.ico, 24));
  $('#prevBtn').innerHTML = ic('prev', 24); $('#nextBtn').innerHTML = ic('next', 24);
  $('#sleepBtn').innerHTML = ic('moon'); $('#eqBtn').innerHTML = ic('eq'); $('#lyricsBtn').innerHTML = ic('lyrics');
  $('#queueBtn').innerHTML = ic('queue'); $('#nowBtn').innerHTML = ic('nowplaying'); $('#miniBtn').innerHTML = ic('mini'); $('#fullBtn').innerHTML = ic('expand');
  $('#rpClose').innerHTML = ic('close', 18);
  $('#miniPrev').innerHTML = ic('prev', 18); $('#miniNext').innerHTML = ic('next', 18); $('#miniExit').innerHTML = ic('expand', 18);
}
$('#navBack').onclick = back; $('#navFwd').onclick = fwd;
$('#tbHome').onclick = () => go('home');
$$('.nav-item').forEach(b => b.onclick = () => { const n = b.dataset.nav; if (n === 'home') go('home'); else if (n === 'explore') { $('#globalSearch').value = ''; go('search', { q: '' }); } else go('library', { tab: 'songs' }); });
$('#menuBtn').onclick = () => { S.settings.sideCollapsed = !document.body.classList.contains('side-collapsed'); document.body.classList.toggle('side-collapsed', S.settings.sideCollapsed); persistSettings(); };
$('#playBtn').onclick = () => player.toggle();
$('#prevBtn').onclick = () => player.prev();
$('#nextBtn').onclick = () => player.next();
$('#shuffleBtn').onclick = toggleShuffle;
$('#repeatBtn').onclick = cycleRepeat;
$('#npLike').onclick = () => toggleLike(player.current);
$('#npArt').onclick = openFull;
$('#muteBtn').onclick = () => { S.settings.muted = !S.settings.muted; player.applyVolume(); persistSettings(); };
$('#queueBtn').onclick = () => setRight('queue');
$('#lyricsBtn').onclick = () => setRight('lyrics');
$('#nowBtn').onclick = () => setRight('now');
$('#rpClose').onclick = () => { S.settings.rightOpen = false; persistSettings(); renderRight(); };
$$('[data-rp]').forEach(b => b.onclick = () => { S.settings.rightTab = b.dataset.rp; persistSettings(); renderRight(); });
$('#fullBtn').onclick = () => $('#fullPlayer').classList.contains('hidden') ? openFull() : closeFull();
$('#miniBtn').onclick = () => api.win('mini');
$('#miniExit').onclick = () => api.win('mini');
$('#miniPlay').onclick = () => player.toggle();
$('#miniPrev').onclick = () => player.prev();
$('#miniNext').onclick = () => player.next();
$('#eqBtn').onclick = openEq;
$('#sleepBtn').onclick = openSleep;
$('#speedBtn').onclick = openSpeed;
$$('[data-win]').forEach(b => b.onclick = () => api.win(b.dataset.win));
$('#titlebar').addEventListener('dblclick', (e) => { if (!e.target.closest('button,input')) api.win('max'); });

let searchT;
$('#globalSearch').addEventListener('input', (e) => {
  const q = e.target.value;
  $('#searchClear').classList.toggle('hidden', !q);
  clearTimeout(searchT);
  searchT = setTimeout(() => {
    if (route.name === 'search') { route.params = { q }; render(true); $('#globalSearch').value = q; $('#searchClear').classList.toggle('hidden', !q); }
    else go('search', { q });
    $('#globalSearch').focus();
  }, 120);
});
$('#globalSearch').addEventListener('focus', () => { if (route.name !== 'search') { go('search', { q: $('#globalSearch').value }); } });
$('#globalSearch').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') noteSearch(e.target.value);
  if (e.key === 'Escape') { e.target.blur(); }
});
$('#globalSearch').addEventListener('blur', (e) => noteSearch(e.target.value));
$('#searchClear').onclick = () => { $('#globalSearch').value = ''; route.params = { q: '' }; render(true); $('#searchClear').classList.add('hidden'); };

document.addEventListener('click', (e) => {
  const al = e.target.closest('[data-go-album]'); if (al) { e.stopPropagation(); closeFull(); go('album', { key: al.dataset.goAlbum }); return; }
  const ar = e.target.closest('[data-go-artist]'); if (ar) { e.stopPropagation(); closeFull(); go('artist', { key: ar.dataset.goArtist }); return; }
  const lk = e.target.closest('#rpBody [data-like], #fpBody [data-like]'); if (lk) toggleLike(lk.dataset.like);
}, true);
// clicking empty space clears the song selection
$('#view').addEventListener('mousedown', (e) => { if (!e.target.closest('.tr') && !e.ctrlKey && !e.shiftKey) { selection.clear(); $$('.tr.selected').forEach(r => r.classList.remove('selected')); } });

// Mouse back/forward buttons
window.addEventListener('mouseup', (e) => { if (e.button === 3) back(); if (e.button === 4) fwd(); });

document.addEventListener('keydown', (e) => {
  const typing = e.target.closest('input,textarea,select');
  if (e.key === 'Escape') {
    if (!$('#modal').classList.contains('hidden')) closeModal();
    else if (!$('#ctxMenu').classList.contains('hidden')) closeCtx();
    else if (!$('#fullPlayer').classList.contains('hidden')) closeFull();
    return;
  }
  if (typing) return;
  const k = e.key.toLowerCase();
  if (e.ctrlKey && k === 'f' || k === '/') { e.preventDefault(); $('#globalSearch').focus(); return; }
  if (e.altKey && e.key === 'ArrowLeft') { back(); return; }
  if (e.altKey && e.key === 'ArrowRight') { fwd(); return; }
  if (e.code === 'Space') { e.preventDefault(); player.toggle(); }
  else if (e.ctrlKey && e.key === 'ArrowRight') player.next();
  else if (e.ctrlKey && e.key === 'ArrowLeft') player.prev();
  else if (e.shiftKey && e.key === 'ArrowRight') player.seek(player.el.currentTime + 10);
  else if (e.shiftKey && e.key === 'ArrowLeft') player.seek(player.el.currentTime - 10);
  else if (e.ctrlKey && e.key === 'ArrowUp') { e.preventDefault(); changeVolume(0.1); }
  else if (e.ctrlKey && e.key === 'ArrowDown') { e.preventDefault(); changeVolume(-0.1); }
  else if (e.ctrlKey && k === 's') { e.preventDefault(); toggleShuffle(); }
  else if (e.ctrlKey && k === 'r') { e.preventDefault(); cycleRepeat(); }
  else if (e.ctrlKey && k === 'l') { e.preventDefault(); toggleLike(player.current); }
  else if (e.ctrlKey && k === 'n') { e.preventDefault(); createPlaylist(); }
  else if (e.ctrlKey && k === 'o') { e.preventDefault(); doImport('files'); }
  else if (e.ctrlKey && k === 'a') {
    const rows = $$('#view .tr[data-id]'); if (!rows.length) return;
    e.preventDefault(); selection = new Set(rows.map(r => r.dataset.id)); rows.forEach(r => r.classList.add('selected'));
  }
  else if (e.key === 'Delete' && selection.size && route.name === 'playlist') removeFromPlaylist(route.params.id, [...selection]);
  else if (!e.ctrlKey && k === 'm') { S.settings.muted = !S.settings.muted; player.applyVolume(); persistSettings(); }
  else if (!e.ctrlKey && k === 'f') { $('#fullPlayer').classList.contains('hidden') ? openFull() : closeFull(); }
  else if (!e.ctrlKey && k === 'q') setRight('queue');
  else if (e.key === 'Enter' && selection.size) { const ids = $$('#view .tr[data-id]').map(r => r.dataset.id); const i = ids.findIndex(id => selection.has(id)); if (i >= 0) playIds(ids, i, { type: route.name, id: route.params.id || route.params.key, name: '' }); }
});

/* Remember where you were */
function saveSession() {
  if (!player.current) { localStorage.removeItem('session'); return; }
  localStorage.setItem('session', JSON.stringify({ current: player.current, time: player.el.currentTime, order: player.order, pos: player.pos, manual: player.manual, context: player.context }));
}
setInterval(saveSession, 5000);
window.addEventListener('beforeunload', () => { saveSession(); persistSettings(); });
function restoreSession() {
  try {
    const s = JSON.parse(localStorage.getItem('session') || 'null');
    if (!s || !S.tracks.has(s.current)) return;
    player.order = s.order.filter(id => S.tracks.has(id));
    player.pos = player.order.indexOf(s.current);
    player.manual = (s.manual || []).filter(id => S.tracks.has(id));
    player.context = s.context || player.context;
    player.current = s.current;
    const el = player.el;
    el.src = T(s.current).url;
    el.playbackRate = S.settings.speed;
    el.addEventListener('loadedmetadata', function once() { el.currentTime = s.time || 0; el.removeEventListener('loadedmetadata', once); updateProgress(); });
    updateNowPlaying();
  } catch { }
}

api.on('window-state', (s) => { const b = $('[data-win=max]'); b.title = s === 'max' ? 'Restore' : 'Maximize'; b.innerHTML = s === 'max' ? '<svg viewBox="0 0 10 10"><path d="M2.5 .5h7v7M.5 2.5h7v7h-7z" fill="none" stroke="currentColor"/></svg>' : '<svg viewBox="0 0 10 10"><rect x=".5" y=".5" width="9" height="9" fill="none" stroke="currentColor"/></svg>'; });

/* ---------------- Boot ---------------- */
(async function boot() {
  setIcons();
  await reloadDb();
  applyAccent();
  document.body.classList.toggle('side-collapsed', !!S.settings.sideCollapsed);
  document.documentElement.style.setProperty('--side-w', (S.settings.sideWidth || 300) + 'px');
  $('#libSort').value = S.settings.libSort;
  player.applyVolume();
  updateModeUi();
  updatePlayUi();
  updateSleepUi();
  restoreSession();
  renderRight();
  updateProgress();
})();
