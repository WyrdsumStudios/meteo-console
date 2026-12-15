// Meteo Console. Observations live on this device (localStorage + IndexedDB).
// Sync follows Field Record: PBKDF2-SHA256, 200k iterations, AES-GCM, the same
// Supabase RPCs. The salt is meteo-console-sync-v1 so these vaults never match
// a Field Record vault.

const STORE_KEY = "meteo-locations";
const SYNC_STORE = "meteo-sync";
const IMG_DB = "meteo-console-images";
const IMG_STORE = "blobs";
const SYNC_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const SUPABASE_URL = "https://nazegfvpkpypjvwmwwpf.supabase.co";
const SUPABASE_KEY = "sb_publishable_hWwd_QfblIyOSUMjN1J3XQ_l1KsHoKF";
const SYNC_SALT = "meteo-console-sync-v1";

const $ = id => document.getElementById(id);

// ===== VIEWPORT (iPad keyboard / Safari chrome) =====
function syncViewport() {
  const vv = window.visualViewport;
  const height = vv ? vv.height : window.innerHeight;
  const top = vv ? vv.offsetTop : 0;
  const kb = Math.max(0, window.innerHeight - height - top);
  const root = document.documentElement.style;
  root.setProperty("--vvh", height + "px");
  root.setProperty("--vv-top", top + "px");
  root.setProperty("--kb", kb + "px");
  const header = document.querySelector(".status-bar");
  const nav = document.querySelector(".console-nav");
  if (header) root.setProperty("--header-h", header.offsetHeight + "px");
  if (nav) root.setProperty("--nav-h", nav.offsetHeight + "px");
}
syncViewport();
if (window.visualViewport) {
  visualViewport.addEventListener("resize", syncViewport);
  visualViewport.addEventListener("scroll", syncViewport);
}
window.addEventListener("resize", syncViewport);
window.addEventListener("orientationchange", () => setTimeout(syncViewport, 250));

// ===== CLOCK / NETWORK =====
function updateClock() {
  const now = new Date();
  $("clock").textContent = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
}
updateClock();
setInterval(updateClock, 10000);

function paintNet() {
  const el = $("net-status");
  const online = navigator.onLine;
  el.textContent = online ? "LIVE" : "OFFLINE";
  el.classList.toggle("offline", !online);
}
paintNet();
window.addEventListener("online", paintNet);
window.addEventListener("offline", paintNet);

// ===== NAVIGATION =====
document.querySelectorAll(".nav-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nav-btn").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
    btn.classList.add("active");
    $(btn.dataset.screen).classList.add("active");
    if (btn.dataset.screen === "map-screen") {
      setTimeout(() => map.invalidateSize(), 50);
    }
  });
});

// ===== MODALS =====
const openModals = [];

function inertRoots(on) {
  document.querySelectorAll("[data-inert-root]").forEach(node => {
    node.inert = on;
  });
}

function openModal(modal, focusEl) {
  if (!modal || !modal.hidden) {
    if (focusEl) setTimeout(() => focusEl.focus(), 30);
    return;
  }
  modal.hidden = false;
  openModals.push(modal);
  inertRoots(true);
  const target = focusEl || modal.querySelector("input, button");
  setTimeout(() => {
    try { if (target) target.focus(); } catch (e) {}
  }, 40);
}

function closeModal(modal) {
  if (!modal || modal.hidden) return;
  if (document.activeElement && modal.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  modal.hidden = true;
  const index = openModals.lastIndexOf(modal);
  if (index >= 0) openModals.splice(index, 1);
  if (!openModals.length) inertRoots(false);
  if (modal === confirmModal && confirmResolve) finishConfirm(false);
  if (modal === nameModal && nameResolve) finishName(null);
  if (modal === $("sync-modal")) $("sync-btn").setAttribute("aria-expanded", "false");
}

document.querySelectorAll("[data-dismiss]").forEach(node => {
  node.addEventListener("click", () => closeModal($(node.getAttribute("data-dismiss"))));
});

document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  const top = openModals[openModals.length - 1];
  if (top) {
    event.preventDefault();
    closeModal(top);
    return;
  }
  if (!$("location-panel").hidden) closeLocationPanel();
});

document.addEventListener("focusin", event => {
  const el = event.target;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
  setTimeout(() => {
    try { el.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) {}
  }, 280);
});

let confirmResolve = null;
const confirmModal = $("confirm-modal");

function askConfirm(message, confirmLabel) {
  return new Promise(resolve => {
    confirmResolve = resolve;
    $("confirm-message").textContent = message;
    $("confirm-ok").textContent = confirmLabel || "DELETE";
    openModal(confirmModal, $("confirm-cancel"));
  });
}

function finishConfirm(value) {
  const resolve = confirmResolve;
  confirmResolve = null;
  closeModal(confirmModal);
  if (resolve) resolve(value);
}

$("confirm-ok").addEventListener("click", () => finishConfirm(true));
$("confirm-cancel").addEventListener("click", () => finishConfirm(false));

const noticeModal = $("notice-modal");
function notice(message) {
  $("notice-message").textContent = message;
  openModal(noticeModal, $("notice-ok"));
}
$("notice-ok").addEventListener("click", () => closeModal(noticeModal));

let nameResolve = null;
const nameModal = $("name-modal");

function askName() {
  return new Promise(resolve => {
    nameResolve = resolve;
    const input = $("location-name");
    input.value = "";
    openModal(nameModal, input);
  });
}

function finishName(value) {
  const resolve = nameResolve;
  nameResolve = null;
  closeModal(nameModal);
  if (resolve) resolve(value);
}

$("location-name-save").addEventListener("click", () => {
  const name = $("location-name").value.trim();
  if (!name) {
    $("location-name").focus();
    return;
  }
  finishName(name);
});
$("location-name").addEventListener("keydown", event => {
  if (event.key === "Enter") {
    event.preventDefault();
    $("location-name-save").click();
  }
});

// ===== DATA =====
function uid(prefix) {
  const id = (crypto.randomUUID && crypto.randomUUID()) || (Date.now().toString(36) + Math.random().toString(36).slice(2));
  return prefix + "-" + id;
}

function numAt(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function emptyGone() {
  return { location: {}, observation: {}, image: {} };
}

function ensureGone(record) {
  if (!record.gone || typeof record.gone !== "object" || Array.isArray(record.gone)) record.gone = emptyGone();
  ["location", "observation", "image"].forEach(kind => {
    if (!record.gone[kind] || typeof record.gone[kind] !== "object" || Array.isArray(record.gone[kind])) {
      record.gone[kind] = {};
    }
  });
  return record.gone;
}

function normalize(raw) {
  const gone = emptyGone();
  const sourceGone = raw && !Array.isArray(raw) && raw.gone || {};
  ["location", "observation", "image"].forEach(kind => {
    const bag = sourceGone[kind];
    if (!bag || typeof bag !== "object" || Array.isArray(bag)) return;
    Object.keys(bag).forEach(id => {
      const stamp = numAt(bag[id]);
      if (stamp) gone[kind][id] = stamp;
    });
  });
  const list = Array.isArray(raw) ? raw : (raw && raw.locations) || [];
  const locations = [];
  list.forEach(loc => {
    if (!loc || typeof loc !== "object") return;
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const observations = [];
    (loc.observations || []).forEach(obs => {
      if (!obs || typeof obs !== "object") return;
      const updatedAt = numAt(obs.updatedAt) || Date.parse(obs.timestamp) || 1;
      observations.push({
        id: String(obs.id || uid("obs")),
        timestamp: obs.timestamp || new Date(updatedAt).toISOString(),
        updatedAt,
        title: String(obs.title || "Untitled Observation"),
        temp: String(obs.temp || ""),
        clouds: String(obs.clouds || ""),
        humidity: String(obs.humidity || ""),
        wind: String(obs.wind || ""),
        air: String(obs.air || ""),
        notes: String(obs.notes || ""),
        photoId: obs.photoId ? String(obs.photoId) : "",
        photo: typeof obs.photo === "string" ? obs.photo : "",
        photoCaption: String(obs.photoCaption || "")
      });
    });
    locations.push({
      id: String(loc.id || uid("loc")),
      name: String(loc.name || "Location").slice(0, 120),
      lat,
      lng,
      updatedAt: numAt(loc.updatedAt) || 1,
      observations
    });
  });
  return { locations, gone };
}

let state = normalize(null);
let syncQuiet = false;
let syncDirty = false;

function syncBody() {
  const copy = JSON.parse(JSON.stringify(state));
  ensureGone(copy);
  copy.locations.forEach(loc => {
    loc.observations.forEach(obs => { delete obs.photo; });
  });
  return copy;
}

function persist() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(syncBody()));
  } catch (e) {
    notice("This device is out of room for observations.");
  }
  if (!syncQuiet) scheduleSync();
}

function loadState() {
  try {
    return normalize(JSON.parse(localStorage.getItem(STORE_KEY) || "null"));
  } catch (e) {
    return normalize(null);
  }
}

function bury(kind, id, ts) {
  if (!id) return;
  ensureGone(state);
  const stamp = ts || Date.now();
  if (stamp >= numAt(state.gone[kind][id])) state.gone[kind][id] = stamp;
}

function unbury(kind, id) {
  if (!id || !state.gone || !state.gone[kind] || state.gone[kind][id] == null) return;
  delete state.gone[kind][id];
  syncDirty = true;
}

// ===== IMAGES =====
let dbPromise = null;
const photoUrls = new Map();

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(IMG_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IMG_STORE)) db.createObjectStore(IMG_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbPromise = null; reject(req.error); };
    });
  }
  return dbPromise;
}

function idbReq(mode, run) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(IMG_STORE, mode);
    const req = run(tx.objectStore(IMG_STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

function allImageRecords() {
  return openDb().then(db => new Promise((resolve, reject) => {
    const out = [];
    const req = db.transaction(IMG_STORE, "readonly").objectStore(IMG_STORE).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) { resolve(out); return; }
      if (cursor.key != null && cursor.key !== "" && cursor.value instanceof Blob) {
        out.push({ id: String(cursor.key), blob: cursor.value });
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  }));
}

function putImage(id, blob) { return idbReq("readwrite", store => store.put(blob, id)); }
function getImage(id) { return idbReq("readonly", store => store.get(id)); }
function deleteImage(id) { return idbReq("readwrite", store => store.delete(id)).catch(() => {}); }

function forgetImages(ids) {
  (ids || []).forEach(id => {
    if (!id) return;
    const url = photoUrls.get(id);
    if (url) {
      URL.revokeObjectURL(url);
      photoUrls.delete(id);
    }
    deleteImage(id);
  });
}

async function urlForPhoto(id) {
  if (!id) return "";
  if (photoUrls.has(id)) return photoUrls.get(id);
  let blob = null;
  try { blob = await getImage(id); } catch (e) {}
  if (!blob) blob = await fetchSyncImage(id);
  if (!blob) return "";
  const url = URL.createObjectURL(blob);
  photoUrls.set(id, url);
  return url;
}

async function hydrate(root) {
  const images = [...root.querySelectorAll("img[data-photo-id]")];
  await Promise.all(images.map(async img => {
    const url = await urlForPhoto(img.getAttribute("data-photo-id"));
    if (url && img.isConnected) img.src = url;
  }));
}

function dataUrlToBlob(dataUrl) {
  const parts = String(dataUrl).split(",");
  const mime = (parts[0].match(/:(.*?);/) || [])[1] || "image/jpeg";
  const bin = atob(parts[1] || "");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function migrateInlinePhotos() {
  let changed = false;
  for (const loc of state.locations) {
    for (const obs of loc.observations) {
      if (typeof obs.photo === "string" && obs.photo.startsWith("data:")) {
        try {
          const id = obs.photoId || uid("photo");
          await putImage(id, dataUrlToBlob(obs.photo));
          obs.photoId = id;
          delete obs.photo;
          changed = true;
        } catch (e) {}
      } else if (obs.photo) {
        delete obs.photo;
        changed = true;
      }
    }
  }
  if (changed) {
    syncQuiet = true;
    persist();
    syncQuiet = false;
  }
}

async function decodeImage(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch (e) {}
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("image"));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function resizeToJpeg(file) {
  const source = await decodeImage(file);
  const maxSize = 800;
  let w = source.width || source.naturalWidth;
  let h = source.height || source.naturalHeight;
  if (w > h && w > maxSize) { h *= maxSize / w; w = maxSize; }
  else if (h > maxSize) { w *= maxSize / h; h = maxSize; }
  w = Math.max(1, Math.round(w));
  h = Math.max(1, Math.round(h));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(source, 0, 0, w, h);
  if (source.close) source.close();
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(result => result ? resolve(result) : reject(new Error("encode")), "image/jpeg", 0.7);
  });
  return blob;
}

// ===== MAP =====
const map = L.map("map", { zoomControl: true, attributionControl: true }).setView([44.495, -81.371], 13);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "&copy; OpenStreetMap"
}).addTo(map);
window.addEventListener("load", () => {
  syncViewport();
  map.invalidateSize();
});

const markers = {};
let activeLocationId = null;
let editingObsId = null;
let keptPhotoId = "";
let newPhotoBlob = null;
let discardPhotoIds = [];
let previewUrl = "";

function renderMarkers() {
  Object.values(markers).forEach(marker => map.removeLayer(marker));
  Object.keys(markers).forEach(key => delete markers[key]);
  state.locations.forEach(loc => {
    const marker = L.circleMarker([loc.lat, loc.lng], {
      radius: 9,
      color: "#4aff88",
      fillColor: "#4aff88",
      fillOpacity: 0.75,
      weight: 2
    }).addTo(map);
    marker.bindTooltip(loc.name, { permanent: false, direction: "top" });
    marker.on("click", event => {
      L.DomEvent.stopPropagation(event);
      openLocationPanel(loc.id);
    });
    markers[loc.id] = marker;
  });
}

function addLocation(name, lat, lng) {
  const loc = {
    id: uid("loc"),
    name: name.trim(),
    lat: Number(lat),
    lng: Number(lng),
    updatedAt: Date.now(),
    observations: []
  };
  state.locations.push(loc);
  unbury("location", loc.id);
  persist();
  renderMarkers();
  openLocationPanel(loc.id);
  return loc;
}

map.on("click", async event => {
  if (openModals.length) return;
  const name = await askName();
  if (!name) return;
  addLocation(name, event.latlng.lat, event.latlng.lng);
});

// ===== LOCATION PANEL =====
const panel = $("location-panel");
const panelTitle = $("panel-title");
const observationsList = $("observations-list");

function openLocationPanel(id) {
  const loc = state.locations.find(item => item.id === id);
  if (!loc) return;
  activeLocationId = id;
  panelTitle.textContent = "▸ " + loc.name.toUpperCase();
  panel.hidden = false;
  renderObservations(loc);
  cancelEdit();
}

function closeLocationPanel() {
  panel.hidden = true;
  activeLocationId = null;
  cancelEdit();
  if (document.activeElement && panel.contains(document.activeElement)) document.activeElement.blur();
}

$("close-panel").addEventListener("click", closeLocationPanel);

function field(label, value) {
  const node = document.createElement("div");
  node.className = "field";
  const name = document.createElement("span");
  name.className = "label";
  name.textContent = label;
  node.append(name, document.createTextNode(value));
  return node;
}

function renderObservations(loc) {
  observationsList.replaceChildren();
  if (!loc.observations.length) {
    const empty = document.createElement("p");
    empty.className = "terminal-text dim";
    empty.textContent = "No observations logged yet.";
    observationsList.append(empty);
    return;
  }
  const sorted = [...loc.observations].sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
  sorted.forEach(obs => {
    const entry = document.createElement("div");
    entry.className = "obs-entry";
    entry.dataset.id = obs.id;
    const header = document.createElement("button");
    header.type = "button";
    header.className = "obs-header";
    const title = document.createElement("span");
    title.className = "obs-title";
    title.textContent = obs.title || "Untitled Observation";
    const time = document.createElement("span");
    time.className = "obs-time";
    time.textContent = new Date(obs.timestamp).toLocaleString();
    header.append(title, time);
    header.addEventListener("click", () => entry.classList.toggle("expanded"));
    const body = document.createElement("div");
    body.className = "obs-body";
    const grid = document.createElement("div");
    grid.className = "obs-grid";
    if (obs.temp) grid.append(field("TEMP", obs.temp));
    if (obs.clouds) grid.append(field("CLOUDS", obs.clouds));
    if (obs.humidity) grid.append(field("HUMIDITY", obs.humidity));
    if (obs.wind) grid.append(field("WIND", obs.wind));
    if (obs.air) grid.append(field("AIR", obs.air));
    if (obs.notes) {
      const notes = field("NOTES", obs.notes);
      notes.classList.add("obs-notes");
      grid.append(notes);
    }
    if (obs.photoId) {
      const img = document.createElement("img");
      img.className = "obs-thumb";
      img.alt = "Observation photo";
      img.setAttribute("data-photo-id", obs.photoId);
      img.addEventListener("click", async event => {
        event.stopPropagation();
        const url = img.src || await urlForPhoto(obs.photoId);
        openPhotoModal(url, obs.photoCaption || obs.title || "");
      });
      grid.append(img);
    }
    const actions = document.createElement("div");
    actions.className = "obs-actions";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "edit-btn";
    edit.textContent = "EDIT";
    edit.addEventListener("click", () => startEdit(obs.id));
    const del = document.createElement("button");
    del.type = "button";
    del.className = "delete-btn";
    del.textContent = "DELETE";
    del.addEventListener("click", () => deleteObservation(obs.id));
    actions.append(edit, del);
    grid.append(actions);
    body.append(grid);
    entry.append(header, body);
    observationsList.append(entry);
  });
  hydrate(observationsList);
}

function refreshOpenPanel() {
  if (!activeLocationId) return;
  const loc = state.locations.find(item => item.id === activeLocationId);
  if (!loc) {
    closeLocationPanel();
    return;
  }
  panelTitle.textContent = "▸ " + loc.name.toUpperCase();
  renderObservations(loc);
}

async function deleteObservation(obsId) {
  const loc = state.locations.find(item => item.id === activeLocationId);
  if (!loc) return;
  const yes = await askConfirm("Delete this observation?", "DELETE");
  if (!yes) return;
  const obs = loc.observations.find(item => item.id === obsId);
  if (!obs) return;
  const stamp = Date.now();
  bury("observation", loc.id + "/" + obs.id, stamp);
  if (obs.photoId) {
    bury("image", obs.photoId, stamp);
    forgetImages([obs.photoId]);
  }
  loc.observations = loc.observations.filter(item => item.id !== obsId);
  loc.updatedAt = stamp;
  if (editingObsId === obsId) cancelEdit();
  persist();
  renderObservations(loc);
}

async function deleteLocation() {
  const loc = state.locations.find(item => item.id === activeLocationId);
  if (!loc) return;
  const yes = await askConfirm("Delete " + loc.name + " and its observations?", "DELETE");
  if (!yes) return;
  const stamp = Date.now();
  bury("location", loc.id, stamp);
  loc.observations.forEach(obs => {
    bury("observation", loc.id + "/" + obs.id, stamp);
    if (obs.photoId) {
      bury("image", obs.photoId, stamp);
      forgetImages([obs.photoId]);
    }
  });
  state.locations = state.locations.filter(item => item.id !== loc.id);
  persist();
  renderMarkers();
  closeLocationPanel();
}

$("delete-location").addEventListener("click", deleteLocation);

function clearPreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = "";
  const preview = $("photo-preview");
  preview.replaceChildren();
  preview.hidden = true;
  $("obs-photo").value = "";
}

function showPreviewBlob(blob) {
  clearPreview();
  previewUrl = URL.createObjectURL(blob);
  const preview = $("photo-preview");
  const img = document.createElement("img");
  img.src = previewUrl;
  img.alt = "Selected photo";
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "text-btn";
  remove.textContent = "REMOVE PHOTO";
  remove.addEventListener("click", () => {
    if (keptPhotoId) discardPhotoIds.push(keptPhotoId);
    keptPhotoId = "";
    newPhotoBlob = null;
    clearPreview();
  });
  preview.append(img, remove);
  preview.hidden = false;
}

async function startEdit(obsId) {
  const loc = state.locations.find(item => item.id === activeLocationId);
  const obs = loc && loc.observations.find(item => item.id === obsId);
  if (!obs) return;
  editingObsId = obsId;
  keptPhotoId = obs.photoId || "";
  newPhotoBlob = null;
  discardPhotoIds = [];
  $("obs-title").value = obs.title || "";
  $("obs-temp").value = obs.temp || "";
  $("obs-clouds").value = obs.clouds || "";
  $("obs-humidity").value = obs.humidity || "";
  $("obs-wind").value = obs.wind || "";
  $("obs-air").value = obs.air || "";
  $("obs-notes").value = obs.notes || "";
  clearPreview();
  if (obs.photoId) {
    const blob = await getImage(obs.photoId).catch(() => null) || await fetchSyncImage(obs.photoId);
    if (blob && editingObsId === obsId) showPreviewBlob(blob);
  }
  $("save-obs").textContent = "SAVE CHANGES";
  $("cancel-edit").hidden = false;
  $("log-form").scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function cancelEdit() {
  editingObsId = null;
  keptPhotoId = "";
  newPhotoBlob = null;
  discardPhotoIds = [];
  $("save-obs").textContent = "LOG OBSERVATION";
  $("cancel-edit").hidden = true;
  clearPreview();
  ["obs-title", "obs-temp", "obs-clouds", "obs-humidity", "obs-wind", "obs-air", "obs-notes"].forEach(id => {
    $(id).value = "";
  });
}

$("cancel-edit").addEventListener("click", cancelEdit);

document.querySelectorAll(".chips").forEach(group => {
  const target = group.dataset.target;
  group.querySelectorAll("button").forEach(btn => {
    btn.addEventListener("click", () => {
      $(target).value = btn.textContent;
      group.querySelectorAll("button").forEach(peer => peer.setAttribute("aria-pressed", peer === btn ? "true" : "false"));
    });
  });
});

$("obs-photo").addEventListener("change", async event => {
  const file = event.target.files && event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    const blob = await resizeToJpeg(file);
    if (keptPhotoId) discardPhotoIds.push(keptPhotoId);
    keptPhotoId = "";
    newPhotoBlob = blob;
    showPreviewBlob(blob);
  } catch (e) {
    notice("Could not use that photo. Try a smaller one.");
  }
});

$("save-obs").addEventListener("click", async () => {
  const button = $("save-obs");
  if (button.disabled || !activeLocationId) return;
  const loc = state.locations.find(item => item.id === activeLocationId);
  if (!loc) return;
  button.disabled = true;
  try {
  const stamp = Date.now();
  let photoId = keptPhotoId;
  if (newPhotoBlob) {
    photoId = uid("photo");
    try {
      await putImage(photoId, newPhotoBlob);
    } catch (e) {
      notice("Could not store that photo. The rest of the observation was not saved.");
      return;
    }
  }
  discardPhotoIds.forEach(id => {
    if (id && id !== photoId) {
      bury("image", id, stamp);
      forgetImages([id]);
    }
  });
  const data = {
    title: $("obs-title").value.trim() || "Untitled Observation",
    temp: $("obs-temp").value.trim(),
    clouds: $("obs-clouds").value.trim(),
    humidity: $("obs-humidity").value.trim(),
    wind: $("obs-wind").value.trim(),
    air: $("obs-air").value.trim(),
    notes: $("obs-notes").value.trim(),
    photoId: photoId || "",
    photoCaption: "",
    updatedAt: stamp
  };
  if (editingObsId) {
    let obs = loc.observations.find(item => item.id === editingObsId);
    if (!obs) {
      obs = { id: editingObsId, timestamp: new Date(stamp).toISOString() };
      loc.observations.push(obs);
    }
    Object.assign(obs, data);
    unbury("observation", loc.id + "/" + obs.id);
  } else {
    const obs = { id: uid("obs"), timestamp: new Date(stamp).toISOString(), ...data };
    loc.observations.push(obs);
    unbury("observation", loc.id + "/" + obs.id);
  }
  if (photoId) unbury("image", photoId);
  loc.updatedAt = stamp;
  persist();
  renderObservations(loc);
  cancelEdit();
  } finally {
    button.disabled = false;
  }
});

function openPhotoModal(src, caption) {
  if (!src) return;
  $("modal-img").src = src;
  $("modal-caption").textContent = caption || "";
  openModal($("photo-modal"), $("close-photo"));
}

// ===== SEARCH =====
const addressInput = $("address-input");
const searchBtn = $("search-btn");

async function searchAddress() {
  const query = addressInput.value.trim();
  if (!query) return;
  searchBtn.textContent = "...";
  searchBtn.disabled = true;
  try {
    const url = "https://nominatim.openstreetmap.org/search?format=json&q=" + encodeURIComponent(query) + "&limit=1";
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    const data = await res.json();
    if (!data || !data.length) {
      notice("Location not found.");
      return;
    }
    const result = data[0];
    const lat = parseFloat(result.lat);
    const lng = parseFloat(result.lon);
    const displayName = String(result.display_name || query).split(",")[0];
    map.flyTo([lat, lng], 15);
    addLocation(displayName, lat, lng);
    addressInput.value = "";
  } catch (err) {
    notice("Search needs a network. The map and saved observations still work.");
  } finally {
    searchBtn.textContent = "GO";
    searchBtn.disabled = false;
  }
}

searchBtn.addEventListener("click", searchAddress);
addressInput.addEventListener("keydown", event => {
  if (event.key === "Enter") searchAddress();
});

// ===== EXPORT / IMPORT =====
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function exportData() {
  const locations = JSON.parse(JSON.stringify(state.locations));
  for (const loc of locations) {
    for (const obs of loc.observations) {
      delete obs.photo;
      if (!obs.photoId) continue;
      try {
        const blob = await getImage(obs.photoId);
        if (blob) obs.photo = await blobToDataUrl(blob);
      } catch (e) {}
    }
  }
  const payload = {
    app: "meteo-console",
    format: 1,
    exportedAt: new Date().toISOString(),
    locations,
    gone: state.gone
  };
  const file = new File([JSON.stringify(payload)], "meteo-locations.json", { type: "application/json" });
  const touch = navigator.maxTouchPoints > 0;
  if (touch && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "meteo-locations.json" });
      return;
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = "meteo-locations.json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

$("export-btn").addEventListener("click", () => {
  exportData().catch(() => notice("Export failed. Nothing was changed."));
});

async function storeImportedPhotos(record) {
  for (const loc of record.locations) {
    for (const obs of loc.observations) {
      if (typeof obs.photo === "string" && obs.photo.startsWith("data:")) {
        const id = obs.photoId || uid("photo");
        await putImage(id, dataUrlToBlob(obs.photo));
        obs.photoId = id;
      }
      delete obs.photo;
    }
  }
}

$("import-file").addEventListener("change", async event => {
  const file = event.target.files && event.target.files[0];
  event.target.value = "";
  if (!file) return;
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch (e) {
    notice("That file could not be read. Nothing was changed.");
    return;
  }
  const usable = Array.isArray(parsed) || (parsed && typeof parsed === "object" && (Array.isArray(parsed.locations) || parsed.app === "meteo-console"));
  if (!usable) {
    notice("That file is not a Meteo Console export. Nothing was changed.");
    return;
  }
  const incoming = normalize(parsed);
  const obsCount = incoming.locations.reduce((sum, loc) => sum + loc.observations.length, 0);
  const yes = await askConfirm(
    "Merge " + incoming.locations.length + " locations and " + obsCount + " observations into this device? Newer edits are kept.",
    "MERGE"
  );
  if (!yes) return;
  try {
    await storeImportedPhotos(incoming);
  } catch (e) {
    notice("Could not store a photo from that file. Nothing was changed.");
    return;
  }
  state = mergeState(state, incoming);
  persist();
  renderMarkers();
  refreshOpenPanel();
  notice("Import merged.");
});

// ===== MERGE =====
function mergeStampMap(a, b) {
  const out = {};
  Object.keys(a || {}).forEach(key => {
    const stamp = numAt(a[key]);
    if (stamp) out[key] = stamp;
  });
  Object.keys(b || {}).forEach(key => {
    const stamp = numAt(b[key]);
    if (stamp > numAt(out[key])) out[key] = stamp;
  });
  return out;
}

function alive(gone, kind, id, ts) {
  const bag = gone[kind] || (gone[kind] = {});
  const tomb = numAt(bag[id]);
  if (!tomb) return true;
  if (numAt(ts) > tomb) {
    delete bag[id];
    return true;
  }
  return false;
}

function takeNewerObs(current, incoming) {
  if (!current) return incoming;
  const delta = numAt(incoming.updatedAt) - numAt(current.updatedAt);
  if (delta > 0) return incoming;
  if (delta < 0) return current;
  return JSON.stringify(incoming) >= JSON.stringify(current) ? incoming : current;
}

function mergeObservations(listA, listB, locId, gone) {
  const map = new Map();
  [listA, listB].forEach(list => {
    (list || []).forEach(obs => {
      if (!obs || !obs.id) return;
      const copy = JSON.parse(JSON.stringify(obs));
      delete copy.photo;
      map.set(obs.id, takeNewerObs(map.get(obs.id), copy));
    });
  });
  return [...map.values()]
    .filter(obs => alive(gone, "observation", locId + "/" + obs.id, obs.updatedAt))
    .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)) || String(a.id).localeCompare(String(b.id)));
}

function preferLocation(a, b) {
  const delta = numAt(a.updatedAt) - numAt(b.updatedAt);
  if (delta > 0) return a;
  if (delta < 0) return b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

function mergeLocations(listA, listB, gone) {
  const map = new Map();
  function put(list) {
    (list || []).forEach(loc => {
      if (!loc || !loc.id) return;
      const copy = JSON.parse(JSON.stringify(loc));
      const current = map.get(loc.id);
      if (!current) {
        map.set(loc.id, copy);
        return;
      }
      const winner = preferLocation(current, copy);
      const merged = JSON.parse(JSON.stringify(winner));
      merged.observations = mergeObservations(current.observations, copy.observations, loc.id, gone);
      merged.updatedAt = Math.max(numAt(current.updatedAt), numAt(copy.updatedAt));
      map.set(loc.id, merged);
    });
  }
  put(listA);
  put(listB);
  return [...map.values()].filter(loc => alive(gone, "location", loc.id, loc.updatedAt));
}

function mergeState(local, remote) {
  if (!remote || typeof remote !== "object" || Array.isArray(remote)) {
    throw new Error("Could not read the synced observations. The copy on this device was kept.");
  }
  const gone = {
    location: mergeStampMap(local.gone && local.gone.location, remote.gone && remote.gone.location),
    observation: mergeStampMap(local.gone && local.gone.observation, remote.gone && remote.gone.observation),
    image: mergeStampMap(local.gone && local.gone.image, remote.gone && remote.gone.image)
  };
  return { locations: mergeLocations(local.locations, remote.locations, gone), gone };
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    const out = {};
    Object.keys(value).sort().forEach(key => { out[key] = stable(value[key]); });
    return out;
  }
  return value;
}

function sameState(a, b) {
  return JSON.stringify(stable(a)) === JSON.stringify(stable(b));
}

function hasContent(record) {
  return (record.locations || []).some(loc => loc && (loc.name || (loc.observations || []).length));
}

function applyMerged(merged) {
  syncQuiet = true;
  state = merged;
  ensureGone(state);
  persist();
  syncQuiet = false;
  renderMarkers();
  refreshOpenPanel();
}

// ===== SYNC CRYPTO / RPC (Field Record, with the Meteo salt) =====
let syncLink = null;
let syncKey = null;
let syncTimer = 0;
let syncing = false;
let syncQueued = false;
let syncBusy = false;
let syncMode = "idle";
let syncStatusText = "";
let linkAsk = false;

function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(String(b64 || "").replace(/\s/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function normalizeSyncCode(raw) {
  const cleaned = String(raw || "").toUpperCase().replace(/[^23456789ABCDEFGHJKLMNPQRSTUVWXYZ]/g, "");
  return cleaned.length >= 20 ? cleaned.slice(0, 20) : "";
}

function formatSyncCode(code) {
  const normalized = normalizeSyncCode(code);
  return normalized ? normalized.replace(/(.{5})/g, "$1 ").trim() : "";
}

function randomCode() {
  const chars = [];
  const buf = new Uint8Array(20);
  crypto.getRandomValues(buf);
  for (let i = 0; i < 20; i++) chars.push(SYNC_ALPHABET[buf[i] % 32]);
  return chars.join("");
}

async function deriveSync(code) {
  const normalized = normalizeSyncCode(code);
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(normalized), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2",
    salt: new TextEncoder().encode(SYNC_SALT),
    iterations: 200000,
    hash: "SHA-256"
  }, base, 512);
  const bytes = new Uint8Array(bits);
  const id = [...bytes.slice(0, 32)].map(b => b.toString(16).padStart(2, "0")).join("");
  const keyBytes = bytes.slice(32);
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  return { id, key, keyRaw: bytesToBase64(keyBytes) };
}

async function encryptBytes(key, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes));
  const out = new Uint8Array(iv.length + cipher.length);
  out.set(iv, 0);
  out.set(cipher, iv.length);
  return bytesToBase64(out);
}

async function decryptBytes(key, b64) {
  const raw = base64ToBytes(b64);
  if (raw.length < 13) throw new Error("short");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12) }, key, raw.slice(12));
  return new Uint8Array(plain);
}

async function encryptJournal(obj) {
  return encryptBytes(syncKey, new TextEncoder().encode(JSON.stringify(obj)));
}

async function decryptJournal(data) {
  const bytes = await decryptBytes(syncKey, data);
  const parsed = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape");
  return parsed;
}

async function hashImageId(id) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(id)));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function sniffType(bytes) {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes.length > 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) return "image/webp";
  return "application/octet-stream";
}

async function rpc(fn, params) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    const err = new Error("offline");
    err.offline = true;
    throw err;
  }
  let res;
  try {
    res = await fetch(SUPABASE_URL + "/rest/v1/rpc/" + fn, {
      method: "POST",
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: "Bearer " + SUPABASE_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(params || {})
    });
  } catch (e) {
    const err = new Error("offline");
    err.offline = true;
    throw err;
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch (e) { data = text; }
  }
  if (!res.ok) {
    const err = new Error("Could not sync. The observations on this device were kept.");
    err.status = res.status;
    throw err;
  }
  return data;
}

function loadSyncLink() {
  try {
    const raw = JSON.parse(localStorage.getItem(SYNC_STORE) || "null");
    if (raw && normalizeSyncCode(raw.code) && typeof raw.vaultId === "string" && raw.vaultId.length >= 32) return raw;
  } catch (e) {}
  return null;
}

function saveSyncLink() {
  if (!syncLink) return;
  localStorage.setItem(SYNC_STORE, JSON.stringify({
    code: syncLink.code,
    vaultId: syncLink.vaultId,
    keyRaw: syncLink.keyRaw,
    version: syncLink.version || 0,
    syncedAt: syncLink.syncedAt || 0
  }));
}

async function unlockSync() {
  if (!syncLink) return;
  if (syncLink.keyRaw) {
    syncKey = await crypto.subtle.importKey("raw", base64ToBytes(syncLink.keyRaw), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    return;
  }
  const derived = await deriveSync(syncLink.code);
  syncKey = derived.key;
  syncLink.vaultId = derived.id;
  syncLink.keyRaw = derived.keyRaw;
  saveSyncLink();
}

function syncedLabel(ts) {
  if (!ts) return "Not synced yet";
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins <= 0) return "Synced just now";
  if (mins < 60) return "Synced " + mins + " min ago";
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return "Synced " + hrs + " hr ago";
  const days = Math.round(hrs / 24);
  return "Synced " + days + " day" + (days === 1 ? "" : "s") + " ago";
}

function setSyncStatus(text, mode) {
  syncStatusText = text || "";
  if (mode) syncMode = mode;
  document.querySelectorAll("[data-sync-status]").forEach(el => {
    el.textContent = syncStatusText;
    el.dataset.mode = syncMode;
  });
  const pill = $("sync-pill");
  const labels = {
    idle: syncLink ? "SYNCED" : "LOCAL",
    syncing: "SYNCING",
    offline: "OFFLINE",
    error: "SYNC ERROR",
    merged: "MERGED"
  };
  pill.textContent = labels[syncMode] || (syncLink ? "SYNCED" : "LOCAL");
  pill.dataset.mode = syncMode;
  const btn = $("sync-btn");
  btn.dataset.mode = syncMode;
  btn.title = syncStatusText || "Sync";
}

function scheduleSync() {
  if (!syncLink || !syncKey || syncQuiet) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(), 3000);
}

function collectImageIds(record) {
  const ids = new Set();
  (record.locations || []).forEach(loc => {
    (loc.observations || []).forEach(obs => {
      if (obs && obs.photoId) ids.add(String(obs.photoId));
    });
  });
  return ids;
}

async function pushMerged() {
  let mergedNotice = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    const rows = await rpc("fr_get_vault", { p_id: syncLink.vaultId });
    let base = 0;
    if (Array.isArray(rows) && rows.length) {
      base = Number(rows[0].version) || 0;
      let remote;
      try { remote = await decryptJournal(rows[0].data); }
      catch (e) { throw new Error("Could not read the synced observations. The copy on this device was kept."); }
      const local = syncBody();
      const merged = mergeState(local, remote);
      if (!sameState(merged, local)) {
        applyMerged(merged);
        mergedNotice = true;
      }
    }
    const data = await encryptJournal(syncBody());
    if (data.length > 5 * 1024 * 1024) {
      throw new Error("The observations are too large to sync. The copy on this device was kept.");
    }
    const version = Number(await rpc("fr_put_vault", {
      p_id: syncLink.vaultId,
      p_data: data,
      p_base_version: base
    }));
    if (version !== -1 && Number.isFinite(version)) return { version, mergedNotice };
  }
  throw new Error("Could not sync. The observations on this device were kept.");
}

async function syncImages() {
  const referenced = collectImageIds(state);
  const remote = await rpc("fr_list_images", { p_id: syncLink.vaultId });
  const remoteIds = new Set((Array.isArray(remote) ? remote : []).map(row => row && row.image_id).filter(Boolean));
  const local = await allImageRecords();
  const localById = new Map(local.map(rec => [rec.id, rec]));
  for (const id of referenced) {
    const hid = await hashImageId(id);
    if (remoteIds.has(hid)) continue;
    const rec = localById.get(id);
    if (!rec) continue;
    const bytes = new Uint8Array(await rec.blob.arrayBuffer());
    const data = await encryptBytes(syncKey, bytes);
    if (data.length > 15 * 1024 * 1024) continue;
    await rpc("fr_put_image", { p_id: syncLink.vaultId, p_image_id: hid, p_data: data });
    remoteIds.add(hid);
  }
  const gone = (state.gone && state.gone.image) || {};
  for (const id of Object.keys(gone)) {
    if (referenced.has(id)) { unbury("image", id); continue; }
    const hid = await hashImageId(id);
    if (remoteIds.has(hid)) await rpc("fr_delete_image", { p_id: syncLink.vaultId, p_image_id: hid });
    forgetImages([id]);
    remoteIds.delete(hid);
  }
  for (const id of referenced) {
    if (await getImage(id).catch(() => null)) continue;
    await fetchSyncImage(id);
  }
  if (syncDirty) {
    syncQuiet = true;
    persist();
    syncDirty = false;
    syncQuiet = false;
  }
}

async function fetchSyncImage(id) {
  if (!syncLink || !syncKey || !id || !navigator.onLine) return null;
  try {
    const hid = await hashImageId(id);
    const data = await rpc("fr_get_image", { p_id: syncLink.vaultId, p_image_id: hid });
    if (!data || typeof data !== "string") return null;
    const bytes = await decryptBytes(syncKey, data);
    const blob = new Blob([bytes], { type: sniffType(bytes) });
    await putImage(id, blob);
    return blob;
  } catch (e) {
    return null;
  }
}

async function syncNow(opts) {
  opts = opts || {};
  if (!syncLink || !syncKey) return;
  if (syncing) { syncQueued = true; return; }
  syncing = true;
  const keep = !!opts.keepNotice;
  if (!keep) setSyncStatus("Syncing…", "syncing");
  try {
    if (!navigator.onLine) {
      setSyncStatus("Offline, will sync later", "offline");
      return;
    }
    const result = await pushMerged();
    syncLink.version = result.version;
    syncLink.syncedAt = Date.now();
    saveSyncLink();
    await syncImages();
    if (result.mergedNotice || keep) setSyncStatus("Merged this device with the synced observations.", "merged");
    else setSyncStatus(syncedLabel(syncLink.syncedAt), "idle");
  } catch (e) {
    if ((e && e.offline) || !navigator.onLine) setSyncStatus("Offline, will sync later", "offline");
    else setSyncStatus((e && e.message) || "Could not sync. The observations on this device were kept.", "error");
  } finally {
    syncing = false;
    if (syncQueued) {
      syncQueued = false;
      syncNow();
    }
  }
}

async function createSyncCode() {
  if (syncLink || syncBusy) return;
  syncBusy = true;
  setSyncStatus("Preparing a sync code…", "syncing");
  try {
    const code = randomCode();
    const derived = await deriveSync(code);
    syncKey = derived.key;
    syncLink = { code, vaultId: derived.id, keyRaw: derived.keyRaw, version: 0, syncedAt: 0 };
    saveSyncLink();
    linkAsk = false;
    renderSync({ focus: true });
    await syncNow();
  } catch (e) {
    syncLink = null;
    syncKey = null;
    localStorage.removeItem(SYNC_STORE);
    setSyncStatus("Could not sync. The observations on this device were kept.", "error");
    renderSync({ focus: true });
  } finally {
    syncBusy = false;
  }
}

async function linkWithCode(raw) {
  const code = normalizeSyncCode(raw);
  if (!code) {
    setSyncStatus("That code is not valid. Nothing was changed.", "error");
    return;
  }
  if (syncBusy) return;
  syncBusy = true;
  setSyncStatus("Syncing…", "syncing");
  try {
    const derived = await deriveSync(code);
    let rows;
    try {
      rows = await rpc("fr_get_vault", { p_id: derived.id });
    } catch (e) {
      if (e.offline) setSyncStatus("Offline, will sync later", "offline");
      else setSyncStatus("Could not sync. The observations on this device were kept.", "error");
      return;
    }
    const had = hasContent(state);
    syncKey = derived.key;
    syncLink = { code, vaultId: derived.id, keyRaw: derived.keyRaw, version: 0, syncedAt: 0 };
    if (Array.isArray(rows) && rows.length && rows[0] && rows[0].data) {
      let remote;
      try {
        remote = await decryptJournal(rows[0].data);
      } catch (err) {
        syncLink = null;
        syncKey = null;
        setSyncStatus("That sync code did not open the observations. Nothing was changed.", "error");
        renderSync({ focus: true });
        return;
      }
      syncLink.version = Number(rows[0].version) || 0;
      saveSyncLink();
      applyMerged(mergeState(syncBody(), remote));
      linkAsk = false;
      renderSync({ focus: true });
      await syncNow({ keepNotice: had });
      if (had) setSyncStatus("Merged this device with the synced observations.", "merged");
      return;
    }
    saveSyncLink();
    linkAsk = false;
    renderSync({ focus: true });
    await syncNow();
  } finally {
    syncBusy = false;
  }
}

async function unlinkSync() {
  const yes = await askConfirm("Unlink this device? Observations stay here, and syncing stops until you enter the code again.", "UNLINK");
  if (!yes) return;
  syncLink = null;
  syncKey = null;
  localStorage.removeItem(SYNC_STORE);
  syncMode = "idle";
  syncStatusText = "";
  linkAsk = false;
  setSyncStatus("", "idle");
  renderSync({ focus: true });
}

async function copySyncCode() {
  if (!syncLink) return;
  const text = formatSyncCode(syncLink.code);
  const field = $("sync-code-field");
  if (field) {
    field.focus();
    field.select();
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    try {
      document.execCommand("copy");
    } catch (err) {}
  }
  document.querySelectorAll("[data-copy-code]").forEach(btn => { btn.textContent = "COPIED"; });
  setTimeout(() => {
    document.querySelectorAll("[data-copy-code]").forEach(btn => {
      if (btn.isConnected) btn.textContent = "COPY";
    });
  }, 1200);
}

function renderSync(opts) {
  opts = opts || {};
  const body = $("sync-body");
  const typed = $("sync-code-input");
  const keepTyped = typed && document.activeElement === typed ? typed.value : null;
  body.replaceChildren();
  const status = document.createElement("p");
  status.className = "hint sync-status";
  status.dataset.syncStatus = "true";
  status.dataset.mode = syncMode;
  status.textContent = syncStatusText || (syncLink ? syncedLabel(syncLink.syncedAt) : "");
  if (!syncLink) {
    const intro = document.createElement("p");
    intro.className = "hint";
    intro.textContent = "A sync code keeps these observations on your other devices. The code is the key. Keep it safe.";
    const row = document.createElement("div");
    row.className = "button-row";
    const create = document.createElement("button");
    create.type = "button";
    create.className = "console-btn";
    create.textContent = "CREATE SYNC CODE";
    create.addEventListener("click", createSyncCode);
    const link = document.createElement("button");
    link.type = "button";
    link.className = "console-btn secondary";
    link.textContent = linkAsk ? "HIDE CODE ENTRY" : "LINK WITH CODE";
    link.addEventListener("click", () => {
      linkAsk = !linkAsk;
      renderSync({ focus: true });
    });
    row.append(create, link);
    body.append(intro, row);
    if (linkAsk) {
      const input = document.createElement("input");
      input.id = "sync-code-input";
      input.type = "text";
      input.placeholder = "Paste the sync code";
      input.autocomplete = "off";
      input.autocapitalize = "characters";
      input.spellcheck = false;
      input.setAttribute("aria-label", "Sync code");
      input.addEventListener("keydown", event => {
        if (event.key === "Enter") {
          event.preventDefault();
          linkWithCode(event.target.value);
        }
      });
      const go = document.createElement("button");
      go.type = "button";
      go.className = "console-btn";
      go.textContent = "LINK";
      go.addEventListener("click", () => linkWithCode(input.value));
      if (keepTyped) input.value = keepTyped;
      body.append(input, go);
      if (opts.focus || keepTyped != null) setTimeout(() => {
        input.focus();
        if (keepTyped != null) {
          const end = input.value.length;
          try { input.setSelectionRange(end, end); } catch (e) {}
        }
      }, 40);
    } else if (opts.focus) {
      setTimeout(() => create.focus(), 40);
    }
    body.append(status);
    return;
  }
  const note = document.createElement("p");
  note.className = "hint";
  note.textContent = "The code is the key. Keep it safe. Enter this same code on the other device.";
  const code = document.createElement("input");
  code.id = "sync-code-field";
  code.className = "sync-code";
  code.readOnly = true;
  code.value = formatSyncCode(syncLink.code);
  code.setAttribute("aria-label", "Sync code");
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "console-btn";
  copy.dataset.copyCode = "true";
  copy.textContent = "COPY";
  copy.addEventListener("click", copySyncCode);
  const unlink = document.createElement("button");
  unlink.type = "button";
  unlink.className = "console-btn secondary";
  unlink.textContent = "UNLINK THIS DEVICE";
  unlink.addEventListener("click", unlinkSync);
  body.append(note, code, copy, status, unlink);
  if (opts.focus) {
    setTimeout(() => {
      code.focus();
      code.select();
    }, 40);
  }
}

function openSync() {
  $("sync-btn").setAttribute("aria-expanded", "true");
  openModal($("sync-modal"));
  renderSync({ focus: true });
  if (syncLink && syncKey) syncNow();
}

$("sync-btn").addEventListener("click", () => {
  if (!$("sync-modal").hidden) closeModal($("sync-modal"));
  else openSync();
});

// ===== SERVICE WORKER =====
function showUpdate(reg) {
  const banner = $("update-banner");
  banner.hidden = false;
  banner.onclick = () => {
    banner.hidden = true;
    if (reg.waiting) reg.waiting.postMessage({ type: "skip-waiting" });
  };
}

function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  if (new URLSearchParams(location.search).has("nosw")) return;
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register("./sw.js", { scope: "./" }).then(reg => {
    const watch = worker => {
      if (!worker) return;
      worker.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) showUpdate(reg);
      });
    };
    if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg);
    reg.addEventListener("updatefound", () => watch(reg.installing));
  }).catch(() => {});
}

async function bootSync() {
  syncLink = loadSyncLink();
  if (syncLink) {
    try { await unlockSync(); } catch (e) { syncKey = null; }
    if (!syncKey) {
      syncLink = null;
      localStorage.removeItem(SYNC_STORE);
    } else if (syncLink.syncedAt) {
      setSyncStatus(syncedLabel(syncLink.syncedAt), "idle");
    } else {
      setSyncStatus("Not synced yet", "idle");
    }
  } else {
    setSyncStatus("", "idle");
  }
  renderSync();
  registerSW();
  if (syncLink && syncKey) syncNow();
  setInterval(() => {
    if (syncMode === "idle" && syncLink && syncLink.syncedAt) setSyncStatus(syncedLabel(syncLink.syncedAt), "idle");
  }, 30000);
  setInterval(() => {
    if (syncLink && syncKey && !document.hidden) syncNow();
  }, 60000);
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) syncNow();
});
window.addEventListener("focus", () => { if (!document.hidden) syncNow(); });
window.addEventListener("online", () => syncNow());
window.addEventListener("offline", () => {
  if (syncLink) setSyncStatus("Offline, will sync later", "offline");
});

if (location.hostname === "localhost" || location.hostname === "127.0.0.1") {
  window.__meteo = { mergeState, normalize, emptyGone, syncBody: () => syncBody() };
}

async function boot() {
  state = loadState();
  ensureGone(state);
  await migrateInlinePhotos();
  renderMarkers();
  setTimeout(() => map.invalidateSize(), 100);
  await bootSync();
}

boot();
