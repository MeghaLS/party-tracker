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
(function decorate() {
  const snow = document.querySelector(".snow");
  const conf = document.querySelector(".confetti");
  const colors = ["#d62839", "#ffc857", "#1b7a4b", "#ffffff", "#ff7aa2"];
  for (let i = 0; i < 40; i++) {
    const f = document.createElement("span");
    f.className = "flake";
    f.textContent = "❄";
    f.style.left = Math.random() * 100 + "%";
    f.style.fontSize = 8 + Math.random() * 14 + "px";
    f.style.animationDuration = 8 + Math.random() * 10 + "s";
    f.style.animationDelay = -Math.random() * 18 + "s";
    snow.appendChild(f);
  }
  for (let i = 0; i < 24; i++) {
    const b = document.createElement("span");
    b.className = "bit";
    b.style.left = Math.random() * 100 + "%";
    b.style.background = colors[i % colors.length];
    b.style.animationDuration = 6 + Math.random() * 6 + "s, " + (1 + Math.random() * 2) + "s";
    b.style.animationDelay = -Math.random() * 12 + "s, 0s";
    conf.appendChild(b);
  }
})();

// ---------- rendering ----------
function show(view) {
  for (const id of ["before", "awake", "after", "error"]) {
    $("view-" + id).hidden = id !== view;
  }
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
    $("place").textContent = loc ? loc.place : "Waiting for the first stop…";
    $("meta").textContent = loc ? "Updated " + fmtTime(loc.updatedAt) : "Check back soon!";
    const url = loc && mapsUrl(loc);
    $("maps").hidden = !url;
    if (url) $("maps").href = url;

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

$("btn-geo").addEventListener("click", () => {
  const status = $("geo-status");
  if (!navigator.geolocation) { status.textContent = "Location isn't available on this device."; return; }
  status.textContent = "Asking for your location…";
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      geo = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      status.textContent = "📍 Pin added. It will be sent with your update.";
    },
    () => {
      geo = null;
      status.textContent = "No location shared. That's fine, just type the place.";
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
  );
});

$("update-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const btn = $("btn-save");
  btn.disabled = true;
  setMsg("Sending…");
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
      setMsg("Updated! 🎉", "ok");
      $("in-place").value = "";
      geo = null;
      $("geo-status").textContent = "";
      await refresh();
    } else if (res.status === 403) {
      setMsg("Wrong password.", "err");
    } else if (res.status === 423) {
      setMsg("The tracker is asleep right now.", "err");
      await refresh();
    } else if (res.status === 429) {
      setMsg("Too many wrong tries. Wait a few minutes.", "err");
    } else {
      setMsg("Something went wrong. Try again.", "err");
    }
  } catch {
    setMsg("Network error. Try again.", "err");
  } finally {
    btn.disabled = false;
  }
});

refresh();
setInterval(refresh, POLL_MS);
setInterval(tickCountdown, 1000);
