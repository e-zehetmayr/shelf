import { A, F, auth, db as fdb } from "./fb.js";
import { estimate } from "./nut.js";

const $ = s => document.querySelector(s);
const CATS = ["Breakfast", "Starters", "Mains", "Pasta", "Sides & Sauces", "Salads", "Soups", "Baking", "Desserts", "Drinks", "Other"];
const HUE = { Breakfast: "#f2b632", Starters: "#4f9d9a", "Sides & Sauces": "#9a7b4f", Mains: "#c4532d", Pasta: "#e6bf4f", Salads: "#5c9a3f", Soups: "#e07b39", Baking: "#b8814a", Desserts: "#d9668a", Drinks: "#3f8fbf", Other: "#8b8b8b" };
const HEART = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.8 4.5c2.1 0 3.6 1.2 5.2 3 1.6-1.8 3.1-3 5.2-3 3.8 0 5.9 3.9 4.4 7.3C19.5 16.4 12 21 12 21z"/></svg>';
const FR = { "½": .5, "¼": .25, "¾": .75, "⅓": 1 / 3, "⅔": 2 / 3 };

let rcol = null, shopRef = null, uid = null;
let recipes = [], loaded = false, q = "", cat = "All", favOnly = false, section = "cooked", tag = null;
let current = null, scale = 1, checked = new Set(), editing = null, photoData = "", armed = false;
let selecting = false, picked = new Set(), shopList = null, shopSaveT = null, shopStage = "view";
let logOpen = false, cookAll = false, cookMap = [], cookR = null;
let cook = { i: 0, steps: [] }, wake = null, timer = null, tick = null, actx = null;

const inSec = r => (section === "totry") === !!r.totry;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const lines = s => String(s || "").split("\n").map(x => x.trim()).filter(Boolean);
const Fm = n => $("#form").elements[n];
const hue = c => HUE[c] || HUE.Other;
const tagsOf = r => (r.tags || []).map(t => String(t).trim().toLowerCase()).filter(Boolean);
const plate = c => `<svg viewBox="0 0 120 80" class="plate" aria-hidden="true"><ellipse cx="60" cy="47" rx="46" ry="26" fill="rgba(0,0,0,.13)"/><ellipse cx="60" cy="40" rx="46" ry="26" fill="#fff" stroke="#e6ded6"/><ellipse cx="60" cy="40" rx="31" ry="17" fill="#f3eee8"/><ellipse cx="60" cy="38" rx="21" ry="11" fill="${hue(c)}"/><ellipse cx="53" cy="34.5" rx="7" ry="3" fill="rgba(255,255,255,.45)"/><circle cx="68" cy="40" r="2.2" fill="rgba(0,0,0,.18)"/><circle cx="62" cy="43" r="1.6" fill="rgba(0,0,0,.14)"/></svg>`;
const okPhoto = p => typeof p === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(p);
const img = p => okPhoto(p) ? `<img src="${esc(p)}" alt="" loading="lazy">` : "";
const fmt = n => String(Math.round(n * 100) / 100);
function num(s) { if (FR[s]) return FR[s]; if (s.includes("/")) { let t = 0; for (const x of s.trim().split(/\s+/)) { if (x.includes("/")) { const [a, b] = x.split("/"); t += a / b; } else t += +x; } return t; } return parseFloat(s.replace(",", ".")); }
function scaleLine(l, k) { if (k === 1) return l; return l.replace(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?|[½¼¾⅓⅔])(?:\s*(?:-|–|to|bis)\s*(\d+(?:[.,]\d+)?))?/, (m, a, b) => fmt(num(a) * k) + (b ? "-" + fmt(num(b) * k) : "")); }
function metaLine(r) { return [(r.log || []).length ? `made ${(r.log || []).length}×` : "", r.time ? r.time + " min" : "", r.servings ? r.servings + " servings" : "", (r.tags || []).slice(0, 2).join(", ")].filter(Boolean).join(" · "); }
function visible() { const t = q.toLowerCase().trim(); return recipes.filter(r => (tag ? tagsOf(r).includes(tag) : inSec(r) && (cat === "All" || r.category === cat) && (!favOnly || r.fav)) && (!t || [r.title, r.ingredients, (r.tags || []).join(" "), r.notes, r.category].join(" ").toLowerCase().includes(t))).sort((a, b) => (b.updated || 0) - (a.updated || 0)); }
const clean = r => { const d = { ...r }; delete d.id; return d; };
const isNum = v => v !== "" && v != null && !isNaN(+v);
/* protein/fibre per serving: her own values first, otherwise an estimate from the ingredients */
function nutOf(r) {
  if (!r) return null;
  const e = estimate(r.ingredients, r.servings);
  const p = isNum(r.prot) ? +r.prot : e ? e.p : null, f = isNum(r.fib) ? +r.fib : e ? e.f : null;
  if (p == null && f == null) return null;
  return { p: p || 0, f: f || 0, auto: !(isNum(r.prot) && isNum(r.fib)), e };
}
let nutT = { p: 60, f: 30 };

/* ---------- auth & data ---------- */
A.onAuthStateChanged(auth, u => {
  if (!u) return;
  uid = u.uid;
  rcol = F.collection(fdb, "users", uid, "recipes");
  shopRef = F.doc(fdb, "users", uid, "shopping", "current");
  const lt = setTimeout(async () => {
    if (loaded) return;
    showMsg("Still loading… asking the server directly.");
    try {
      const s = await F.getDocsFromServer(rcol);
      if (loaded) return;
      loaded = true; recipes = s.docs.map(d => ({ ...d.data(), id: d.id })); route();
    } catch (e) {
      if (!loaded) $("#grid").innerHTML = `<div class="empty"><h2>Recipes couldn't load</h2><p>Error: ${esc(e.code || e.message || "unknown")}. Close the app fully and reopen it. If this keeps happening, send me this error.</p><button class="btn primary" onclick="location.reload()">Reload</button></div>`;
    }
  }, 8000);
  F.onSnapshot(rcol, { includeMetadataChanges: true }, s => {
    loaded = true; clearTimeout(lt); pendingW = s.metadata.hasPendingWrites;
    recipes = s.docs.map(d => ({ ...d.data(), id: d.id }));
    if (current) current = recipes.find(r => r.id === current.id) || null;
    route();
  }, e => { clearTimeout(lt); showMsg("Couldn't load your recipes (" + e.code + ")."); });
  try { if (sessionStorage.getItem("openPlan")) { sessionStorage.removeItem("openPlan"); setTimeout(() => openPlan(null), 300); } } catch (er) {}
  F.onSnapshot(F.doc(fdb, "users", uid), s => { const d = s.data() || {}; if (d.nut && d.nut.p) nutT = { p: +d.nut.p || 60, f: +d.nut.f || 30 }; if (!$("#planov").hidden) drawPlan(); }, () => {});
  F.onSnapshot(shopRef, s => { const c = s.data(); shopList = c && Array.isArray(c.sections) ? c : null; if (!$("#shopov").hidden && shopStage === "view") renderShop(); }, () => {});
});
function put(id, doc) { return F.setDoc(F.doc(rcol, id), doc); }
async function setDocR(r, patch) { const doc = { ...clean(r), ...patch, updated: Date.now() }; put(r.id, doc).catch(() => toast("Couldn't save, try again")); Object.assign(r, patch); }

/* ---------- list ---------- */
function renderList() {
  const nTry = recipes.filter(r => r.totry).length, nDone = recipes.length - nTry;
  $("#rtabs").innerHTML = `<button class="tab" data-sec="cooked" aria-pressed="${!tag && section === "cooked"}">My recipes<small>${nDone}</small></button><button class="tab" data-sec="totry" aria-pressed="${!tag && section === "totry"}">To try<small>${nTry}</small></button>`;
  const mine = recipes.filter(inSec);
  const present = CATS.filter(c => mine.some(r => r.category === c));
  if (cat !== "All" && !present.includes(cat)) cat = "All";
  $("#chips").hidden = !!tag;
  $("#chips").innerHTML = ["All", ...present].map(c => `<button class="chip" aria-pressed="${c === cat}" data-cat="${esc(c)}">${esc(c)}</button>`).join("") + (mine.some(r => r.fav) ? `<button class="chip" aria-pressed="${favOnly}" data-favonly>Favourites</button>` : "");
  const tc = {}; recipes.forEach(r => tagsOf(r).forEach(t => tc[t] = (tc[t] || 0) + 1));
  const tl = Object.entries(tc).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  $("#tagchips").innerHTML = tl.length ? `<span class="rowlab">Tags</span>` + tl.map(([t, n]) => `<button class="chip sm" data-tag="${esc(t)}" aria-pressed="${t === tag}">#${esc(t)} <small>${n}</small></button>`).join("") : "";
  if (!loaded) return;
  const v = visible();
  if (tag) $("#count").innerHTML = `<b>#${esc(tag)}</b>: ${v.length} recipe${v.length === 1 ? "" : "s"} <button class="linkbtn" data-cleartag>Show all</button>`;
  else $("#count").textContent = mine.length ? `${v.length} of ${mine.length} recipe${mine.length === 1 ? "" : "s"}` : "";
  if (!recipes.length) { $("#grid").innerHTML = `<div class="empty">${plate("Pasta")}<h2>Your recipe box is empty</h2><p>Import the file from your Claude recipe box, or add your first recipe.</p><button class="btn primary" data-importbox>Import from recipe box</button> <button class="btn" data-new>Add a recipe</button></div>`; return; }
  if (!tag && !mine.length) { $("#grid").innerHTML = section === "totry" ? `<div class="empty">${plate("Salads")}<h2>Nothing waiting to be tried</h2><p>Save recipes you want to cook someday here. Tick "I haven't tried this one yet" when you add one.</p><button class="btn primary" data-new>Add a recipe to try</button></div>` : `<div class="empty"><h2>No tried recipes yet</h2><p>Open one from To try and mark it as tried once you've cooked it.</p></div>`; return; }
  if (!v.length) { $("#grid").innerHTML = `<div class="empty"><h2>Nothing matches</h2><p>Try another word or category.</p></div>`; return; }
  $("#grid").innerHTML = v.map(r => {
    const inner = `<div class="thumb">${img(r.photo) || plate(r.category)}${r.fav ? `<span class="fav" aria-label="Favourite">${HEART}</span>` : ""}${selecting ? `<span class="pick" aria-hidden="true">${picked.has(r.id) ? "✓" : ""}</span>` : ""}</div><div class="cbody"><span class="cat">${esc(r.category || "Other")}</span>${r.totry && tag ? '<span class="totry">To try</span>' : ""}<h3>${esc(r.title || "Untitled")}</h3><p class="meta">${esc(metaLine(r))}</p></div>`;
    return selecting ? `<button class="card" data-pick="${esc(r.id)}" aria-pressed="${picked.has(r.id)}" style="--h:${hue(r.category)}">${inner}</button>` : `<a class="card" href="#r-${esc(r.id)}" style="--h:${hue(r.category)}">${inner}</a>`;
  }).join("");
}

/* ---------- detail ---------- */
const ingLi = (l, i) => `<li><label><input type="checkbox" data-i="${i}" ${checked.has(i) ? "checked" : ""}><span>${esc(scaleLine(l, scale))}</span></label></li>`;
function renderDetail() {
  const r = current, base = +r.servings || 0, st = lines(r.steps);
  const src = r.source ? (/^https?:\/\//i.test(r.source) ? `<p class="src">Source: <a href="${esc(r.source)}" target="_blank" rel="noopener">${esc(r.source)}</a></p>` : `<p class="src">Source: ${esc(r.source)}</p>`) : "";
  $("#detail").innerHTML = `<div class="dwrap">
  <div class="dtop"><a href="#recipes" class="back">← All recipes</a><div class="acts">
    ${r.totry ? `<button class="btn primary" data-tried>I've made this</button>` : ""}
    <button class="btn ghost" data-planit>Add to week plan</button>
    <button class="btn ghost" data-copy>Copy as text</button>
    <button class="btn ghost" data-favt aria-pressed="${!!r.fav}">${r.fav ? HEART + " Favourite" : "Mark favourite"}</button>
    <button class="btn ghost" data-edit>Edit</button>
    <button class="btn ghost danger" data-del>${armed ? "Tap again to delete" : "Delete"}</button></div></div>
  <div class="hero" style="--h:${hue(r.category)}">${img(r.photo) || plate(r.category)}</div>
  <span class="cat">${esc(r.category || "Other")}</span>${r.totry ? '<span class="totry">To try</span>' : ""}<h1>${esc(r.title || "Untitled")}</h1>
  <div class="facts">${r.time ? `<div><b>${esc(r.time)} min</b><span>total</span></div>` : ""}${(() => { const n = nutOf(r); return n ? `<div><b>${n.auto ? "~" : ""}${n.p} g</b><span>protein</span><b>${n.auto ? "~" : ""}${n.f} g</b><span>fibre per serving${n.auto ? " (estimate)" : ""}</span></div>` : ""; })()}${base ? `<div class="scaler"><button data-sc="-1" aria-label="Fewer servings">−</button><b>${fmt(base * scale)}</b><button data-sc="1" aria-label="More servings">+</button><span>servings${scale !== 1 ? " (scaled)" : ""}</span></div>` : ""}${(r.tags || []).map(t => `<button class="tag" data-tag="${esc(String(t).trim().toLowerCase())}">#${esc(t)}</button>`).join("")}</div>
  ${st.length ? `<button class="btn primary cookbtn" data-cook>Start cooking</button>` : ""}
  <div class="cols">
    <section><h2>Ingredients</h2>${lines(r.ingredients).length ? `<ul class="ing">${lines(r.ingredients).map(ingLi).join("")}</ul>` : `<p class="meta">No ingredients yet.</p>`}</section>
    <section><h2>Method</h2>${st.length ? `<ol class="steps">${st.map(s => `<li>${esc(s.replace(/^\d+[.)]\s*/, ""))}</li>`).join("")}</ol>` : `<p class="meta">No steps yet.</p>`}</section>
  </div>
  ${r.notes ? `<section class="notes"><h2>Notes</h2><p>${esc(r.notes).replace(/\n/g, "<br>")}</p></section>` : ""}${src}
  ${logHtml(r)}</div>`;
}
const dstr = d => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
function logHtml(r) {
  const log = (r.log || []).slice().sort((a, b) => b.d - a.d); const today = new Date(); const iso = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return `<section class="log" id="logsec"><div class="loghead"><h2>Cooking log</h2>${logOpen ? "" : `<button class="btn primary" data-logopen>Made it</button>`}</div>
  ${logOpen ? `<div class="logform"><label class="f">Date<input type="date" id="logd" value="${iso}"></label><label class="f">Note <small>(optional)</small><textarea id="logn" rows="3" placeholder="What worked, what to change next time"></textarea></label><div class="foot"><button class="btn ghost" data-logcancel>Cancel</button><button class="btn primary" data-logsave>Save</button></div></div>` : ""}
  ${log.length ? `<ul class="loglist">${log.map(e => `<li><b>${esc(dstr(e.d))}</b><button class="linkbtn" data-logdel="${esc(e.id)}">Delete</button>${e.note ? `<p>${esc(e.note).replace(/\n/g, "<br>")}</p>` : ""}</li>`).join("")}</ul>` : (logOpen ? "" : `<p class="meta">Not logged yet. Tap Made it after cooking to keep notes for next time.</p>`)}</section>`;
}
function openLog() { logOpen = true; renderDetail(); const n = $("#logn"); if (n) { n.focus({ preventScroll: true }); $("#logsec").scrollIntoView({ behavior: "smooth", block: "start" }); } }
function saveLog() {
  const r = current; if (!r) return; const dv = $("#logd").value, note = $("#logn").value.trim();
  const d = dv ? new Date(dv + "T12:00:00").getTime() : Date.now(); const e = { id: Date.now().toString(36), d, note };
  const wasTry = !!r.totry;
  setDocR(r, { log: [...(r.log || []), e], totry: false }); logOpen = false; if (wasTry) section = "cooked"; renderDetail();
  toast(wasTry ? "Logged and moved to My recipes" : "Saved to your cooking log");
}
function delLog(btn) { const r = current; if (!r) return; if (!btn.dataset.armed) { btn.dataset.armed = "1"; btn.textContent = "Tap again"; return; } setDocR(r, { log: (r.log || []).filter(e => e.id !== btn.dataset.logdel) }); renderDetail(); }
let toastT = null; function toast(m) { const t = $("#rtoast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2600); }
function recipeText(r) {
  const base = +r.servings || 0, de = /\b(und|mit|EL|TL|dazugeben|Minuten|anbraten|schneiden|kochen)\b/.test((r.steps || "") + " " + (r.ingredients || ""));
  const meta = [base ? `${fmt(base * scale)} ${de ? "Portionen" : "servings"}` : "", r.time ? `${r.time} min` : ""].filter(Boolean).join(", ");
  const L = [r.title]; if (meta) L.push(meta);
  L.push("", de ? "Zutaten:" : "Ingredients:", ...lines(r.ingredients).map(l => "- " + scaleLine(l, scale)));
  L.push("", de ? "Zubereitung:" : "Method:", ...lines(r.steps).map((s, i) => `${i + 1}. ${s.replace(/^\d+[.)]\s*/, "")}`));
  if (r.source) L.push("", (de ? "Quelle: " : "Source: ") + r.source); return L.join("\n");
}
async function copyRecipe() { const txt = recipeText(current); try { await navigator.clipboard.writeText(txt); toast("Copied. Paste it into WhatsApp or Notes."); } catch (e) { $("#copytxt").value = txt; $("#copyov").hidden = false; setTimeout(() => { const a = $("#copytxt"); a.focus(); a.select(); }, 30); } }

/* ---------- what can I cook (keyword matching with German/English synonyms) ---------- */
const SYN = [
  ["faschiert", "hackfleisch", "mince", "ground beef"], ["obers", "sahne", "cream"], ["topfen", "quark"], ["paradeiser", "tomat"],
  ["karfiol", "blumenkohl", "cauliflower"], ["erdäpfel", "erdapfel", "kartoffel", "potato"], ["huhn", "hendl", "hähnchen", "hühner", "chicken", "oberkeul"],
  ["rind", "beef"], ["schwein", "pork"], ["zwiebel", "onion", "schalotte", "shallot"], ["knoblauch", "garlic"], ["ei", "eier", "egg"],
  ["nudel", "pasta", "fusilli", "penne", "spaghetti", "lasagne"], ["reis", "rice"], ["pilz", "champignon", "mushroom"], ["spinat", "spinach"],
  ["käse", "cheese", "parmesan", "mozzarella", "grana"], ["milch", "milk"], ["mehl", "flour"], ["zitrone", "lemon"], ["limette", "lime"],
  ["karotte", "möhre", "carrot"], ["paprika", "capsicum", "bell pepper"], ["kichererbse", "chickpea"], ["linse", "lentil"], ["bohne", "bean"],
  ["speck", "pancetta", "bacon"], ["mais", "corn"], ["aubergine", "melanzani", "eggplant"], ["marille", "aprikose", "apricot"],
  ["banane", "banana"], ["kokos", "coconut"], ["schoko", "chocolate", "kuvertüre"], ["zucchini", "courgette"], ["kürbis", "pumpkin"],
  ["kohl", "cabbage", "kraut"], ["thunfisch", "tuna"], ["lachs", "salmon"], ["gurke", "cucumber"], ["butter"], ["tofu"], ["miso"]
];
function expand(w) { for (const g of SYN) if (g.some(x => w.includes(x) || x.includes(w))) return g; return [w]; }
function findFridge() {
  const have = $("#fridgein").value.trim(); if (!have) return; const incl = $("#fridgetry").checked;
  const pool = recipes.filter(r => incl || !r.totry);
  const ws = have.toLowerCase().split(/[,;\n]+/).map(w => w.trim()).filter(w => w.length >= 2);
  const res = pool.map(r => {
    const t = (r.ingredients || "").toLowerCase();
    const hit = ws.filter(w => expand(w).some(x => t.includes(x)));
    const total = lines(r.ingredients).length || 1;
    return { r, n: hit.length, share: hit.length / total, hit };
  }).filter(x => x.n).sort((a, b) => b.n - a.n || b.share - a.share).slice(0, 8);
  $("#fridgest").textContent = res.length ? "" : "Nothing in your box uses those yet. Try other words (German or English both work).";
  $("#fridgeres").innerHTML = res.map(({ r, hit }) => `<a class="fres" href="#r-${esc(r.id)}" data-fridgeopen><span class="cat">${esc(r.category || "Other")}</span>${r.totry ? '<span class="totry">To try</span>' : ""}<h3>${esc(r.title)}</h3><p>Uses ${esc(hit.join(", "))}</p></a>`).join("");
}
function openFridge() { $("#fridgeov").hidden = false; document.body.style.overflow = "hidden"; setTimeout(() => $("#fridgein").focus(), 30); }
function closeFridge() { $("#fridgeov").hidden = true; document.body.style.overflow = ""; }

/* ---------- routing ---------- */
function route() {
  const m = location.hash.match(/^#r-([A-Za-z0-9_-]+)$/);
  const r = m && recipes.find(x => x.id === m[1]);
  if (r && !selecting) { const changed = !current || current.id !== r.id; if (changed) { scale = 1; checked = new Set(); armed = false; logOpen = false; if (!tag) section = r.totry ? "totry" : "cooked"; } current = r; renderDetail(); $("#list").hidden = true; $("#detail").hidden = false; document.body.classList.add("detail"); if (changed) window.scrollTo(0, 0); }
  else { current = null; $("#detail").hidden = true; $("#list").hidden = false; document.body.classList.remove("detail"); renderList(); }
}
function showMsg(t) { $("#grid").innerHTML = `<p class="msg">${esc(t)}</p>`; }
function goList() { if (location.hash !== "#recipes") location.hash = "recipes"; else route(); window.scrollTo(0, 0); }

/* ---------- editor ---------- */
function openEditor(r) {
  editing = r; photoData = r?.photo || "";
  $("#ftitle").textContent = r ? "Edit recipe" : "New recipe";
  Fm("rtitle").value = r?.title || ""; Fm("category").value = CATS.includes(r?.category) ? r.category : (r ? "Other" : "Mains");
  Fm("servings").value = r?.servings || ""; Fm("time").value = r?.time || "";
  Fm("tags").value = (r?.tags || []).join(", "); Fm("ingredients").value = r?.ingredients || "";
  Fm("steps").value = r?.steps || ""; Fm("notes").value = r?.notes || ""; Fm("source").value = r?.source || "";
  Fm("totry").checked = r ? !!r.totry : section === "totry";
  Fm("prot").value = isNum(r?.prot) ? r.prot : ""; Fm("fib").value = isNum(r?.fib) ? r.fib : "";
  const showAuto = () => { const e = estimate(Fm("ingredients").value, +Fm("servings").value); Fm("prot").placeholder = e ? "auto " + e.p : ""; Fm("fib").placeholder = e ? "auto " + e.f : ""; $("#nutAuto").textContent = e ? `Estimate from ${e.matched} of ${e.total} ingredients. Leave empty to use it.` : "Add ingredients with amounts for an estimate."; };
  Fm("ingredients").oninput = showAuto; Fm("servings").oninput = showAuto; showAuto();
  if (!r && tag) Fm("tags").value = tag;
  Fm("paste").value = ""; $("#importStatus").textContent = ""; $("#saveStatus").textContent = "";
  $("#importBox").hidden = !!r;
  showPhoto(); $("#ov").hidden = false; document.body.style.overflow = "hidden";
  setTimeout(() => Fm(r ? "rtitle" : "paste").focus(), 30);
}
function closeEditor() { $("#ov").hidden = true; document.body.style.overflow = ""; editing = null; }
function showPhoto() { const p = $("#photoPrev"); const ok = okPhoto(photoData); p.hidden = !ok; if (ok) p.src = photoData; $("#photoRm").hidden = !ok; }
function save(e) {
  e.preventDefault(); if (!rcol) return;
  const id = editing?.id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 7));
  const doc = {
    ...(editing ? clean(editing) : {}),
    title: Fm("rtitle").value.trim() || "Untitled", category: Fm("category").value, servings: +Fm("servings").value || 0, time: +Fm("time").value || 0,
    tags: Fm("tags").value.split(",").map(t => t.trim()).filter(Boolean), ingredients: Fm("ingredients").value.trim(), steps: Fm("steps").value.trim(),
    notes: Fm("notes").value.trim(), source: Fm("source").value.trim(), photo: okPhoto(photoData) ? photoData : "", totry: Fm("totry").checked,
    fav: !!editing?.fav, created: editing?.created || Date.now(), updated: Date.now(),
    prot: Fm("prot").value === "" ? "" : +Fm("prot").value, fib: Fm("fib").value === "" ? "" : +Fm("fib").value
  };
  put(id, doc).catch(err => toast("Couldn't save (" + (err.code || "error") + ")"));
  closeEditor(); if (location.hash === "#r-" + id) { current = null; route(); } else location.hash = "r-" + id;
}
async function shrinkToData(f, max = 900) {
  const b = await createImageBitmap(f); const k = Math.min(1, max / Math.max(b.width, b.height));
  const c = document.createElement("canvas"); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
  c.getContext("2d").drawImage(b, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", .72);
}
/* paste parser: headings first, otherwise quantity lines become ingredients */
function parsePaste(t) {
  const L = t.split("\n").map(x => x.trim()).filter(Boolean);
  const H_ING = /^(zutaten|ingredients|ingredienti|für den teig|für die)\b/i, H_STEP = /^(zubereitung|method|instructions|directions|steps|preparation|anleitung|so geht'?s)\b/i;
  const H_NOTE = /^(tipps?|notes?|hinweis)\b/i;
  const QTY = /^([\d½¼¾⅓⅔]|ein[e]?\s|a\s|an\s|pinch|prise|etwas|some|handful|handvoll)/i;
  let title = "", ing = [], steps = [], notes = [], mode = "";
  let servings = 0, time = 0;
  for (const raw of L) {
    const l = raw.replace(/^[-•*·▢]\s*/, "");
    const sv = l.match(/(\d+)\s*(portionen|personen|servings|serves|stück|pieces)/i) || l.match(/(serves|für)\s*(\d+)/i);
    if (sv && l.length < 40) { servings = +(sv[1].match(/\d/) ? sv[1] : sv[2]); continue; }
    const tm = l.match(/(gesamt|total|zeit|time)[^\d]{0,15}(\d+)\s*(min|minuten|minutes|std|stunden|h)/i);
    if (tm && l.length < 50) { time = +tm[2] * (/^(std|stunden|h)/i.test(tm[3]) ? 60 : 1); continue; }
    if (H_ING.test(l) && l.length < 40) { mode = "ing"; continue; }
    if (H_STEP.test(l) && l.length < 40) { mode = "step"; continue; }
    if (H_NOTE.test(l) && l.length < 30) { mode = "note"; continue; }
    if (!title && !mode && !QTY.test(l) && l.length < 80) { title = l; continue; }
    if (mode === "ing") ing.push(l);
    else if (mode === "step") steps.push(l.replace(/^(\d+[.)]|schritt\s*\d+:?|step\s*\d+:?)\s*/i, ""));
    else if (mode === "note") notes.push(l);
    else if (QTY.test(l) && l.length < 70) ing.push(l);
    else steps.push(l.replace(/^\d+[.)]\s*/, ""));
  }
  return { title, ing, steps, notes, servings, time };
}
function importText() {
  const t = Fm("paste").value.trim(); if (!t) return;
  if (/^https?:\/\/\S+$/.test(t)) { Fm("source").value = t; $("#importStatus").textContent = "Links can't be read here. Saved it as the source. Paste the recipe text itself to fill the form."; return; }
  const p = parsePaste(t);
  if (p.title) Fm("rtitle").value = p.title;
  if (p.ing.length) Fm("ingredients").value = p.ing.join("\n");
  if (p.steps.length) Fm("steps").value = p.steps.join("\n");
  if (p.notes.length) Fm("notes").value = p.notes.join("\n");
  if (p.servings) Fm("servings").value = p.servings;
  if (p.time) Fm("time").value = p.time;
  $("#importStatus").textContent = `Found ${p.ing.length} ingredients and ${p.steps.length} steps. Check it over, then save.`;
}

/* ---------- favourites, tried, delete ---------- */
function toggleFav() { const r = current; if (!r) return; setDocR(r, { fav: !r.fav }); renderDetail(); }
function markTried() { const r = current; if (!r) return; setDocR(r, { totry: false }); section = "cooked"; renderDetail(); }
function del() {
  const r = current; if (!r) return;
  if (!armed) { armed = true; renderDetail(); setTimeout(() => { if (armed) { armed = false; if (current === r) renderDetail(); } }, 4000); return; }
  armed = false; F.deleteDoc(F.doc(rcol, r.id)).catch(() => {}); recipes = recipes.filter(x => x.id !== r.id); goList();
}

/* ---------- import from the Claude recipe box export ---------- */
/* shrink a stored photo so each recipe stays well under Firestore's size limit */
async function fitPhoto(p) {
  if (!okPhoto(p)) return "";
  if (p.length < 280000) return p;
  try {
    const im = new Image(); im.src = p; await im.decode();
    const k = Math.min(1, 800 / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
    const out = c.toDataURL("image/jpeg", .66);
    return out.length < 700000 ? out : "";
  } catch (e) { return ""; }
}
function impMsg(t) { const el = $("#impMsg"); el.textContent = t; el.hidden = !t; }
async function importBox(file) {
  let j;
  impMsg("Reading the file…");
  try { j = JSON.parse(await file.text()); }
  catch (e) { impMsg("That file couldn't be read. Make sure it's the recipe-box-export.json file (" + (e.message || "error") + ")."); return; }
  const list = (Array.isArray(j) ? j : j.recipes || []).filter(x => x && x.id && x.title);
  if (!list.length) { impMsg("No recipes found in that file."); return; }
  const fails = []; let n = 0;
  for (const r of list) {
    n++; impMsg(`Importing ${n} of ${list.length}: ${r.title}`);
    const d = clean(r); d.photo = await fitPhoto(d.photo);
    const id = String(r.id);
    // show it straight away, whatever the connection does
    const i = recipes.findIndex(x => x.id === id); const rec = { ...d, id }; if (i >= 0) recipes[i] = rec; else recipes.push(rec);
    const w = put(id, d).catch(e => { fails.push(r.title + " (" + (e.code || "error") + ")"); impMsg(`Couldn't save: ${fails.join(", ")}`); });
    await Promise.race([w, new Promise(res => setTimeout(res, 1500))]);
  }
  loaded = true; route();
  impMsg(fails.length ? `Imported ${list.length - fails.length} of ${list.length}. Couldn't save: ${fails.join(", ")}` : `${list.length} recipes imported. On a weak connection they finish syncing in the background, so keep the app open for a minute.`);
  setTimeout(() => { if (!fails.length) impMsg(""); }, 15000);
}

/* ---------- shopping list (combined without Claude) ---------- */
const UNITS = { g: ["g", "gramm", "gr"], kg: ["kg"], dkg: ["dkg", "dag"], ml: ["ml"], l: ["l", "liter", "litre"], cl: ["cl"], dl: ["dl"], EL: ["el", "tbsp", "tbs", "esslöffel", "tablespoon", "tablespoons"], TL: ["tl", "tsp", "teelöffel", "kaffeelöffel", "teaspoon", "teaspoons"], Pkg: ["pkg", "pkg.", "packung", "päckchen"], Dose: ["dose", "dosen", "can", "cans"], Bund: ["bund", "bunch"], Prise: ["prise", "pinch"], Zehe: ["zehe", "zehen", "clove", "cloves"] };
const unitOf = w => { w = (w || "").toLowerCase().replace(/\.$/, ""); for (const [u, a] of Object.entries(UNITS)) if (a.includes(w)) return u; return ""; };
const PANTRY = /\b(salz|salt|pfeffer|pepper|öl|oil|olivenöl|essig|vinegar|zucker|sugar|mehl|flour|zimt|cinnamon|paprikapulver|kreuzkümmel|cumin|oregano|muskat|nutmeg|chili|backpulver|natron|baking|vanille|vanilla|sojasauce|soy sauce|fischsauce|fish sauce|lorbeer|bay)\b/i;
function parseIng(l, k) {
  const m = l.match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?|[½¼¾⅓⅔])(?:\s*(?:-|–|to|bis)\s*(\d+(?:[.,]\d+)?))?\s*([A-Za-zäöüÄÖÜ.]+)?\s*(.*)$/);
  if (!m) return { name: l, qty: 0, unit: "" };
  let qty = num(m[1]) * k, unit = unitOf(m[3]), name = unit ? m[4] : ((m[3] || "") + " " + m[4]).trim();
  if (unit === "kg") { qty *= 1000; unit = "g"; } if (unit === "dkg") { qty *= 10; unit = "g"; }
  if (unit === "l") { qty *= 1000; unit = "ml"; } if (unit === "dl") { qty *= 100; unit = "ml"; } if (unit === "cl") { qty *= 10; unit = "ml"; }
  return { name: name.trim(), qty, unit };
}
const keyName = n => n.toLowerCase().replace(/\(.*?\)/g, "").split(",")[0].replace(/\s+/g, " ").trim();
function combine(rs) {
  const map = new Map(), pantry = new Set();
  for (const { r, v } of rs) {
    const k = r.servings ? v / r.servings : v;
    for (const l of lines(r.ingredients)) {
      const p = parseIng(l, k), key = keyName(p.name);
      if (!key) continue;
      if (PANTRY.test(key) && (!p.qty || ["EL", "TL", "Prise", ""].includes(p.unit))) { pantry.add(p.name.split(",")[0].trim()); continue; }
      const id = key + "|" + p.unit;
      const cur = map.get(id) || { name: p.name.split(",")[0].trim(), unit: p.unit, qty: 0, noQty: false };
      if (p.qty) cur.qty += p.qty; else cur.noQty = true;
      map.set(id, cur);
    }
  }
  const items = [...map.values()].sort((a, b) => a.name.localeCompare(b.name)).map(x => {
    if (!x.qty) return x.name;
    const q = x.unit === "g" && x.qty >= 1000 ? fmt(x.qty / 1000) + " kg" : x.unit === "ml" && x.qty >= 1000 ? fmt(x.qty / 1000) + " l" : fmt(x.qty) + (x.unit ? " " + x.unit : "");
    return q + " " + x.name;
  });
  const sections = [{ name: "To buy", items }];
  if (pantry.size) sections.push({ name: "Check the pantry", items: [...pantry].sort((a, b) => a.localeCompare(b)) });
  return sections;
}
function openShop() { shopStage = "view"; renderShop(); $("#shopov").hidden = false; document.body.style.overflow = "hidden"; }
function closeShop() { $("#shopov").hidden = true; document.body.style.overflow = ""; }
function startPicking() { closeShop(); selecting = true; picked = new Set(); document.body.classList.add("selecting"); $("#shopbar").hidden = false; updBar(); goList(); }
function stopPicking() { selecting = false; document.body.classList.remove("selecting"); $("#shopbar").hidden = true; renderList(); }
function updBar() { $("#shopn").textContent = picked.size ? `${picked.size} recipe${picked.size === 1 ? "" : "s"} picked` : "Tap the recipes you're cooking"; $("[data-shopnext]").disabled = !picked.size; }
function listText() { return (shopList.sections || []).map(s => s.name + "\n" + s.items.map(i => "- " + i).join("\n")).join("\n\n"); }
function renderShop() {
  const b = $("#shopbody");
  if (shopStage === "servings") {
    const rs = [...picked].map(id => recipes.find(r => r.id === id)).filter(Boolean);
    b.innerHTML = `<p class="meta">How many are you cooking for? Set the servings for each recipe, or a multiplier for recipes without servings.</p>
    ${rs.map(r => `<div class="srow"><div><b>${esc(r.title)}</b><small>${r.servings ? `recipe makes ${r.servings} servings` : "no servings set, amount is a multiplier"}</small></div><input type="number" min="0" step="any" inputmode="decimal" data-sv="${esc(r.id)}" value="${r.servings || 1}" aria-label="${r.servings ? "Servings" : "Multiplier"} for ${esc(r.title)}"></div>`).join("")}
    <div class="foot"><button class="btn ghost" data-shopback>Back</button><button class="btn primary" data-shopbuild>Build list</button></div>`; return;
  }
  if (!shopList) { b.innerHTML = `<p class="meta">Pick the recipes you're cooking, set how many people, and get one combined list.</p><div class="foot"><button class="btn primary" data-shoppick>Pick recipes</button></div>`; return; }
  const ck = new Set(shopList.checked || []);
  b.innerHTML = `<p class="meta">For: ${esc((shopList.recipes || []).map(r => r.title + (r.amount ? ` (${r.amount})` : "")).join(", "))}</p>
  <div class="slist">${(shopList.sections || []).map((s, si) => `<h3>${esc(s.name)}</h3><ul class="ing">${s.items.map((it, ii) => `<li><label><input type="checkbox" data-sk="${si}-${ii}" ${ck.has(si + "-" + ii) ? "checked" : ""}><span>${esc(it)}</span></label></li>`).join("")}</ul>`).join("")}</div>
  <p class="status" id="shopStatus"></p>
  <div class="foot"><button class="btn ghost danger" data-shopdel>Delete list</button><button class="btn ghost" data-shopcopy>Copy</button><button class="btn primary" data-shoppick>New list</button></div>`;
}
function buildShop() {
  const rs = [...picked].map(id => recipes.find(r => r.id === id)).filter(Boolean).map(r => { const v = +document.querySelector(`[data-sv="${r.id}"]`).value || 0; return { r, v }; });
  shopList = { sections: combine(rs), checked: [], recipes: rs.map(({ r, v }) => ({ title: r.title, amount: r.servings ? v + " servings" : (v !== 1 ? "x" + v : "") })), created: Date.now() };
  F.setDoc(shopRef, shopList).catch(() => {});
  stopPicking(); shopStage = "view"; renderShop(); $("#shopov").hidden = false;
}
function saveShopChecks() { clearTimeout(shopSaveT); shopSaveT = setTimeout(() => { if (shopList) F.setDoc(shopRef, shopList).catch(() => {}); }, 700); }

/* ---------- cooking mode ---------- */
const DUR = /(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|bis|to|or|oder)\s*(\d+(?:[.,]\d+)?))?\s*(Minuten|Minute|Min\.?|minutes|minute|mins?|Stunden|Stunde|Std\.?|hours|hour|hrs?)(?![a-zäöü])/i;
function dur(s) { const m = s.match(DUR); if (!m) return 0; let n = parseFloat(m[1].replace(",", ".")); if (/^(st|h)/i.test(m[3])) n *= 60; return Math.round(n * 60); }
const mmss = s => { const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0"); };
const fmtDur = s => s >= 3600 ? fmt(s / 3600) + " h" : Math.round(s / 60) + " min";
function sig(r) { let h = 0; const s = (r.ingredients || "") + "|" + (r.steps || ""); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return String(h); }
const STOP = new Set("fein feine feinen gehackt gewürfelt gerieben geriebener frisch frische frischer frisches klein kleine kleiner kleines große großer großes gewaschen abgespült abgetropft optional etwas nach geschmack oder und with fresh freshly chopped finely minced grated large small medium about plus extra serve serving taste roughly sliced diced drained rinsed packed into pieces halved beaten dose dosen bund handvoll zweig zweige stück prise cups cloves clove zehen zehe garnieren servieren bestäuben vergine unsalted ungesalzen ungesalzene kalte kalt warm lauwarm weich reife reifer reif gute guter qualität good quality each eine einer einen ganz ganze whole some trocken trockener dried getrocknet getrockneter".split(" "));
const kw = l => l.toLowerCase().replace(/\(.*?\)/g, " ").replace(/^[\d\s.,\/½¼¾⅓⅔-]+/, "").split(/[^a-zäöüß]+/).filter(w => w.length >= 4 && !STOP.has(w));
function guessMap(r, steps) { const ing = lines(r.ingredients).map(kw); return steps.map(s => { const t = s.toLowerCase(), sw = t.split(/[^a-zäöüß]+/).filter(w => w.length >= 5 && !STOP.has(w)); return ing.map((k, i) => k.some(w => t.includes(w) || sw.some(x => w.includes(x))) ? i : -1).filter(i => i >= 0); }); }
function openCook() {
  cook = { i: 0, steps: lines(current.steps).map(s => s.replace(/^\d+[.)]\s*/, "")) }; if (!cook.steps.length) return;
  cookR = current; cookAll = false; const c = current.stepIng;
  if (c && c.sig === sig(current) && Array.isArray(c.map) && c.map.length === cook.steps.length) cookMap = c.map.map(x => String(x).split(",").filter(Boolean).map(Number));
  else cookMap = guessMap(current, cook.steps);
  $("#ctitle").textContent = current.title; renderCook(); $("#cook").hidden = false; document.body.style.overflow = "hidden";
  try { navigator.wakeLock && navigator.wakeLock.request("screen").then(w => wake = w).catch(() => {}); } catch (e) {}
}
function closeCook() { $("#cook").hidden = true; document.body.style.overflow = ""; stopTimer(); try { wake && wake.release(); } catch (e) {} wake = null; renderDetail(); }
function renderCook() {
  const n = cook.steps.length, s = cook.steps[cook.i], d = dur(s);
  $("#cstepno").textContent = `Step ${cook.i + 1} of ${n}`; $("#cstep").textContent = s;
  $("#ctimerbtn").innerHTML = d ? `<button class="btn" data-timer="${d}">Start ${fmtDur(d)} timer</button>` : "";
  $("[data-cprev]").disabled = cook.i === 0; $("[data-cnext]").textContent = cook.i === n - 1 ? "Done" : "Next step";
  const all = lines(current.ingredients), idx = cookAll ? all.map((_, i) => i) : (cookMap[cook.i] || []);
  $("#cing").innerHTML = idx.length ? idx.map(i => ingLi(all[i], i)).join("") : `<li class="meta" style="padding:10px 0;border:0">No ingredients matched to this step. Tap “Show all ingredients”.</li>`;
  $("#cingsum").textContent = cookAll ? "All ingredients" : "Ingredients for this step"; $("#cookallbtn").textContent = cookAll ? "Only this step" : "Show all ingredients"; $(".cing").open = true; $(".cbodyc").scrollTop = 0;
}
function startTimer(sec) { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch (e) {} timer = { end: Date.now() + sec * 1000, done: false }; clearInterval(tick); tick = setInterval(tickFn, 500); tickFn(); }
function stopTimer() { timer = null; clearInterval(tick); const el = $("#ctimer"); el.hidden = true; el.classList.remove("ring"); }
function tickFn() {
  const el = $("#ctimer"); if (!timer) { el.hidden = true; return; } const left = Math.max(0, Math.round((timer.end - Date.now()) / 1000)); el.hidden = false;
  if (left === 0) { if (!timer.done) { timer.done = true; beep(); try { navigator.vibrate && navigator.vibrate([300, 150, 300]); } catch (e) {} } el.classList.add("ring"); el.innerHTML = `<b>Time's up</b><button class="linkbtn" data-timerstop>OK</button>`; }
  else { el.classList.remove("ring"); el.innerHTML = `<b>${mmss(left)}</b><button class="linkbtn" data-timerstop>Stop</button>`; }
}
function beep() { if (!actx) return; try { for (let k = 0; k < 4; k++) { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(actx.destination); const t = actx.currentTime + k * .45; g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.3, t + .02); g.gain.exponentialRampToValueAtTime(.0001, t + .35); o.start(t); o.stop(t + .4); } } catch (e) {} }

/* ---------- events ---------- */
$("#catSel").innerHTML = CATS.map(c => `<option>${c}</option>`).join("");
$("#form").addEventListener("submit", save);
$("#importBtn").addEventListener("click", importText);
$("#search").addEventListener("input", e => { q = e.target.value; if (current) goList(); else renderList(); });
$("#boxIn").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; if (f) importBox(f); });
window.addEventListener("hashchange", route);
document.addEventListener("keydown", e => {
  if (!$("#cook").hidden) { if (e.key === "Escape") closeCook(); else if (e.key === "ArrowRight" && cook.i < cook.steps.length - 1) { cook.i++; renderCook(); } else if (e.key === "ArrowLeft" && cook.i > 0) { cook.i--; renderCook(); } return; }
  if (e.key === "Escape" && !$("#pickov").hidden) { closePick(); return; }
  if (e.key === "Escape" && !$("#planov").hidden) { closePlan(); return; }
  if (e.key === "Escape") { if (!$("#copyov").hidden) $("#copyov").hidden = true; else if (!$("#fridgeov").hidden) closeFridge(); else if (!$("#ov").hidden) closeEditor(); else if (!$("#shopov").hidden) closeShop(); }
});
$("#ov").addEventListener("click", e => { if (e.target.id === "ov") closeEditor(); });
$("#shopov").addEventListener("click", e => { if (e.target.id === "shopov") closeShop(); });
$("#fridgeov").addEventListener("click", e => { if (e.target.id === "fridgeov") closeFridge(); });
$("#copyov").addEventListener("click", e => { if (e.target.id === "copyov") $("#copyov").hidden = true; });
$("#planov").addEventListener("click", e => { if (e.target.id === "planov") closePlan(); });
$("#pickov").addEventListener("click", e => { if (e.target.id === "pickov") closePick(); });
$("#pickSearch").addEventListener("input", drawPick);
document.addEventListener("change", e => { const m = e.target.dataset && e.target.dataset.mealsv; if (!m) return; const [di, mi] = m.split("-").map(Number); setMealSv(di, mi, +e.target.value || 0); });
$("#fridgein").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); findFridge(); } });
document.addEventListener("change", e => {
  const d = e.target.dataset || {};
  if (d.i !== undefined) { e.target.checked ? checked.add(+d.i) : checked.delete(+d.i); }
  else if (d.sk && shopList) { const s = new Set(shopList.checked || []); e.target.checked ? s.add(d.sk) : s.delete(d.sk); shopList.checked = [...s]; saveShopChecks(); }
});
$("#photoIn").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return; $("#saveStatus").textContent = "Preparing photo…";
  try { photoData = await shrinkToData(f); showPhoto(); $("#saveStatus").textContent = ""; } catch (err) { $("#saveStatus").textContent = "That photo couldn't be read. Try a JPEG or PNG."; }
});
$("#photoRm").addEventListener("click", () => { photoData = ""; showPhoto(); });
document.addEventListener("click", async e => {
  const t = e.target.closest("button,a"); if (!t) return;
  if (t.matches("[data-new]")) openEditor(null);
  else if (t.matches("[data-importbox]")) $("#boxIn").click();
  else if (t.matches("[data-close]")) closeEditor();
  else if (t.matches("[data-sec]")) { section = t.dataset.sec; tag = null; cat = "All"; favOnly = false; goList(); }
  else if (t.matches("[data-cat]")) { cat = t.dataset.cat; renderList(); }
  else if (t.matches("[data-tag]")) { const v = t.dataset.tag; tag = (tag === v && !current) ? null : v; goList(); }
  else if (t.matches("[data-cleartag]")) { tag = null; renderList(); }
  else if (t.matches("[data-favonly]")) { favOnly = !favOnly; renderList(); }
  else if (t.matches("[data-pick]")) { const id = t.dataset.pick; picked.has(id) ? picked.delete(id) : picked.add(id); updBar(); renderList(); }
  else if (t.matches("[data-edit]")) openEditor(current);
  else if (t.matches("[data-favt]")) toggleFav();
  else if (t.matches("[data-tried]")) markTried();
  else if (t.matches("[data-del]")) del();
  else if (t.matches("[data-sc]")) { const base = +current.servings; const n = Math.max(1, Math.round(base * scale) + (+t.dataset.sc)); scale = n / base; renderDetail(); }
  else if (t.matches("[data-shop]")) openShop();
  else if (t.matches("[data-shopclose]")) closeShop();
  else if (t.matches("[data-shoppick]")) startPicking();
  else if (t.matches("[data-shopcancel]")) stopPicking();
  else if (t.matches("[data-shopnext]")) { shopStage = "servings"; renderShop(); $("#shopov").hidden = false; document.body.style.overflow = "hidden"; }
  else if (t.matches("[data-shopback]")) closeShop();
  else if (t.matches("[data-shopbuild]")) buildShop();
  else if (t.matches("[data-shopcopy]")) { const st = $("#shopStatus"); try { await navigator.clipboard.writeText(listText()); st.textContent = "Copied. Paste it into Notes or a message."; } catch (err) { st.textContent = "Copying didn't work. Long-press the list to select it."; } }
  else if (t.matches("[data-shopdel]")) { if (t.dataset.armed) { shopList = null; F.deleteDoc(shopRef).catch(() => {}); renderShop(); } else { t.dataset.armed = "1"; t.textContent = "Tap again to delete"; } }
  else if (t.matches("[data-cook]")) openCook();
  else if (t.matches("[data-copy]")) copyRecipe();
  else if (t.matches("[data-copyclose]")) $("#copyov").hidden = true;
  else if (t.matches("[data-logopen]")) openLog();
  else if (t.matches("[data-logcancel]")) { logOpen = false; renderDetail(); }
  else if (t.matches("[data-logsave]")) saveLog();
  else if (t.matches("[data-logdel]")) delLog(t);
  else if (t.matches("[data-plan]")) openPlan(null);
  else if (t.matches("[data-planit]")) openPlan(current);
  else if (t.matches("[data-planclose]")) closePlan();
  else if (t.matches("[data-wk]")) { const d = +t.dataset.wk; wkOff = d ? wkOff + d : 0; subPlan(); }
  else if (t.matches("[data-ftag]")) { const on = t.getAttribute("aria-pressed") !== "true"; document.querySelectorAll("[data-ftag]").forEach(b => b.setAttribute("aria-pressed", "false")); t.setAttribute("aria-pressed", String(on)); }
  else if (t.matches("[data-ftagcycle]")) { const [di, mi] = t.dataset.ftagcycle.split("-").map(Number); const list = [...(plan.days[di] || [])]; const x = list[mi]; if (x) { const nx = { "": "prep", prep: "out", out: "" }[x.tag || ""]; list[mi] = { ...x, tag: nx }; plan.days = { ...plan.days, [di]: list }; savePlan(); toast(nx === "prep" ? "Labelled: Meal prep" : nx === "out" ? "Labelled: Dining out" : "Label removed"); } }
  else if (t.matches("[data-nutset]")) { const el = $("#nutWeek"); el.innerHTML = `<form class="nutform" id="nutForm"><label class="f">Protein per day (g)<input id="ntP" type="number" min="0" value="${nutT.p}" inputmode="numeric"></label><label class="f">Fibre per day (g)<input id="ntF" type="number" min="0" value="${nutT.f}" inputmode="numeric"></label><button class="btn primary" type="submit">Save</button></form>`; $("#nutForm").onsubmit = ev => { ev.preventDefault(); nutT = { p: +$("#ntP").value || 60, f: +$("#ntF").value || 30 }; F.setDoc(F.doc(fdb, "users", uid), { nut: nutT }, { merge: true }).catch(() => {}); drawPlan(); }; }
  else if (t.matches("[data-leftover]")) { const [di, mi] = t.dataset.leftover.split("-").map(Number); startLeftovers(di, mi); }
  else if (t.matches("[data-pendcancel]")) { pending = null; drawPlan(); }
  else if (t.matches("[data-dayadd]")) { const [d, sl] = t.dataset.dayadd.split("|"); const di = +d; pickSlot = SLOTS[sl] ? sl : "dinner"; if (pending) addMeal(di, pending, pickSlot); else openPick(di); }
  else if (t.matches("[data-mealdel]")) { const [di, mi] = t.dataset.mealdel.split("-").map(Number); delMeal(di, mi); }
  else if (t.matches("[data-pickclose]")) closePick();
  else if (t.matches("[data-pickid]")) { const r = recipes.find(x => x.id === t.dataset.pickid); if (r) { addMeal(pickDay, r); closePick(); } }
  else if (t.matches("[data-planshop]")) planShop();
  else if (t.matches("[data-mealopen]")) closePlan();
  else if (t.matches("[data-fridge]")) openFridge();
  else if (t.matches("[data-fridgeclose]")) closeFridge();
  else if (t.matches("[data-fridgego]")) findFridge();
  else if (t.matches("[data-fridgeopen]")) closeFridge();
  else if (t.matches("[data-cookall]")) { cookAll = !cookAll; renderCook(); }
  else if (t.matches("[data-cookclose]")) closeCook();
  else if (t.matches("[data-cprev]")) { if (cook.i > 0) { cook.i--; renderCook(); } }
  else if (t.matches("[data-cnext]")) { if (cook.i < cook.steps.length - 1) { cook.i++; renderCook(); } else { closeCook(); openLog(); } }
  else if (t.matches("[data-timer]")) startTimer(+t.dataset.timer);
  else if (t.matches("[data-timerstop]")) stopTimer();
});


/* ---------- week plan ---------- */
const DAYN = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
let wkOff = 0, plan = { days: {} }, planUnsub = null, pending = null, pickDay = 0, pickSlot = "dinner";
const SLOTS = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner" };
const isoD = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
function monday(off) { const d = new Date(); d.setHours(12, 0, 0, 0); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd + off * 7); return d; }
const wkKey = () => isoD(monday(wkOff));
const planRef = () => F.doc(fdb, "users", uid, "plans", wkKey());
function subPlan() {
  if (planUnsub) planUnsub();
  plan = { days: {} }; drawPlan();
  planUnsub = F.onSnapshot(planRef(), s => { plan = s.data() || { days: {} }; if (!plan.days) plan.days = {}; drawPlan(); }, () => {});
}
function savePlan() { F.setDoc(planRef(), { days: plan.days, updated: Date.now() }).catch(() => toast("Couldn't save the plan")); drawPlan(); }
function openPlan(r) {
  pending = r || null; $("#planov").hidden = false; document.body.style.overflow = "hidden";
  if (!planUnsub) subPlan(); else drawPlan();
}
function closePlan() { $("#planov").hidden = true; document.body.style.overflow = ""; pending = null; }
const neid = () => "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const SLOTSHORT = { breakfast: "breakfast", lunch: "lunch", dinner: "dinner" };
function allEntries() { const out = []; Object.entries(plan.days).forEach(([di, list]) => (list || []).forEach((x, mi) => out.push({ x, di: +di, mi }))); return out; }
function drawPlan() {
  const m = monday(wkOff), sun = new Date(m); sun.setDate(m.getDate() + 6);
  const f = d => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  $("#wkLabel").textContent = (wkOff === 0 ? "This week · " : wkOff === 1 ? "Next week · " : wkOff === -1 ? "Last week · " : "") + f(m) + " – " + f(sun);
  $("#planHint").innerHTML = pending ? (pending.prep ? `Where are you eating the leftovers of <b>${esc(pending.title)}</b>? Tap “+ Here”. <button type="button" class="linkbtn" data-pendcancel>Done</button>` : `Pick a day and meal for <b>${esc(pending.title)}</b>. <button type="button" class="linkbtn" data-pendcancel>Cancel</button>`) : "";
  const today = isoD(new Date()), ents = allEntries();
  const prepCount = eid => ents.filter(e => e.x.prepOf === eid).length;
  const findCook = eid => ents.find(e => e.x.eid === eid);
  $("#planDays").innerHTML = DAYN.map((n, di) => {
    const d = new Date(m); d.setDate(m.getDate() + di);
    const meals = plan.days[di] || [];
    const mealRow = (x, mi) => {
      const del = `<button type="button" class="mx" data-mealdel="${di}-${mi}" aria-label="Remove">×</button>`;
      if (x.prepOf) {
        const c = findCook(x.prepOf);
        return `<div class="meal prep"><span class="t">${x.rid ? `<a href="#r-${esc(x.rid)}" data-mealopen>${esc(x.title)}</a>` : esc(x.title)}<small>Meal prep${c ? ` · cooked ${DAYN[c.di].slice(0, 3)} ${SLOTSHORT[c.x.slot] || ""}` : ""}</small></span>${del}</div>`;
      }
      if (!x.id) { const tg = x.tag === "prep" ? `<small class="tg prep">Meal prep</small>` : x.tag === "out" ? `<small class="tg out">Dining out</small>` : ""; const nv = isNum(x.p) || isNum(x.f) ? `<small>${isNum(x.p) ? x.p + " g protein" : ""}${isNum(x.p) && isNum(x.f) ? " · " : ""}${isNum(x.f) ? x.f + " g fibre" : ""}</small>` : ""; return `<div class="meal free"><span class="t">${esc(x.title)}${tg || nv ? `<span class="tgrow">${tg}${nv}<button type="button" class="tgbtn" data-ftagcycle="${di}-${mi}">Label</button></span>` : `<span class="tgrow"><button type="button" class="tgbtn" data-ftagcycle="${di}-${mi}">Label</button></span>`}</span>${del}</div>`; }
      const r = recipes.find(y => y.id === x.id);
      const sv = +x.sv || 0, left = Math.max(0, Math.round(sv) - 1), planned = x.eid ? prepCount(x.eid) : 0;
      const lo = left >= 1 ? `<button type="button" class="leftbtn" data-leftover="${di}-${mi}">${planned >= left ? `All ${Math.round(sv)} portions planned` : planned ? `Leftovers ${planned} of ${left} planned` : `Plan leftovers (${left})`}</button>` : "";
      return `<div class="meal"><span class="t"><a href="#r-${esc(x.id)}" data-mealopen>${esc(r ? r.title : x.title || "Deleted recipe")}</a>${lo}</span><input type="number" min="0" step="any" inputmode="decimal" data-mealsv="${di}-${mi}" value="${esc(x.sv)}" aria-label="${r && r.servings ? "Servings you cook" : "Multiplier"}" title="${r && r.servings ? "Servings you cook" : "Multiplier"}">${del}</div>`;
    };
    const idx = meals.map((x, mi) => [x, mi]);
    const addLabel = pending ? "+ Here" : "+";
    const slotHtml = (k, label) => { const rows = idx.filter(([x]) => (x.slot || "") === k); return `<div class="slot"><span class="slotlab">${label}</span><div class="slotmeals">${rows.map(([x, mi]) => mealRow(x, mi)).join("") || `<span class="slotempty"></span>`}</div><button type="button" class="slotadd${pending ? " here" : ""}" data-dayadd="${di}|${k}" aria-label="Add ${label.toLowerCase()} on ${n}">${addLabel}</button></div>`; };
    const other = idx.filter(([x]) => !SLOTS[x.slot]);
    const dn = dayNut(meals);
    return `<div class="day${isoD(d) === today ? " today" : ""}"><div class="dayhead"><b>${n}<span>${f(d)}</span></b>${dn.count ? `<span class="dnut">${nutPill(dn)}</span>` : ""}</div>
    ${Object.entries(SLOTS).map(([k, v]) => slotHtml(k, v)).join("")}${other.length ? `<div class="slot"><span class="slotlab">Other</span><div class="slotmeals">${other.map(([x, mi]) => mealRow(x, mi)).join("")}</div><span></span></div>` : ""}</div>`;
  }).join("");
  drawNutWeek(); snapshotNut();
}
function entryNut(x) {
  if (x.prepOf || x.id) { const r = recipes.find(y => y.id === (x.id || x.rid)); const n = nutOf(r); return n ? { p: n.p, f: n.f, est: n.auto } : null; }
  if (isNum(x.p) || isNum(x.f)) return { p: +x.p || 0, f: +x.f || 0, est: false };
  return null;
}
function dayNut(list) { let p = 0, f = 0, est = false, miss = 0, count = 0; (list || []).forEach(x => { const n = entryNut(x); if (n) { p += n.p; f += n.f; est = est || n.est; count++; } else miss++; }); return { p, f, est, miss, count }; }
const nutPill = d => `<span class="np" title="Protein">${d.est ? "~" : ""}${d.p} g P</span><span class="nbar"><span style="width:${Math.min(100, d.p / nutT.p * 100)}%"></span></span><span class="nf" title="Fibre">${d.est ? "~" : ""}${d.f} g F</span><span class="nbar f"><span style="width:${Math.min(100, d.f / nutT.f * 100)}%"></span></span>${d.miss ? `<span class="nmiss" title="Meals without values">+${d.miss}?</span>` : ""}`;
function drawNutWeek() {
  const days = DAYN.map((_, di) => dayNut(plan.days[di])).filter(d => d.count);
  const el = $("#nutWeek");
  if (!days.length) { el.innerHTML = `<p class="meta" style="margin:6px 0">Protein and fibre appear here once meals are planned. Targets: ${nutT.p} g protein · ${nutT.f} g fibre per day <button type="button" class="linkbtn" data-nutset>Change</button></p>`; return; }
  const ap = Math.round(days.reduce((s, d) => s + d.p, 0) / days.length), af = Math.round(days.reduce((s, d) => s + d.f, 0) / days.length);
  el.innerHTML = `<div class="nutsum"><div><b>~${ap} g</b><span>protein per planned day · target ${nutT.p} g</span></div><div><b>~${af} g</b><span>fibre per planned day · target ${nutT.f} g</span></div></div><p class="meta" style="margin:4px 0 0;font-size:12.5px">Rough estimates from recipe ingredients. Meals without values (like dining out) aren't counted. <button type="button" class="linkbtn" data-nutset>Change targets</button></p>`;
}
let snapT = null;
function snapshotNut() {
  // keep a copy of each meal's values in the plan, so the Home page can show day totals
  let changed = false;
  const days = {};
  Object.entries(plan.days).forEach(([di, list]) => { days[di] = (list || []).map(x => { const n = entryNut(x); const np = n ? n.p : null, nf = n ? n.f : null; if (x.np !== np || x.nf !== nf) { changed = true; return { ...x, np, nf }; } return x; }); });
  if (!changed) return;
  plan.days = days; clearTimeout(snapT); snapT = setTimeout(() => F.setDoc(planRef(), { days: plan.days, updated: Date.now() }).catch(() => {}), 600);
}
function addMeal(di, r, slot = pickSlot) {
  const list = [...(plan.days[di] || [])];
  if (r.prep) {
    list.push({ eid: neid(), prepOf: r.cookEid, rid: r.rid || "", id: "", title: r.title, slot });
    plan.days = { ...plan.days, [di]: list };
    const done = allEntries().filter(e => e.x.prepOf === r.cookEid).length;
    if (done >= r.left) { toast(`All leftovers of ${r.title} planned`); pending = null; } else toast(`Leftover ${done} of ${r.left} planned. Tap another “+ Here”, or Done.`);
    savePlan(); return;
  }
  list.push({ eid: neid(), id: r.id, title: r.title, sv: +r.servings || 1, slot });
  plan.days = { ...plan.days, [di]: list };
  if (pending) { toast(`Added to ${DAYN[di]}, ${SLOTS[slot].toLowerCase()}`); pending = null; }
  savePlan();
}
function startLeftovers(di, mi) {
  const list = [...(plan.days[di] || [])], x = list[mi]; if (!x) return;
  if (!x.eid) { list[mi] = { ...x, eid: neid() }; plan.days = { ...plan.days, [di]: list }; F.setDoc(planRef(), { days: plan.days, updated: Date.now() }).catch(() => {}); }
  const c = list[mi], r = recipes.find(y => y.id === c.id);
  pending = { prep: true, cookEid: c.eid, rid: c.id, title: r ? r.title : c.title, left: Math.max(1, Math.round(+c.sv || 0) - 1) };
  drawPlan(); $("#planHint").scrollIntoView({ behavior: "smooth", block: "center" });
}
function delMeal(di, mi) { const list = [...(plan.days[di] || [])]; list.splice(mi, 1); plan.days = { ...plan.days, [di]: list }; savePlan(); }
function setMealSv(di, mi, v) { const list = [...(plan.days[di] || [])]; if (!list[mi]) return; list[mi] = { ...list[mi], sv: v }; plan.days = { ...plan.days, [di]: list }; F.setDoc(planRef(), { days: plan.days, updated: Date.now() }).catch(() => {}); }
function openPick(di) { document.querySelectorAll("[data-ftag]").forEach(b => b.setAttribute("aria-pressed", "false")); $("#freeP").value = ""; $("#freeF").value = ""; pickDay = di; $("#pickTitle").textContent = `${SLOTS[pickSlot]} on ${DAYN[di]}`; $("#pickSearch").value = ""; $("#freeIn").value = ""; drawPick(); $("#pickov").hidden = false; setTimeout(() => $("#freeIn").focus(), 30); }
$("#freeForm").addEventListener("submit", e => {
  e.preventDefault(); const t = $("#freeIn").value.trim(); if (!t) return;
  const tagB = document.querySelector("[data-ftag][aria-pressed=true]"), fp = $("#freeP").value, ff = $("#freeF").value;
  const list = [...(plan.days[pickDay] || [])]; list.push({ eid: neid(), id: "", title: t, sv: 0, slot: pickSlot, tag: tagB ? tagB.dataset.ftag : "", p: fp === "" ? "" : +fp, f: ff === "" ? "" : +ff });
  plan.days = { ...plan.days, [pickDay]: list }; savePlan(); closePick();
});
function closePick() { $("#pickov").hidden = true; }
function drawPick() {
  const t = $("#pickSearch").value.toLowerCase().trim();
  const l = recipes.filter(r => !t || [r.title, r.ingredients, (r.tags || []).join(" ")].join(" ").toLowerCase().includes(t)).sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0) || a.title.localeCompare(b.title));
  $("#pickList").innerHTML = l.map(r => `<button type="button" class="pickrow" data-pickid="${esc(r.id)}">${img(r.photo) || `<span class="sw" style="background:${hue(r.category)}"></span>`}<span><b>${esc(r.title)}</b><small>${esc([r.category, r.time ? r.time + " min" : "", r.totry ? "to try" : ""].filter(Boolean).join(" · "))}</small></span></button>`).join("") || `<p class="meta">No recipes match.</p>`;
}
function planShop() {
  const rs = [];
  Object.values(plan.days).forEach(list => (list || []).forEach(x => { const r = recipes.find(y => y.id === x.id); if (r) rs.push({ r, v: +x.sv || 0 }); }));
  if (!rs.length) { toast("Add some recipes to this week first."); return; }
  const m = monday(wkOff);
  shopList = { sections: combine(rs), checked: [], recipes: rs.map(({ r, v }) => ({ title: r.title, amount: r.servings ? v + " servings" : (v !== 1 ? "x" + v : "") })), created: Date.now(), week: isoD(m) };
  F.setDoc(shopRef, shopList).catch(() => {});
  closePlan(); shopStage = "view"; renderShop(); $("#shopov").hidden = false; document.body.style.overflow = "hidden";
}


let pendingW = false;

addEventListener("recipes:openplan", () => { if (uid) { try { sessionStorage.removeItem("openPlan"); } catch (er) {} openPlan(null); } });
