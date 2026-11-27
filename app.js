import { firebaseConfig, TMDB_KEY } from "./config.js";

const FB = "https://www.gstatic.com/firebasejs/10.14.1/";
const $ = id => document.getElementById(id);
const show = v => { for (const id of ["authView", "setupView", "appView"]) $(id).hidden = id !== v; };

if (!firebaseConfig.apiKey || firebaseConfig.apiKey === "PASTE_HERE") {
  show("setupView");
  throw new Error("config.js not filled in");
}

const { initializeApp } = await import(FB + "firebase-app.js");
const A = await import(FB + "firebase-auth.js");
const F = await import(FB + "firebase-firestore.js");

const fbApp = initializeApp(firebaseConfig);
const auth = A.getAuth(fbApp);
const db = F.initializeFirestore(fbApp, { localCache: F.persistentLocalCache() });

/* ---------- constants & helpers ---------- */
const TYPES = {
  book: { l: "Book", c: "var(--book)", len: "Pages", who: "Author" },
  article: { l: "Article", c: "var(--article)", len: "Read time (min)", who: "Outlet / author" },
  series: { l: "Series", c: "var(--series)", len: "Seasons", who: "Creator" },
  movie: { l: "Film", c: "var(--movie)", len: "Runtime (min)", who: "Director" }
};
const STATUS = { want: "Want to", progress: "In progress", done: "Done", dnf: "Didn't finish" };
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeImg = u => (typeof u === "string" && /^https:\/\//.test(u)) ? u : "";
const stars = n => {
  n = +n || 0; if (!n) return "";
  return `<span class="sr" aria-label="${n} of 5 stars"><span>★★★★★</span><span class="sf" style="width:${n / 5 * 100}%">★★★★★</span></span> <span class="rn">${n}</span>`;
};
const newId = () => "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const isUrl = s => /^https?:\/\/\S+$/i.test(s.trim());

let uid = null, itemsCol = null, userDoc = null, unsub = null;
let items = [], meta = {}, type = "book", view = location.hash === "#stats" ? "stats" : "library";
let status = "done", filt = "", ftype = "all", sort = "recent", statYear = new Date().getFullYear();
let lastDel = null, cur = null, results = [];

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
  unsub = F.onSnapshot(itemsCol, s => {
    items = s.docs.map(d => ({ ...d.data(), id: d.id }));
    render(); reminder();
  }, e => banner("Couldn't load your shelf (" + e.code + ")."));
  firstImport();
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
  if (!items.length) return;
  const last = meta.lastExport || 0;
  if (Date.now() - last > 30 * 864e5) {
    banner(last ? "Your last backup is over a month old." : "You haven't saved a backup yet.", "Back up now", exportData);
  } else if ($("banner").dataset.kind === "backup") banner("");
}
async function exportData() {
  const data = JSON.stringify({ app: "emilias-shelf", exported: new Date().toISOString(), items }, null, 1);
  const name = "shelf-backup-" + new Date().toISOString().slice(0, 10) + ".json";
  const file = new File([data], name, { type: "application/json" });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
    } else {
      const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = name;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
    await F.setDoc(userDoc, { lastExport: Date.now() }, { merge: true });
    flash("Backup saved. Choose “Save to Files” then iCloud Drive if you were asked.");
  } catch (e) { if (e.name !== "AbortError") flash("Backup failed."); }
}
$("bExport").onclick = exportData;
$("bImport").onclick = () => $("fileIn").click();
$("fileIn").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    const list = (Array.isArray(j) ? j : j.items || []).filter(x => x && x.id && x.title);
    if (!list.length) { flash("No entries found in that file."); return; }
    banner("Restoring " + list.length + " entries…");
    await writeMany(list.map(x => ({ ...x, id: String(x.id) })));
    banner(""); flash(list.length + " entries restored");
  } catch (er) { banner(""); flash("That file couldn't be read."); }
};

/* ---------- covers for imported books ---------- */
$("bCovers").onclick = async () => {
  const todo = items.filter(x => x.type === "book" && !x.cover && !x.coverTried);
  if (!todo.length) { flash("Every book already has a cover or was checked."); return; }
  let found = 0, n = 0;
  for (const it of todo) {
    banner("Looking for covers… " + (++n) + " of " + todo.length);
    let cover = "";
    try {
      const q = `intitle:${it.title.split(":")[0]}` + (it.creator ? `+inauthor:${it.creator.split(",")[0]}` : "");
      const r = await (await fetch("https://www.googleapis.com/books/v1/volumes?maxResults=1&q=" + encodeURIComponent(q))).json();
      cover = gCover(r.items && r.items[0] && r.items[0].volumeInfo);
    } catch (e) {}
    if (cover) found++;
    put({ ...it, cover, coverTried: true });
    await new Promise(r => setTimeout(r, 250));
  }
  banner(""); flash(found + " covers found");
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
  if (isUrl(q)) { type = "article"; drawTypes(); }
  const R = $("results");
  R.innerHTML = `<p class="note">Searching…</p>`;
  try {
    results = type === "book" ? await searchBooks(q)
      : type === "movie" ? await searchTmdb(q, "movie")
      : type === "series" ? await searchTmdb(q, "tv")
      : isUrl(q) ? await lookupArticle(q.trim()) : [{ title: q, creator: "", year: "", description: "", cover: "", genre: "", length: "" }];
    const t = TYPES[type];
    R.innerHTML = results.map((x, i) => `<button type="button" class="res" data-i="${i}">${safeImg(x.cover) ? `<img src="${esc(x.cover)}" alt="" loading="lazy">` : `<span class="sw" style="background:${t.c}"></span>`}<span style="flex:1"><b>${esc(x.title)}</b><span>${esc([x.creator, x.year].filter(Boolean).join(" · "))}</span></span></button>`).join("") || `<p class="note">Nothing found.</p>`;
  } catch (er) {
    R.innerHTML = `<p class="note">${er.message === "nokey" ? "Add your TMDB key to config.js to search films and series." : "Search failed. Check your connection."}</p>`;
    results = [];
  }
  const b = document.createElement("button"); b.type = "button"; b.textContent = "Add manually";
  b.onclick = () => openNew(isUrl(q) ? { title: "", url: q.trim() } : { title: q }); R.appendChild(b);
};
$("results").onclick = async e => {
  const b = e.target.closest("[data-i]"); if (!b) return;
  let x = results[+b.dataset.i];
  if (x.tmdb) { b.disabled = true; x = await tmdbDetails(x, type === "movie" ? "movie" : "tv"); }
  openNew(x);
};

/* ---------- type chips ---------- */
function drawTypes() {
  $("types").innerHTML = Object.entries(TYPES).map(([k, v]) => `<button type="button" class="chip" data-t="${k}" aria-pressed="${k === type}"><i style="background:${v.c}"></i>${v.l}</button>`).join("");
  $("q").placeholder = type === "article" ? "Paste the article link" : "Search a " + TYPES[type].l.toLowerCase() + " title";
}
$("types").onclick = e => { const b = e.target.closest("[data-t]"); if (!b) return; type = b.dataset.t; drawTypes(); };

/* ---------- editor ---------- */
function openNew(x) {
  cur = {
    id: newId(), type, title: String(x.title || ""), creator: String(x.creator || ""), year: x.year ? String(x.year) : "",
    genre: String(x.genre || ""), length: x.length ? String(x.length) : "", description: String(x.description || "").slice(0, 600),
    url: String(x.url || ""), cover: safeImg(x.cover), episodes: x.episodes ? String(x.episodes) : "",
    status: "done", rating: 0, notes: "", finished: new Date().toISOString().slice(0, 10), progress: "", added: Date.now(), isNew: true
  };
  drawEdit();
}
function openOld(id) { const it = items.find(x => x.id === id); if (!it) return; cur = { ...it }; drawEdit(); }
function drawEdit() {
  const t = TYPES[cur.type] || TYPES.book, f = $("edit");
  f.innerHTML = `<div style="display:flex;gap:14px;align-items:flex-start">${safeImg(cur.cover) ? `<img class="cv" src="${esc(cur.cover)}" alt="">` : ""}<h2 style="margin:0">${cur.isNew ? "Add" : "Edit"} ${t.l.toLowerCase()}</h2></div>
  <label>Title<input id="e-title" value="${esc(cur.title)}" required></label>
  <div class="row2"><label>${t.who}<input id="e-creator" value="${esc(cur.creator)}"></label><label>Year<input id="e-year" inputmode="numeric" value="${esc(cur.year)}"></label></div>
  <div class="row2"><label>Genre / topic<input id="e-genre" value="${esc(cur.genre)}"></label><label>${t.len}<input id="e-length" inputmode="numeric" value="${esc(cur.length)}"></label></div>
  ${/^https:\/\//.test(cur.url) ? `<a href="${esc(cur.url)}" target="_blank" rel="noopener">Open article</a>` : ""}
  <div class="row2"><label>Status<select id="e-status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${k === cur.status ? " selected" : ""}>${v}</option>`).join("")}</select></label>
  <label id="l-fin">Date finished<input type="date" id="e-finished" value="${esc(cur.finished)}"></label></div>
  <label id="l-prog">${cur.type === "series" ? "Where you are (e.g. S2 E5)" : cur.type === "book" ? "Current page" : "Progress"}<input id="e-progress" value="${esc(cur.progress)}"></label>
  <div class="ratebox"><span class="meta">Rating</span><div class="rrow"><span id="rv"></span><button type="button" id="rclr">Clear</button></div><input type="range" id="e-rating" min="0" max="5" step="0.25" value="${+cur.rating || 0}" aria-label="Rating in quarter stars"></div>
  <label>Notes / takeaways<textarea id="e-notes">${esc(cur.notes)}</textarea></label>
  ${cur.description ? `<p class="meta" style="margin:0">${esc(cur.description)}</p>` : ""}
  <div class="acts">${cur.isNew ? "" : `<button type="button" class="del" id="e-del">Delete</button>`}<button type="button" id="e-cancel">Cancel</button><button class="pri" id="e-save" type="submit">Save</button></div>`;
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
  if (!cur.title) { $("e-title").focus(); return; }
  if (cur.status !== "done") cur.finished = "";
  const wasNew = cur.isNew; delete cur.isNew; cur.updated = Date.now();
  const dup = wasNew && items.some(x => x.type === cur.type && (x.title || "").toLowerCase() === cur.title.toLowerCase());
  put({ ...cur }); $("dlg").close();
  if (dup) flash("Added. “" + cur.title + "” was already on your shelf, so it's there twice now.");
  if (wasNew) { $("results").innerHTML = ""; $("q").value = ""; status = cur.status; view = "library"; if (location.hash) history.replaceState(null, "", location.pathname); render(); }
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
  const cnt = s => items.filter(x => x.status === s).length;
  $("tabs").innerHTML = Object.entries(STATUS).map(([k, v]) => `<button class="tab" data-s="${k}" role="tab" aria-selected="${view === "library" && status === k}">${v}<small>${cnt(k)}</small></button>`).join("") +
    `<button class="tab" data-s="stats" role="tab" aria-selected="${view === "stats"}">Stats</button>` +
    (view === "library" ? `<div class="tools"><input id="flt" placeholder="Filter" value="${esc(filt)}" aria-label="Filter"><select id="ft" aria-label="Type filter"><option value="all">All types</option>${Object.entries(TYPES).map(([k, v]) => `<option value="${k}"${k === ftype ? " selected" : ""}>${v.l}</option>`).join("")}</select><select id="so" aria-label="Sort"><option value="recent"${sort === "recent" ? " selected" : ""}>Recent</option><option value="rating"${sort === "rating" ? " selected" : ""}>Rating</option><option value="title"${sort === "title" ? " selected" : ""}>A–Z</option></select></div>` : "");
  if (view === "library") {
    $("flt").oninput = e => { filt = e.target.value; drawList(); };
    $("ft").onchange = e => { ftype = e.target.value; drawList(); };
    $("so").onchange = e => { sort = e.target.value; drawList(); };
    drawList();
  } else drawStats();
}
function drawList() {
  const f = filt.toLowerCase();
  const l = items.filter(x => x.status === status && (ftype === "all" || x.type === ftype) && (!f || [x.title, x.creator, x.genre, x.notes].join(" ").toLowerCase().includes(f)));
  l.sort(sort === "rating" ? (a, b) => (b.rating || 0) - (a.rating || 0) : sort === "title" ? (a, b) => a.title.localeCompare(b.title)
    : (a, b) => (b.finished || "").localeCompare(a.finished || "") || (b.updated || b.added || 0) - (a.updated || a.added || 0));
  $("main").innerHTML = l.length ? `<div class="grid">${l.map(x => {
    const t = TYPES[x.type] || TYPES.book, cv = safeImg(x.cover);
    const fin = x.status === "done" && x.finished ? new Date(x.finished + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
    return `<button class="stub" data-id="${esc(x.id)}"><span class="spine" style="background:${t.c}">${t.l}</span><span class="body">${cv ? `<img class="cover" src="${esc(cv)}" alt="" loading="lazy">` : ""}<span class="txt"><b>${esc(x.title)}</b><span class="meta">${esc([x.creator, x.year].filter(Boolean).join(" · "))}</span>${x.rating ? `<div class="stars">${stars(x.rating)}</div>` : ""}${x.status === "progress" && x.progress ? `<div class="prog">${/^paused$/i.test(x.progress) ? "Paused" : "At " + esc(x.progress)}</div>` : ""}${fin ? `<div class="prog meta">Finished ${esc(fin)}</div>` : ""}</span></span></button>`;
  }).join("")}</div>`
    : `<p class="empty">${items.length ? "Nothing here with these filters." : "Your shelf is empty. Pick a type above and search for the last thing you finished."}</p>`;
}
$("main").onclick = e => { const b = e.target.closest("[data-id]"); if (b) openOld(b.dataset.id); };
$("tabs").onclick = e => {
  const b = e.target.closest("[data-s]"); if (!b) return;
  if (b.dataset.s === "stats") { view = "stats"; location.hash = "stats"; }
  else { view = "library"; status = b.dataset.s; if (location.hash) history.replaceState(null, "", location.pathname); }
  render();
};
addEventListener("hashchange", () => { view = location.hash === "#stats" ? "stats" : "library"; render(); });

function drawStats() {
  const done = items.filter(x => x.status === "done" && x.finished);
  const years = [...new Set(done.map(x => +x.finished.slice(0, 4)))].sort((a, b) => b - a);
  if (!years.includes(statYear)) years.unshift(statYear);
  const y = done.filter(x => +x.finished.slice(0, 4) === statYear);
  const by = k => y.filter(x => x.type === k).length;
  const rated = y.filter(x => +x.rating);
  const avg = rated.length ? (rated.reduce((s, x) => s + +x.rating, 0) / rated.length).toFixed(2) : "–";
  const pages = y.filter(x => x.type === "book").reduce((s, x) => s + (parseInt(x.length) || 0), 0);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].map((m, i) => ({ m, l: y.filter(x => +x.finished.slice(5, 7) === i + 1) }));
  const max = Math.max(1, ...months.map(m => m.l.length));
  const g = {}; y.forEach(x => { const k = (x.genre || "").trim().toLowerCase(); if (k) g[k] = (g[k] || 0) + 1; });
  const top = Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const plural = { book: "Books", article: "Articles", series: "Series", movie: "Films" };
  $("main").innerHTML = `<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:16px"><h2 style="margin:0">${y.length} finished in ${statYear}</h2><select id="yr" aria-label="Year" style="min-height:44px;border:1px solid var(--line);border-radius:10px;background:var(--bg);padding:0 10px">${years.map(v => `<option${v === statYear ? " selected" : ""}>${v}</option>`).join("")}</select></div>
  <div class="kpis">${Object.entries(TYPES).map(([k, v]) => `<div class="kpi" style="--c:${v.c}"><big>${by(k)}</big>${plural[k]}</div>`).join("")}<div class="kpi"><big>${avg}</big>Average rating</div><div class="kpi"><big>${pages.toLocaleString("en-GB")}</big>Pages read</div></div>
  <h2>By month</h2><div class="legend">${Object.values(TYPES).map(v => `<span><i style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${v.c};margin-right:6px"></i>${v.l}</span>`).join("")}</div>
  <div class="bars">${months.map(m => `<div class="bar"><span>${m.m}</span><div style="background:none"><span style="display:flex;width:${m.l.length / max * 100}%;border-radius:4px;overflow:hidden">${Object.entries(TYPES).map(([k, v]) => { const n = m.l.filter(x => x.type === k).length; return n ? `<span style="width:${n / m.l.length * 100}%;background:${v.c}"></span>` : ""; }).join("")}</span></div><em>${m.l.length || ""}</em></div>`).join("")}</div>
  <h2>Top genres</h2>${top.length ? `<div class="bars">${top.map(([k, n]) => `<div class="bar" style="grid-template-columns:8em minmax(0,1fr) 2em"><span>${esc(k)}</span><div><span style="width:${n / top[0][1] * 100}%;background:var(--ink)"></span></div><em>${n}</em></div>`).join("")}</div>` : `<p class="meta">Genres appear once you finish things with a genre this year.</p>`}`;
  $("yr").onchange = e => { statYear = +e.target.value; drawStats(); };
}
