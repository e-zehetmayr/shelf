import { firebaseConfig, TMDB_KEY } from "./config.js";

const FB = "https://www.gstatic.com/firebasejs/10.14.1/";
const $ = id => document.getElementById(id);
const show = v => { for (const id of ["authView", "setupView", "appView"]) $(id).hidden = id !== v; if (v !== "appView") { $("recipesApp").hidden = true; $("placesApp").hidden = true; $("uniApp").hidden = true; $("homeApp").hidden = true; document.body.classList.remove("rec"); } };

if (!firebaseConfig.apiKey || firebaseConfig.apiKey === "PASTE_HERE") {
  show("setupView");
  throw new Error("config.js not filled in");
}

const { A, F, auth, db } = await import("./fb.js");
addEventListener("pageshow", e => { if (e.persisted) location.reload(); });

/* ---------- constants & helpers ---------- */
const TYPES = {
  book: { l: "Book", c: "var(--book)", len: "Pages", who: "Author" },
  article: { l: "Article", c: "var(--article)", len: "Read time (min)", who: "Outlet / author" },
  series: { l: "Series", c: "var(--series)", len: "Seasons", who: "Creator" },
  movie: { l: "Film", c: "var(--movie)", len: "Runtime (min)", who: "Director" }
};
const STATUS = { want: "Want to", progress: "In progress", done: "Done", dnf: "Didn't finish" };
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeImg = u => (typeof u === "string" && (/^https:\/\//.test(u) || /^data:image\/(jpeg|png|webp);base64,/.test(u))) ? u : "";
const stars = n => {
  n = +n || 0; if (!n) return "";
  return `<span class="sr" aria-label="${n} of 5 stars"><span>★★★★★</span><span class="sf" style="width:${n / 5 * 100}%">★★★★★</span></span> <span class="rn">${n}</span>`;
};
const newId = () => "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const isUrl = s => /^https?:\/\/\S+$/i.test(s.trim());

let uid = null, itemsCol = null, userDoc = null, unsub = null;
let items = [], meta = {}, type = "all", view = hashView();
let status = "done", filt = "", sort = "recent", statYear = new Date().getFullYear();
let lastDel = null, cur = null, results = [];

function hashView() { const h = location.hash; return (h === "" || h === "#" || h === "#home") ? "home" : h === "#stats" ? "stats" : h === "#review" ? "review" : (h === "#recipes" || /^#r-/.test(h)) ? "recipes" : h === "#places" ? "places" : h === "#uni" ? "uni" : "library"; }
let recLoaded = false, plcLoaded = false, uniLoaded = false;
function applyView() {
  if (!uid) return false;
  const rec = view === "recipes", plc = view === "places", uni = view === "uni", home = view === "home";
  $("appView").hidden = rec || plc || uni || home; $("recipesApp").hidden = !rec; $("placesApp").hidden = !plc; $("uniApp").hidden = !uni; $("homeApp").hidden = !home;
  if (home) drawHome();
  document.body.classList.toggle("rec", rec);
  document.title = rec ? "Emilia's Recipes" : plc ? "Emilia's Places" : uni ? "Emilia's Uni" : home ? "Emilia's Home" : "Emilia's Shelf";
  if (uni && !uniLoaded) { uniLoaded = true; import("./uni.js").catch(e => { uniLoaded = false; $("uMain").innerHTML = `<p class="empty">Uni couldn't start (${esc(e.message)}). Close the app and reopen it.</p>`; }); }
  if (rec && !recLoaded) { recLoaded = true; import("./recipes.js").catch(e => { recLoaded = false; flash("Recipes couldn't start (" + e.message + ")."); }); }
  if (plc) { if (!plcLoaded) { plcLoaded = true; import("./places.js").catch(e => { plcLoaded = false; alertPlaces(e); }); } else dispatchEvent(new Event("places:show")); }
  return rec || plc || uni || home;
}
function alertPlaces(e) { $("pList").innerHTML = `<p class="empty">Places couldn't start (${esc(e.message)}). Close the app and reopen it.</p>`; }
/* ---------- auth ---------- */
const authMsg = e => ({
  "auth/invalid-credential": "Wrong email or password.",
  "auth/wrong-password": "Wrong email or password.",
  "auth/user-not-found": "No account with this email. Tap Create account.",
  "auth/email-already-in-use": "This email already has an account. Sign in instead.",
  "auth/weak-password": "Use at least 6 characters.",
  "auth/invalid-email": "That email doesn't look right.",
  "auth/network-request-failed": "No connection. Try again when you're online.",
  "auth/too-many-requests": "Too many tries. Wait a few minutes."
}[e.code] || "Something went wrong (" + e.code + ").");
const creds = () => [$("email").value.trim(), $("pw").value];
$("authForm").onsubmit = async e => {
  e.preventDefault(); $("authErr").textContent = "";
  try { await A.signInWithEmailAndPassword(auth, ...creds()); } catch (er) { $("authErr").textContent = authMsg(er); }
};
$("signUp").onclick = async () => {
  $("authErr").textContent = "";
  if (!$("authForm").reportValidity()) return;
  try { await A.createUserWithEmailAndPassword(auth, ...creds()); } catch (er) { $("authErr").textContent = authMsg(er); }
};
$("forgot").onclick = async () => {
  const em = $("email").value.trim();
  if (!em) { $("authErr").textContent = "Type your email first."; return; }
  try { await A.sendPasswordResetEmail(auth, em); $("authErr").textContent = "Reset link sent to " + em + "."; }
  catch (er) { $("authErr").textContent = authMsg(er); }
};
$("bOut").onclick = () => A.signOut(auth);

A.onAuthStateChanged(auth, async u => {
  if (unsub) { unsub(); unsub = null; }
  if (!u) { uid = null; items = []; show("authView"); return; }
  uid = u.uid;
  $("who").textContent = "Signed in as " + (u.email || "");
  userDoc = F.doc(db, "users", uid);
  itemsCol = F.collection(db, "users", uid, "items");
  show("appView"); drawTypes(); render();
  F.onSnapshot(userDoc, s => { meta = s.data() || {}; reminder(); });
  unsub = F.onSnapshot(itemsCol, { includeMetadataChanges: true }, s => {
    items = s.docs.map(d => ({ ...d.data(), id: d.id }));
    pendingW = s.metadata.hasPendingWrites; syncBadge();
    render(); reminder();
  }, e => banner("Couldn't load your shelf (" + e.code + ")."));
  firstImport();
  homeSubs();
});

/* ---------- storage ---------- */
function put(it) {
  // Firestore updates the screen at once and syncs in the background, also offline.
  F.setDoc(F.doc(itemsCol, it.id), it).catch(e => flash("Couldn't save (" + e.code + ")."));
}
function del(it) {
  F.deleteDoc(F.doc(itemsCol, it.id)).catch(e => flash("Couldn't delete (" + e.code + ")."));
  lastDel = it; flash("Removed “" + it.title + "”", true);
}
async function writeMany(list) {
  for (let i = 0; i < list.length; i += 400) {
    const b = F.writeBatch(db);
    for (const it of list.slice(i, i + 400)) b.set(F.doc(itemsCol, String(it.id)), it);
    await b.commit();
  }
}
async function firstImport() {
  let m;
  try { m = (await F.getDoc(userDoc)).data() || {}; } catch (e) { return; }
  if (m.imported) return;
  let list = [];
  try { list = await (await fetch("books.json")).json(); } catch (e) { return; }
  const have = new Set(items.map(x => (x.title || "").toLowerCase()));
  const todo = list.filter(b => !have.has(b.title.toLowerCase())).map((b, i) => ({ ...b, added: Date.now() - i }));
  banner("Adding your " + todo.length + " books…");
  try {
    await writeMany(todo);
    await F.setDoc(userDoc, { imported: true }, { merge: true });
    banner(""); flash(todo.length + " books added from your StoryGraph list");
  } catch (e) { banner("Import didn't finish (" + e.code + "). Reopen the app to try again."); }
}

/* ---------- backup ---------- */
function reminder() {
  if (backupBusy) return;
  if (!items.length) return;
  const last = meta.lastExport || 0;
  if (Date.now() - last > 30 * 864e5) {
    banner(last ? "Your last backup is over a month old." : "You haven't saved a backup yet.", "Back up now", exportData);
  } else if ($("banner").dataset.kind === "backup") banner("");
}
let backupBusy = false;
const BACKUP_COLS = ["recipes", "places", "plans", "courses", "todos", "studyplan"];
async function exportData() {
  backupBusy = true;
  banner("Preparing your backup…"); $("banner").scrollIntoView({ behavior: "smooth", block: "center" });
  const extra = {};
  for (const c of BACKUP_COLS) {
    try { extra[c] = (await F.getDocs(F.collection(db, "users", uid, c))).docs.map(d => ({ ...d.data(), id: d.id })); } catch (e) { extra[c] = []; }
  }
  const data = JSON.stringify({ app: "emilias-shelf", version: 2, exported: new Date().toISOString(), items, ...extra, goals: meta.goals || {} });
  const name = "shelf-backup-" + new Date().toISOString().slice(0, 10) + ".json";
  const file = new File([data], name, { type: "application/json" });
  const mb = (file.size / 1048576).toFixed(1);
  // iPhone only opens the share sheet straight after a tap, so the file is saved with a second tap
  banner(`Backup ready (${mb} MB): ${items.length} shelf entries, ${extra.recipes.length} recipes, ${extra.places.length} places, ${extra.courses.length} courses.`, "Save backup", () => saveFile(file));
}
async function saveFile(file) {
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: file.name });
    else {
      const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
    F.setDoc(userDoc, { lastExport: Date.now() }, { merge: true }).catch(() => {});
    backupBusy = false; banner(""); flash("Backup saved. Pick “Save to Files”, then iCloud Drive.");
  } catch (e) {
    if (e.name === "AbortError") return;
    // fall back to a plain download if sharing is refused
    try {
      const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      F.setDoc(userDoc, { lastExport: Date.now() }, { merge: true }).catch(() => {});
      backupBusy = false; banner(""); flash("Backup downloaded. Check your Downloads folder in Files.");
    } catch (e2) { flash("Backup failed (" + (e.name || "error") + "). Send me this message."); }
  }
}
$("bExport").onclick = exportData;
$("bImport").onclick = () => $("fileIn").click();
const writeOne = (ref, d) => Promise.race([F.setDoc(ref, d), new Promise(r => setTimeout(r, 1500))]);
$("fileIn").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  let j;
  try { j = JSON.parse(await f.text()); } catch (er) { flash("That file couldn't be read."); return; }
  const list = (Array.isArray(j) ? j : j.items || []).filter(x => x && x.id && x.title);
  const total = list.length + BACKUP_COLS.reduce((s, c) => s + (Array.isArray(j[c]) ? j[c].length : 0), 0);
  if (!total) { flash("No entries found in that file."); return; }
  let n = 0;
  try {
    for (const x of list) { banner(`Restoring ${++n} of ${total}…`); const d = { ...x, id: String(x.id) }; await writeOne(F.doc(itemsCol, d.id), d); }
    for (const c of BACKUP_COLS) {
      const ref = F.collection(db, "users", uid, c);
      for (const x of (Array.isArray(j[c]) ? j[c] : [])) { if (!x || !x.id) continue; banner(`Restoring ${++n} of ${total}…`); const d = { ...x }; delete d.id; await writeOne(F.doc(ref, String(x.id)), d); }
    }
    if (j.goals && typeof j.goals === "object") F.setDoc(userDoc, { goals: j.goals }, { merge: true }).catch(() => {});
    banner(""); flash(`${total} entries restored. They finish syncing in the background.`);
  } catch (er) { banner(""); flash("Restore stopped (" + (er.code || er.message || "error") + ")."); }
};

/* ---------- covers for imported books ---------- */
/* find cover images: Google Books, then Open Library; TMDB posters for films and series */
async function findCovers(it, max = 1) {
  const out = [];
  const title = String(it.title || "").split(/[:(]/)[0].trim(), author = String(it.creator || "").split(",")[0].trim();
  const add = u => { u = safeImg(u); if (u && !out.includes(u)) out.push(u); };
  if (it.type === "movie" || it.type === "series") {
    if (TMDB_KEY && TMDB_KEY !== "PASTE_HERE") {
      try {
        const r = await (await fetch(`https://api.themoviedb.org/3/search/${it.type === "movie" ? "movie" : "tv"}?api_key=${TMDB_KEY}&query=${encodeURIComponent(title)}${it.year ? `&${it.type === "movie" ? "year" : "first_air_date_year"}=${encodeURIComponent(it.year)}` : ""}`)).json();
        (r.results || []).forEach(x => { if (x.poster_path) add("https://image.tmdb.org/t/p/w342" + x.poster_path); });
      } catch (e) {}
    }
    return out.slice(0, max);
  }
  try {
    const q = `intitle:"${title}"` + (author ? ` inauthor:"${author}"` : "");
    const r = await fetch("https://www.googleapis.com/books/v1/volumes?printType=books&maxResults=" + (max > 1 ? 12 : 4) + "&q=" + encodeURIComponent(q));
    if (r.ok) { const j = await r.json(); (j.items || []).forEach(x => add(gCover(x.volumeInfo))); }
  } catch (e) {}
  if (out.length < max) {
    try {
      const j = await (await fetch(`https://openlibrary.org/search.json?limit=12&fields=cover_i&title=${encodeURIComponent(title)}${author ? "&author=" + encodeURIComponent(author) : ""}`)).json();
      (j.docs || []).forEach(d => { if (d.cover_i) add(`https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg`); });
    } catch (e) {}
  }
  return out.slice(0, max);
}
/* page counts for books: Google Books first, then Open Library */
async function findPages(it) {
  const title = String(it.title || "").split(/[:(]/)[0].trim(), author = String(it.creator || "").split(",")[0].trim();
  try {
    const q = `intitle:"${title}"` + (author ? ` inauthor:"${author}"` : "");
    const r = await fetch("https://www.googleapis.com/books/v1/volumes?printType=books&maxResults=5&q=" + encodeURIComponent(q));
    if (r.ok) { const j = await r.json(); const v = (j.items || []).map(x => x.volumeInfo && x.volumeInfo.pageCount).find(n => n > 20); if (v) return v; }
  } catch (e) {}
  try {
    const j = await (await fetch(`https://openlibrary.org/search.json?limit=5&fields=number_of_pages_median&title=${encodeURIComponent(title)}${author ? "&author=" + encodeURIComponent(author) : ""}`)).json();
    const v = (j.docs || []).map(d => d.number_of_pages_median).find(n => n > 20); if (v) return v;
  } catch (e) {}
  return 0;
}
$("bPages").onclick = async () => {
  const todo = items.filter(x => x.type === "book" && !parseInt(x.length));
  if (!todo.length) { flash("Every book already has a page count."); return; }
  let found = 0, n = 0;
  for (const it of todo) {
    banner(`Looking up page counts… ${++n} of ${todo.length} (${found} found)`);
    const p = await findPages(it);
    if (p) { found++; put({ ...it, length: String(p) }); }
    await new Promise(r => setTimeout(r, 300));
  }
  banner(""); flash(`${found} of ${todo.length} page counts added. Open a book to correct one.`);
};
$("bCovers").onclick = async () => {
  const todo = items.filter(x => (x.type === "book" || x.type === "movie" || x.type === "series") && !x.cover);
  if (!todo.length) { flash("Everything already has a cover."); return; }
  let found = 0, n = 0;
  for (const it of todo) {
    banner(`Looking for covers… ${++n} of ${todo.length} (${found} found)`);
    const [cover] = await findCovers(it, 1);
    if (cover) { found++; put({ ...it, cover, coverTried: Date.now() }); }
    await new Promise(r => setTimeout(r, 300));
  }
  banner(""); flash(`${found} of ${todo.length} covers found. Change any wrong one by opening the entry.`);
};

/* ---------- search ---------- */
const gCover = v => v && v.imageLinks ? safeImg((v.imageLinks.thumbnail || v.imageLinks.smallThumbnail || "").replace(/^http:/, "https:").replace("&edge=curl", "")) : "";
async function searchBooks(q) {
  try {
    const r = await (await fetch("https://www.googleapis.com/books/v1/volumes?printType=books&maxResults=8&q=" + encodeURIComponent(q))).json();
    if (r.items && r.items.length) return r.items.map(({ volumeInfo: v }) => ({
      title: v.title + (v.subtitle ? ": " + v.subtitle : ""), creator: (v.authors || []).join(", "),
      year: (v.publishedDate || "").slice(0, 4), genre: (v.categories || [])[0] || "",
      length: v.pageCount || "", description: v.description || "", cover: gCover(v)
    }));
  } catch (e) {}
  const r = await (await fetch("https://openlibrary.org/search.json?limit=8&fields=title,author_name,first_publish_year,number_of_pages_median,subject,cover_i&q=" + encodeURIComponent(q))).json();
  return (r.docs || []).map(d => ({
    title: d.title, creator: (d.author_name || []).slice(0, 2).join(", "), year: d.first_publish_year || "",
    genre: (d.subject || [])[0] || "", length: d.number_of_pages_median || "", description: "",
    cover: d.cover_i ? "https://covers.openlibrary.org/b/id/" + d.cover_i + "-M.jpg" : ""
  }));
}
async function searchTmdb(q, kind) {
  if (!TMDB_KEY || TMDB_KEY === "PASTE_HERE") throw new Error("nokey");
  const r = await (await fetch(`https://api.themoviedb.org/3/search/${kind}?api_key=${TMDB_KEY}&query=${encodeURIComponent(q)}`)).json();
  return (r.results || []).slice(0, 8).map(x => ({
    tmdb: x.id, title: x.title || x.name, year: (x.release_date || x.first_air_date || "").slice(0, 4),
    description: x.overview || "", cover: x.poster_path ? "https://image.tmdb.org/t/p/w342" + x.poster_path : "", creator: "", genre: "", length: ""
  }));
}
async function tmdbDetails(x, kind) {
  try {
    const d = await (await fetch(`https://api.themoviedb.org/3/${kind}/${x.tmdb}?api_key=${TMDB_KEY}&append_to_response=credits`)).json();
    const genre = (d.genres || []).map(g => g.name).slice(0, 2).join(", ");
    if (kind === "movie") {
      const dir = (d.credits && d.credits.crew || []).filter(c => c.job === "Director").map(c => c.name).join(", ");
      return { ...x, creator: dir, genre, length: d.runtime || "" };
    }
    return { ...x, creator: (d.created_by || []).map(c => c.name).join(", "), genre, length: d.number_of_seasons || "", episodes: d.number_of_episodes || "" };
  } catch (e) { return x; }
}
async function lookupArticle(url) {
  const slug = () => {
    try {
      const u = new URL(url), part = u.pathname.split("/").filter(Boolean).pop() || "";
      const t = decodeURIComponent(part).replace(/\.(html?|php)$/, "").replace(/[-_]+/g, " ").replace(/\b\d{5,}\b/g, "").trim();
      return { title: t ? t[0].toUpperCase() + t.slice(1) : u.hostname, creator: u.hostname.replace(/^www\./, "") };
    } catch (e) { return { title: "", creator: "" }; }
  };
  try {
    const r = await (await fetch("https://api.microlink.io/?url=" + encodeURIComponent(url))).json();
    if (r.status === "success" && r.data && r.data.title) {
      const d = r.data;
      return [{ title: d.title, creator: [d.publisher, d.author].filter(Boolean).join(", "), year: (d.date || "").slice(0, 4), description: d.description || "", cover: safeImg(d.image && d.image.url), url, genre: "", length: "" }];
    }
  } catch (e) {}
  return [{ ...slug(), url, year: "", description: "", cover: "", genre: "", length: "" }];
}

$("addForm").onsubmit = async e => {
  e.preventDefault();
  const q = $("q").value.trim(); if (!q) return;
  const R = $("results");
  R.innerHTML = `<p class="note">Searching…</p>`;
  const tag = (arr, rt) => arr.map(x => ({ ...x, rtype: rt }));
  try {
    if (isUrl(q)) results = tag(await lookupArticle(q.trim()), "article");
    else if (type === "book") results = tag(await searchBooks(q), "book");
    else if (type === "movie") results = tag(await searchTmdb(q, "movie"), "movie");
    else if (type === "series") results = tag(await searchTmdb(q, "tv"), "series");
    else if (type === "article") results = [{ title: q, creator: "", year: "", description: "", cover: "", genre: "", length: "", rtype: "article" }];
    else {
      const [bk, mv, tv] = await Promise.all([searchBooks(q).catch(() => []), searchTmdb(q, "movie").catch(() => []), searchTmdb(q, "tv").catch(() => [])]);
      results = [...tag(bk.slice(0, 4), "book"), ...tag(mv.slice(0, 3), "movie"), ...tag(tv.slice(0, 3), "series")];
    }
    R.innerHTML = results.map((x, i) => { const t = TYPES[x.rtype] || TYPES.book; return `<button type="button" class="res" data-i="${i}">${safeImg(x.cover) ? `<img src="${esc(x.cover)}" alt="" loading="lazy">` : `<span class="sw" style="background:${t.c}"></span>`}<span style="flex:1"><b>${esc(x.title)}</b><span>${esc([x.creator, x.year].filter(Boolean).join(" · "))}</span></span><span class="pill" style="--c:${t.c}">${t.l}</span></button>`; }).join("") || `<p class="note">Nothing found.</p>`;
  } catch (er) {
    R.innerHTML = `<p class="note">${er.message === "nokey" ? "Add your TMDB key to config.js to search films and series." : "Search failed. Check your connection."}</p>`;
    results = [];
  }
  const b = document.createElement("button"); b.type = "button"; b.textContent = "Add manually";
  b.onclick = () => openNew(isUrl(q) ? { title: "", url: q.trim(), rtype: "article" } : { title: q }); R.appendChild(b);
};
$("results").onclick = async e => {
  const b = e.target.closest("[data-i]"); if (!b) return;
  let x = results[+b.dataset.i];
  if (x.tmdb) { b.disabled = true; x = { ...(await tmdbDetails(x, x.rtype === "movie" ? "movie" : "tv")), rtype: x.rtype }; }
  openNew(x);
};

/* ---------- type chips ---------- */
function drawTypes() {
  $("types").innerHTML = `<button type="button" class="chip" data-t="all" aria-pressed="${type === "all"}">All</button>` + Object.entries(TYPES).map(([k, v]) => `<button type="button" class="chip" data-t="${k}" aria-pressed="${k === type}"><i style="background:${v.c}"></i>${v.l}</button>`).join("");
  $("q").placeholder = type === "all" ? "Search books, films and series, or paste a link" : type === "article" ? "Paste the article link" : "Search a " + TYPES[type].l.toLowerCase() + " title";
}
$("types").onclick = e => {
  const b = e.target.closest("[data-t]"); if (!b) return; type = b.dataset.t; drawTypes();
  if (view !== "library") { view = "library"; history.replaceState(null, "", "#shelf"); }
  render();
};

/* ---------- editor ---------- */
function openNew(x) {
  cur = {
    id: newId(), type: x.rtype || (type === "all" ? "book" : type), title: String(x.title || ""), creator: String(x.creator || ""), year: x.year ? String(x.year) : "",
    genre: String(x.genre || ""), length: x.length ? String(x.length) : "", description: String(x.description || "").slice(0, 600),
    url: String(x.url || ""), cover: safeImg(x.cover), episodes: x.episodes ? String(x.episodes) : "",
    status: "done", rating: 0, notes: "", finished: new Date().toISOString().slice(0, 10), progress: "", added: Date.now(), isNew: true
  };
  drawEdit();
}
function openOld(id) { const it = items.find(x => x.id === id); if (!it) return; cur = { ...it }; drawEdit(); }
function drawEdit() {
  const t = TYPES[cur.type] || TYPES.book, f = $("edit");
  f.innerHTML = `<div style="display:flex;gap:14px;align-items:flex-start"><span id="e-cvbox">${coverPreview()}</span><div style="display:grid;gap:8px;align-content:start"><h2 style="margin:0">${cur.isNew ? "Add" : "Edit"} ${t.l.toLowerCase()}</h2>${cur.type !== "article" ? `<div class="covrow"><button type="button" id="e-cov">Change cover</button><label class="covup">Upload<input type="file" accept="image/*" id="e-covup" hidden></label>${cur.cover ? `<button type="button" id="e-covrm">Remove</button>` : ""}</div>` : ""}</div></div>
  <div id="covpick" class="covpick" hidden></div>
  <label>Title<input id="e-title" value="${esc(cur.title)}" required></label>
  <div class="row2"><label>${t.who}<input id="e-creator" value="${esc(cur.creator)}"></label><label>Year<input id="e-year" inputmode="numeric" value="${esc(cur.year)}"></label></div>
  <div class="row2"><label>Genre / topic<input id="e-genre" value="${esc(cur.genre)}"></label><label>${t.len}<input id="e-length" inputmode="numeric" value="${esc(cur.length)}"></label></div>
  ${/^https:\/\//.test(cur.url) ? `<a href="${esc(cur.url)}" target="_blank" rel="noopener">Open article</a>` : ""}
  <div class="row2"><label>Status<select id="e-status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${k === cur.status ? " selected" : ""}>${v}</option>`).join("")}</select></label>
  <label id="l-fin">Date finished<input type="date" id="e-finished" value="${esc(cur.finished)}"></label></div>
  <div id="l-prog">${cur.type === "series" ? `<div class="row2"><label>Season<input id="e-season" type="number" min="0" inputmode="numeric" value="${esc(epOf(cur).s || "")}"></label><label>Episode<input id="e-episode" type="number" min="0" inputmode="numeric" value="${esc(epOf(cur).e || "")}"></label></div>` : cur.type === "book" ? `<label>Current page<input id="e-page" type="number" min="0" inputmode="numeric" value="${esc(cur.page || "")}"></label>` : ""}
  <label>${cur.type === "series" || cur.type === "book" ? "Progress note (e.g. Paused)" : "Progress"}<input id="e-progress" value="${esc(/^S\d+\s*E\d+$/i.test(cur.progress || "") ? "" : cur.progress)}"></label></div>
  <div class="ratebox"><span class="meta">Rating</span><div class="rrow"><span id="rv"></span><button type="button" id="rclr">Clear</button></div><input type="range" id="e-rating" min="0" max="5" step="0.25" value="${+cur.rating || 0}" aria-label="Rating in quarter stars"></div>
  <label>Notes / takeaways<textarea id="e-notes">${esc(cur.notes)}</textarea></label>
  ${cur.description ? `<p class="meta" style="margin:0">${esc(cur.description)}</p>` : ""}
  <div class="acts">${cur.isNew ? "" : `<button type="button" class="del" id="e-del">Delete</button>`}<button type="button" id="e-cancel">Cancel</button><button class="pri" id="e-save" type="submit">Save</button></div>`;
  bindCover();
  const sync = () => { const s = $("e-status").value; $("l-fin").style.display = s === "done" ? "" : "none"; $("l-prog").style.display = s === "progress" ? "" : "none"; };
  $("e-status").onchange = sync; sync();
  const rt = $("e-rating"), showR = () => { cur.rating = +rt.value; $("rv").innerHTML = stars(cur.rating) || `<span class="meta">Not rated</span>`; };
  rt.oninput = showR; showR(); $("rclr").onclick = () => { rt.value = 0; showR(); };
  $("e-cancel").onclick = () => $("dlg").close();
  if ($("e-del")) $("e-del").onclick = () => { $("dlg").close(); del(items.find(x => x.id === cur.id) || cur); };
  $("dlg").showModal();
}
$("edit").onsubmit = e => {
  e.preventDefault();
  for (const k of ["title", "creator", "year", "genre", "length", "status", "finished", "progress", "notes"]) cur[k] = $("e-" + k).value.trim();
  if ($("e-season")) { cur.season = +$("e-season").value || 0; cur.episode = +$("e-episode").value || 0; }
  if ($("e-page")) { const p = +$("e-page").value || 0; if (p !== (+cur.page || 0)) cur.pageLog = [...(cur.pageLog || []), { d: Date.now(), p }].slice(-300); cur.page = p; }
  if (!cur.title) { $("e-title").focus(); return; }
  if (cur.status !== "done") cur.finished = "";
  const wasNew = cur.isNew; delete cur.isNew; cur.updated = Date.now();
  const dup = wasNew && items.some(x => x.type === cur.type && (x.title || "").toLowerCase() === cur.title.toLowerCase());
  put({ ...cur }); $("dlg").close();
  if (dup) flash("Added. “" + cur.title + "” was already on your shelf, so it's there twice now.");
  if (wasNew) { $("results").innerHTML = ""; $("q").value = ""; status = cur.status; view = "library"; if (location.hash) history.replaceState(null, "", "#shelf"); render(); }
};

/* ---------- toast & banner ---------- */
let tt;
function flash(m, undo) { $("toastMsg").textContent = m; $("undo").style.display = undo ? "" : "none"; $("toast").style.display = "flex"; clearTimeout(tt); tt = setTimeout(() => $("toast").style.display = "none", 5000); }
$("undo").onclick = () => { if (lastDel) { put(lastDel); lastDel = null; } $("toast").style.display = "none"; };
function banner(t, btn, fn) {
  const b = $("banner"); b.textContent = t; b.style.display = t ? "block" : "none"; b.dataset.kind = btn ? "backup" : "";
  if (btn) { const x = document.createElement("button"); x.type = "button"; x.textContent = btn; x.onclick = fn; b.appendChild(x); }
}

/* ---------- render ---------- */
function render() {
  if (applyView()) return;
  const cnt = s => items.filter(x => x.status === s && (type === "all" || x.type === type)).length;
  $("bStats").setAttribute("aria-pressed", String(view !== "library"));
  $("tabs").innerHTML = `<div class="tabrow">` + Object.entries(STATUS).map(([k, v]) => `<button class="tab" data-s="${k}" role="tab" aria-selected="${view === "library" && status === k}">${v}<small>${cnt(k)}</small></button>`).join("") + `</div>` +

    (view === "library" ? `<div class="tools"><input id="flt" placeholder="Filter" value="${esc(filt)}" aria-label="Filter"><select id="so" aria-label="Sort"><option value="recent"${sort === "recent" ? " selected" : ""}>Recent</option><option value="rating"${sort === "rating" ? " selected" : ""}>Rating</option><option value="title"${sort === "title" ? " selected" : ""}>A–Z</option></select></div>` : "");
  if (view === "library") {
    $("flt").oninput = e => { filt = e.target.value; drawList(); };
    $("so").onchange = e => { sort = e.target.value; drawList(); };
    drawList();
  } else if (view === "review") drawReview(); else drawStats();
}
function drawList() {
  const f = filt.toLowerCase();
  const l = items.filter(x => x.status === status && (type === "all" || x.type === type) && (!f || [x.title, x.creator, x.genre, x.notes].join(" ").toLowerCase().includes(f)));
  l.sort(sort === "rating" ? (a, b) => (b.rating || 0) - (a.rating || 0) : sort === "title" ? (a, b) => a.title.localeCompare(b.title)
    : (a, b) => (b.finished || "").localeCompare(a.finished || "") || (b.updated || b.added || 0) - (a.updated || a.added || 0));
  const gy = new Date().getFullYear();
  $("main").innerHTML = (meta.goals && meta.goals[gy] ? goalHtml(gy, false) : "") + (l.length ? `<div class="grid">${l.map(x => {
    const t = TYPES[x.type] || TYPES.book, cv = safeImg(x.cover);
    const fin = x.status === "done" && x.finished ? new Date(x.finished + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
    const moods = moodsOf(x).slice(0, 2);
    return `<div class="stub" role="button" tabindex="0" data-id="${esc(x.id)}">${cv ? `<img class="cover" src="${esc(cv)}" alt="" loading="lazy">` : genCover(x, t)}<span class="txt"><b>${esc(x.title)}</b><span class="meta">${esc([x.creator, x.year].filter(Boolean).join(" · "))}</span><span class="pills"><span class="pill" style="--c:${t.c}">${t.l}</span>${x.genre ? `<span class="pill n">${esc(x.genre)}</span>` : ""}${moods.map(m => `<span class="pill n">${esc(m)}</span>`).join("")}</span>${x.rating ? `<div class="stars">${stars(x.rating)}</div>` : ""}${x.status === "progress" ? progressHtml(x) : ""}${fin ? `<div class="prog">Finished ${esc(fin)}</div>` : ""}</span></div>`;
  }).join("")}</div>`
    : `<p class="empty">${items.length ? "Nothing here with these filters." : "Your shelf is empty. Pick a type above and search for the last thing you finished."}</p>`);
}
$("main").onclick = e => {
  const a = e.target.closest("[data-act]");
  if (a) { e.stopPropagation(); cardAct(a.dataset.act, a.closest("[data-id]").dataset.id); return; }
  if (e.target.closest("#goalEdit,#goalSave,#goalIn,[data-go]")) return;
  const b = e.target.closest("[data-id]"); if (b) openOld(b.dataset.id);
};
$("main").addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.matches(".stub")) { e.preventDefault(); openOld(e.target.dataset.id); } });
$("tabs").onclick = e => {
  const b = e.target.closest("[data-s]"); if (!b) return;
  if (b.dataset.s === "stats") { view = "stats"; location.hash = "stats"; }
  else { view = "library"; status = b.dataset.s; if (location.hash) history.replaceState(null, "", "#shelf"); }
  render();
};
addEventListener("hashchange", () => { view = hashView(); render(); });

function moodsOf(x) { const m = String(x.description || "").match(/Moods:\s*(.*?)(?:,\s*pace:|$)/i); return m ? m[1].split(",").map(v => v.trim()).filter(Boolean) : []; }
function genCover(x, t) { const words = String(x.title || "").split(/\s+/).slice(0, 6).join(" "); let h = 0; for (const ch of String(x.title || "")) h = (h * 31 + ch.charCodeAt(0)) | 0; const c = PAL[Math.abs(h) % 7]; return `<span class="gen" style="--c:${c}" aria-hidden="true">${esc(words)}</span>`; }
const PAL = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)", "var(--c6)", "var(--c7)", "var(--c8)"];
function donut(entries, colors) {
  const tot = entries.reduce((s, e) => s + e[1], 0) || 1; let acc = 0; const R = 50, C = 2 * Math.PI * R;
  const arcs = entries.map((e, i) => { const len = e[1] / tot * C; const seg = `<circle r="${R}" cx="60" cy="60" fill="none" stroke="${colors[i % colors.length]}" stroke-width="20" stroke-dasharray="${Math.max(0, len - 1.5)} ${C}" stroke-dashoffset="${-acc}" transform="rotate(-90 60 60)"/>`; acc += len; return seg; }).join("");
  return `<div class="donutwrap"><svg class="donut" viewBox="0 0 120 120" role="img" aria-label="Donut chart">${arcs}</svg><div class="leg">${entries.map((e, i) => `<span><i style="background:${colors[i % colors.length]}"></i>${esc(e[0])}<em>${Math.round(e[1] / tot * 100)}%</em></span>`).join("")}</div></div>`;
}
function topN(arr, n) { const m = {}; arr.forEach(v => { if (v) m[v] = (m[v] || 0) + 1; }); const e = Object.entries(m).sort((a, b) => b[1] - a[1]); if (e.length <= n) return e; const rest = e.slice(n - 1).reduce((s, x) => s + x[1], 0); return [...e.slice(0, n - 1), ["other", rest]]; }
function drawStats() {
  const done = items.filter(x => x.status === "done" && x.finished);
  const years = [...new Set(done.map(x => +x.finished.slice(0, 4)))].sort((a, b) => b - a);
  if (!years.includes(statYear)) years.unshift(statYear);
  const y = done.filter(x => +x.finished.slice(0, 4) === statYear);
  const by = k => y.filter(x => x.type === k).length;
  const rated = y.filter(x => +x.rating);
  const avg = rated.length ? (rated.reduce((s, x) => s + +x.rating, 0) / rated.length).toFixed(2) : "–";
  const pages = y.filter(x => x.type === "book").reduce((s, x) => s + (parseInt(x.length) || 0), 0);
  const MN = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
  const months = MN.map((m, i) => y.filter(x => +x.finished.slice(5, 7) === i + 1));
  const max = Math.max(1, ...months.map(l => l.length));
  const plural = { book: "Books", article: "Articles", series: "Series", movie: "Films" };
  const nb = by("book");
  const types = Object.entries(TYPES).map(([k, v]) => [plural[k], by(k), v.c]).filter(e => e[1]);
  const genres = topN(y.map(x => (x.genre || "").trim().toLowerCase()), 6);
  const moods = topN(y.flatMap(x => moodsOf(x)), 7);
  const ratingsE = [["5", 0], ["4–4.75", 0], ["3–3.75", 0], ["below 3", 0]]; rated.forEach(x => { const r = +x.rating; ratingsE[r >= 5 ? 0 : r >= 4 ? 1 : r >= 3 ? 2 : 3][1]++; });
  $("main").innerHTML = `<div class="statshead"><span class="meta">Your stats</span><select id="yr" aria-label="Year">${years.map(v => `<option${v === statYear ? " selected" : ""}>${v}</option>`).join("")}</select></div>
  <p class="headline">You finished ${nb} book${nb === 1 ? "" : "s"}${pages ? ` and ${pages.toLocaleString("en-GB")} pages` : ""} <em>in ${statYear}</em></p>
  <div class="kpis">${Object.entries(TYPES).filter(([k]) => k === "book" || by(k)).map(([k, v]) => `<div class="kpi" style="--c:${v.c}"><big>${by(k)}</big>${plural[k]}</div>`).join("")}${pages ? `<div class="kpi" style="--c:var(--c3)"><big>${pages.toLocaleString("en-GB")}</big>Pages</div>` : ""}<div class="kpi" style="--c:var(--star)"><big>${avg}</big>Average rating</div></div>
  <div class="charts">
    <div class="chart"><h3>Finished per month</h3><div class="cols12">${months.map(l => `<div style="height:${Math.max(2, l.length / max * 100)}%;background:${l.length ? "none" : ""}" title="${l.length}">${Object.entries(TYPES).map(([k, v]) => { const n = l.filter(x => x.type === k).length; return n ? `<span style="height:${n / l.length * 100}%;background:${v.c}"></span>` : ""; }).join("")}</div>`).join("")}</div><div class="mlab">${MN.map(m => `<span>${m}</span>`).join("")}</div><div class="legend">${Object.values(TYPES).map(v => `<span><i style="background:${v.c}"></i>${v.l}</span>`).join("")}</div></div>
    ${types.length > 1 ? `<div class="chart"><h3>What you finished</h3>${donut(types.map(e => [e[0], e[1]]), types.map(e => e[2]))}</div>` : ""}
    ${moods.length ? `<div class="chart"><h3>Moods</h3>${donut(moods, PAL)}</div>` : ""}
    ${genres.length ? `<div class="chart"><h3>Genres</h3>${donut(genres, PAL)}</div>` : ""}
    ${rated.length ? `<div class="chart"><h3>Your ratings</h3>${donut(ratingsE.filter(e => e[1]), ["var(--c2)", "var(--c4)", "var(--c3)", "var(--c8)"])}</div>` : ""}
  </div>`;
  $("yr").onchange = e => { statYear = +e.target.value; drawStats(); };
  $("main").insertAdjacentHTML("afterbegin", goalHtml(statYear, true));
  $("main").insertAdjacentHTML("beforeend", `<p style="margin:24px 0 0"><button type="button" class="pri" data-go="review">See ${statYear} in review</button></p>`);
  bindGoal();
}


/* ---------- progress: episodes & pages ---------- */
function epOf(x) {
  if (x.season || x.episode) return { s: +x.season || 0, e: +x.episode || 0 };
  const m = String(x.progress || "").match(/S\s*(\d+)\s*E\s*(\d+)/i);
  return m ? { s: +m[1], e: +m[2] } : { s: 0, e: 0 };
}
function progressHtml(x) {
  const note = x.progress && !/^S\s*\d+\s*E\s*\d+$/i.test(x.progress) && !/^\d+$/.test(x.progress) ? `<div class="prog">${esc(/^paused$/i.test(x.progress) ? "Paused" : x.progress)}</div>` : "";
  if (x.type === "series") {
    const { s, e } = epOf(x);
    return `${note}<div class="prog">${s || e ? `Season ${s || 1} · episode ${e}` : "Not started"}</div><div class="qa"><button type="button" data-act="ep">+1 episode</button><button type="button" data-act="season">New season</button></div>`;
  }
  if (x.type === "book") {
    const p = +x.page || (/^\d+$/.test(x.progress || "") ? +x.progress : 0), tot = parseInt(x.length) || 0;
    const pct = tot && p ? Math.min(100, Math.round(p / tot * 100)) : 0;
    return `${note}${p ? `<div class="prog">Page ${p}${tot ? ` of ${tot} · ${pct}%` : ""}</div>` : ""}${tot && p ? `<div class="pbar"><span style="width:${pct}%"></span></div>` : ""}<div class="qa"><button type="button" data-act="page">Update page</button></div>`;
  }
  return note;
}
function cardAct(act, id) {
  const it = items.find(x => x.id === id); if (!it) return;
  if (act === "ep") { const { s, e } = epOf(it); const n = { ...it, season: s || 1, episode: e + 1, progress: "", updated: Date.now() }; put(n); flash(`Season ${n.season} · episode ${n.episode}`); }
  else if (act === "season") { const { s } = epOf(it); const n = { ...it, season: (s || 1) + 1, episode: 0, progress: "", updated: Date.now() }; put(n); flash(`Season ${n.season} up next`); }
  else if (act === "page") openPage(it);
}
let pgItem = null;
function openPage(it) {
  pgItem = it; const tot = parseInt(it.length) || "";
  $("pgForm").innerHTML = `<h2 style="margin:0">${esc(it.title)}</h2>
  <div class="row2"><label>Page you're on<input id="pg-p" type="number" min="0" inputmode="numeric" value="${esc(it.page || "")}"></label><label>Total pages<input id="pg-t" type="number" min="0" inputmode="numeric" value="${esc(tot)}"></label></div>
  <p class="meta" id="pg-info" style="margin:0"></p>
  <div class="acts"><button type="button" class="del" id="pg-done" style="margin-right:auto;color:var(--ink)">I finished it</button><button type="button" id="pg-cancel">Cancel</button><button class="pri" type="submit">Save</button></div>`;
  const info = () => { const p = +$("pg-p").value || 0, t = +$("pg-t").value || 0; $("pg-info").textContent = p && t ? `${Math.min(100, Math.round(p / t * 100))}% · ${Math.max(0, t - p)} pages to go` : ""; };
  $("pg-p").oninput = info; $("pg-t").oninput = info; info();
  $("pg-cancel").onclick = () => $("pgDlg").close();
  $("pg-done").onclick = () => {
    const t = +$("pg-t").value || parseInt(pgItem.length) || 0;
    put({ ...pgItem, status: "done", finished: new Date().toISOString().slice(0, 10), page: t || pgItem.page || 0, length: t ? String(t) : pgItem.length, progress: "", updated: Date.now() });
    $("pgDlg").close(); flash("Moved to Done. Open it to add your rating.");
  };
  $("pgDlg").showModal(); setTimeout(() => $("pg-p").select(), 30);
}
$("pgForm").onsubmit = e => {
  e.preventDefault(); if (!pgItem) return;
  const p = +$("pg-p").value || 0, t = +$("pg-t").value || 0;
  const n = { ...pgItem, page: p, length: t ? String(t) : pgItem.length, updated: Date.now() };
  if (/^\d+$/.test(n.progress || "")) n.progress = "";
  if (p !== (+pgItem.page || 0)) n.pageLog = [...(pgItem.pageLog || []), { d: Date.now(), p }].slice(-300);
  put(n); $("pgDlg").close();
};

/* ---------- reading goal ---------- */
function goalHtml(y, editable) {
  const goal = meta.goals && +meta.goals[y] || 0;
  const n = items.filter(x => x.type === "book" && x.status === "done" && (x.finished || "").startsWith(String(y))).length;
  if (!goal) return editable ? `<div class="goal"><div><b>Reading goal for ${y}</b><p class="meta" style="margin:2px 0 0">How many books do you want to read this year?</p></div><div class="goalrow"><input id="goalIn" type="number" min="1" inputmode="numeric" placeholder="e.g. 40" aria-label="Reading goal"><button type="button" class="pri" id="goalSave">Set goal</button></div></div>` : "";
  const now = new Date(), cy = now.getFullYear();
  let line;
  if (y < cy) line = n >= goal ? `Goal reached, ${n} of ${goal}` : `${n} of ${goal}, ${goal - n} short`;
  else {
    const start = new Date(y, 0, 1), end = new Date(y + 1, 0, 1), frac = (now - start) / (end - start);
    const diff = Math.round(n - goal * frac);
    line = n >= goal ? `Goal reached! ${n} books so far` : diff > 0 ? `${diff} book${diff === 1 ? "" : "s"} ahead of schedule` : diff < 0 ? `${-diff} book${diff === -1 ? "" : "s"} behind schedule` : "Right on schedule";
  }
  const pct = Math.min(100, Math.round(n / goal * 100));
  return `<div class="goal"><div class="goaltop"><b>${n} of ${goal} books in ${y}</b><span class="meta">${esc(line)}</span>${editable ? `<button type="button" class="linkbtn" id="goalEdit">Change</button>` : ""}</div><div class="pbar big"><span style="width:${pct}%"></span></div></div>`;
}
function bindGoal() {
  const save = () => { const v = +$("goalIn").value; if (v > 0) F.setDoc(userDoc, { goals: { [statYear]: v } }, { merge: true }).catch(() => flash("Couldn't save the goal.")); meta = { ...meta, goals: { ...(meta.goals || {}), [statYear]: v } }; drawStats(); };
  if ($("goalSave")) { $("goalSave").onclick = save; $("goalIn").onkeydown = e => { if (e.key === "Enter") save(); }; }
  if ($("goalEdit")) $("goalEdit").onclick = () => { const g = meta.goals[statYear]; meta = { ...meta, goals: { ...meta.goals, [statYear]: 0 } }; drawStats(); $("goalIn").value = g; $("goalIn").focus(); };
}

/* ---------- year in review ---------- */
function reviewData(y) {
  const d = items.filter(x => x.status === "done" && (x.finished || "").startsWith(String(y)));
  const by = k => d.filter(x => x.type === k);
  const books = by("book"), films = by("movie"), series = by("series"), arts = by("article");
  const pages = books.reduce((s, x) => s + (parseInt(x.length) || 0), 0);
  const filmMin = films.reduce((s, x) => s + (parseInt(x.length) || 0), 0);
  const rated = d.filter(x => +x.rating);
  const avg = rated.length ? (rated.reduce((s, x) => s + +x.rating, 0) / rated.length).toFixed(2) : "";
  const top = rated.slice().sort((a, b) => b.rating - a.rating || (b.finished || "").localeCompare(a.finished || "")).slice(0, 5);
  const cnt = arr => { const m = {}; arr.forEach(v => { if (v) m[v] = (m[v] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1])[0]; };
  const genre = cnt(d.map(x => (x.genre || "").toLowerCase().trim()));
  const author = cnt(books.map(x => (x.creator || "").split(",")[0].trim()));
  const mNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const month = cnt(d.map(x => mNames[+x.finished.slice(5, 7) - 1]));
  const longest = books.filter(x => parseInt(x.length)).sort((a, b) => parseInt(b.length) - parseInt(a.length))[0];
  const sorted = d.slice().sort((a, b) => a.finished.localeCompare(b.finished));
  const goal = meta.goals && +meta.goals[y] || 0;
  return { y, d, books, films, series, arts, pages, filmMin, avg, top, genre, author, month, longest, first: sorted[0], last: sorted[sorted.length - 1], goal };
}
function drawReview() {
  const r = reviewData(statYear);
  const tile = (n, l, c) => `<div class="kpi" style="--c:${c}"><big>${esc(n)}</big>${esc(l)}</div>`;
  const fact = (l, v) => v ? `<div class="fact"><span class="meta">${esc(l)}</span><b>${esc(v)}</b></div>` : "";
  $("main").innerHTML = !r.d.length ? `<p class="empty">Nothing finished in ${r.y} yet.</p><p><button type="button" data-go="stats">Back to stats</button></p>` : `
  <div class="review">
    <p style="margin:8px 0 0"><button type="button" class="linkbtn" data-go="stats">← Back to stats</button></p>
    <p class="headline" style="margin-top:12px">${r.y} in review</p>
    <p class="sub">${r.d.length} things finished${r.goal ? ` · reading goal ${r.books.length >= r.goal ? "reached" : `${r.books.length} of ${r.goal}`}` : ""}</p>
    <div class="kpis">${tile(r.books.length, "Books", "var(--book)")}${tile(r.films.length, "Films", "var(--movie)")}${tile(r.series.length, "Series", "var(--series)")}${tile(r.arts.length, "Articles", "var(--article)")}${r.pages ? tile(r.pages.toLocaleString("en-GB"), "Pages read", "var(--ink)") : ""}${r.filmMin ? tile(Math.round(r.filmMin / 60), "Hours of film", "var(--ink)") : ""}</div>
    ${r.top.length ? `<h2>Your favourites</h2><ol class="toplist">${r.top.map((x, i) => { const t = TYPES[x.type] || TYPES.book, cv = safeImg(x.cover); return `<li><span class="num">${i + 1}</span>${cv ? `<img class="cover" src="${esc(cv)}" alt="" style="width:44px;height:66px">` : genCover(x, t).replace('class="gen"', 'class="gen" style="width:44px;height:66px;font-size:7px"')}<span style="display:grid;gap:2px"><b>${esc(x.title)}</b><span class="meta">${esc(x.creator || t.l)}</span><span class="stars">${stars(x.rating)}</span></span></li>`; }).join("")}</ol>` : ""}
    <div class="facts">${fact("Average rating", r.avg)}${fact("Favourite author", r.author && r.author[1] > 1 ? `${r.author[0]} (${r.author[1]} books)` : "")}${fact("Top genre", r.genre ? r.genre[0] : "")}${fact("Busiest month", r.month ? `${r.month[0]} (${r.month[1]})` : "")}${fact("Longest book", r.longest ? `${r.longest.title}, ${r.longest.length} pages` : "")}${fact("First of the year", r.first ? r.first.title : "")}${fact("Most recent", r.last ? r.last.title : "")}</div>
    <p><button type="button" class="pri" id="revImg">Save as image</button></p>
  </div>`;
  if ($("revImg")) $("revImg").onclick = () => reviewImage(r);
}
async function reviewImage(r) {
  try { await document.fonts.ready; } catch (e) {}
  const W = 1080, H = 1350, c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d");
  g.fillStyle = "#121214"; g.fillRect(0, 0, W, H);
  const cols = ["#6c8cff", "#c084fc", "#ff8a5b", "#f2b84b"];
  cols.forEach((col, i) => { g.fillStyle = col; g.fillRect(80 + i * 46, 80, 30, 120 - i * 14); });
  g.fillStyle = "#f1efe9"; g.font = '700 96px Inter, system-ui, sans-serif'; g.fillText(`${r.y} in review`, 80, 330);
  g.font = '500 34px Inter, system-ui, sans-serif'; g.fillStyle = "#a29eab"; g.fillText("Emilia's Shelf", 80, 385);
  const tiles = [[r.books.length, "books", cols[0]], [r.films.length, "films", cols[3]], [r.series.length, "series", cols[2]], [r.pages ? r.pages.toLocaleString("en-GB") : r.arts.length, r.pages ? "pages" : "articles", r.pages ? "#f1efe9" : cols[1]]];
  tiles.forEach(([n, l, col], i) => { const x = 80 + (i % 2) * 470, y = 450 + Math.floor(i / 2) * 200; g.fillStyle = "#1b1b1f"; g.fillRect(x, y, 450, 180); g.fillStyle = col; g.fillRect(x, y, 450, 8); g.fillStyle = "#f1efe9"; g.font = '700 88px Inter, system-ui, sans-serif'; g.fillText(String(n), x + 30, y + 115); g.font = '500 32px Inter, system-ui, sans-serif'; g.fillStyle = "#a29eab"; g.fillText(l, x + 30, y + 158); });
  let y = 920; g.fillStyle = "#f1efe9"; g.font = '700 48px Inter, system-ui, sans-serif'; if (r.top.length) { g.fillText("Favourites", 80, y); y += 20; }
  g.font = '500 34px Inter, system-ui, sans-serif';
  const fit = (t, w) => { let s = t; while (g.measureText(s).width > w && s.length > 4) s = s.slice(0, -2); return s === t ? t : s.trim() + "…"; };
  r.top.slice(0, 4).forEach((x, i) => { y += 58; g.fillStyle = "#e4412b"; g.fillText(String(+x.rating), 80, y); g.fillStyle = "#f1efe9"; g.fillText(fit(x.title, 780), 190, y); });
  y = Math.max(y + 80, 1230); g.fillStyle = "#a29eab"; g.font = '500 30px Inter, system-ui, sans-serif';
  g.fillText(fit([r.genre ? "Top genre: " + r.genre[0] : "", r.month ? "Busiest month: " + r.month[0] : ""].filter(Boolean).join("   ·   "), 920), 80, Math.min(y, 1270));
  const blob = await new Promise(res => c.toBlob(res, "image/png"));
  const file = new File([blob], `shelf-${r.y}-in-review.png`, { type: "image/png" });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file] });
    else { const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name; document.body.appendChild(a); a.click(); a.remove(); }
  } catch (e) { if (e.name !== "AbortError") flash("Couldn't save the image."); }
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-go]"); if (!b) return;
  if (b.dataset.go === "review") { view = "review"; location.hash = "review"; } else { view = "stats"; location.hash = "stats"; }
  render(); scrollTo(0, 0);
});


/* ---------- sync status ---------- */
let pendingW = false;
function syncBadge() {
  const el = $("sync"); if (!el) return;
  el.hidden = !pendingW;
  el.textContent = navigator.onLine ? "Saving your latest changes…" : "You're offline. Changes are kept on this phone and sync when you're back online.";
}
addEventListener("online", syncBadge); addEventListener("offline", syncBadge);
addEventListener("beforeunload", e => { if (pendingW && navigator.onLine) { e.preventDefault(); e.returnValue = ""; } });


/* ---------- choose a cover in the editor ---------- */
function coverPreview() { const t = TYPES[cur.type] || TYPES.book; return safeImg(cur.cover) ? `<img class="cv" src="${esc(cur.cover)}" alt="">` : genCover(cur, t).replace('class="gen"', 'class="gen cv"'); }
function bindCover() {
  const refresh = () => { $("e-cvbox").innerHTML = coverPreview(); };
  if ($("e-cov")) $("e-cov").onclick = async () => {
    const box = $("covpick"); box.hidden = false; box.innerHTML = `<p class="meta" style="margin:0">Searching for covers…</p>`;
    const title = $("e-title").value.trim() || cur.title, creator = $("e-creator").value.trim() || cur.creator;
    const list = await findCovers({ ...cur, title, creator }, 12);
    box.innerHTML = list.length ? `<p class="meta" style="margin:0 0 8px">Tap the right cover:</p><div class="covgrid">${list.map(u => `<button type="button" data-cov="${esc(u)}"><img src="${esc(u)}" alt="" loading="lazy"></button>`).join("")}</div>` : `<p class="meta" style="margin:0">No covers found. Check the title and author, or upload a photo.</p>`;
    box.querySelectorAll("[data-cov]").forEach(b => b.onclick = () => { cur.cover = b.dataset.cov; refresh(); box.hidden = true; });
  };
  if ($("e-covrm")) $("e-covrm").onclick = () => { cur.cover = ""; refresh(); };
  if ($("e-covup")) $("e-covup").onchange = async e => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try {
      const bm = await createImageBitmap(f); const k = Math.min(1, 500 / Math.max(bm.width, bm.height));
      const c = document.createElement("canvas"); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
      c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height); cur.cover = c.toDataURL("image/jpeg", .8); refresh();
    } catch (er) { flash("That image couldn't be read."); }
  };
}

$("bStats").onclick = () => {
  if (view === "library") { view = "stats"; location.hash = "stats"; }
  else { view = "library"; history.replaceState(null, "", "#shelf"); }
  render(); scrollTo(0, 0);
};


/* ---------- home dashboard ---------- */
let hTodos = [], hCourses = [], hPlan = { days: {} }, hPlanNext = { days: {} }, hSubbed = false;
function homeMonday() { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d; }
const hIso = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
function homeSubs() {
  if (hSubbed) return; hSubbed = true;
  const re = () => { if (view === "home") drawHome(); };
  F.onSnapshot(F.collection(db, "users", uid, "todos"), s => { hTodos = s.docs.map(d => ({ ...d.data(), id: d.id })); re(); }, () => {});
  F.onSnapshot(F.collection(db, "users", uid, "courses"), s => { hCourses = s.docs.map(d => ({ ...d.data(), id: d.id })); re(); }, () => {});
  F.onSnapshot(F.doc(db, "users", uid, "plans", hIso(homeMonday())), s => { hPlan = s.data() || { days: {} }; if (!hPlan.days) hPlan.days = {}; re(); }, () => {});
  const nm = homeMonday(); nm.setDate(nm.getDate() + 7);
  F.onSnapshot(F.doc(db, "users", uid, "plans", hIso(nm)), s => { hPlanNext = s.data() || { days: {} }; if (!hPlanNext.days) hPlanNext.days = {}; re(); }, () => {});
}
function drawHome() {
  if (!uid) return;
  const now = new Date(), hr = now.getHours();
  $("hGreet").textContent = (hr < 5 ? "Good night" : hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening") + ", Emilia";
  $("hDate").textContent = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const today = hIso(now);
  // to-dos
  const mode = (() => { try { return localStorage.getItem("todoSort") || "order"; } catch (er) { return "order"; } })(), pr = t => +t.prio || 2, du = t => t.due || "9999-99-99", od = t => (t.order != null ? +t.order : (t.created || 0) / 1e13);
  const open = hTodos.filter(t => !t.done).sort(mode === "due" ? (a, b) => du(a).localeCompare(du(b)) || pr(b) - pr(a) : mode === "prio" ? (a, b) => pr(b) - pr(a) || du(a).localeCompare(du(b)) : (a, b) => od(a) - od(b) || (a.created || 0) - (b.created || 0));
  const PCOL = { 3: "#e5484d", 2: "#f2a33a", 1: "#a1a1aa" };
  const cname = id => { const c = hCourses.find(x => x.id === id); return c ? c.name : ""; };
  const dueTxt = d => { if (!d) return ""; const n = Math.round((new Date(d + "T12:00") - new Date(today + "T12:00")) / 864e5); return n < 0 ? `<span class="late">overdue</span>` : n === 0 ? "today" : n === 1 ? "tomorrow" : new Date(d + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }); };
  const todoCard = `<section class="hcard"><div class="hhead"><h2>To-do</h2><a href="#uni" class="linkbtn">All</a></div>${open.length ? `<ul class="htodos">${open.slice(0, 7).map(t => `<li><label><input type="checkbox" data-htodo="${esc(t.id)}"><span><b><i class="pdot" style="background:${PCOL[pr(t)]}" title="Priority"></i>${esc(t.text)}</b><span class="meta">${[esc(cname(t.courseId)), dueTxt(t.due)].filter(Boolean).join(" · ")}</span></span></label></li>`).join("")}</ul>${open.length > 7 ? `<p class="meta">+ ${open.length - 7} more</p>` : ""}` : `<p class="meta">Nothing open.</p>`}</section>`;
  // reading
  const books = items.filter(x => x.type === "book" && x.status === "progress" && !/^paused$/i.test(x.progress || "")).sort((a, b) => (b.updated || 0) - (a.updated || 0));
  const bookRow = x => { const t = TYPES.book, cv = safeImg(x.cover), p = +x.page || 0, tot = parseInt(x.length) || 0, pct = tot && p ? Math.min(100, Math.round(p / tot * 100)) : 0;
    return `<div class="hbook">${cv ? `<img class="cover" src="${esc(cv)}" alt="">` : genCover(x, t)}<div class="txt"><b>${esc(x.title)}</b><span class="meta">${esc(x.creator || "")}</span>${p ? `<span class="prog">Page ${p}${tot ? ` of ${tot} · ${pct}%` : ""}</span>` : ""}${tot && p ? `<div class="pbar"><span style="width:${pct}%"></span></div>` : ""}<div class="qa"><button type="button" data-hact="page" data-hid="${esc(x.id)}">Update page</button></div></div></div>`; };
  const readCard = `<section class="hcard"><div class="hhead"><h2>Currently reading</h2><a href="#shelf" class="linkbtn" data-hshelf>Shelf</a></div>${books.length ? books.slice(0, 3).map(bookRow).join("") : `<p class="meta">No book in progress.</p>`}</section>`;
  // series
  const ser = items.filter(x => x.type === "series" && x.status === "progress").sort((a, b) => (b.updated || 0) - (a.updated || 0));
  const serCard = ser.length ? `<section class="hcard"><div class="hhead"><h2>Watching</h2></div>${ser.slice(0, 4).map(x => { const { s: se, e } = epOf(x), cv = safeImg(x.cover); return `<div class="hbook small">${cv ? `<img class="cover" src="${esc(cv)}" alt="">` : genCover(x, TYPES.series)}<div class="txt"><b>${esc(x.title)}</b><span class="prog">${se || e ? `Season ${se || 1} · episode ${e}` : "Not started"}</span><div class="qa"><button type="button" data-hact="ep" data-hid="${esc(x.id)}">+1 episode</button></div></div></div>`; }).join("")}</section>` : "";
  // meals
  const m = homeMonday(), DN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], SL = [["breakfast", "Breakfast"], ["lunch", "Lunch"], ["dinner", "Dinner"]];
  const tdi = (now.getDay() + 6) % 7;
  const dayHtml = k => { const g = tdi + k, src = g < 7 ? hPlan : hPlanNext, di = g % 7; const list = src.days[di] || []; const d = new Date(m); d.setDate(m.getDate() + g);
    const lines = SL.map(([k, l]) => { const ms = list.filter(x => (x.slot || "dinner") === k); return `<div class="hslot"><span>${l}</span><b>${ms.length ? ms.map(x => esc(x.title) + (x.prepOf || x.tag === "prep" ? ` <small>prep</small>` : x.tag === "out" ? ` <small class="out">out</small>` : "")).join(", ") : `<em>–</em>`}</b></div>`; }).join("");
    const np = list.reduce((s, x) => s + (+x.np || 0), 0), nf = list.reduce((s, x) => s + (+x.nf || 0), 0), any = list.some(x => x.np != null || x.nf != null);
    return `<div class="hday${k === 0 ? " today" : ""}"><div class="hdayname">${k === 0 ? "Today" : k === 1 ? "Tomorrow" : DN[di]} <span>${d.getDate()}.${d.getMonth() + 1}.</span></div>${lines}${any ? `<div class="hnut">~${np} g protein · ~${nf} g fibre</div>` : ""}</div>`; };
  const anyMeals = [hPlan, hPlanNext].some(pl => Object.values(pl.days).some(l => (l || []).length));
  const mealCard = `<section class="hcard wide"><div class="hhead"><h2>Meals, next 7 days</h2><button type="button" class="linkbtn" data-hplan>Week plan</button></div>${anyMeals ? `<div class="hdays">${[0, 1, 2, 3, 4, 5, 6].map(dayHtml).join("")}</div>` : `<p class="meta">Nothing planned this week. <button type="button" class="linkbtn" data-hplan>Plan meals</button></p>`}</section>`;
  $("hMain").innerHTML = `<div class="hgrid">${todoCard}${readCard}${serCard}${mealCard}</div>`;
}
document.addEventListener("change", e => {
  const id = e.target.dataset && e.target.dataset.htodo; if (!id) return;
  F.setDoc(F.doc(db, "users", uid, "todos", id), { done: true, doneAt: Date.now() }, { merge: true }).catch(() => flash("Couldn't save."));
  flash("Done ✓");
});
document.addEventListener("click", e => {
  const a = e.target.closest("[data-hact]"); if (a) { cardAct(a.dataset.hact, a.dataset.hid); return; }
  if (e.target.closest("[data-hplan]")) { try { sessionStorage.setItem("openPlan", "1"); } catch (er) {} location.hash = "recipes"; dispatchEvent(new Event("recipes:openplan")); }
});
