import { A, F, auth, db } from "./fb.js";

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const PAL = ["#6c8cff", "#ff8a5b", "#4cc9a7", "#f2b84b", "#c084fc", "#f472b6", "#60a5fa", "#a3a3a3"];
const TOTAL_CREDITS = 180;
const SCALE = 31; // 31 = 30 e lode
const gval = c => (+c.grade === 30 && c.laude) ? 31 : +c.grade; // older entries stored lode as a tick
const DAYN = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const KINDS = { exam: "Exam", partial: "Partial", resit: "Re-sit" };
const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const isoD = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const today = () => isoD(new Date());
const fmtD = s => s ? new Date(s + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "";
const daysTo = s => Math.round((new Date(s + "T12:00") - new Date(today() + "T12:00")) / 864e5);
const hm = m => m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? " " + (m % 60) + " min" : ""}` : `${m} min`;

let uid = null, courses = [], todos = [], tab = "overview", wkOff = 0, plan = { days: {} }, planUnsub = null, cur = null, addDay = null, showDone = false;

/* ---------- data ---------- */
const C = name => F.collection(db, "users", uid, name);
function save(colName, o) { const d = { ...o }; delete d.id; F.setDoc(F.doc(C(colName), o.id), d).catch(e => flash("Couldn't save (" + (e.code || "error") + ")")); }
function del(colName, id) { F.deleteDoc(F.doc(C(colName), id)).catch(() => {}); }
A.onAuthStateChanged(auth, u => {
  if (!u) return; uid = u.uid;
  F.onSnapshot(C("courses"), s => { courses = s.docs.map(d => ({ ...d.data(), id: d.id })); render(); }, e => flash("Couldn't load courses (" + e.code + ")"));
  F.onSnapshot(C("todos"), s => { todos = s.docs.map(d => ({ ...d.data(), id: d.id })); render(); }, () => {});
  subPlan();
});
function monday(off) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7 + off * 7); return d; }
const planRef = () => F.doc(db, "users", uid, "studyplan", isoD(monday(wkOff)));
function subPlan() { if (planUnsub) planUnsub(); plan = { days: {} }; planUnsub = F.onSnapshot(planRef(), s => { plan = s.data() || { days: {} }; if (!plan.days) plan.days = {}; render(); }, () => {}); }
function savePlan() { F.setDoc(planRef(), { days: plan.days, updated: Date.now() }).catch(() => flash("Couldn't save the plan")); render(); }

let tt; function flash(m) { $("uToastMsg").textContent = m; $("uToast").style.display = "flex"; clearTimeout(tt); tt = setTimeout(() => $("uToast").style.display = "none", 3000); }

/* ---------- helpers ---------- */
const colorOf = c => c.color || PAL[Math.abs([...String(c.name || "?")].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 0)) % 7];
const courseById = id => courses.find(c => c.id === id);
const passed = c => c.status === "passed";
const gradeTxt = c => c.passFail ? "Passed" : c.grade ? `${gval(c)}${gval(c) === 31 ? " (lode)" : ""}` : "";
function stats() {
  const done = courses.filter(passed);
  const graded = done.filter(c => !c.passFail && gval(c) >= 18 && +c.credits > 0);
  const cr = graded.reduce((s, c) => s + +c.credits, 0);
  const avg = cr ? graded.reduce((s, c) => s + gval(c) * +c.credits, 0) / cr : 0;
  const earned = done.reduce((s, c) => s + (+c.credits || 0), 0);
  return { avg, earned, base: avg ? avg * 110 / 30 : 0, n: done.length };
}
function upcomingExams() {
  const t = today(), out = [];
  courses.filter(c => !passed(c)).forEach(c => (c.exams || []).forEach(x => { if (x.date && x.date >= t) out.push({ c, x }); }));
  return out.sort((a, b) => (a.x.date + (a.x.time || "")).localeCompare(b.x.date + (b.x.time || "")));
}
const courseOpts = (sel, none = "No course") => `<option value="">${none}</option>` + courses.filter(c => !passed(c)).concat(courses.filter(passed)).map(c => `<option value="${esc(c.id)}"${c.id === sel ? " selected" : ""}>${esc(c.name)}</option>`).join("");

/* ---------- render ---------- */
function render() {
  const open = todos.filter(t => !t.done).length;
  const TABS = { overview: "Overview", courses: `Courses<small>${courses.length}</small>`, todo: `To-do<small>${open}</small>`, plan: "Study plan" };
  $("uTabs").innerHTML = Object.entries(TABS).map(([k, v]) => `<button class="tab" type="button" data-ut="${k}" aria-selected="${tab === k}">${v}</button>`).join("");
  ({ overview: drawOverview, courses: drawCourses, todo: drawTodo, plan: drawPlan })[tab]();
}
document.addEventListener("click", e => {
  if (!$("uniApp") || $("uniApp").hidden) return;
  const t = e.target.closest("[data-ut]"); if (t) { tab = t.dataset.ut; render(); scrollTo(0, 0); return; }
  const go = e.target.closest("[data-ugo]"); if (go) { tab = go.dataset.ugo; render(); scrollTo(0, 0); return; }
  const c = e.target.closest("[data-cid]"); if (c) { openCourse(courseById(c.dataset.cid)); return; }
});

const PRIO = { 3: ["High", "#e5484d"], 2: ["Medium", "#f2a33a"], 1: ["Low", "#a1a1aa"] };
const prioOf = t => +t.prio || 2;
let todoSort = (() => { try { return localStorage.getItem("todoSort") || "order"; } catch (e) { return "order"; } })();
function sortTodos(list, mode = todoSort) {
  const due = t => t.due || "9999-99-99", ord = t => (t.order != null ? +t.order : (t.created || 0) / 1e13);
  return list.slice().sort(mode === "due" ? (a, b) => due(a).localeCompare(due(b)) || prioOf(b) - prioOf(a)
    : mode === "prio" ? (a, b) => prioOf(b) - prioOf(a) || due(a).localeCompare(due(b))
    : (a, b) => ord(a) - ord(b) || (a.created || 0) - (b.created || 0));
}
function todoRow(t, i, arr, movable) {
  const c = courseById(t.courseId), d = t.due ? daysTo(t.due) : null, [pl, pc] = PRIO[prioOf(t)];
  const dueTxt = t.due ? (d < 0 && !t.done ? `<span class="late">${fmtD(t.due)} · overdue</span>` : d === 0 ? "Today" : d === 1 ? "Tomorrow" : fmtD(t.due)) : "";
  const mv = movable ? `<span class="mv"><button type="button" data-tmove="${esc(t.id)}|-1" aria-label="Move up"${i === 0 ? " disabled" : ""}>↑</button><button type="button" data-tmove="${esc(t.id)}|1" aria-label="Move down"${i === arr.length - 1 ? " disabled" : ""}>↓</button></span>` : "";
  return `<li class="todo${t.done ? " done" : ""}"><input type="checkbox" data-tdone="${esc(t.id)}" ${t.done ? "checked" : ""} aria-label="Done"><button type="button" class="tbody" data-tedit="${esc(t.id)}"><b>${esc(t.text)}</b><span class="meta"><span class="prio" style="--p:${pc}">${pl}</span>${[c ? `<i class="dot" style="background:${colorOf(c)}"></i>${esc(c.name)}` : "", dueTxt].filter(Boolean).map(x => " · " + x).join("")}</span></button>${mv}<button type="button" class="x" data-tdel="${esc(t.id)}" aria-label="Delete">×</button></li>`;
}
async function moveTodo(id, dir) {
  let open = sortTodos(todos.filter(t => !t.done), "order");
  if (open.some(t => t.order == null)) open.forEach((t, k) => { t.order = k; save("todos", t); });
  const i = open.findIndex(t => t.id === id), j = i + dir; if (i < 0 || j < 0 || j >= open.length) return;
  const a = open[i], b = open[j], oa = a.order; a.order = b.order; b.order = oa;
  save("todos", a); save("todos", b); render();
}
function openTodo(t) {
  if (!t) return;
  $("uEdit").innerHTML = `<h2>Edit to-do</h2>
  <label>To-do<input id="te-text" value="${esc(t.text)}" required></label>
  <div class="row2"><label>Due<input type="date" id="te-due" value="${esc(t.due || "")}"></label><label>Priority<select id="te-prio">${[3, 2, 1].map(p => `<option value="${p}"${prioOf(t) === p ? " selected" : ""}>${PRIO[p][0]}</option>`).join("")}</select></label></div>
  <label>Course<select id="te-course">${courseOpts(t.courseId || "")}</select></label>
  <div class="acts"><button type="button" id="te-cancel">Cancel</button><button class="pri" type="submit">Save</button></div>`;
  $("te-cancel").onclick = () => $("uDlg").close();
  $("uEdit").onsubmit = e => { e.preventDefault(); const text = $("te-text").value.trim(); if (!text) return; save("todos", { ...t, text, due: $("te-due").value, prio: +$("te-prio").value, courseId: $("te-course").value }); $("uDlg").close(); };
  $("uDlg").showModal();
}
function drawOverview() {
  const s = stats(), ex = upcomingExams().slice(0, 4);
  const t = today();
  const due = sortTodos(todos.filter(x => !x.done)).slice(0, 5);
  const di = (new Date().getDay() + 6) % 7;
  const todayPlan = wkOff === 0 ? (plan.days[di] || []) : [];
  const weekMins = Object.values(plan.days).flat().reduce((m, x) => m + (+x.mins || 0), 0), weekDone = Object.values(plan.days).flat().filter(x => x.done).reduce((m, x) => m + (+x.mins || 0), 0);
  $("uMain").innerHTML = `
  <div class="kpis">
    <div class="kpi" style="--c:var(--c1)"><big>${s.avg ? s.avg.toFixed(2) : "–"}</big>Weighted average</div>
    <div class="kpi" style="--c:var(--c3)"><big>${s.base ? s.base.toFixed(1) : "–"}</big>Starting score /110</div>
    <div class="kpi" style="--c:var(--c4)"><big>${s.earned}<small style="font-size:16px;color:var(--mute)"> / ${TOTAL_CREDITS}</small></big>Credits</div>
    <div class="kpi" style="--c:var(--c2)"><big>${s.n}</big>Exams passed</div>
  </div>
  <div class="pbar big" style="margin:0 0 6px"><span style="width:${Math.min(100, s.earned / TOTAL_CREDITS * 100)}%"></span></div>
  <h2>Next exams</h2>
  ${ex.length ? `<div class="exams">${ex.map(({ c, x }) => { const d = daysTo(x.date); return `<button type="button" class="exam" data-cid="${esc(c.id)}" style="--c:${colorOf(c)}"><big>${d === 0 ? "Today" : d === 1 ? "1 day" : d + " days"}</big><b>${esc(c.name)}</b><span class="meta">${esc(KINDS[x.kind] || "Exam")} · ${fmtD(x.date)}${x.time ? " · " + esc(x.time) : ""}</span>${topicBar(c)}</button>`; }).join("")}</div>` : `<p class="meta">No upcoming exams. Add exam dates in a course.</p>`}
  <h2>Today's study plan</h2>
  ${todayPlan.length ? `<ul class="sessions">${todayPlan.map((x, i) => sessionRow(x, di, i)).join("")}</ul>` : `<p class="meta">Nothing planned for today. <button type="button" class="linkbtn" data-ugo="plan">Open study plan</button></p>`}
  ${weekMins ? `<p class="meta">This week: ${hm(weekDone)} of ${hm(weekMins)} done</p>` : ""}
  <h2>To-do</h2>
  ${due.length ? `<ul class="todos">${due.map((t, i, a) => todoRow(t, i, a, false)).join("")}</ul>` : `<p class="meta">Nothing open. <button type="button" class="linkbtn" data-ugo="todo">Add a to-do</button></p>`}`;
}
const PKINDS = { partial: "Partial", homework: "Homework", experiment: "Experiment", project: "Project", other: "Other" };
/* estimated grade: weighted parts scaled to 30, plus bonus points */
function estimate(c) {
  const parts = (c.parts || []).filter(p => !p.bonus && p.score !== "" && +p.max > 0);
  const bonus = (c.parts || []).filter(p => p.bonus).reduce((s, p) => s + (+p.score || 0), 0);
  if (!parts.length && !bonus) return null;
  const anyW = parts.some(p => +p.weight > 0);
  const w = p => anyW ? (+p.weight || 0) : 1;
  const tw = parts.reduce((s, p) => s + w(p), 0);
  const base = tw ? parts.reduce((s, p) => s + w(p) * (+p.score / +p.max * SCALE), 0) / tw : 0;
  const total = base + bonus;
  return { base, bonus, total, covered: anyW ? tw : null, hasParts: parts.length > 0 };
}
const estTxt = e => e ? `${Math.min(SCALE, e.total).toFixed(1)}${e.total > SCALE ? "+" : ""}` : "";
function topicBar(c) { const tp = c.topics || []; if (!tp.length) return ""; const d = tp.filter(x => x.done).length; return `<span class="meta">${d} of ${tp.length} topics</span><span class="pbar"><span style="width:${d / tp.length * 100}%;background:var(--c)"></span></span>`; }

function drawCourses() {
  const groups = {};
  courses.forEach(c => { const k = c.year ? `Year ${c.year}${c.semester ? " · Semester " + c.semester : ""}` : "No year set"; (groups[k] = groups[k] || []).push(c); });
  const keys = Object.keys(groups).sort();
  $("uMain").innerHTML = `<p style="margin:0 0 6px"><button type="button" class="pri" id="uAddCourse">+ Add course</button></p>` + (courses.length ? keys.map(k => `<h2>${esc(k)}</h2><div class="grid">${groups[k].sort((a, b) => (passed(a) ? 1 : 0) - (passed(b) ? 1 : 0) || a.name.localeCompare(b.name)).map(c => {
    const nx = (c.exams || []).filter(x => x.date >= today()).sort((a, b) => a.date.localeCompare(b.date))[0];
    return `<div class="stub" role="button" tabindex="0" data-cid="${esc(c.id)}"><span class="pin" style="--c:${colorOf(c)}">${esc((c.code || c.name || "?").slice(0, 2).toUpperCase())}</span><span class="txt"><b>${esc(c.name)}</b><span class="meta">${[c.credits ? c.credits + " credits" : "", c.professor].filter(Boolean).map(esc).join(" · ")}</span><span class="pills">${passed(c) ? `<span class="pill" style="--c:var(--c3)">${esc(gradeTxt(c) || "Passed")}</span>` : `<span class="pill n">${c.status === "current" ? "Current" : "Planned"}</span>`}${nx ? `<span class="pill" style="--c:${colorOf(c)}">${esc(KINDS[nx.kind] || "Exam")} ${fmtD(nx.date)}</span>` : ""}${!passed(c) && estimate(c) && estimate(c).hasParts ? `<span class="pill" style="--c:var(--c1)">Est. ${estTxt(estimate(c))}</span>` : ""}${!passed(c) && estimate(c) && estimate(c).bonus ? `<span class="pill" style="--c:var(--c4)">+${+estimate(c).bonus.toFixed(2)} bonus</span>` : ""}</span>${!passed(c) ? topicBar(c) : ""}</span></div>`;
  }).join("")}</div>`).join("") : `<p class="empty">No courses yet. Add your first one, e.g. Microeconomics, 8 credits.</p>`);
  $("uAddCourse").onclick = () => openCourse({ id: newId("c"), name: "", code: "", credits: "", year: 1, semester: 1, professor: "", status: "current", passFail: false, grade: "", laude: false, gradeDate: "", exams: [], topics: [], parts: [], notes: "", isNew: true });
}
$("uMain") && $("uMain").addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-cid]")) { e.preventDefault(); openCourse(courseById(e.target.dataset.cid)); } });

function drawTodo() {
  const open = sortTodos(todos.filter(t => !t.done));
  const done = todos.filter(t => t.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  const movable = todoSort === "order";
  $("uMain").innerHTML = `<form class="todoadd" id="uTodoForm"><input id="uTodoText" placeholder="New to-do, e.g. Read chapter 3" autocomplete="off" aria-label="New to-do"><input type="date" id="uTodoDue" aria-label="Due date"><select id="uTodoPrio" aria-label="Priority">${[3, 2, 1].map(p => `<option value="${p}"${p === 2 ? " selected" : ""}>${PRIO[p][0]}</option>`).join("")}</select><select id="uTodoCourse" aria-label="Course">${courseOpts("")}</select><button class="pri" type="submit">Add</button></form>
  ${open.length ? `<div class="sortrow"><span class="meta">Sort</span>${[["order", "My order"], ["due", "Due date"], ["prio", "Priority"]].map(([k, l]) => `<button type="button" class="chip" data-tsort="${k}" aria-pressed="${todoSort === k}">${l}</button>`).join("")}</div><ul class="todos">${open.map((t, i, a) => todoRow(t, i, a, movable)).join("")}</ul>${movable ? `<p class="meta" style="font-size:12.5px">Use ↑ ↓ to put them in your order. Tap a to-do to change it.</p>` : ""}` : `<p class="empty">All done.</p>`}
  ${done.length ? `<p><button type="button" class="linkbtn" id="uShowDone">${showDone ? "Hide" : "Show"} done (${done.length})</button></p>${showDone ? `<ul class="todos">${done.map((t, i, a) => todoRow(t, i, a, false)).join("")}</ul>` : ""}` : ""}`;
  $("uTodoForm").onsubmit = e => {
    e.preventDefault(); const text = $("uTodoText").value.trim(); if (!text) return;
    const maxO = Math.max(-1, ...todos.filter(t => !t.done && t.order != null).map(t => +t.order));
    save("todos", { id: newId("t"), text, due: $("uTodoDue").value, prio: +$("uTodoPrio").value, courseId: $("uTodoCourse").value, done: false, created: Date.now(), order: maxO + 1 });
    $("uTodoText").value = ""; $("uTodoText").focus();
  };
  if ($("uShowDone")) $("uShowDone").onclick = () => { showDone = !showDone; drawTodo(); };
}
document.addEventListener("change", e => {
  const id = e.target.dataset && e.target.dataset.tdone; if (!id) return;
  const t = todos.find(x => x.id === id); if (t) save("todos", { ...t, done: e.target.checked, doneAt: e.target.checked ? Date.now() : 0 });
});
document.addEventListener("click", e => {
  const b = e.target.closest("[data-tdel]"); if (!b) return;
  const t = todos.find(x => x.id === b.dataset.tdel); if (t) { del("todos", t.id); flash("Deleted “" + t.text + "”"); }
});

/* ---------- study plan ---------- */
function sessionRow(x, di, i) {
  const c = courseById(x.courseId);
  return `<li class="sess${x.done ? " done" : ""}"><label><input type="checkbox" data-sdone="${di}-${i}" ${x.done ? "checked" : ""}><span><span><b>${c ? `<i class="dot" style="background:${colorOf(c)}"></i>${esc(c.name)}` : "Study"}</b>${x.what ? ` · ${esc(x.what)}` : ""}</span><span class="meta">${x.mins ? hm(+x.mins) : ""}</span></span></label><button type="button" class="x" data-sdel="${di}-${i}" aria-label="Remove">×</button></li>`;
}
function drawPlan() {
  const m = monday(wkOff), sun = new Date(m); sun.setDate(m.getDate() + 6);
  const f = d => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const all = Object.values(plan.days).flat();
  const per = {}; all.forEach(x => { per[x.courseId || ""] = (per[x.courseId || ""] || 0) + (+x.mins || 0); });
  const exByDay = {}; courses.forEach(c => (c.exams || []).forEach(x => { if (x.date) (exByDay[x.date] = exByDay[x.date] || []).push({ c, x }); }));
  $("uMain").innerHTML = `<div class="wknav"><button type="button" data-uwk="-1" aria-label="Previous week">‹</button><b>${wkOff === 0 ? "This week · " : wkOff === 1 ? "Next week · " : wkOff === -1 ? "Last week · " : ""}${f(m)} – ${f(sun)}</b><button type="button" data-uwk="1" aria-label="Next week">›</button></div>
  ${all.length ? `<p class="meta" style="margin:4px 0 0">${Object.entries(per).map(([cid, mins]) => { const c = courseById(cid); return `${c ? esc(c.name) : "Other"} ${hm(mins)}`; }).join(" · ")}</p>` : ""}
  ${DAYN.map((n, di) => {
    const d = new Date(m); d.setDate(m.getDate() + di); const iso = isoD(d);
    const items = plan.days[di] || [];
    return `<div class="day${iso === today() ? " today" : ""}"><div class="dayhead"><b>${n}<span>${f(d)}</span></b><button type="button" class="linkbtn" data-sadd="${di}">+ Add</button></div>
    ${(exByDay[iso] || []).map(({ c, x }) => `<div class="exday" style="--c:${colorOf(c)}">${esc(KINDS[x.kind] || "Exam")}: ${esc(c.name)}${x.time ? " · " + esc(x.time) : ""}</div>`).join("")}
    ${items.length ? `<ul class="sessions">${items.map((x, i) => sessionRow(x, di, i)).join("")}</ul>` : ""}
    ${addDay === di ? `<form class="sessadd" id="uSessForm"><select id="uSessCourse" aria-label="Course">${courseOpts("", "General")}</select><input id="uSessWhat" placeholder="What, e.g. Chapter 4 + exercises" list="uTopics" autocomplete="off" aria-label="What to study"><datalist id="uTopics"></datalist><select id="uSessMins" aria-label="Duration">${[30, 45, 60, 90, 120, 180, 240].map(v => `<option value="${v}"${v === 60 ? " selected" : ""}>${hm(v)}</option>`).join("")}</select><button class="pri" type="submit">Add</button></form>` : ""}</div>`;
  }).join("")}`;
  if ($("uSessForm")) {
    const fillTopics = () => { const c = courseById($("uSessCourse").value); $("uTopics").innerHTML = (c && c.topics || []).filter(t => !t.done).map(t => `<option value="${esc(t.t)}">`).join(""); };
    $("uSessCourse").onchange = fillTopics; fillTopics();
    $("uSessForm").onsubmit = e => {
      e.preventDefault();
      const list = [...(plan.days[addDay] || [])]; list.push({ courseId: $("uSessCourse").value, what: $("uSessWhat").value.trim(), mins: +$("uSessMins").value, done: false });
      plan.days = { ...plan.days, [addDay]: list }; addDay = null; savePlan();
    };
    setTimeout(() => $("uSessWhat").focus(), 30);
  }
}
document.addEventListener("click", e => {
  if (!$("uniApp") || $("uniApp").hidden) return;
  const w = e.target.closest("[data-uwk]"); if (w) { wkOff += +w.dataset.uwk; addDay = null; subPlan(); return; }
  const a = e.target.closest("[data-sadd]"); if (a) { addDay = addDay === +a.dataset.sadd ? null : +a.dataset.sadd; render(); return; }
  const d = e.target.closest("[data-sdel]"); if (d) { const [di, i] = d.dataset.sdel.split("-").map(Number); const list = [...(plan.days[di] || [])]; list.splice(i, 1); plan.days = { ...plan.days, [di]: list }; savePlan(); }
});
document.addEventListener("change", e => {
  const s = e.target.dataset && e.target.dataset.sdone; if (!s) return;
  const [di, i] = s.split("-").map(Number); const list = [...(plan.days[di] || [])]; if (!list[i]) return;
  list[i] = { ...list[i], done: e.target.checked }; plan.days = { ...plan.days, [di]: list }; savePlan();
});

/* ---------- course editor ---------- */
function openCourse(c, keep) {
  if (!c) return;
  if (!keep) cur = JSON.parse(JSON.stringify(c));
  const ex = (cur.exams || []).slice().sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const tp = cur.topics || [];
  $("uEdit").innerHTML = `<h2>${cur.isNew ? "Add course" : esc(cur.name)}</h2>
  <label>Course name<input id="ce-name" value="${esc(cur.name)}" required placeholder="e.g. Microeconomics"></label>
  <div class="row2"><label>Code <span style="font-weight:400">(optional)</span><input id="ce-code" value="${esc(cur.code)}" placeholder="e.g. 30064"></label><label>Credits<input id="ce-credits" type="number" min="0" inputmode="numeric" value="${esc(cur.credits)}"></label></div>
  <div class="row2"><label>Year<select id="ce-year">${[1, 2, 3].map(y => `<option${+cur.year === y ? " selected" : ""}>${y}</option>`).join("")}</select></label><label>Semester<select id="ce-semester">${[1, 2].map(y => `<option${+cur.semester === y ? " selected" : ""}>${y}</option>`).join("")}</select></label></div>
  <label>Professor<input id="ce-professor" value="${esc(cur.professor)}"></label>
  <div class="row2"><label>Status<select id="ce-status"><option value="planned"${cur.status === "planned" ? " selected" : ""}>Planned</option><option value="current"${cur.status === "current" ? " selected" : ""}>Current</option><option value="passed"${cur.status === "passed" ? " selected" : ""}>Passed</option></select></label>
  <label id="ce-gradebox">Grade<span class="graderow"><select id="ce-grade"><option value="">–</option>${Array.from({ length: 14 }, (_, i) => 18 + i).map(g => `<option value="${g}"${gval(cur) === g ? " selected" : ""}>${g === 31 ? "31 (lode)" : g}</option>`).join("")}</select></span></label></div>
  <label class="inl" id="ce-pfbox"><input type="checkbox" id="ce-passfail" ${cur.passFail ? "checked" : ""}> Pass/fail course (no grade, credits still count)</label>
  <div><span class="meta">Exam dates</span>
    <ul class="visits">${ex.map((x, i) => `<li><b>${esc(KINDS[x.kind] || "Exam")}</b> · ${fmtD(x.date)}${x.time ? " · " + esc(x.time) : ""}${x.note ? " · " + esc(x.note) : ""}<button type="button" class="linkbtn" data-exdel="${esc(x.id)}">Remove</button></li>`).join("")}</ul>
    <div class="exadd"><select id="ce-exkind" aria-label="Type">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select><input type="date" id="ce-exdate" aria-label="Exam date"><input type="time" id="ce-extime" aria-label="Time"><input id="ce-exnote" placeholder="Room / note" aria-label="Note"><button type="button" id="ce-exadd">Add date</button></div></div>
  <div><span class="meta">Grades so far</span>
    <ul class="visits">${(cur.parts || []).map(p => `<li><b>${esc(p.name || PKINDS[p.kind] || "Part")}</b> · ${p.bonus ? `+${esc(p.score)} bonus point${+p.score === 1 ? "" : "s"}` : `${esc(p.score)} / ${esc(p.max)}${+p.weight ? ` · ${esc(p.weight)}%` : ""}`}<button type="button" class="linkbtn" data-ptdel="${esc(p.id)}">Remove</button></li>`).join("")}</ul>
    ${(() => { const e = estimate(cur); if (!e) return ""; return `<p class="estline">${e.hasParts ? `Parts: <b>${e.base.toFixed(1)}</b>${e.covered != null && e.covered < 100 ? ` <span class="meta">(${e.covered}% of the grade so far)</span>` : ""}` : ""}${e.bonus ? `${e.hasParts ? " · " : ""}Bonus: <b>+${+e.bonus.toFixed(2)}</b>` : ""}${e.hasParts ? ` · Estimated grade: <b>${estTxt(e)}</b>` : ""}</p>`; })()}
    <div class="ptadd"><select id="ce-pkind" aria-label="Type">${Object.entries(PKINDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select><input id="ce-pname" placeholder="Name, e.g. Partial 1" aria-label="Name"><select id="ce-pbonus" aria-label="Counts as"><option value="part">Graded part</option><option value="bonus">Bonus points</option></select><input id="ce-pscore" type="number" step="any" inputmode="decimal" placeholder="Score" aria-label="Score"><input id="ce-pmax" type="number" step="any" inputmode="decimal" value="${SCALE}" placeholder="out of" aria-label="Out of"><input id="ce-pweight" type="number" step="any" inputmode="decimal" placeholder="Weight %" aria-label="Weight in percent"><button type="button" id="ce-padd">Add</button></div>
    <p class="meta" style="margin:4px 0 0;font-size:12.5px">Parts are scaled to 31 and weighted by their %. Leave weights empty to count them equally. Bonus points are added on top.</p></div>
  <div><span class="meta">Topics ${tp.length ? `· ${tp.filter(t => t.done).length} of ${tp.length} done` : ""}</span>
    <ul class="topics">${tp.map(t => `<li><label><input type="checkbox" data-tpd="${esc(t.id)}" ${t.done ? "checked" : ""}><span>${esc(t.t)}</span></label><button type="button" class="x" data-tpx="${esc(t.id)}" aria-label="Remove">×</button></li>`).join("")}</ul>
    <div class="tpadd"><input id="ce-topic" placeholder="Add a topic or chapter" aria-label="New topic"><button type="button" id="ce-tpadd">Add</button></div></div>
  <label>Notes<textarea id="ce-notes" rows="3" placeholder="Exam format, what counts, links…">${esc(cur.notes)}</textarea></label>
  <div class="acts">${cur.isNew ? "" : `<button type="button" class="del" id="ce-del">Delete</button>`}<button type="button" id="ce-cancel">Cancel</button><button class="pri" type="submit">Save</button></div>`;
  const grab = () => {
    for (const k of ["name", "code", "professor", "notes"]) cur[k] = $("ce-" + k).value.trim();
    cur.credits = +$("ce-credits").value || 0; cur.year = +$("ce-year").value; cur.semester = +$("ce-semester").value; cur.status = $("ce-status").value;
    cur.grade = $("ce-grade").value ? +$("ce-grade").value : ""; cur.laude = false; cur.passFail = $("ce-passfail").checked;
  };
  const sync = () => { const p = $("ce-status").value === "passed", pf = $("ce-passfail").checked; $("ce-gradebox").style.visibility = p && !pf ? "visible" : "hidden"; };
  $("ce-status").onchange = () => { sync(); const e = estimate(cur); if ($("ce-status").value === "passed" && !$("ce-grade").value && e && e.hasParts) { const g = Math.max(18, Math.min(SCALE, Math.round(e.total))); $("ce-grade").value = String(g); flash("Grade pre-filled from your estimate. Change it to the official one."); } };
  $("ce-passfail").onchange = sync; sync();
  const syncKind = () => { const k = $("ce-pkind").value, bonus = k === "homework" || k === "experiment"; $("ce-pbonus").value = bonus ? "bonus" : "part"; syncBonus(); const n = (cur.parts || []).filter(p => p.kind === k).length + 1; $("ce-pname").placeholder = `Name, e.g. ${PKINDS[k]} ${n}`; };
  const syncBonus = () => { const b = $("ce-pbonus").value === "bonus"; $("ce-pmax").hidden = b; $("ce-pweight").hidden = b; $("ce-pscore").placeholder = b ? "Points, e.g. 1.5" : "Score"; };
  $("ce-pkind").onchange = syncKind; $("ce-pbonus").onchange = syncBonus; syncKind();
  $("ce-padd").onclick = () => {
    const sc = $("ce-pscore").value; if (sc === "") { $("ce-pscore").focus(); return; }
    grab(); const k = $("ce-pkind").value, bonus = $("ce-pbonus").value === "bonus";
    const n = (cur.parts || []).filter(p => p.kind === k).length + 1;
    cur.parts = [...(cur.parts || []), { id: newId("pt"), kind: k, name: $("ce-pname").value.trim() || `${PKINDS[k]} ${n}`, bonus, score: +sc, max: bonus ? "" : (+$("ce-pmax").value || SCALE), weight: bonus ? "" : (+$("ce-pweight").value || "") }];
    openCourse(cur, true);
  };
  $("uEdit").querySelectorAll("[data-ptdel]").forEach(b => b.onclick = () => { grab(); cur.parts = cur.parts.filter(p => p.id !== b.dataset.ptdel); openCourse(cur, true); });
  $("ce-exadd").onclick = () => { grab(); const d = $("ce-exdate").value; if (!d) { $("ce-exdate").focus(); return; } cur.exams = [...(cur.exams || []), { id: newId("x"), kind: $("ce-exkind").value, date: d, time: $("ce-extime").value, note: $("ce-exnote").value.trim() }]; openCourse(cur, true); };
  $("uEdit").querySelectorAll("[data-exdel]").forEach(b => b.onclick = () => { grab(); cur.exams = cur.exams.filter(x => x.id !== b.dataset.exdel); openCourse(cur, true); });
  const addTopic = () => { const t = $("ce-topic").value.trim(); if (!t) return; grab(); cur.topics = [...(cur.topics || []), { id: newId("tp"), t, done: false }]; openCourse(cur, true); setTimeout(() => $("ce-topic").focus(), 20); };
  $("ce-tpadd").onclick = addTopic; $("ce-topic").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); addTopic(); } };
  $("uEdit").querySelectorAll("[data-tpd]").forEach(b => b.onchange = () => { const t = cur.topics.find(x => x.id === b.dataset.tpd); if (t) t.done = b.checked; });
  $("uEdit").querySelectorAll("[data-tpx]").forEach(b => b.onclick = () => { grab(); cur.topics = cur.topics.filter(x => x.id !== b.dataset.tpx); openCourse(cur, true); });
  $("ce-cancel").onclick = () => $("uDlg").close();
  if ($("ce-del")) $("ce-del").onclick = () => { const b = $("ce-del"); if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Tap again to delete"; return; } del("courses", cur.id); $("uDlg").close(); flash("Deleted " + cur.name); };
  $("uEdit").onsubmit = e => {
    e.preventDefault(); grab(); if (!cur.name) { $("ce-name").focus(); return; }
    if (cur.status === "passed" && !cur.passFail && !cur.grade) { $("ce-grade").focus(); flash("Pick the grade, or tick pass/fail."); return; }
    if (cur.status !== "passed") { cur.grade = ""; cur.laude = false; }
    delete cur.isNew; cur.updated = Date.now(); save("courses", cur); $("uDlg").close();
  };
  if (!$("uDlg").open) $("uDlg").showModal();
}

render();

document.addEventListener("click", e => {
  if (!$("uniApp") || $("uniApp").hidden) return;
  const m = e.target.closest("[data-tmove]"); if (m) { const [id, d] = m.dataset.tmove.split("|"); moveTodo(id, +d); return; }
  const so = e.target.closest("[data-tsort]"); if (so) { todoSort = so.dataset.tsort; try { localStorage.setItem("todoSort", todoSort); } catch (er) {} render(); return; }
  const ed = e.target.closest("[data-tedit]"); if (ed) openTodo(todos.find(t => t.id === ed.dataset.tedit));
});
