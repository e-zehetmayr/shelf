import { A, F, auth, db } from "./fb.js";

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const STATUS = { want: "Want to go", been: "Been" };
const PRICES = ["", "€", "€€", "€€€", "€€€€"];
const PAL = ["#6c8cff", "#ff8a5b", "#4cc9a7", "#f2b84b", "#c084fc", "#f472b6", "#60a5fa", "#a3a3a3"];
const MILAN = [45.4642, 9.19];
const newId = () => "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const stars = n => { n = +n || 0; if (!n) return ""; return `<span class="sr" aria-label="${n} of 5 stars"><span>★★★★★</span><span class="sf" style="width:${n / 5 * 100}%">★★★★★</span></span><span class="rn">${n}</span>`; };
const colorOf = s => { let h = 0; for (const ch of String(s || "?")) h = (h * 31 + ch.charCodeAt(0)) | 0; return PAL[Math.abs(h) % 7]; };
const cap = s => String(s || "").replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());

let col = null, places = [], status = "want", city = "all", cuisine = "all", sort = "recent", cur = null, results = [];
let map = null, layer = null, meMarker = null, me = null, picking = false, firstFit = true;

/* ---------- toast ---------- */
let tt; function flash(m) { $("pToastMsg").textContent = m; $("pToast").style.display = "flex"; clearTimeout(tt); tt = setTimeout(() => $("pToast").style.display = "none", 3500); }
function note(t) { const el = $("pNote"); el.innerHTML = t; el.hidden = !t; }

/* ---------- data ---------- */
A.onAuthStateChanged(auth, u => {
  if (!u) return;
  col = F.collection(db, "users", u.uid, "places");
  F.onSnapshot(col, s => { places = s.docs.map(d => ({ ...d.data(), id: d.id })); render(); }, e => note("Couldn't load your places (" + esc(e.code) + ")."));
});
function put(p) { const d = { ...p }; delete d.id; F.setDoc(F.doc(col, p.id), d).catch(e => flash("Couldn't save (" + (e.code || "error") + ")")); }

/* ---------- map (Leaflet + OpenStreetMap data, CARTO tiles) ---------- */
function loadLeaflet() {
  return new Promise((res, rej) => {
    if (window.L) return res();
    const s = document.createElement("script"); s.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"; s.onload = res; s.onerror = rej; document.head.appendChild(s);
  });
}
async function initMap() {
  try { await loadLeaflet(); } catch (e) { $("pMap").innerHTML = `<p class="meta" style="padding:20px">The map couldn't load. Check your connection; your list still works.</p>`; return; }
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  map = L.map("pMap", { zoomControl: false, attributionControl: true }).setView(MILAN, 12);
  L.control.zoom({ position: "bottomright" }).addTo(map);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  L.tileLayer(`https://{s}.basemaps.cartocdn.com/${dark ? "dark_all" : "light_all"}/{z}/{x}/{y}{r}.png`, {
    maxZoom: 19, subdomains: "abcd",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>'
  }).addTo(map);
  layer = L.layerGroup().addTo(map);
  map.on("click", e => {
    if (!picking || !cur) return;
    cur.lat = +e.latlng.lat.toFixed(6); cur.lng = +e.latlng.lng.toFixed(6); picking = false; note(""); layer.addTo(map);
    openEdit(cur, true);
  });
  drawPins(true);
}
addEventListener("places:show", () => { if (map) setTimeout(() => map.invalidateSize(), 50); });

function visible() {
  let l = places.filter(p => p.status === status && (city === "all" || (p.city || "") === city) && (cuisine === "all" || cuisinesOf(p).includes(cuisine)));
  const dist = p => (me && p.lat != null) ? km(me, [p.lat, p.lng]) : Infinity;
  l.sort(sort === "rating" ? (a, b) => (b.rating || 0) - (a.rating || 0) : sort === "name" ? (a, b) => a.name.localeCompare(b.name) : sort === "near" ? (a, b) => dist(a) - dist(b) : (a, b) => (b.updated || 0) - (a.updated || 0));
  return l;
}
function drawPins(fit) {
  if (!map) return;
  layer.clearLayers();
  const l = visible().filter(p => p.lat != null && p.lng != null);
  for (const p of l) {
    const m = L.circleMarker([p.lat, p.lng], { radius: 8, weight: 2, color: "#fff", fillColor: p.status === "been" ? "#18181b" : "#ff8a5b", fillOpacity: 1 });
    const div = document.createElement("div");
    div.innerHTML = `<b>${esc(p.name)}</b><br><span class="meta">${esc([cuisinesOf(p).join(", "), PRICES[p.price] || ""].filter(Boolean).join(" · "))}</span><br>`;
    const b = document.createElement("button"); b.type = "button"; b.textContent = "Open"; b.className = "popbtn"; b.onclick = () => openEdit(places.find(x => x.id === p.id)); div.appendChild(b);
    m.bindPopup(div); m.addTo(layer);
  }
  if (fit || firstFit) {
    if (l.length) { map.fitBounds(L.latLngBounds(l.map(p => [p.lat, p.lng])).pad(0.15), { maxZoom: 15 }); firstFit = false; }
  }
}

/* ---------- helpers ---------- */
function km(a, b) { const R = 6371, t = x => x * Math.PI / 180, dLat = t(b[0] - a[0]), dLng = t(b[1] - a[1]); const h = Math.sin(dLat / 2) ** 2 + Math.cos(t(a[0])) * Math.cos(t(b[0])) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); }
const fmtKm = d => d < 1 ? Math.round(d * 1000) + " m" : d.toFixed(1) + " km";
const cuisinesOf = p => String(p.cuisine || "").split(",").map(s => s.trim()).filter(Boolean);

/* ---------- list ---------- */
function render() {
  const cities = [...new Set(places.map(p => p.city).filter(Boolean))].sort();
  if (city !== "all" && !cities.includes(city)) city = "all";
  const cuis = [...new Set(places.flatMap(cuisinesOf))].sort();
  if (cuisine !== "all" && !cuis.includes(cuisine)) cuisine = "all";
  const cnt = s => places.filter(p => p.status === s && (city === "all" || p.city === city)).length;
  $("pTabs").innerHTML = Object.entries(STATUS).map(([k, v]) => `<button class="tab" type="button" data-ps="${k}" aria-selected="${status === k}">${v}<small>${cnt(k)}</small></button>`).join("");
  $("pTools").innerHTML = `<select id="pCity" aria-label="City"><option value="all">All cities</option>${cities.map(c => `<option${c === city ? " selected" : ""}>${esc(c)}</option>`).join("")}</select>
    <select id="pCui" aria-label="Cuisine"><option value="all">All cuisines</option>${cuis.map(c => `<option${c === cuisine ? " selected" : ""}>${esc(c)}</option>`).join("")}</select>
    <select id="pSort" aria-label="Sort"><option value="recent"${sort === "recent" ? " selected" : ""}>Recent</option><option value="rating"${sort === "rating" ? " selected" : ""}>Rating</option><option value="name"${sort === "name" ? " selected" : ""}>A–Z</option>${me ? `<option value="near"${sort === "near" ? " selected" : ""}>Nearest</option>` : ""}</select>`;
  $("pCity").onchange = e => { city = e.target.value; render(); drawPins(true); };
  $("pCui").onchange = e => { cuisine = e.target.value; render(); drawPins(true); };
  $("pSort").onchange = e => { sort = e.target.value; render(); };
  const l = visible();
  $("pList").innerHTML = l.length ? `<div class="grid">${l.map(p => {
    const vs = (p.visits || []).slice().sort((a, b) => (b.d || "").localeCompare(a.d || ""));
    const last = vs[0] ? new Date(vs[0].d + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
    const dist = me && p.lat != null ? fmtKm(km(me, [p.lat, p.lng])) : "";
    return `<div class="stub" role="button" tabindex="0" data-pid="${esc(p.id)}"><span class="pin" style="--c:${colorOf(cuisinesOf(p)[0] || p.name)}">${esc((cuisinesOf(p)[0] || p.name || "?").slice(0, 1).toUpperCase())}</span><span class="txt"><b>${esc(p.name)}</b><span class="meta">${esc([p.address, dist].filter(Boolean).join(" · "))}</span><span class="pills">${cuisinesOf(p).slice(0, 3).map(c => `<span class="pill n">${esc(c)}</span>`).join("")}${p.price ? `<span class="pill n">${PRICES[p.price]}</span>` : ""}</span>${p.rating ? `<div class="stars">${stars(p.rating)}</div>` : ""}${vs.length ? `<div class="prog">Been ${vs.length}× · last ${esc(last)}</div>` : ""}</span></div>`;
  }).join("")}</div>` : `<p class="empty">${places.length ? "Nothing here with these filters." : "No places yet. Search for a restaurant, café or bar above."}</p>`;
  drawPins(false);
}
document.addEventListener("click", e => {
  const t = e.target.closest("[data-ps]"); if (t) { status = t.dataset.ps; render(); drawPins(true); return; }
  const s = e.target.closest("[data-pid]"); if (s && $("placesApp").contains(s)) openEdit(places.find(p => p.id === s.dataset.pid));
});
$("pList").addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-pid]")) { e.preventDefault(); openEdit(places.find(p => p.id === e.target.dataset.pid)); } });

/* ---------- search: Photon (OpenStreetMap), cuisine from Overpass ---------- */
const KIND = { restaurant: "Restaurant", cafe: "Café", bar: "Bar", pub: "Pub", fast_food: "Fast food", ice_cream: "Gelato", bakery: "Bakery", biergarten: "Beer garden", food_court: "Food court", pastry: "Pastry" };
$("pForm").onsubmit = async e => {
  e.preventDefault();
  const q = $("pQ").value.trim(); if (!q) return;
  const R = $("pResults"); R.innerHTML = `<p class="note">Searching…</p>`;
  const c = map ? map.getCenter() : { lat: MILAN[0], lng: MILAN[1] };
  try {
    const j = await (await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=10&lat=${c.lat}&lon=${c.lng}`)).json();
    results = (j.features || []).filter(f => f.properties && f.properties.name).map(f => {
      const p = f.properties, [lng, lat] = f.geometry.coordinates;
      return { name: p.name, lat, lng, address: [p.street ? p.street + (p.housenumber ? " " + p.housenumber : "") : "", p.city || p.town || p.village || ""].filter(Boolean).join(", "), city: p.city || p.town || p.village || "", kind: KIND[p.osm_value] || "", food: !!KIND[p.osm_value], osm: p.osm_type && p.osm_id ? { t: p.osm_type, id: p.osm_id } : null };
    }).sort((a, b) => (b.food ? 1 : 0) - (a.food ? 1 : 0));
    R.innerHTML = results.map((x, i) => `<button type="button" class="res" data-ri="${i}"><span class="pin" style="--c:${colorOf(x.name)}">${esc(x.name.slice(0, 1).toUpperCase())}</span><span style="flex:1"><b>${esc(x.name)}</b><span>${esc(x.address)}</span></span>${x.kind ? `<span class="pill n">${esc(x.kind)}</span>` : ""}</button>`).join("") || `<p class="note">Nothing found. Try adding the city, e.g. “Luini Milano”.</p>`;
  } catch (er) { R.innerHTML = `<p class="note">Search failed. Check your connection.</p>`; results = []; }
  const b = document.createElement("button"); b.type = "button"; b.textContent = "Add manually"; b.onclick = () => openEdit(blank({ name: q })); R.appendChild(b);
};
$("pResults").onclick = async e => {
  const b = e.target.closest("[data-ri]"); if (!b) return;
  const x = results[+b.dataset.ri]; b.disabled = true;
  let extra = {};
  if (x.osm) {
    try {
      const t = { N: "node", W: "way", R: "relation" }[x.osm.t] || "node";
      const j = await (await fetch("https://overpass-api.de/api/interpreter?data=" + encodeURIComponent(`[out:json][timeout:10];${t}(${x.osm.id});out tags;`))).json();
      const tags = (j.elements && j.elements[0] && j.elements[0].tags) || {};
      extra = { cuisine: tags.cuisine ? tags.cuisine.split(";").map(cap).join(", ") : "", website: /^https:\/\//.test(tags.website || "") ? tags.website : "" };
    } catch (er) {}
  }
  if (!extra.cuisine && x.kind && x.kind !== "Restaurant") extra.cuisine = x.kind;
  openEdit(blank({ name: x.name, lat: x.lat, lng: x.lng, address: x.address, city: x.city, ...extra }));
};
const blank = o => ({ id: newId(), name: "", status: "want", rating: 0, price: 0, cuisine: "", address: "", city: "", lat: null, lng: null, visits: [], dishes: "", notes: "", website: "", created: Date.now(), isNew: true, ...o });

/* ---------- editor ---------- */
function openEdit(p, keep) {
  if (!p) return;
  if (!keep) cur = JSON.parse(JSON.stringify(p));
  const vs = (cur.visits || []).slice().sort((a, b) => (b.d || "").localeCompare(a.d || ""));
  const mapsQ = encodeURIComponent(cur.name + (cur.address ? ", " + cur.address : ""));
  const ll = cur.lat != null ? `${cur.lat},${cur.lng}` : "";
  $("pEdit").innerHTML = `<h2>${cur.isNew ? "Add place" : "Edit place"}</h2>
  <label>Name<input id="pe-name" value="${esc(cur.name)}" required></label>
  <div class="row2"><label>Cuisine <span style="font-weight:400">(comma separated)</span><input id="pe-cuisine" value="${esc(cur.cuisine)}" placeholder="Italian, Pizza"></label><label>Price<select id="pe-price">${PRICES.map((v, i) => `<option value="${i}"${i === (+cur.price || 0) ? " selected" : ""}>${i ? v : "–"}</option>`).join("")}</select></label></div>
  <div class="row2"><label>Status<select id="pe-status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${k === cur.status ? " selected" : ""}>${v}</option>`).join("")}</select></label><label>City<input id="pe-city" value="${esc(cur.city)}"></label></div>
  <label>Address<input id="pe-address" value="${esc(cur.address)}"></label>
  <div class="covrow"><button type="button" id="pe-pick">${ll ? "Move pin on map" : "Set location on map"}</button>${ll ? `<a class="covup" href="https://maps.apple.com/?q=${encodeURIComponent(cur.name)}&ll=${ll}" target="_blank" rel="noopener">Apple Maps</a><a class="covup" href="https://www.google.com/maps/search/?api=1&query=${mapsQ}" target="_blank" rel="noopener">Google Maps</a>` : ""}${/^https:\/\//.test(cur.website || "") ? `<a class="covup" href="${esc(cur.website)}" target="_blank" rel="noopener">Website</a>` : ""}</div>
  <div class="ratebox" id="pe-rate"><span class="meta">Rating</span><div class="rrow"><span id="pe-rv"></span><button type="button" id="pe-rclr">Clear</button></div><input type="range" id="pe-rating" min="0" max="5" step="0.25" value="${+cur.rating || 0}" aria-label="Rating in quarter stars"></div>
  <div id="pe-visits"><span class="meta">Visits</span>
    <ul class="visits">${vs.map((v, i) => `<li><b>${esc(new Date(v.d + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }))}</b>${v.note ? ` · ${esc(v.note)}` : ""}<button type="button" class="linkbtn" data-vdel="${esc(v.d)}|${i}">Remove</button></li>`).join("")}</ul>
    <div class="visitadd"><input type="date" id="pe-vd" value="${today()}" aria-label="Visit date"><input id="pe-vn" placeholder="Note (optional)" aria-label="Visit note"><button type="button" id="pe-vadd">Add visit</button></div></div>
  <label>What to order / what I had<textarea id="pe-dishes" rows="3">${esc(cur.dishes)}</textarea></label>
  <label>Notes<textarea id="pe-notes" rows="3">${esc(cur.notes)}</textarea></label>
  <div class="acts">${cur.isNew ? "" : `<button type="button" class="del" id="pe-del">Delete</button>`}<button type="button" id="pe-cancel">Cancel</button><button class="pri" type="submit">Save</button></div>`;
  const grab = () => { for (const k of ["name", "cuisine", "city", "address", "dishes", "notes"]) cur[k] = $("pe-" + k).value.trim(); cur.price = +$("pe-price").value; cur.status = $("pe-status").value; cur.rating = +$("pe-rating").value; };
  const sync = () => { const been = $("pe-status").value === "been"; $("pe-rate").hidden = !been; $("pe-visits").hidden = !been; };
  $("pe-status").onchange = sync; sync();
  const rt = $("pe-rating"), showR = () => { $("pe-rv").innerHTML = stars(+rt.value) || `<span class="meta">Not rated</span>`; };
  rt.oninput = showR; showR(); $("pe-rclr").onclick = () => { rt.value = 0; showR(); };
  $("pe-vadd").onclick = () => { grab(); const d = $("pe-vd").value || today(); cur.visits = [...(cur.visits || []), { d, note: $("pe-vn").value.trim() }]; openEdit(cur, true); };
  $("pEdit").querySelectorAll("[data-vdel]").forEach(b => b.onclick = () => { grab(); const i = +b.dataset.vdel.split("|")[1]; const sorted = (cur.visits || []).slice().sort((a, c) => (c.d || "").localeCompare(a.d || "")); const gone = sorted[i]; cur.visits = (cur.visits || []).filter(v => v !== gone); openEdit(cur, true); });
  $("pe-pick").onclick = () => {
    grab(); $("pDlg").close(); picking = true; if (map) { map.closePopup(); layer.remove(); }
    note(`Tap the map where <b>${esc(cur.name || "the place")}</b> is. <button type="button" class="linkbtn" id="pe-pickcancel">Cancel</button>`);
    $("pe-pickcancel").onclick = () => { picking = false; note(""); if (map) layer.addTo(map); openEdit(cur, true); };
    $("pMap").scrollIntoView({ behavior: "smooth", block: "center" });
    if (map && cur.lat != null) map.setView([cur.lat, cur.lng], 16);
  };
  $("pe-cancel").onclick = () => $("pDlg").close();
  if ($("pe-del")) $("pe-del").onclick = () => {
    const b = $("pe-del"); if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Tap again to delete"; return; }
    F.deleteDoc(F.doc(col, cur.id)).catch(() => {}); $("pDlg").close(); flash("Deleted " + cur.name);
  };
  if (!$("pDlg").open) $("pDlg").showModal();
}
$("pEdit").onsubmit = e => {
  e.preventDefault();
  for (const k of ["name", "cuisine", "city", "address", "dishes", "notes"]) cur[k] = $("pe-" + k).value.trim();
  if (!cur.name) { $("pe-name").focus(); return; }
  cur.price = +$("pe-price").value; cur.status = $("pe-status").value; cur.rating = cur.status === "been" ? +$("pe-rating").value : 0;
  if (cur.status === "been" && !(cur.visits || []).length && cur.isNew) cur.visits = [{ d: today(), note: "" }];
  const wasNew = cur.isNew; delete cur.isNew; cur.updated = Date.now();
  put(cur); $("pDlg").close();
  if (wasNew) { $("pResults").innerHTML = ""; $("pQ").value = ""; status = cur.status; firstFit = true; flash("Saved " + cur.name); }
};

/* ---------- near me ---------- */
$("pNear").onclick = () => {
  if (!navigator.geolocation) { flash("Location isn't available on this device."); return; }
  $("pNear").disabled = true;
  navigator.geolocation.getCurrentPosition(pos => {
    $("pNear").disabled = false;
    me = [pos.coords.latitude, pos.coords.longitude]; sort = "near";
    if (map) {
      if (meMarker) meMarker.remove();
      meMarker = L.circleMarker(me, { radius: 7, weight: 3, color: "#fff", fillColor: "#3b82f6", fillOpacity: 1 }).addTo(map).bindTooltip("You");
      map.setView(me, 14);
    }
    render();
  }, err => { $("pNear").disabled = false; flash(err.code === 1 ? "Location access was declined. You can allow it in your phone's settings." : "Couldn't get your location."); }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
};

render();
initMap();
