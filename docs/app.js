// Set to your deployed Worker URL (no trailing slash).
// For local dev: "http://localhost:8787"
const API_BASE = "https://party-tracker.santacon-mls.workers.dev";

// Dev helper: add ?now=2026-12-12T16:00:00-08:00 to the page URL to simulate time
// (only honored when the Worker runs with --var DEV:1).
const NOW_OVERRIDE = new URLSearchParams(location.search).get("now");

const POLL_MS = 10000;
const $ = (id) => document.getElementById(id);

let state = null;      // last /state response
let skew = 0;          // serverNow - clientNow, so countdown follows the server clock
let geo = null;        // {lat, lng} if the user opted in

// ---------- decoration ----------
// Birthday doodles drifting down the page like snow (CSS does the motion).
(function spawnBg() {
  const bg = $("bg");
  const kinds = ["b-cake", "b-santa", "b-cupcake", "b-santa", "b-cake", "b-cupcake"];
  const N = 18;
  for (let i = 0; i < N; i++) {
    const el = document.createElement("span");
    const size = 30 + Math.random() * 30;
    const dur = 16 + Math.random() * 14;
    el.style.cssText =
      `left:${(i / N) * 100 + Math.random() * (100 / N)}%;width:${size}px;height:${size}px;` +
      `--dur:${dur}s;--delay:${-Math.random() * dur}s;--y:${Math.random() * 100}vh;--sway:${12 + Math.random() * 22}px;`;
    el.innerHTML = `<svg viewBox="0 0 64 64" width="100%" height="100%"><use href="#${kinds[i % kinds.length]}"/></svg>`;
    bg.appendChild(el);
  }
})();

// ---------- rendering ----------
function show(view) {
  for (const id of ["before", "awake", "after", "error"]) {
    $("view-" + id).hidden = id !== view;
  }
  $("awake-extras").hidden = view !== "awake";
}

function fmtTime(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }) + " PT";
}

function mapsUrl(loc) {
  if (loc.lat != null && loc.lng != null) {
    return `https://www.google.com/maps/search/?api=1&query=${loc.lat},${loc.lng}`;
  }
  return null;
}

// ---------- map ----------
// Small flat Santa face (hat, beard, party balloon) on a navy pin.
const SANTA_PIN = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 52 62" width="52" height="62" aria-hidden="true">
  <path d="M26 60 C26 60 8 40 8 24 A18 18 0 0 1 44 24 C44 40 26 60 26 60Z" fill="#14213d"/>
  <path d="M13 24 C10 36 14 43 18 45 L34 45 C38 43 42 36 39 24Z" fill="#6b3a2a"/>
  <circle cx="26" cy="27" r="12" fill="#f6c9a8"/>
  <path d="M25 33 Q26 35 27 33" fill="none" stroke="#e63946" stroke-width="1.6" stroke-linecap="round"/>
  <path d="M14 22 C14 11 23 7 31 9 C35 10 37 14 39 19 L36 23 L14 23Z" fill="#e63946"/>
  <rect x="13" y="19" width="26" height="6" rx="3" fill="#fbfcfa"/>
  <circle cx="39.5" cy="18.5" r="3.2" fill="#fbfcfa"/>
  <circle cx="21.5" cy="28" r="1.5" fill="#14213d"/>
  <circle cx="30.5" cy="28" r="1.5" fill="#14213d"/>
  <circle cx="26" cy="30.5" r="2" fill="#f4a3a8"/>
  <ellipse cx="9" cy="13" rx="5.5" ry="6.5" fill="#f4a3a8"/>
</svg>`;

let map = null;
let pin = null;

function updateMap(loc) {
  const wrap = $("map-wrap");
  const hasPoint = loc && loc.lat != null && loc.lng != null && typeof L !== "undefined";
  wrap.hidden = !hasPoint;
  if (!hasPoint) return;

  const at = [loc.lat, loc.lng];
  if (!map) {
    map = L.map("map", { scrollWheelZoom: false, zoomControl: true }).setView(at, 16);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; <a href='https://www.openstreetmap.org/copyright'>OpenStreetMap</a> contributors",
    }).addTo(map);
    pin = L.marker(at, {
      icon: L.divIcon({ html: SANTA_PIN, className: "santa-pin", iconSize: [52, 62], iconAnchor: [26, 60] }),
      keyboard: false,
    }).addTo(map);
  } else {
    pin.setLatLng(at);
    map.setView(at, map.getZoom());
  }
  map.invalidateSize(); // the container was hidden until now
}

function render() {
  if (!state) return;
  document.body.dataset.phase = state.phase;

  if (state.phase === "sleeping-before") {
    show("before");
    tickCountdown();
  } else if (state.phase === "sleeping-after") {
    show("after");
  } else {
    show("awake");
    const loc = state.location;
    $("place").textContent = loc ? loc.place : "No stop yet";
    $("meta").textContent = loc ? "Updated " + fmtTime(loc.updatedAt) : "Check back soon.";
    const url = loc && mapsUrl(loc);
    $("maps").hidden = !url;
    if (url) $("maps").href = url;
    updateMap(loc);

    const earlier = (state.history || []).slice(1);
    $("trail-card").hidden = earlier.length === 0;
    $("trail").replaceChildren(
      ...earlier.map((e) => {
        const li = document.createElement("li");
        li.textContent = e.place + " ";
        const s = document.createElement("small");
        s.textContent = fmtTime(e.updatedAt);
        li.appendChild(s);
        return li;
      })
    );
  }
}

function serverNow() {
  return Date.now() + skew;
}

function tickCountdown() {
  if (!state || state.phase !== "sleeping-before") return;
  const left = Math.max(0, state.wakeAt - serverNow());
  const s = Math.floor(left / 1000);
  const d = Math.floor(s / 86400);
  const hh = String(Math.floor((s % 86400) / 3600)).padStart(2, "0");
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  $("countdown").textContent = (d > 0 ? d + "d " : "") + `${hh}:${mm}:${ss}`;
  if (left === 0) refresh(); // flip to awake without waiting for the next poll
}

// ---------- data ----------
async function refresh() {
  try {
    const q = NOW_OVERRIDE ? "?now=" + encodeURIComponent(NOW_OVERRIDE) : "";
    const res = await fetch(API_BASE + "/state" + q, { cache: "no-store" });
    if (!res.ok) throw new Error("bad status " + res.status);
    state = await res.json();
    skew = state.now - Date.now();
    render();
  } catch (e) {
    if (!state) show("error");
  }
}

// ---------- update form ----------
function setMsg(text, kind) {
  const m = $("msg");
  m.textContent = text;
  m.className = "msg" + (kind ? " " + kind : "");
}

$("in-pass").value = sessionStorage.getItem("pp") || "";

// Bottom-sheet modal (native <dialog>: Esc closes it, focus stays inside it)
const dlg = $("dlg");
$("btn-open").addEventListener("click", () => {
  setMsg("");
  dlg.showModal();
  $("in-place").focus();
});
$("btn-close").addEventListener("click", () => dlg.close());
dlg.addEventListener("click", (ev) => { if (ev.target === dlg) dlg.close(); }); // tap the dimmed backdrop

$("btn-geo").addEventListener("click", () => {
  const status = $("geo-status");
  if (!navigator.geolocation) { status.textContent = "Location isn't available on this device."; return; }
  status.textContent = "Asking for your location...";
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      geo = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      status.textContent = "GPS pin added. It will be sent with your update.";
    },
    () => {
      geo = null;
      status.textContent = "No location shared. Type the place name instead.";
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
  );
});

$("update-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const btn = $("btn-save");
  btn.disabled = true;
  setMsg("Updating...");
  const password = $("in-pass").value;
  try {
    const q = NOW_OVERRIDE ? "?now=" + encodeURIComponent(NOW_OVERRIDE) : "";
    const res = await fetch(API_BASE + "/update" + q, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, place: $("in-place").value, ...(geo || {}) }),
    });
    if (res.ok) {
      sessionStorage.setItem("pp", password);
      setMsg("");
      $("in-place").value = "";
      geo = null;
      $("geo-status").textContent = "";
      dlg.close();
      await refresh();
    } else if (res.status === 403) {
      setMsg("Wrong password.", "err");
    } else if (res.status === 423) {
      setMsg("The tracker is asleep right now.", "err");
      await refresh();
    } else if (res.status === 429) {
      setMsg("Too many wrong tries. Wait a few minutes, then try again.", "err");
    } else {
      setMsg("Couldn't update. Try again.", "err");
    }
  } catch {
    setMsg("No connection. Check your network and try again.", "err");
  } finally {
    btn.disabled = false;
  }
});

refresh();
setInterval(refresh, POLL_MS);
setInterval(tickCountdown, 1000);
