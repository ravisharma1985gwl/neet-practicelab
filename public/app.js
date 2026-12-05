// NEET PracticeLab – front end. Role-based screens; all AI runs on this device (see /ai/*).
const $ = (s, r = document) => r.querySelector(s);
const view = $("#view");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const SUBJECTS = ["Physics", "Chemistry", "Zoology", "Botany"];
const TIER_LABEL = { similar: "Similar", harder: "Slightly harder", conceptual: "Deeper conceptual" };
const ROLE_LABEL = { superadmin: "Super admin", edp: "EDP", teacher: "Teacher", student: "Student" };
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");
const pct = (v) => (v == null ? "—" : `${v}%`);

let me = null;
let syllabusCache = null;
const AI = { engine: null, pipeline: null, ocr: null };
async function loadAI() {
  AI.engine ??= await import("/ai/engine.js");
  AI.pipeline ??= await import("/ai/pipeline.js");
  AI.ocr ??= await import("/ai/ocr.js");
  if (!AI.watching) { AI.watching = true; AI.engine.onStatus(renderAIStatus); }
  return AI;
}
async function getSyllabus() { return (syllabusCache ??= await api("/api/syllabus")); }

// ---------- api ----------
async function api(path, opts = {}) {
  const init = { ...opts, headers: { "X-App": "1", ...(opts.headers || {}) } };
  if (opts.body && !(opts.body instanceof FormData)) { init.body = JSON.stringify(opts.body); init.headers["Content-Type"] = "application/json"; }
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.code === "signed_out" && me) { lockOut("Your session ended. Please sign in again."); throw new Error("Signed out"); }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
function toast(msg, bad = false) {
  const t = document.createElement("div");
  t.className = "toast" + (bad ? " bad" : "");
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), bad ? 6000 : 3000);
}
function modal(html, onMount) {
  const bg = document.createElement("div");
  bg.className = "modal-bg";
  bg.innerHTML = `<div class="modal">${html}</div>`;
  bg.addEventListener("click", (e) => { if (e.target === bg || e.target.closest("[data-close]")) bg.remove(); });
  document.body.append(bg);
  onMount?.(bg, () => bg.remove());
}
function confirmBox(text, okLabel = "Confirm", danger = false) {
  return new Promise((resolve) => modal(`<p style="margin-top:0">${esc(text)}</p><div class="row" style="justify-content:flex-end"><button class="btn" data-close>Cancel</button><button class="btn ${danger ? "bad on" : "primary"}" id="ok">${esc(okLabel)}</button></div>`,
    (bg, close) => { bg.querySelector("#ok").onclick = () => { close(); resolve(true); }; bg.addEventListener("click", (e) => { if (e.target === bg || e.target.closest("[data-close]")) resolve(false); }); }));
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast("Link copied"); } catch { prompt("Copy this link:", text); }
}

// ---------- session ----------
let events = null;
async function boot() {
  api("/api/config").then((c) => { $("#instName").textContent = c.institute; document.title = c.institute; }).catch(() => {});
  try { me = await api("/api/me"); } catch { me = null; }
  if (!me) return showLogin();
  startSession();
}
function startSession() {
  $("#gate").innerHTML = "";
  $("#app").hidden = false;
  $("#who").innerHTML = `<b>${esc(me.name || me.loginId || me.email)}</b><span class="small">${esc(me.loginId || me.email || "")}</span><br><span class="role-chip">${ROLE_LABEL[me.role]}</span><br><button id="logout">Sign out</button>`;
  $("#logout").onclick = async () => { await api("/api/auth/logout", { method: "POST" }).catch(() => {}); me = null; events?.close(); location.hash = ""; showLogin(); };
  // Live channel: the server pushes "revoked" the moment the super admin deactivates or deletes the account.
  events?.close();
  events = new EventSource("/api/events");
  events.addEventListener("revoked", (e) => lockOut(JSON.parse(e.data || "{}").reason || "Your access has been removed."));
  events.addEventListener("refresh", async () => { me = await api("/api/me").catch(() => null); if (me) { toast("Your role was changed"); startSession(); } });
  events.onerror = async () => { // stream dropped: confirm the session is still valid
    const ok = await fetch("/api/me").then((r) => r.ok).catch(() => true);
    if (!ok) lockOut("Your session ended. Please sign in again.");
  };
  if (!location.hash || location.hash === "#/") location.hash = home();
  route();
}
function lockOut(reason) {
  me = null; events?.close(); events = null;
  AI.runner?.stop?.();
  $("#app").hidden = true; view.innerHTML = "";
  showLogin(reason);
}
const home = () => (me.role === "student" ? "#/my" : "#/");

function showLogin(notice = "") {
  $("#app").hidden = true;
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const initialId = params.get("id") || params.get("email") || "";
  $("#gate").innerHTML = `<div class="gate"><div class="card">
    <div class="brand" style="color:var(--ink);padding:0 0 14px"><div class="brand-mark">N</div><div><b>${esc($("#instName").textContent)}</b><span class="muted">Personalized NEET practice</span></div></div>
    ${notice ? `<div class="notice bad" style="margin-bottom:14px">${esc(notice)}</div>` : ""}
    <h1>Sign in</h1><p class="muted">Enter the Login ID and password created by your Super admin.</p>
    <div id="signNotice" style="margin-bottom:12px"></div>
    <form id="fLogin">
      <label class="f" for="loginId">Login ID / Email</label>
      <input type="text" id="loginId" autocomplete="username" required value="${esc(initialId)}" placeholder="e.g. admin@neet.local or teacher1">
      <label class="f" for="loginPw" style="margin-top:12px">Password</label>
      <div class="row" style="flex-wrap:nowrap;gap:6px">
        <input type="password" id="loginPw" autocomplete="current-password" required placeholder="Enter password">
        <button type="button" class="btn sm ghost" id="togglePw" aria-label="Show password">Show</button>
      </div>
      <button class="btn primary" style="width:100%;justify-content:center;margin-top:16px" id="loginBtn">Sign in</button>
    </form>
  </div></div>`;
  $("#togglePw").onclick = () => {
    const pw = $("#loginPw");
    const show = pw.type === "password";
    pw.type = show ? "text" : "password";
    $("#togglePw").textContent = show ? "Hide" : "Show";
  };
  $("#fLogin").onsubmit = async (e) => {
    e.preventDefault();
    const b = $("#loginBtn"); b.disabled = true; $("#signNotice").innerHTML = "";
    try {
      me = await api("/api/auth/login", { method: "POST", body: { loginId: $("#loginId").value, password: $("#loginPw").value } });
      location.hash = ""; startSession();
    } catch (err) {
      $("#signNotice").innerHTML = `<div class="notice bad small">${esc(err.message)}</div>`;
    } finally { b.disabled = false; }
  };
}

// ---------- shell & router ----------
const NAV = {
  superadmin: [["#/", "◧", "Dashboard"], ["#/new", "＋", "New analysis"], ["#/analyses", "▤", "Analyses"], ["#/students", "◉", "Students"], ["#/users", "⚿", "Users & access"], ["#/syllabus", "☰", "NTA syllabus"], ["#/ai", "⚙", "On-device AI"]],
  edp: [["#/", "◧", "Dashboard"], ["#/new", "＋", "New analysis"], ["#/analyses", "▤", "Analyses"], ["#/students", "◉", "Students"], ["#/ai", "⚙", "On-device AI"]],
  teacher: [["#/", "◧", "Dashboard"], ["#/new", "＋", "New analysis"], ["#/analyses", "▤", "Analyses"], ["#/students", "◉", "Students"], ["#/ai", "⚙", "On-device AI"]],
  student: [["#/my", "✎", "My practice"], ["#/notes", "📷", "Practice from notes"], ["#/ai", "⚙", "On-device AI"]],
};
const isReviewer = () => ["superadmin", "teacher"].includes(me?.role);
const routes = [
  [/^#\/login/, () => { location.hash = home(); }, null],
  [/^#\/?$/, dashboard, ["superadmin", "edp", "teacher"]],
  [/^#\/new$/, uploadPage, ["superadmin", "edp", "teacher"]],
  [/^#\/analyses$/, analysesPage, ["superadmin", "edp", "teacher"]],
  [/^#\/analysis\/([^/]+)(?:\/(\w+))?$/, analysisPage, ["superadmin", "edp", "teacher"]],
  [/^#\/students$/, studentsPage, ["superadmin", "edp", "teacher"]],
  [/^#\/students\/(.+)$/, studentPage, ["superadmin", "edp", "teacher"]],
  [/^#\/users$/, usersPage, ["superadmin"]],
  [/^#\/syllabus$/, syllabusPage, ["superadmin"]],
  [/^#\/ai$/, aiPage, null],
  [/^#\/my$/, myHome, ["student"]],
  [/^#\/my\/([^/]+)$/, myAttempt, ["student"]],
  [/^#\/notes$/, notesPage, ["student"]],
  [/^#\/notes\/([^/]+)$/, noteAttempt, ["student"]],
];
let pollTimer = null;
async function route() {
  if (!me) return;
  clearTimeout(pollTimer);
  view.onclick = view.onchange = null;
  const h = location.hash || home();
  $("#nav").innerHTML = NAV[me.role].map(([href, ico, label]) => {
    const on = href === "#/" ? h === "#/" : h.startsWith(href) || (href === "#/analyses" && h.startsWith("#/analysis/"));
    return `<a href="${href}" class="${on ? "on" : ""}"><span class="ico">${ico}</span>${label}</a>`;
  }).join("");
  for (const [re, fn, roles] of routes) {
    const m = h.match(re);
    if (!m) continue;
    if (roles && !roles.includes(me.role)) { location.hash = home(); return; }
    try { await fn(...m.slice(1).map((x) => (x ? decodeURIComponent(x) : x))); }
    catch (e) { if (me) view.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; }
    return;
  }
  view.innerHTML = `<div class="empty"><h3>Page not found</h3><a href="${home()}">Go home</a></div>`;
}
window.addEventListener("hashchange", route);
view.addEventListener("click", (e) => { const tr = e.target.closest("tr[data-href]"); if (tr) location.hash = tr.dataset.href; });
window.addEventListener("beforeunload", (e) => { if (AI.runner?.active) { e.preventDefault(); e.returnValue = ""; } });

function renderAIStatus(s) {
  const el = $("#aiStatus");
  const run = AI.runner?.active ? `<br><span class="small">Generating: ${esc(AI.runner.label || "")}</span>` : "";
  if (s.state === "loading") el.innerHTML = `<span class="dot" style="background:#f59e0b"></span>Loading AI ${Math.round(s.progress * 100)}%<div class="progress" style="margin-top:6px"><i style="width:${s.progress * 100}%"></i></div>`;
  else if (s.state === "ready") el.innerHTML = `<span class="dot" style="background:#34d399"></span>On-device AI ready<br><span class="small">${esc(s.model)}</span>${run}`;
  else if (s.state === "error") el.innerHTML = `<span class="dot" style="background:#ef4444"></span>AI unavailable<br><span class="small">${esc(s.error)}</span>`;
  else el.innerHTML = `<span class="dot" style="background:#64748b"></span>On-device AI not loaded${run}`;
}

// ---------- shared widgets ----------
function kpis(r) {
  return `<div class="kpis">
    <div class="kpi brand"><div class="l">Score</div><div class="v">${r.marks}<span class="faint" style="font-size:15px"> / ${r.maxMarks}</span></div></div>
    <div class="kpi"><div class="l">Percentage</div><div class="v">${r.percentage}%</div></div>
    <div class="kpi"><div class="l">Total questions</div><div class="v">${r.total}</div></div>
    <div class="kpi ok"><div class="l">Correct</div><div class="v">${r.correct}</div></div>
    <div class="kpi bad"><div class="l">Incorrect</div><div class="v">${r.incorrect}</div></div>
    <div class="kpi skip"><div class="l">Unattempted</div><div class="v">${r.unattempted}</div></div>
    <div class="kpi bad"><div class="l">Negative marks</div><div class="v">−${r.negativeMarks}</div></div>
    <div class="kpi"><div class="l">Accuracy</div><div class="v">${pct(r.accuracy)}</div></div></div>`;
}
function stackBar(b) {
  const t = b.total || 1;
  return `<div class="stack"><i style="width:${(b.correct / t) * 100}%;background:var(--ok)"></i><i style="width:${(b.incorrect / t) * 100}%;background:var(--bad)"></i><i style="width:${(b.unattempted / t) * 100}%;background:#b6bfcd"></i></div>`;
}
function subjectBars(r) {
  const rows = SUBJECTS.filter((s) => r.subjects[s]).map((s) => {
    const b = r.subjects[s];
    const branches = Object.entries(b.branches || {}).map(([k, v]) => `<div class="bar-row small"><div class="muted" style="padding-left:14px">${esc(k.replace(/^Chemistry \((.*)\)$/, "$1"))}</div>${stackBar(v)}<div class="num">${pct(v.accuracy)}</div></div>`).join("");
    return `<div class="bar-row"><div><span class="chip ${s}">${s}</span> <span class="faint small">${b.correct}/${b.total}</span></div>${stackBar(b)}<div class="num"><b>${pct(b.accuracy)}</b></div></div>${branches}`;
  }).join("");
  return `<div class="card"><div class="card-head"><h3>Subject-wise accuracy</h3><div class="legend"><span style="--c:var(--ok)">Correct</span><span style="--c:var(--bad)">Incorrect</span><span style="--c:#b6bfcd">Unattempted</span></div></div>
    ${rows || `<div class="muted">No data yet.</div>`}<div class="faint small" style="margin-top:8px">Accuracy = correct ÷ attempted.</div></div>`;
}
function mistakeBars(r) {
  const entries = Object.entries(r.mistakes).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map((e) => e[1]));
  return `<div class="card"><div class="card-head"><h3>Mistake categories</h3></div>
    ${entries.length ? entries.map(([k, v]) => `<div class="bar-row"><div>${esc(k)}</div><div class="bar"><i style="width:${(v / max) * 100}%;background:${k.startsWith("Not attempted") ? "#94a3b8" : "var(--warn)"}"></i></div><div class="num">${v}</div></div>`).join("") : `<div class="muted">No mistakes recorded.</div>`}</div>`;
}
function weakTable(r, limit = 8) {
  const rows = r.weakChapters.slice(0, limit);
  return `<div class="card"><div class="card-head"><h3>Weak chapters</h3><span class="faint small">ranked by marks lost</span></div>
    ${rows.length ? `<div class="table-wrap"><table><tr><th>Chapter</th><th>Subject</th><th class="num">✗</th><th class="num">—</th><th class="num">Marks lost</th></tr>
    ${rows.map((c) => `<tr><td>${esc(c.chapter)}</td><td><span class="chip ${esc(c.subject)}">${esc(c.subject)}</span></td><td class="num">${c.incorrect}</td><td class="num">${c.unattempted}</td><td class="num"><b>${c.lost}</b></td></tr>`).join("")}</table></div>` : `<div class="muted">No weak chapters.</div>`}</div>`;
}
function lineChart(series, { height = 220 } = {}) {
  const labels = [...new Set(series.flatMap((s) => s.points.map((p) => p.x)))];
  if (!labels.length) return `<div class="muted small">Not enough data yet.</div>`;
  const W = 760, H = height, L = 70, R = 70, T = 12, B = 34;
  const x = (i) => L + (labels.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (labels.length - 1));
  const y = (v) => T + (1 - Math.max(-25, Math.min(100, v)) / 100) * (H - T - B);
  const grid = [0, 25, 50, 75, 100].map((g) => `<line x1="${L - 30}" x2="${W - 10}" y1="${y(g)}" y2="${y(g)}" stroke="#eceef4"/><text x="${L - 36}" y="${y(g) + 4}" text-anchor="end">${g}%</text>`).join("");
  const xl = labels.map((l, i) => `<text x="${x(i)}" y="${H - 12}" text-anchor="middle">${esc(l.length > 14 ? l.slice(0, 13) + "…" : l)}</text>`).join("");
  const lines = series.map((s) => {
    const pts = s.points.map((p) => [x(labels.indexOf(p.x)), y(p.y), p.y]);
    return `<polyline fill="none" stroke="${s.color}" stroke-width="2.5" points="${pts.map((p) => p.slice(0, 2).join(",")).join(" ")}"/>` +
      pts.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="#fff" stroke="${s.color}" stroke-width="2.5"><title>${p[2]}%</title></circle>`).join("");
  }).join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" style="max-height:260px">${grid}${xl}${lines}</svg><div class="legend">${series.map((s) => `<span style="--c:${s.color}">${esc(s.label)}</span>`).join("")}</div>`;
}
const statusChip = (s) => ({ correct: `<span class="chip ok">Correct</span>`, incorrect: `<span class="chip bad">Incorrect</span>`, unattempted: `<span class="chip">Not attempted</span>` }[s] || "");
function analysisStatusChip(st) {
  return { ready: `<span class="chip ok">Ready</span>`, attention: `<span class="chip warn">Needs attention</span>`, generating: `<span class="chip brand">Generating</span>` }[st] || `<span class="chip">${esc(st)}</span>`;
}
function keyTag(q) {
  if (q.keySource === "teacher") return ` <span class="chip ok" title="Key set by staff">staff</span>`;
  if (q.keySource !== "ai") return "";
  return ` <span class="chip warn" title="No official key – solved by the on-device AI (${esc(q.keyConfidence || "unknown")} confidence)">AI · ${esc(q.keyConfidence || "?")}</span>`;
}
function aiProblemNotice(msg) {
  return `<div class="notice bad" style="margin-bottom:14px">${esc(msg)} <a href="#/ai">Open AI settings</a></div>`;
}

// ---------- staff: dashboard ----------
async function dashboard() {
  const o = await api("/api/overview");
  const p = o.practice;
  view.innerHTML = `
    <div class="page-head"><div><h1>Dashboard</h1><p>Upload a test, let the on-device AI find every gap, approve the practice, and send it to the student.</p></div>
      <a class="btn primary" href="#/new">＋ New analysis</a></div>
    ${o.pendingUsers && me.role === "superadmin" ? `<div class="notice warn" style="margin-bottom:16px"><b>${o.pendingUsers} user login request(s) awaiting your approval.</b> <a href="#/users">Review & approve</a></div>` : ""}
    ${o.syllabusChanges && me.role === "superadmin" ? `<div class="notice warn" style="margin-bottom:16px"><b>NTA published ${o.syllabusChanges} new or changed syllabus document(s).</b> <a href="#/syllabus">Review the syllabus</a></div>` : ""}
    ${!o.analyses && me.role === "superadmin" ? `<div class="notice" style="margin-bottom:18px">No analyses yet. Upload a question paper, or explore with sample data: <button class="btn sm" id="demoBtn" style="margin-left:8px">Load demo analysis</button></div>` : ""}
    <div class="kpis" style="margin-bottom:18px">
      <div class="kpi"><div class="l">Students</div><div class="v">${o.students}</div></div>
      <div class="kpi"><div class="l">Tests analysed</div><div class="v">${o.analyses}</div></div>
      <div class="kpi brand"><div class="l">Practice MCQs</div><div class="v">${p.generated}</div></div>
      <div class="kpi"><div class="l">Awaiting review</div><div class="v" style="color:var(--warn)">${p.pending}</div></div>
      <div class="kpi ok"><div class="l">Approved</div><div class="v">${p.approved}</div></div>
      <div class="kpi"><div class="l">Student submissions</div><div class="v">${o.submissions}</div></div></div>
    <div class="card"><div class="card-head"><h3>Recent analyses</h3><a href="#/analyses" class="small">View all</a></div>${analysesTable(o.recent)}</div>`;
  $("#demoBtn")?.addEventListener("click", async () => { const r = await api("/api/demo", { method: "POST" }); location.hash = `#/analysis/${r.id}`; });
  if (o.recent.some((a) => a.status === "generating") && !AI.runner?.active) pollTimer = setTimeout(route, 8000);
}
function analysesTable(list) {
  if (!list.length) return `<div class="empty"><h3>Nothing here yet</h3><p>Uploaded tests will appear here.</p></div>`;
  return `<div class="table-wrap"><table><tr><th>Student</th><th>Test</th><th>Date</th><th>Status</th><th class="num">Score</th><th class="num">Practice (approved / generated)</th></tr>
    ${list.map((a) => `<tr class="click" data-href="#/analysis/${a.id}">
      <td><b>${esc(a.studentName)}</b><div class="faint small">Roll ${esc(a.roll)} · ${esc(a.batch)}</div></td><td>${esc(a.testName)}</td><td>${fmtDate(a.createdAt)}</td><td>${analysisStatusChip(a.status)}</td>
      <td class="num">${a.report.total ? `${a.report.marks}/${a.report.maxMarks} <span class="faint small">(${a.report.percentage}%)</span>` : "—"}</td>
      <td class="num">${a.practice.approved} / ${a.practice.generated} <span class="faint small">of ${a.practice.eligible * 5}</span></td></tr>`).join("")}</table></div>`;
}
async function analysesPage() {
  const list = await api("/api/analyses");
  view.innerHTML = `<div class="page-head"><div><h1>Analyses</h1><p>Every uploaded test and its practice-generation status.</p></div><a class="btn primary" href="#/new">＋ New analysis</a></div><div class="card">${analysesTable(list)}</div>`;
}

// ---------- staff: new analysis (documents are read on this device) ----------
let draft = null;
async function uploadPage() {
  const students = await api("/api/students").catch(() => []);
  view.innerHTML = `
    <div class="page-head"><div><h1>New analysis</h1><p>The question paper and the student's response / OMR sheet are required. The answer key is optional – without it the on-device AI solves the paper and marks every AI answer for checking.</p></div></div>
    <form id="up">
      <div class="card"><div class="card-head"><h3>Student & test</h3></div>
        <div class="grid g3">
          <div><label class="f" for="stuSel">Student *</label><select id="stuSel"><option value="">＋ New student…</option>${students.map((s) => `<option value="${s.id}">${esc(s.name)} · ${esc(s.roll)}</option>`).join("")}</select></div>
          <div><label class="f" for="testName">Test name *</label><input type="text" id="testName" required placeholder="e.g. Full Mock Test 4"></div>
        </div>
        <div class="grid g4" id="newStu" style="margin-top:12px">
          <div><label class="f" for="sName">Student name *</label><input type="text" id="sName" placeholder="e.g. Priya Nair"></div>
          <div><label class="f" for="sRoll">Roll number *</label><input type="text" id="sRoll" placeholder="e.g. N27-0142"></div>
          <div><label class="f" for="sBatch">Batch</label><input type="text" id="sBatch" placeholder="e.g. NEET 2027 – Evening"></div>
          <div><label class="f" for="sEmail">Email (for student login)</label><input type="text" id="sEmail" inputmode="email" placeholder="optional"></div>
        </div></div>
      <div class="card"><div class="card-head"><h3>Documents</h3><span class="faint small">PDF, JPG, PNG or WEBP · several pages allowed</span></div>
        <div class="grid g3">${drop("paper", "Question paper", "📄", "required")}${drop("response", "Response / OMR sheet", "📝", "required")}${drop("key", "Official answer key", "🔑", "optional")}</div>
        <details style="margin-top:16px"><summary class="small" style="cursor:pointer;font-weight:600">Also type responses or the key (helps with hard-to-read OMR sheets)</summary>
          <div class="grid g2" style="margin-top:12px">
            <div><label class="f" for="respText">Student responses</label><textarea id="respText" placeholder="1-A, 2-C, 3-, 4-D … (blank or '-' = not attempted)"></textarea></div>
            <div><label class="f" for="keyText">Answer key (optional)</label><textarea id="keyText" placeholder="1-A, 2-B, 3-D …"></textarea></div></div></details></div>
      <div class="card"><div class="row" style="justify-content:space-between">
        <div class="small muted">Documents are read on this device. Next you will check the extracted answers before anything is graded.</div>
        <button class="btn primary" type="submit" id="go">Read documents →</button></div></div>
    </form>`;
  const sel = $("#stuSel");
  sel.onchange = () => { $("#newStu").hidden = !!sel.value; };
  view.querySelectorAll(".drop").forEach(wireDrop);
  $("#up").onsubmit = async (e) => {
    e.preventDefault();
    const files = (n) => [...view.querySelector(`input[name=${n}]`).files];
    const paper = files("paper"), response = files("response"), key = files("key");
    if (!paper.length) return toast("Add the question paper.", true);
    if (!response.length) return toast("Add the student's response / OMR sheet.", true);
    if (!$("#testName").value.trim()) return toast("Enter the test name.", true);
    if (!sel.value && (!$("#sName").value.trim() || !$("#sRoll").value.trim())) return toast("Choose a student or enter name and roll number.", true);
    draft = {
      student: sel.value ? { studentId: sel.value } : { name: $("#sName").value.trim(), roll: $("#sRoll").value.trim(), batch: $("#sBatch").value.trim(), email: $("#sEmail").value.trim() },
      testName: $("#testName").value.trim(), paper, response, key, respText: $("#respText").value, keyText: $("#keyText").value,
    };
    readDocuments();
  };
}
const drop = (name, label, icon, req) => `<div class="drop"><div class="big">${icon}</div><b>${label} <span class="faint" style="font-weight:500">(${req})</span></b><div class="faint small">Click or drag files here</div>
  <input type="file" name="${name}" multiple accept=".pdf,.png,.jpg,.jpeg,.webp"><div class="files"></div></div>`;
function wireDrop(d) {
  const input = d.querySelector("input");
  const show = () => { d.querySelector(".files").innerHTML = [...input.files].map((f) => `✓ ${esc(f.name)} <span class="faint">(${(f.size / 1024 / 1024).toFixed(1)} MB)</span>`).join("<br>"); };
  d.addEventListener("click", () => input.click());
  input.addEventListener("click", (e) => e.stopPropagation());
  input.addEventListener("change", show);
  d.addEventListener("dragover", (e) => { e.preventDefault(); d.classList.add("over"); });
  d.addEventListener("dragleave", () => d.classList.remove("over"));
  d.addEventListener("drop", (e) => { e.preventDefault(); d.classList.remove("over"); input.files = e.dataTransfer.files; show(); });
}

function progressView(title) {
  view.innerHTML = `<div class="page-head"><div><h1>${esc(title)}</h1><p>Running on this device – keep this tab open.</p></div></div>
    <div class="card"><div class="row" style="justify-content:space-between;margin-bottom:10px"><b id="pStage">Starting…</b><span class="muted small" id="pPct"></span></div>
    <div class="progress"><i id="pBar" style="width:0%"></i></div><div class="log" id="pLog" style="margin-top:14px"></div></div>`;
  const log = (m) => { const l = $("#pLog"); if (l) { l.textContent += m + "\n"; l.scrollTop = l.scrollHeight; } };
  return {
    stage: (m, f) => { const s = $("#pStage"); if (s) s.textContent = m; if (f != null) { const b = $("#pBar"); if (b) b.style.width = `${Math.round(f * 100)}%`; const p = $("#pPct"); if (p) p.textContent = `${Math.round(f * 100)}%`; } },
    log,
  };
}

async function readDocuments() {
  const ui = progressView("Reading documents");
  try {
    await loadAI();
    ui.stage("Reading the question paper…", 0);
    const paper = await AI.ocr.readFiles(draft.paper, (f, m) => ui.stage(m, f * 0.35));
    ui.log(`Question paper: ${paper.pages.length} page(s) (${paper.pages.filter((p) => p.method === "ocr").length} by OCR)`);
    let questions = AI.pipeline.regexParseQuestions(paper.text);
    ui.log(`Recognised ${questions.parsed.length} questions directly; ${questions.failed.length} need the AI.`);
    if (questions.failed.length || !questions.parsed.length) {
      ui.stage("Loading the on-device AI (first time downloads the model)…", 0.36);
      await AI.engine.ensureEngine();
    }
    const qs = await AI.pipeline.parseQuestions(paper.text, (m) => { ui.stage(m, 0.45); ui.log(m); });
    if (!qs.length) throw new Error("No questions could be read from the question paper. Try a clearer scan or a digital PDF.");
    ui.log(`Total questions: ${qs.length}`);
    ui.stage("Reading the response / OMR sheet…", 0.5);
    const resp = await AI.ocr.readFiles(draft.response, (f, m) => ui.stage(m, 0.5 + f * 0.2));
    const respMap = { ...AI.pipeline.parseAnswerText(resp.text, qs.at(-1).number), ...AI.pipeline.parseAnswerText(draft.respText, 999) };
    ui.log(`Responses found for ${Object.keys(respMap).length} question(s).`);
    let keyMap = {};
    if (draft.key.length) {
      ui.stage("Reading the answer key…", 0.72);
      const key = await AI.ocr.readFiles(draft.key, (f, m) => ui.stage(m, 0.72 + f * 0.2));
      keyMap = AI.pipeline.parseAnswerText(key.text, qs.at(-1).number);
    }
    Object.assign(keyMap, AI.pipeline.parseAnswerText(draft.keyText, 999));
    ui.log(draft.key.length || draft.keyText.trim() ? `Key answers found for ${Object.keys(keyMap).length} question(s).` : "No answer key – the AI will solve the paper.");
    draft.questions = qs.map((q) => ({ ...q, studentAnswer: respMap[q.number] || "NONE", keyAnswer: keyMap[q.number] || "", flags: q.flags || [] }));
    draft.hasKey = Object.keys(keyMap).length > 0;
    reviewExtraction();
  } catch (e) {
    view.insertAdjacentHTML("afterbegin", aiProblemNotice(e.message));
    ui.stage("Stopped", null);
  }
}

function reviewExtraction() {
  const qs = draft.questions;
  const missResp = qs.filter((q) => q.studentAnswer === "NONE").length;
  const missKey = qs.filter((q) => !q.keyAnswer).length;
  const sel = (q, field, opts) => `<select data-n="${q.number}" data-f="${field}">${opts.map(([v, l]) => `<option value="${v}" ${q[field] === v ? "selected" : ""}>${l}</option>`).join("")}</select>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Check the extracted answers</h1><p>${qs.length} questions read. OMR bubbles and handwriting are often hard to read – confirm every row before grading. Grading uses exactly what you confirm here.</p></div></div>
    <div class="row" style="margin-bottom:14px"><span class="chip ${missResp ? "warn" : "ok"}">${missResp} marked “not attempted”</span>
      <span class="chip ${missKey ? "warn" : "ok"}">${missKey ? `${missKey} without key → AI will solve` : "Key complete"}</span></div>
    <div class="card"><div class="card-head"><h3>Key and student response</h3><span class="faint small">Q · Key · Student</span></div>
      <div class="ans-grid">${qs.map((q) => `<div class="ans-cell ${!q.keyAnswer || q.studentAnswer === "NONE" ? "miss" : ""}"><b>Q${q.number}</b>
        ${sel(q, "keyAnswer", [["", "Key ?"], ["A", "A"], ["B", "B"], ["C", "C"], ["D", "D"]])}${sel(q, "studentAnswer", [["NONE", "—"], ["A", "A"], ["B", "B"], ["C", "C"], ["D", "D"]])}</div>`).join("")}</div></div>
    <details class="card"><summary style="cursor:pointer;font-weight:600">Preview the questions as read (${qs.length})</summary>
      <div style="margin-top:10px">${qs.map((q) => `<div style="padding:8px 0;border-bottom:1px solid var(--line)"><b>Q${q.number}.</b> ${esc(q.text.slice(0, 300))}${q.flags?.length ? ` <span class="chip warn">${esc(q.flags[0])}</span>` : ""}
        <div class="small muted">A) ${esc(q.options.A)} · B) ${esc(q.options.B)} · C) ${esc(q.options.C)} · D) ${esc(q.options.D)}</div></div>`).join("")}</div></details>
    <div class="card"><div class="row" style="justify-content:space-between"><label class="check"><input type="checkbox" id="confirmOk"> I have checked the key and the student's responses</label>
      <button class="btn primary" id="goGrade" disabled>Classify, grade & save →</button></div></div>`;
  view.onchange = (e) => {
    const s = e.target.closest("select[data-n]");
    if (s) { const q = qs.find((x) => x.number === Number(s.dataset.n)); q[s.dataset.f] = s.value; s.closest(".ans-cell").classList.toggle("miss", !q.keyAnswer || q.studentAnswer === "NONE"); }
    if (e.target.id === "confirmOk") $("#goGrade").disabled = !e.target.checked;
  };
  $("#goGrade").onclick = classifyAndSave;
}

async function classifyAndSave() {
  const ui = progressView("Classifying and grading");
  try {
    await loadAI();
    ui.stage("Loading the on-device AI…", 0.02);
    await AI.engine.ensureEngine();
    const syl = await getSyllabus();
    const qs = draft.questions;
    for (const q of qs) { if (q.keyAnswer) q.keySource = "official"; else q.keyAnswer = "UNKNOWN"; }
    await AI.pipeline.classifyQuestions(qs, syl, (m) => { ui.stage(m, 0.3); ui.log(m); });
    if (qs.some((q) => q.keyAnswer === "UNKNOWN")) await AI.pipeline.solveKey(qs, (m) => { ui.stage(m, 0.7); ui.log(m); });
    ui.stage("Saving…", 0.95);
    const fd = new FormData();
    for (const f of draft.paper) fd.append("paper", f);
    for (const f of draft.response) fd.append("response", f);
    for (const f of draft.key) fd.append("key", f);
    fd.append("meta", JSON.stringify({ ...draft.student, testName: draft.testName, keyTyped: !!draft.keyText.trim(), questions: qs }));
    const r = await api("/api/analyses", { method: "POST", body: fd });
    draft = null;
    location.hash = `#/analysis/${r.id}/review`;
    setTimeout(() => startGeneration(r.id), 300);
  } catch (e) {
    view.insertAdjacentHTML("afterbegin", aiProblemNotice(e.message));
  }
}

// ---------- generation runner (on this device) ----------
async function startGeneration(id, onlyNumber = null, note = "") {
  if (AI.runner?.active) return toast("Generation is already running in this tab.", true);
  await loadAI();
  const a = await api(`/api/analyses/${id}`);
  const todo = a.questions.filter((q) => q.status !== "correct" && (onlyNumber ? q.number === onlyNumber : q.genStatus !== "done"));
  if (!todo.length) return toast("Nothing left to generate.");
  const runner = AI.runner = { active: true, id, total: todo.length, done: 0, current: null, step: "", stopped: false, label: `${a.studentName} · ${a.testName}`, stop() { this.stopped = true; } };
  const syl = await getSyllabus();
  if (location.hash.startsWith(`#/analysis/${id}`)) route();
  try {
    await AI.engine.ensureEngine();
    for (const q of todo) {
      if (runner.stopped || !me) break;
      runner.current = q.number; runner.step = "Starting…"; refreshRunner();
      try {
        const out = await AI.pipeline.generateForQuestion(q, syl, { note, onStep: (m) => { runner.step = m; refreshRunner(); } });
        await api(`/api/analyses/${id}/questions/${q.number}/generation`, { method: "PUT", body: out });
      } catch (e) {
        await api(`/api/analyses/${id}/questions/${q.number}/generation-error`, { method: "POST", body: { message: e.message } }).catch(() => {});
        if (/WebGPU|graphics|memory|download/i.test(e.message)) { toast(e.message, true); break; }
      }
      runner.done++;
      if (location.hash.startsWith(`#/analysis/${id}`)) route();
    }
  } catch (e) { toast(e.message, true); }
  runner.active = false; runner.current = null;
  if (location.hash.startsWith(`#/analysis/${id}`)) route();
  toast(runner.stopped ? "Generation stopped" : "Generation finished");
}
function refreshRunner() {
  const el = $("#runnerBox");
  const r = AI.runner;
  if (el && r) el.innerHTML = runnerHtml(r);
  if (AI.engine) renderAIStatus(AI.engine.status);
}
const runnerHtml = (r) => `<div class="row" style="justify-content:space-between;margin-bottom:10px"><b><span class="spin"></span> Q${r.current ?? "…"} · ${esc(r.step)}</b>
  <span class="row"><span class="muted small">${r.done}/${r.total} questions</span><button class="btn sm bad" id="stopRun">Stop</button></span></div>
  <div class="progress"><i style="width:${(r.done / r.total) * 100}%"></i></div>
  <div class="faint small" style="margin-top:8px">Generating on this device: mistake analysis → 5 new MCQs (2 similar, 2 harder, 1 conceptual) → independent re-solve of each. Keep this tab open.</div>`;

// ---------- staff: analysis page ----------
const ui = { subject: "all", editing: null };
let current = null;
async function analysisPage(id, tab = "review") {
  const a = await api(`/api/analyses/${id}`);
  current = a;
  const ps = a.summary.practice;
  const running = AI.runner?.active && AI.runner.id === id;
  const pendingGen = a.questions.filter((q) => q.status !== "correct" && q.genStatus !== "done").length;
  const tabs = [["report", "Performance report"], ["review", `Review questions<span class="count">${ps.pending} pending</span>`], ["export", "Assign, share & export"]];
  view.innerHTML = `
    <div class="page-head"><div><div class="small faint"><a href="#/analyses">Analyses</a> / ${esc(a.testName)}</div>
      <h1>${esc(a.studentName)} <span class="faint" style="font-weight:500;font-size:18px">· ${esc(a.testName)}</span></h1>
      <p>Roll ${esc(a.roll)} · ${esc(a.batch || "No batch")} · ${fmtDate(a.createdAt)} ${a.demo ? `· <span class="chip warn">Demo data</span>` : ""}</p></div>
      <div class="row">${analysisStatusChip(a.status)}<a class="btn" href="#/students/${encodeURIComponent(a.studentId)}">Student history</a>${isReviewer() ? `<button class="btn ghost bad" id="del">Delete</button>` : ""}</div></div>
    ${running ? `<div class="card" id="runnerBox" style="margin-bottom:16px">${runnerHtml(AI.runner)}</div>`
      : pendingGen ? `<div class="notice warn" style="margin-bottom:16px">${pendingGen} incorrect/unattempted question(s) still need practice questions. <button class="btn sm primary" id="genNow" style="margin-left:8px">Generate on this device</button></div>` : ""}
    ${a.keySource === "ai" ? `<div class="notice warn" style="margin-bottom:16px"><b>No official answer key was uploaded.</b> Answers tagged <b>AI</b> were solved on this device – check them with <b>Fix</b>; a corrected key re-grades the question instantly.</div>` : ""}
    <div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? "on" : ""}">${l}</button>`).join("")}</div><div id="tabBody"></div>`;
  $("#del")?.addEventListener("click", async () => { if (!(await confirmBox("Delete this analysis, its practice questions, assignments and share links?", "Delete", true))) return; await api(`/api/analyses/${a.id}`, { method: "DELETE" }); location.hash = "#/analyses"; });
  $("#genNow")?.addEventListener("click", () => startGeneration(a.id));
  $("#stopRun")?.addEventListener("click", () => { AI.runner?.stop(); toast("Stopping after the current question…"); });
  view.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => (location.hash = `#/analysis/${a.id}/${b.dataset.tab}`)));
  ({ report: reportTab, review: reviewTab, export: exportTab }[tab] || reviewTab)(a);
  if (!running && a.status === "generating") pollTimer = setTimeout(() => { if (!ui.editing && !document.querySelector(".modal-bg")) route(); }, 10000);
}

function reportTab(a) {
  const r = a.report;
  $("#tabBody").innerHTML = `${kpis(r)}
    <div class="grid g2" style="margin-top:16px;align-items:start"><div>${subjectBars(r)}</div><div>${mistakeBars(r)}</div></div>
    <div class="grid g2" style="margin-top:16px;align-items:start"><div>${weakTable(r)}</div>
      <div class="card"><div class="card-head"><h3>Question map</h3><div class="legend"><span style="--c:var(--ok)">Correct</span><span style="--c:var(--bad)">Incorrect</span><span style="--c:#b6bfcd">Not attempted</span></div></div>
      <div class="qgrid">${a.questions.map((q) => `<div class="qcell ${q.status}" title="Q${q.number} · ${esc(q.subject)} · ${esc(q.chapter)}" data-q="${q.number}">${q.number}</div>`).join("")}</div></div></div>`;
  $("#tabBody").querySelectorAll(".qcell").forEach((c) => (c.onclick = () => {
    const q = a.questions.find((x) => x.number === Number(c.dataset.q));
    if (q.status === "correct") return toast(`Q${q.number} was answered correctly – no practice questions.`);
    ui.subject = "all"; location.hash = `#/analysis/${a.id}/review`;
    setTimeout(() => document.getElementById(`oq-${q.number}`)?.scrollIntoView({ behavior: "smooth" }), 300);
  }));
}

function reviewTab(a) {
  const eligible = a.questions.filter((q) => q.status !== "correct");
  const count = (s) => eligible.filter((q) => s === "all" || q.subject === s).length;
  const shown = eligible.filter((q) => ui.subject === "all" || q.subject === ui.subject);
  const correct = a.questions.filter((q) => q.status === "correct" && (ui.subject === "all" || q.subject === ui.subject));
  const ps = a.summary.practice;
  $("#tabBody").innerHTML = `
    <div class="row" style="justify-content:space-between;margin-bottom:14px">
      <div class="subtabs" style="margin:0">${["all", ...SUBJECTS].map((s) => `<button class="${s} ${ui.subject === s ? "on" : ""}" data-subj="${s}">${s === "all" ? "All subjects" : s} · ${count(s)}</button>`).join("")}</div>
      <div class="row"><span class="small muted">${ps.approved} approved · ${ps.pending} pending · ${ps.rejected || 0} rejected${ps.unverified ? ` · <span style="color:var(--warn)">${ps.unverified} flagged</span>` : ""}</span>
        ${isReviewer() ? `<button class="btn sm ok" id="approveVerified">✓ Approve all verified${ui.subject !== "all" ? ` (${ui.subject})` : ""}</button>` : ""}</div></div>
    ${!isReviewer() ? `<div class="notice" style="margin-bottom:14px">You can view and generate practice. Teachers approve questions before they reach the student.</div>` : ""}
    ${shown.length ? shown.map(originalCard).join("") : `<div class="card empty"><h3>No practice needed here</h3><p>All questions in this view were answered correctly.</p></div>`}
    ${correct.length ? `<details class="card"><summary style="cursor:pointer;font-weight:600">${correct.length} correctly answered question(s) – no practice generated</summary>
      <div class="table-wrap"><table style="margin-top:10px"><tr><th>Q</th><th>Subject</th><th>Chapter / topic</th><th>Key</th><th>Student</th><th></th></tr>
      ${correct.map((q) => `<tr><td><b>${q.number}</b></td><td><span class="chip ${esc(q.subject)}">${esc(q.subject)}</span></td><td>${esc(q.chapter)}<div class="faint small">${esc(q.topic)}</div></td><td>${esc(q.keyAnswer)}${keyTag(q)}</td><td>${esc(q.studentAnswer)}</td>
      <td><button class="btn sm ghost" data-fix="${q.number}">Fix</button></td></tr>`).join("")}</table></div></details>` : ""}`;
  const body = $("#tabBody");
  body.querySelectorAll("[data-subj]").forEach((b) => (b.onclick = () => { ui.subject = b.dataset.subj; reviewTab(a); }));
  $("#approveVerified")?.addEventListener("click", async () => {
    const r = await api(`/api/analyses/${a.id}/bulk-status`, { method: "POST", body: { status: "approved", verifiedOnly: true, subject: ui.subject === "all" ? null : ui.subject } });
    toast(`${r.updated} question(s) approved`); route();
  });
  body.onclick = reviewActions;
}

function originalCard(q) {
  const o = q.options || {};
  const keyLetters = String(q.keyAnswer).split(/[^A-D]+/).filter(Boolean);
  const opts = ["A", "B", "C", "D"].map((k) => `<div class="opt ${keyLetters.includes(k) ? "key" : q.studentAnswer === k ? "wrong" : ""}"><b>${k}</b><span>${esc(o[k])}</span></div>`).join("");
  const working = AI.runner?.active && AI.runner.id === current.id && AI.runner.current === q.number;
  const gen = q.genStatus;
  const stateLine = working ? `<div class="notice" style="margin-top:12px"><span class="spin"></span> ${esc(AI.runner.step)}</div>`
    : gen === "error" ? `<div class="notice bad" style="margin-top:12px">Generation failed: ${esc(q.genError)} <button class="btn sm" data-regen-all="${q.number}" style="margin-left:8px">Retry on this device</button></div>`
    : gen !== "done" ? `<div class="notice warn" style="margin-top:12px">Practice not generated yet. <button class="btn sm" data-regen-all="${q.number}" style="margin-left:8px">Generate 5 questions</button></div>` : "";
  const count = (q.practice || []).length;
  return `<div class="oq" id="oq-${q.number}">
    <div class="oq-head"><div>
      <div class="row"><span class="qno">Q${q.number}</span>${statusChip(q.status)}<span class="chip ${esc(q.subject)}">${esc(q.subject)}${q.chemBranch && q.chemBranch !== "None" ? ` · ${esc(q.chemBranch)}` : ""}</span><span class="chip">${esc(q.difficulty)}</span>
        ${count === 5 ? `<span class="chip ok">5 / 5 generated</span>` : ""}</div>
      <div class="small muted" style="margin-top:6px"><b>${esc(q.chapter || "Chapter not identified")}</b>${q.topic ? ` › ${esc(q.topic)}` : ""}${q.subtopic ? ` › ${esc(q.subtopic)}` : ""}</div></div>
      <div class="row"><span class="small">Key <b>${esc(q.keyAnswer)}</b>${keyTag(q)} · Student <b style="color:${q.status === "incorrect" ? "var(--bad)" : "var(--skip)"}">${q.studentAnswer === "NONE" ? "—" : esc(q.studentAnswer)}</b></span>
        <button class="btn sm ghost" data-fix="${q.number}">Fix</button>
        ${count ? `<button class="btn sm" data-regen-all="${q.number}" ${AI.runner?.active ? "disabled" : ""}>↻ Regenerate all 5</button>` : ""}</div></div>
    <div class="oq-body">
      <details class="orig" ${count ? "" : "open"}><summary style="cursor:pointer;font-weight:600">Original question</summary>
        <div class="pre" style="margin-top:8px">${esc(q.text)}</div><div class="opts">${opts}</div>
        ${q.flags?.length ? `<div class="small" style="margin-top:8px;color:var(--warn)">⚠ ${q.flags.map(esc).join(" · ")}</div>` : ""}</details>
      ${q.coreConcept ? `<div class="insight">
        ${q.status === "incorrect" && q.mistake ? `<div class="mistake"><div class="t">Likely mistake · ${esc(q.mistake.category)}</div>${esc(q.mistake.reasoning)}</div>` : ""}
        ${q.status === "unattempted" ? `<div class="mistake" style="background:#f6f7fa;border-color:var(--line)"><div class="t">Not attempted</div>No reason assumed; the concept to strengthen is shown alongside.</div>` : ""}
        <div class="gap"><div class="t">Concept gap</div>${esc(q.conceptGap)}</div>
        <div><div class="t">Core concept · pattern</div>${esc(q.coreConcept)}<div class="faint small" style="margin-top:4px">Pattern: ${esc(q.pattern)}<br>NCERT: ${esc(q.ncertRef)}</div></div></div>` : ""}
      ${stateLine}
      ${(q.practice || []).map((p, i) => practiceCard(p, i)).join("")}
    </div></div>`;
}
function practiceCard(p, i) {
  if (ui.editing === p.id) return editCard(p, i);
  const optCell = (k) => {
    const en = p.options[k] || "";
    const hi = p.optionsHi?.[k] || "";
    const showHi = hi && hi.trim() !== en.trim();
    return `<div class="opt ${k === p.correct ? "key" : ""}"><b>${k}</b><div><span>${esc(en)}</span>${showHi ? `<span class="opt-hi">${esc(hi)}</span>` : ""}</div></div>`;
  };
  const opts = ["A", "B", "C", "D"].map(optCell).join("");
  return `<div class="pq ${p.status}" id="pq-${p.id}">
    <div class="pq-top"><div class="row"><span class="tier ${p.tier}">${TIER_LABEL[p.tier]}</span><b class="small">Practice ${i + 1}</b>
      ${p.questionHi ? `<span class="chip brand">EN + हिन्दी</span>` : ""}
      ${p.verified ? `<span class="chip ok" title="Re-solved independently by the AI; the answer matched">✓ Answer verified</span>` : `<span class="chip warn" title="${esc(p.verifyNote)}">⚠ Needs check</span>`}
      ${p.edited ? `<span class="chip brand">Edited</span>` : ""}${p.status !== "pending" ? `<span class="chip ${p.status === "approved" ? "ok" : "bad"}">${p.status}</span>` : ""}</div>
      ${isReviewer() ? `<div class="row">
        <button class="btn sm ok ${p.status === "approved" ? "on" : ""}" data-status="approved" data-pid="${p.id}">✓ Approve</button>
        <button class="btn sm bad ${p.status === "rejected" ? "on" : ""}" data-status="rejected" data-pid="${p.id}">✕ Reject</button>
        <button class="btn sm" data-edit="${p.id}">✎ Edit</button>
        <button class="btn sm" data-regen="${p.id}" ${AI.runner?.active ? "disabled" : ""}>↻ Regenerate</button></div>` : ""}</div>
    <div class="qtext">${esc(p.question)}</div>
    ${p.questionHi ? `<div class="qtext-hi">${esc(p.questionHi)}</div>` : ""}
    <div class="opts">${opts}</div>
    ${!p.verified && p.verifyNote ? `<div class="notice warn small" style="margin-top:10px"><b>Verifier note:</b> ${esc(p.verifyNote)}</div>` : ""}
    <details><summary>Solution & explanation (answer ${p.correct})</summary>
      <div class="sol"><b>Solution.</b> ${esc(p.solution)}${p.solutionHi ? `\n<b>हल:</b> ${esc(p.solutionHi)}` : ""}</div>
      <div class="sol"><b>Explanation.</b> ${esc(p.explanation)}${p.explanationHi ? `\n<b>व्याख्या:</b> ${esc(p.explanationHi)}` : ""}</div></details></div>`;
}
function editCard(p, i) {
  return `<div class="pq" id="pq-${p.id}" data-editform="${p.id}"><div class="pq-top"><div class="row"><span class="tier ${p.tier}">${TIER_LABEL[p.tier]}</span><b class="small">Editing practice ${i + 1}</b></div></div>
    <div class="edit-grid">
      <div class="grid g2">
        <div><label class="f">Question (English)</label><textarea name="question" rows="3">${esc(p.question)}</textarea></div>
        <div><label class="f">Question (हिन्दी / Hindi)</label><textarea name="questionHi" rows="3">${esc(p.questionHi || "")}</textarea></div>
      </div>
      <div class="grid g2">${["A", "B", "C", "D"].map((k) => `<div><label class="f">Option ${k} (English)</label><input type="text" name="opt${k}" value="${esc(p.options[k])}"><label class="f" style="margin-top:6px">Option ${k} (हिन्दी)</label><input type="text" name="opt${k}Hi" value="${esc(p.optionsHi?.[k] || "")}"></div>`).join("")}</div>
      <div style="max-width:200px"><label class="f">Correct option</label><select name="correct">${["A", "B", "C", "D"].map((k) => `<option ${k === p.correct ? "selected" : ""}>${k}</option>`).join("")}</select></div>
      <div class="grid g2">
        <div><label class="f">Solution (English)</label><textarea name="solution" rows="3">${esc(p.solution)}</textarea></div>
        <div><label class="f">Solution (हिन्दी)</label><textarea name="solutionHi" rows="3">${esc(p.solutionHi || "")}</textarea></div>
      </div>
      <div class="grid g2">
        <div><label class="f">Explanation (English)</label><textarea name="explanation" rows="3">${esc(p.explanation)}</textarea></div>
        <div><label class="f">Explanation (हिन्दी)</label><textarea name="explanationHi" rows="3">${esc(p.explanationHi || "")}</textarea></div>
      </div>
      <div class="row"><button class="btn primary sm" data-save="${p.id}">Save changes</button><button class="btn sm" data-cancel>Cancel</button></div></div></div>`;
}

async function reviewActions(e) {
  const t = e.target.closest("button");
  if (!t) return;
  const a = current;
  const rerender = () => reviewTab(a);
  const findP = (pid) => { for (const q of a.questions) { const p = (q.practice || []).find((x) => x.id === pid); if (p) return [q, p]; } return []; };
  try {
    if (t.dataset.status) {
      const [, p] = findP(t.dataset.pid);
      const next = p.status === t.dataset.status ? "pending" : t.dataset.status;
      Object.assign(p, await api(`/api/practice/${p.id}/status`, { method: "POST", body: { status: next } }));
      a.summary.practice = recount(a); rerender();
    } else if (t.dataset.edit) { ui.editing = t.dataset.edit; rerender(); }
    else if (t.dataset.cancel !== undefined) { ui.editing = null; rerender(); }
    else if (t.dataset.save) {
      const f = document.querySelector(`[data-editform="${t.dataset.save}"]`);
      const v = (n) => f.querySelector(`[name="${n}"]`).value;
      const [, p] = findP(t.dataset.save);
      Object.assign(p, await api(`/api/practice/${p.id}`, {
        method: "PUT",
        body: {
          question: v("question"), questionHi: v("questionHi"),
          options: { A: v("optA"), B: v("optB"), C: v("optC"), D: v("optD") },
          optionsHi: { A: v("optAHi"), B: v("optBHi"), C: v("optCHi"), D: v("optDHi") },
          correct: v("correct"), solution: v("solution"), solutionHi: v("solutionHi"),
          explanation: v("explanation"), explanationHi: v("explanationHi"),
        },
      }));
      ui.editing = null; toast("Saved"); rerender();
    } else if (t.dataset.regen) {
      noteModal("Regenerate this question", "A new question of the same tier is written and independently re-solved on this device.", async (note) => {
        const [q, p] = findP(t.dataset.regen);
        const card = document.getElementById(`pq-${p.id}`);
        card.style.opacity = .5;
        card.querySelector(".pq-top").insertAdjacentHTML("beforeend", `<span class="chip brand" id="rgStep"><span class="spin"></span> Working…</span>`);
        try {
          await loadAI();
          const x = await AI.pipeline.regenerateOne(q, p, q.practice.filter((o) => o.id !== p.id), note, (m) => { const s = $("#rgStep"); if (s) s.innerHTML = `<span class="spin"></span> ${esc(m)}`; });
          await api(`/api/practice/${p.id}`, { method: "PUT", body: { ...x, regenerated: true } });
          toast("New question generated");
        } catch (err) { toast(err.message, true); }
        route();
      });
    } else if (t.dataset.regenAll) {
      const q = a.questions.find((x) => x.number === Number(t.dataset.regenAll));
      if (!q.practice?.length) return startGeneration(a.id, q.number);
      noteModal(`Regenerate all 5 for Q${q.number}`, "The current five practice questions are replaced with a fresh, verified set.", async (note) => { startGeneration(a.id, q.number, note); });
    } else if (t.dataset.fix) fixModal(a, a.questions.find((q) => q.number === Number(t.dataset.fix)));
  } catch (err) { toast(err.message, true); }
}
function recount(a) {
  const s = { eligible: 0, generated: 0, approved: 0, rejected: 0, pending: 0, unverified: 0 };
  for (const q of a.questions) if (q.status !== "correct") { s.eligible++; for (const p of q.practice || []) { s.generated++; s[p.status]++; if (!p.verified) s.unverified++; } }
  return s;
}
function noteModal(title, desc, onGo) {
  if (AI.runner?.active) return toast("Wait for the current generation to finish.", true);
  modal(`<h2>${esc(title)}</h2><p class="muted">${esc(desc)}</p>
    <label class="f" for="note">Optional instruction for the AI</label><textarea id="note" placeholder="e.g. Use a graph-based variant · Keep strictly to NCERT wording"></textarea>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="goRegen">Regenerate</button></div>`,
  (bg, close) => { bg.querySelector("#goRegen").onclick = () => { const n = bg.querySelector("#note").value; close(); onGo(n); }; });
}
function fixModal(a, q) {
  const sel = (name, val, opts) => `<select name="${name}">${opts.map((o) => `<option ${o === val ? "selected" : ""}>${o}</option>`).join("")}</select>`;
  modal(`<h2>Correct Q${q.number}</h2><p class="muted small">Fix a misread key or response, or the classification. The question is re-graded instantly. If it becomes correct its practice set is removed; if it becomes incorrect or unattempted you can generate a set.</p>
    <div class="grid g2"><div><label class="f">Answer key</label>${sel("keyAnswer", q.keyAnswer, [...new Set([q.keyAnswer, "A", "B", "C", "D", "BONUS"])])}</div>
    <div><label class="f">Student answer</label>${sel("studentAnswer", q.studentAnswer, ["A", "B", "C", "D", "NONE"])}</div>
    <div><label class="f">Subject</label>${sel("subject", q.subject, SUBJECTS)}</div>
    <div><label class="f">Chapter</label><input type="text" name="chapter" value="${esc(q.chapter)}"></div></div>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="saveFix">Save & re-grade</button></div>`,
  (bg, close) => { bg.querySelector("#saveFix").onclick = async () => {
    const v = (n) => bg.querySelector(`[name="${n}"]`).value;
    try { await api(`/api/analyses/${a.id}/questions/${q.number}`, { method: "PATCH", body: { keyAnswer: v("keyAnswer"), studentAnswer: v("studentAnswer"), subject: v("subject"), chapter: v("chapter") } }); close(); toast("Re-graded"); route(); }
    catch (err) { toast(err.message, true); }
  }; });
}

function exportTab(a) {
  const approved = a.questions.flatMap((q) => (q.practice || []).filter((p) => p.status === "approved").map((p) => ({ ...p, subject: q.subject })));
  const bySubj = SUBJECTS.map((s) => [s, approved.filter((p) => p.subject === s).length]);
  const rev = isReviewer();
  $("#tabBody").innerHTML = `
    <div class="grid g2" style="align-items:start">
      <div class="card"><div class="card-head"><h3>Download PDFs</h3><span class="chip ok">${approved.length} approved</span></div>
        <div class="row" style="margin-bottom:14px">${bySubj.map(([s, n]) => `<span class="chip ${s}">${s}: ${n}</span>`).join("")}</div>
        <p class="muted small">Only approved questions are included. The paper opens in a print view – choose <b>Save as PDF</b>.</p>
        <div class="row"><button class="btn primary" data-print="paper" ${approved.length ? "" : "disabled"}>⬇ Practice paper (PDF)</button>
        <button class="btn" data-print="key" ${approved.length ? "" : "disabled"}>⬇ Answer key & solutions (PDF)</button></div></div>
      ${rev ? `<div class="card"><div class="card-head"><h3>Assign to ${esc(a.studentName)}</h3></div>
        <label class="f" for="asTitle">Paper title</label><input type="text" id="asTitle" value="Personalized Practice – ${esc(a.testName)}">
        <div style="margin:12px 0" class="grid"><label class="check"><input type="checkbox" id="asScore" checked> Show score right after submission</label>
        <label class="check"><input type="checkbox" id="asExpl"> Show answers & explanations after submission</label></div>
        <button class="btn primary" id="assign" ${approved.length ? "" : "disabled"}>Assign ${approved.length} questions</button></div>` : ""}</div>
    <div class="card"><div class="card-head"><h3>Assignments & share links</h3></div>
      ${a.assignments.length ? a.assignments.map((x) => `<div style="padding:12px 0;border-bottom:1px solid var(--line)">
        <div class="row" style="justify-content:space-between"><div><b>${esc(x.title)}</b> <span class="faint small">· ${fmtDate(x.createdAt)} · ${x.questionCount} questions</span></div>
          <div class="small">${x.lastAttempt ? `Latest: <b>${x.lastAttempt.marks}/${x.lastAttempt.maxMarks}</b> (${x.lastAttempt.percentage}%) · ${x.attemptCount} attempt(s)` : `<span class="faint">Not submitted yet</span>`}</div></div>
        ${rev ? `<div class="row small" style="margin-top:8px"><label class="check"><input type="checkbox" data-flag="showScore" data-as="${x.id}" ${x.showScore ? "checked" : ""}> Show score</label>
          <label class="check"><input type="checkbox" data-flag="showExplanations" data-as="${x.id}" ${x.showExplanations ? "checked" : ""}> Show explanations</label>
          <button class="btn sm" data-share="${x.id}" data-key="0">🔗 Share paper link</button><button class="btn sm" data-share="${x.id}" data-key="1">🔗 Share paper + key link</button>
          <button class="btn sm ghost bad" data-del-as="${x.id}">Remove</button></div>
          ${x.shares.map((s) => `<div class="copybox" style="margin-top:8px"><input type="text" readonly value="${location.origin}/share.html#${s.token}"><span class="chip ${s.includeKey ? "warn" : "brand"}">${s.includeKey ? "with key" : "paper only"}</span>
            <button class="btn sm" data-copy="${location.origin}/share.html#${s.token}">Copy</button><button class="btn sm ghost bad" data-revoke="${s.token}">Revoke</button></div>`).join("")}` : ""}</div>`).join("")
        : `<div class="muted">No assignments yet.</div>`}
      <div class="faint small" style="margin-top:10px">Share links open a read-only paper without signing in. Revoke a link to stop it working immediately.</div></div>`;
  const body = $("#tabBody");
  body.querySelectorAll("[data-print]").forEach((b) => (b.onclick = () => window.open(`/print.html?a=${a.id}&type=${b.dataset.print}`, "_blank")));
  $("#assign")?.addEventListener("click", async () => {
    try { await api(`/api/analyses/${a.id}/assign`, { method: "POST", body: { title: $("#asTitle").value, showScore: $("#asScore").checked, showExplanations: $("#asExpl").checked } }); toast("Assigned to student"); route(); }
    catch (err) { toast(err.message, true); }
  });
  body.onchange = async (e) => { const c = e.target.closest("[data-flag]"); if (c) { await api(`/api/assignments/${c.dataset.as}`, { method: "PATCH", body: { [c.dataset.flag]: c.checked } }); toast("Updated"); } };
  body.onclick = async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.share) { const s = await api(`/api/assignments/${b.dataset.share}/share`, { method: "POST", body: { includeKey: b.dataset.key === "1" } }); await copy(s.url); route(); }
    if (b.dataset.copy) copy(b.dataset.copy);
    if (b.dataset.revoke) { await api(`/api/shares/${b.dataset.revoke}`, { method: "DELETE" }); toast("Link revoked"); route(); }
    if (b.dataset.delAs && (await confirmBox("Remove this assignment, its submissions and share links?", "Remove", true))) { await api(`/api/assignments/${b.dataset.delAs}`, { method: "DELETE" }); route(); }
  };
}

// ---------- staff: students ----------
async function studentsPage() {
  const list = await api("/api/students");
  const canAdd = ["superadmin", "edp"].includes(me.role);
  view.innerHTML = `<div class="page-head"><div><h1>Students</h1><p>Test history and practice progress for every student.</p></div>
    <div class="row"><input type="search" id="q" placeholder="Search name, roll or batch" style="max-width:260px">${canAdd ? `<button class="btn primary" id="addStu">＋ Add student</button>` : ""}</div></div>
    <div class="card" id="tbl"></div>`;
  const draw = (f = "") => {
    const rows = list.filter((s) => `${s.name} ${s.roll} ${s.batch} ${s.loginId} ${s.email}`.toLowerCase().includes(f.toLowerCase()));
    $("#tbl").innerHTML = rows.length ? `<div class="table-wrap"><table><tr><th>Student</th><th>Roll</th><th>Batch</th><th>Login</th><th class="num">Tests</th><th class="num">Assignments</th><th>Last test</th></tr>
      ${rows.map((s) => `<tr class="click" data-href="#/students/${encodeURIComponent(s.id)}"><td><b>${esc(s.name)}</b><div class="faint small">${esc(s.loginId || s.email || "no login ID")}</div></td><td>${esc(s.roll)}</td><td>${esc(s.batch)}</td>
      <td>${!(s.loginId || s.email) ? `<span class="chip">No login</span>` : s.active ? `<span class="chip ok">Active</span>` : `<span class="chip bad">Deactivated</span>`}</td>
      <td class="num">${s.tests}</td><td class="num">${s.assignments}</td><td>${s.lastTest ? `${esc(s.lastTest.testName)} · <b>${s.lastTest.percentage}%</b>` : "—"}</td></tr>`).join("")}</table></div>`
      : `<div class="empty"><h3>No students yet</h3><p>Add students, or they are created when you upload a test.</p></div>`;
  };
  draw();
  $("#q").oninput = (e) => draw(e.target.value);
  $("#addStu")?.addEventListener("click", () => userModal({ role: "student" }, () => route()));
}
async function studentPage(id) {
  const d = await api(`/api/students/${encodeURIComponent(id)}`);
  const tests = d.analyses.filter((a) => a.report.total);
  const attempts = d.assignments.filter((x) => x.lastAttempt);
  view.innerHTML = `
    <div class="page-head"><div><div class="small faint"><a href="#/students">Students</a> / ${esc(d.student.roll)}</div><h1>${esc(d.student.name)}</h1><p>Roll ${esc(d.student.roll)} · ${esc(d.student.batch || "No batch")} · ${esc(d.student.email || "no login email")}</p></div></div>
    <h3 style="margin-bottom:10px">Combined performance (${tests.length} test${tests.length === 1 ? "" : "s"})</h3>${kpis(d.combined)}
    <div class="card" style="margin-top:16px"><div class="card-head"><h3>Improvement trend</h3></div>
      ${lineChart([{ label: "Test score %", color: "#4f46e5", points: tests.map((a) => ({ x: a.testName, y: a.report.percentage })) },
        { label: "Practice score %", color: "#059669", points: attempts.map((x) => ({ x: x.title.replace("Personalized Practice – ", "Practice: "), y: x.lastAttempt.percentage })) }])}</div>
    <div class="grid g2" style="margin-top:16px;align-items:start"><div>${subjectBars(d.combined)}</div><div>${weakTable(d.combined)}</div></div>
    <div class="card"><div class="card-head"><h3>Test history</h3></div>${analysesTable([...d.analyses].reverse())}</div>`;
}

// ---------- super admin: users & access ----------
function userModal(u, done) {
  const isSA = me.role === "superadmin";
  const roles = isSA ? ["superadmin", "edp", "teacher", "student"] : ["student"];
  modal(`<h2>${u.id ? "Edit user" : "Add user"}</h2>
    <div class="grid g2">
      <div><label class="f" for="uName">Name *</label><input type="text" id="uName" value="${esc(u.name || "")}" placeholder="e.g. Rahul Verma"></div>
      <div><label class="f" for="uRole">Role</label><select id="uRole">${roles.map((r) => `<option value="${r}" ${u.role === r ? "selected" : ""}>${ROLE_LABEL[r]}</option>`).join("")}</select></div>
      ${isSA ? `<div><label class="f" for="uLoginId">Login ID${u.role === "student" ? " (or email)" : " *"}</label><input type="text" id="uLoginId" autocomplete="off" value="${esc(u.loginId || u.email || "")}" placeholder="e.g. rahul.phy or rahul@neet.local"></div>
        <div><label class="f" for="uPw">${u.id ? (u.hasPassword ? "New password (optional)" : "Set password") : "Password *"}</label><input type="password" id="uPw" autocomplete="new-password" placeholder="${u.id ? "Leave blank to keep current" : "Min 4 characters"}"></div>` : ""}
      <div><label class="f" for="uEmail">Email (optional)</label><input type="text" id="uEmail" inputmode="email" value="${esc(u.email || "")}" placeholder="optional"></div>
      <div class="stuOnly"><label class="f" for="uRoll">Roll number *</label><input type="text" id="uRoll" value="${esc(u.roll || "")}"></div>
      <div class="stuOnly"><label class="f" for="uBatch">Batch</label><input type="text" id="uBatch" value="${esc(u.batch || "")}"></div>
    </div>
    ${isSA && u.id !== me.id ? `<label class="check" style="margin-top:12px"><input type="checkbox" id="uActive" ${u.active !== false ? "checked" : ""}> Active (user can log in)</label>` : ""}
    <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="uSave">Save</button></div>`,
  (bg, close) => {
    const sync = () => bg.querySelectorAll(".stuOnly").forEach((x) => (x.hidden = bg.querySelector("#uRole").value !== "student"));
    bg.querySelector("#uRole").onchange = sync; sync();
    bg.querySelector("#uSave").onclick = async () => {
      const v = (id) => bg.querySelector(id)?.value.trim() ?? "";
      const body = { name: v("#uName"), role: v("#uRole"), roll: v("#uRoll"), batch: v("#uBatch"), email: v("#uEmail") || null };
      if (isSA) {
        body.loginId = v("#uLoginId") || null;
        const pw = bg.querySelector("#uPw")?.value || "";
        if (!u.id && body.loginId && !pw) return toast("Enter a password for this user.", true);
        if (pw) body.password = pw;
        const actEl = bg.querySelector("#uActive");
        if (actEl) body.active = actEl.checked;
      }
      if (!body.name) return toast("Enter a name.", true);
      try { await api(u.id ? `/api/users/${u.id}` : "/api/users", { method: u.id ? "PATCH" : "POST", body }); close(); toast("Saved"); done?.(); }
      catch (err) { toast(err.message, true); }
    };
  });
}
function passwordModal(u, done) {
  modal(`<h2>Change password</h2>
    <p class="muted small">Set a new password for <b>${esc(u.name)}</b> (${esc(u.loginId || u.email || u.roll || "no ID")}).</p>
    <label class="f" for="newPw">New password *</label>
    <input type="password" id="newPw" autocomplete="new-password" placeholder="Min 4 characters" required>
    <label class="f" for="confPw" style="margin-top:10px">Confirm password *</label>
    <input type="password" id="confPw" autocomplete="new-password" placeholder="Re-enter password" required>
    <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pwSave">Update password</button></div>`,
  (bg, close) => {
    bg.querySelector("#newPw").focus();
    bg.querySelector("#pwSave").onclick = async () => {
      const p1 = bg.querySelector("#newPw").value;
      const p2 = bg.querySelector("#confPw").value;
      if (p1.length < 4) return toast("Password must be at least 4 characters.", true);
      if (p1 !== p2) return toast("Passwords do not match.", true);
      try { await api(`/api/users/${u.id}/password`, { method: "POST", body: { password: p1 } }); close(); toast("Password updated"); done?.(); }
      catch (err) { toast(err.message, true); }
    };
  });
}
async function usersPage() {
  const users = await api("/api/users");
  const counts = Object.fromEntries(["superadmin", "edp", "teacher", "student"].map((r) => [r, users.filter((u) => u.role === r).length]));
  const activeCount = users.filter((u) => u.active).length;
  view.innerHTML = `
    <div class="page-head"><div><h1>Users & access</h1><p>Super admin creates user IDs and passwords, changes passwords, and activates, deactivates, or deletes accounts. Deactivated or deleted users cannot log in.</p></div>
      <div class="row"><button class="btn" id="bulk">Import CSV</button><button class="btn primary" id="add">＋ Add user</button></div></div>
    <div class="row" style="margin-bottom:12px">
      ${Object.entries(counts).map(([r, n]) => `<span class="chip">${ROLE_LABEL[r]}: ${n}</span>`).join("")}
      <span class="chip ok">Active: ${activeCount}</span>
      <span class="chip bad">Deactivated: ${users.length - activeCount}</span>
      <input type="search" id="uq" placeholder="Search name, ID, roll, role" style="max-width:260px;margin-left:auto">
    </div>
    <div class="card" id="utbl"></div>`;
  const draw = (f = "") => {
    const rows = users.filter((u) => `${u.name} ${u.loginId} ${u.email} ${u.roll} ${u.role}`.toLowerCase().includes(f.toLowerCase()));
    $("#utbl").innerHTML = `<div class="table-wrap"><table><tr><th>User</th><th>Login ID</th><th>Role</th><th>Status</th><th>Last sign-in</th><th></th></tr>
      ${rows.map((u) => `<tr>
        <td><b>${esc(u.name)}</b><div class="faint small">${u.roll ? `Roll ${esc(u.roll)}` : ""}${u.batch ? ` · ${esc(u.batch)}` : ""}${u.email && u.email !== u.loginId ? ` · ${esc(u.email)}` : ""}</div></td>
        <td><code>${esc(u.loginId || "—")}</code>${u.loginId && !u.hasPassword ? ` <span class="chip warn">No password</span>` : ""}</td>
        <td><span class="chip ${u.role === "superadmin" ? "brand" : ""}">${ROLE_LABEL[u.role]}</span></td>
        <td><label class="check"><input type="checkbox" data-active="${u.id}" ${u.active ? "checked" : ""} ${u.id === me.id ? "disabled" : ""}> ${u.active ? `<span class="chip ok">Active</span>` : `<span class="chip bad">Deactivated</span>`}</label></td>
        <td class="small">${u.lastLoginAt ? fmtDate(u.lastLoginAt) : "never"}</td>
        <td class="num"><div class="row" style="justify-content:flex-end">
          <button class="btn sm" data-pw="${u.id}">🔑 Password</button>
          <button class="btn sm" data-edit="${u.id}">Edit</button>
          ${u.id !== me.id ? `<button class="btn sm ${u.active ? "bad" : "ok"}" data-toggle="${u.id}" data-next="${u.active ? "0" : "1"}">${u.active ? "Deactivate" : "Activate"}</button>
            <button class="btn sm ghost bad" data-del="${u.id}">Delete</button>` : ""}</div></td></tr>`).join("")}</table></div>`;
  };
  draw();
  $("#uq").oninput = (e) => draw(e.target.value);
  $("#add").onclick = () => userModal({ role: "teacher", active: true }, route);
  $("#bulk").onclick = () => modal(`<h2>Import users</h2><p class="muted small">One per line: <code>loginId, password, name, role, roll, batch</code>. Roles: superadmin, edp, teacher, student (roll needed for students).</p>
    <textarea id="csv" rows="8" placeholder="priya@example.com, Pass@123, Priya Nair, student, N27-0142, NEET 2027 Evening&#10;rahul.phy, Teach@123, Rahul Verma, teacher"></textarea>
    <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="imp">Import</button></div>`,
    (bg, close) => { bg.querySelector("#imp").onclick = async () => {
      const r = await api("/api/users/bulk", { method: "POST", body: { csv: bg.querySelector("#csv").value } });
      close(); toast(`${r.added} added${r.errors.length ? `, ${r.errors.length} skipped` : ""}`, !!r.errors.length);
      if (r.errors.length) modal(`<h3>Skipped lines</h3><div class="log">${esc(r.errors.join("\n"))}</div><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-close>Close</button></div>`);
      route();
    }; });
  view.onclick = async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.pw) passwordModal(users.find((u) => u.id === b.dataset.pw), route);
    if (b.dataset.edit) userModal(users.find((u) => u.id === b.dataset.edit), route);
    if (b.dataset.toggle) {
      const next = b.dataset.next === "1";
      await api(`/api/users/${b.dataset.toggle}`, { method: "PATCH", body: { active: next } });
      toast(next ? "User activated" : "User deactivated – signed out everywhere"); route();
    }
    if (b.dataset.del && (await confirmBox("Delete this user? They are signed out immediately and can no longer log in. Their test history stays.", "Delete", true))) { await api(`/api/users/${b.dataset.del}`, { method: "DELETE" }); toast("User deleted"); route(); }
  };
  view.onchange = async (e) => {
    const c = e.target.closest("[data-active]"); if (!c) return;
    try { await api(`/api/users/${c.dataset.active}`, { method: "PATCH", body: { active: c.checked } }); toast(c.checked ? "User activated" : "User deactivated – signed out everywhere"); route(); }
    catch (err) { toast(err.message, true); c.checked = !c.checked; }
  };
}

// ---------- super admin: NTA syllabus ----------
async function syllabusPage() {
  const [syl, mon] = await Promise.all([api("/api/syllabus"), api("/api/syllabus/monitor")]);
  syllabusCache = syl;
  const newer = mon.changes.filter((c) => !syl.updatedAt || c.at > syl.updatedAt);
  view.innerHTML = `
    <div class="page-head"><div><h1>NEET (UG) syllabus</h1><p>The server checks the official NTA website daily for new or changed syllabus documents. The chapter list below is what the AI uses to classify questions and stay within the syllabus.</p></div>
      <button class="btn primary" id="check">↻ Check NTA now</button></div>
    ${newer.length ? `<div class="notice warn" style="margin-bottom:16px"><b>${newer.length} update(s) since the chapter list was last saved.</b> Review the document(s) below, then update and save the list.</div>` : ""}
    <div class="grid g2" style="align-items:start">
      <div class="card"><div class="card-head"><h3>Official documents on NTA</h3><span class="faint small">Last checked: ${mon.lastChecked ? new Date(mon.lastChecked).toLocaleString() : "never"}</span></div>
        ${mon.lastError ? `<div class="notice bad small" style="margin-bottom:10px">Last check failed: ${esc(mon.lastError)}</div>` : ""}
        ${mon.docs.length ? mon.docs.map((d) => `<div style="padding:10px 0;border-bottom:1px solid var(--line)"><a href="${esc(d.url)}" target="_blank" rel="noopener"><b>${esc(d.title)}</b></a>
          <div class="faint small">First seen ${fmtDate(d.firstSeen)} · last changed ${fmtDate(d.lastChanged)}${d.error ? ` · <span style="color:var(--bad)">${esc(d.error)}</span>` : ""}</div>
          ${d.hasText ? `<button class="btn sm" data-text="${esc(d.url)}" style="margin-top:6px">Read text</button> <button class="btn sm" data-compare="${esc(d.url)}" style="margin-top:6px">Compare with chapter list (AI)</button>` : ""}</div>`).join("") : `<div class="muted">No documents found yet. Click “Check NTA now”.</div>`}
        ${mon.changes.length ? `<h4 style="margin:14px 0 6px">Change log</h4>${mon.changes.slice(0, 10).map((c) => `<div class="small">${new Date(c.at).toLocaleDateString()} · <span class="chip ${c.kind === "new" ? "brand" : "warn"}">${c.kind}</span> ${esc(c.title)}</div>`).join("")}` : ""}
        <div id="docOut" style="margin-top:12px"></div></div>
      <div class="card"><div class="card-head"><h3>Chapter list used by the AI</h3><span class="faint small">${esc(syl.basedOn)}${syl.updatedAt ? ` · saved ${fmtDate(syl.updatedAt)}` : ""}</span></div>
        <p class="small muted">One chapter per line. Group names in brackets set the chemistry branch, e.g. “Chemistry (Organic)”.</p>
        ${Object.entries(syl.chapters).map(([g, list]) => `<label class="f" style="margin-top:10px">${esc(g)}</label><textarea data-group="${esc(g)}" rows="5">${esc(list.join("\n"))}</textarea>`).join("")}
        <label class="f" style="margin-top:10px" for="basedOn">Source note</label><input type="text" id="basedOn" value="${esc(newer[0] ? "Checked against: " + newer[0].title : syl.basedOn)}">
        <button class="btn primary" id="saveSyl" style="margin-top:12px">Save chapter list</button></div></div>`;
  $("#check").onclick = async (e) => { e.target.disabled = true; e.target.textContent = "Checking…"; try { await api("/api/syllabus/check", { method: "POST" }); toast("NTA checked"); } catch (err) { toast(err.message, true); } route(); };
  $("#saveSyl").onclick = async () => {
    const chapters = {};
    view.querySelectorAll("[data-group]").forEach((t) => (chapters[t.dataset.group] = t.value.split("\n").map((s) => s.trim()).filter(Boolean)));
    syllabusCache = await api("/api/syllabus", { method: "PUT", body: { chapters, basedOn: $("#basedOn").value } });
    toast("Chapter list saved"); route();
  };
  view.onclick = async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const out = $("#docOut");
    if (b.dataset.text) { const d = await api(`/api/syllabus/monitor/text?url=${encodeURIComponent(b.dataset.text)}`); out.innerHTML = `<div class="log" style="max-height:360px">${esc(d.text.slice(0, 60000))}</div>`; }
    if (b.dataset.compare) {
      out.innerHTML = `<div class="notice"><span class="spin"></span> <span id="cmpStep">Loading the on-device AI…</span></div>`;
      try {
        await loadAI();
        const d = await api(`/api/syllabus/monitor/text?url=${encodeURIComponent(b.dataset.compare)}`);
        const parts = AI.pipeline.chunk(d.text, 2500).slice(0, 40);
        const current = Object.entries(syl.chapters).map(([g, l]) => `${g}: ${l.join("; ")}`).join("\n").slice(0, 5000);
        const found = [];
        for (let i = 0; i < parts.length; i++) {
          $("#cmpStep").textContent = `Comparing part ${i + 1} of ${parts.length}…`;
          const r = await AI.engine.chatJSON("You compare an official NEET (UG) syllabus document with a chapter list. Report only units or chapters clearly present in the document but missing from the list.",
            `CURRENT LIST (abbreviated):\n${current.slice(0, 1800)}\n\nDOCUMENT PART:\n${parts[i]}`,
            { type: "object", properties: { missing: { type: "array", items: { type: "object", properties: { group: { enum: Object.keys(syl.chapters) }, chapter: { type: "string" } }, required: ["group", "chapter"] } } }, required: ["missing"] },
            { temperature: 0, maxTokens: 500 });
          for (const m of r.missing || []) if (!found.some((f) => f.chapter.toLowerCase() === m.chapter.toLowerCase())) found.push(m);
        }
        out.innerHTML = found.length ? `<div class="notice warn"><b>Possibly missing from the list (check against the document):</b><ul>${found.map((f) => `<li>${esc(f.group)} – ${esc(f.chapter)}</li>`).join("")}</ul>Add any that are right to the list and save.</div>` : `<div class="notice">No missing chapters were found.</div>`;
      } catch (err) { out.innerHTML = aiProblemNotice(err.message); }
    }
  };
}

// ---------- on-device AI settings ----------
async function aiPage() {
  await loadAI();
  const E = AI.engine;
  const g = await E.gpuInfo();
  const chosen = E.chosenPreset();
  const cached = Object.fromEntries(await Promise.all(E.PRESETS.map(async (p) => [p.id, await E.isCached(p.id)])));
  view.innerHTML = `
    <div class="page-head"><div><h1>On-device AI</h1><p>Practice questions are generated by an AI model that runs on this device. It needs no API key: the model downloads once over your internet connection, Chrome keeps it, and after that it runs locally.</p></div></div>
    ${g.ok ? `<div class="notice" style="margin-bottom:16px">✓ This browser supports WebGPU${g.f16 ? "" : " (32-bit mode)"}. Generation speed depends on this device's graphics chip.</div>` : `<div class="notice bad" style="margin-bottom:16px"><b>On-device AI can't run in this browser.</b> ${esc(g.reason)}</div>`}
    <div class="card"><div class="card-head"><h3>Model</h3></div>
      <div class="presets">${E.PRESETS.map((p) => `<label class="preset ${p.id === chosen ? "on" : ""}"><span><input type="radio" name="preset" value="${p.id}" ${p.id === chosen ? "checked" : ""}><b>${p.label}</b> ${cached[p.id] ? `<span class="chip ok">downloaded</span>` : ""}</span>
        <span class="small muted">${p.size} · ${p.need}</span><span class="faint small">${p.model}</span></label>`).join("")}</div>
      <div class="row" style="margin-top:16px"><button class="btn primary" id="load" ${g.ok ? "" : "disabled"}>Download & load model</button><button class="btn" id="speed" ${g.ok ? "" : "disabled"}>Test speed on this device</button><button class="btn ghost bad" id="delc">Remove downloaded copy</button></div>
      <div id="speedOut" style="margin-top:10px"></div>
      <div id="loadBox" style="margin-top:14px"></div></div>
    <div class="card"><h3>Good to know</h3><ul class="muted small">
      <li>Use the latest Chrome on a laptop or desktop for full test analysis. Phones work best with the Light model, for example for notes.</li>
      <li>Keep the tab open while questions are generated. Each incorrect or unattempted question takes roughly 1–4 minutes depending on the device.</li>
      <li>On-device models are smaller than cloud AI. Every generated question is re-solved independently and anything that fails is flagged, but teachers should still review before approving.</li></ul></div>`;
  view.onchange = (e) => { if (e.target.name === "preset") { E.choosePreset(e.target.value); route(); } };
  const box = $("#loadBox");
  const off = E.onStatus((s) => {
    if (!box.isConnected) return off();
    box.innerHTML = s.state === "loading" ? `<div class="small" style="margin-bottom:6px">${esc(s.text)}</div><div class="progress"><i style="width:${s.progress * 100}%"></i></div>`
      : s.state === "ready" ? `<div class="notice">✓ Loaded: ${esc(s.model)}</div>` : s.state === "error" ? `<div class="notice bad">${esc(s.error)}</div>` : "";
  });
  $("#load").onclick = () => E.ensureEngine().catch(() => {});
  $("#speed").onclick = async (ev) => {
    const out = $("#speedOut");
    ev.target.disabled = true;
    out.innerHTML = `<div class="notice"><span class="spin"></span> Measuring… (loads the model first if needed)</div>`;
    try {
      const s = await E.speedTest();
      const verdict = s.tokensPerSecond >= 20 ? "Good for full test analysis." : s.tokensPerSecond >= 8 ? "Usable – a full test with many mistakes will take a while." : "Slow – use this device for notes and small tests, or run analyses on a computer with a stronger graphics card.";
      out.innerHTML = `<div class="notice">${s.tokensPerSecond} tokens/second · about <b>${s.minutesPerQuestion} min</b> per incorrect or unattempted question. ${verdict}</div>`;
    } catch (e) { out.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; }
    ev.target.disabled = false;
  };
  $("#delc").onclick = async () => { await E.deleteCached(E.chosenPreset()); toast("Downloaded copy removed"); route(); };
}

// ---------- student: assignments ----------
async function myHome() {
  const d = await api("/api/my");
  const done = d.assignments.filter((x) => x.result);
  view.innerHTML = `
    <div class="page-head"><div><h1>Hi, ${esc((d.student.name || "").split(" ")[0])}</h1><p>Roll ${esc(d.student.roll || "—")} · ${esc(d.student.batch || "")}</p></div><a class="btn primary" href="#/notes">📷 Practice from my notes</a></div>
    <div class="kpis" style="margin-bottom:16px">
      <div class="kpi"><div class="l">Assigned papers</div><div class="v">${d.assignments.length}</div></div>
      <div class="kpi"><div class="l">To do</div><div class="v" style="color:var(--warn)">${d.assignments.filter((x) => !x.submitted).length}</div></div>
      <div class="kpi ok"><div class="l">Completed</div><div class="v">${d.assignments.filter((x) => x.submitted).length}</div></div>
      <div class="kpi brand"><div class="l">Latest test</div><div class="v">${d.tests.length ? d.tests.at(-1).percentage + "%" : "—"}</div></div></div>
    <div class="card"><div class="card-head"><h3>Papers from your teacher</h3></div>
      ${d.assignments.length ? `<div class="table-wrap"><table><tr><th>Paper</th><th>Assigned</th><th class="num">Questions</th><th>Status</th><th></th></tr>
      ${[...d.assignments].reverse().map((x) => `<tr><td><b>${esc(x.title)}</b></td><td>${fmtDate(x.createdAt)}</td><td class="num">${x.questionCount}</td>
        <td>${x.submitted ? `<span class="chip ok">Submitted</span> ${x.result ? `<b>${x.result.marks}/${x.result.maxMarks}</b>` : `<span class="faint small">score not released</span>`}` : `<span class="chip warn">To do</span>`}</td>
        <td class="num"><a class="btn sm ${x.submitted ? "" : "primary"}" href="#/my/${x.id}">${x.submitted ? "View" : "Start"}</a></td></tr>`).join("")}</table></div>`
      : `<div class="empty"><h3>No papers yet</h3><p>Your teacher assigns personalized practice after reviewing your test.</p></div>`}</div>
    <div class="card"><div class="card-head"><h3>My improvement</h3></div>
      ${lineChart([{ label: "Test score %", color: "#4f46e5", points: d.tests.map((t) => ({ x: t.testName, y: t.percentage })) },
        { label: "Practice score %", color: "#059669", points: done.map((x) => ({ x: x.title.replace("Personalized Practice – ", "Practice: "), y: x.result.percentage })) }])}</div>`;
}

const drafts = {};
function attemptView({ title, subtitle, questions, back, onSubmit, key }) {
  const ans = (drafts[key] ??= {});
  const groups = [...SUBJECTS, ""].map((s) => [s, questions.filter((q) => (s ? q.subject === s : !SUBJECTS.includes(q.subject)))]).filter(([, qs]) => qs.length);
  let n = 0;
  const choiceLabel = (q, k) => {
    const en = q.options[k] || "";
    const hi = q.optionsHi?.[k] || "";
    const showHi = hi && hi.trim() !== en.trim();
    return `<span>${esc(en)}${showHi ? `<span class="opt-hi">${esc(hi)}</span>` : ""}</span>`;
  };
  view.innerHTML = `<div class="small faint">${back}</div>
    <div class="page-head"><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div></div>
    <div class="attempt"><div>${groups.map(([s, qs]) => (s ? `<h2 style="margin:6px 0 12px"><span class="chip ${s}" style="font-size:14px">${s}</span></h2>` : "") + qs.map((q) => {
      n++;
      return `<div class="card mcq" id="m-${q.id}"><div class="row" style="justify-content:space-between"><b>Question ${n}</b><span class="faint small">${esc(q.chapter || "")}</span></div>
        <div class="pre" style="margin-top:8px">${esc(q.question)}</div>
        ${q.questionHi ? `<div class="qtext-hi">${esc(q.questionHi)}</div>` : ""}
        ${["A", "B", "C", "D"].map((k) => `<label class="choice ${ans[q.id] === k ? "sel" : ""}"><input type="radio" name="${q.id}" value="${k}" ${ans[q.id] === k ? "checked" : ""}><b>${k}.</b>${choiceLabel(q, k)}</label>`).join("")}
        <div style="text-align:right;margin-top:6px"><button class="btn sm ghost" data-clear="${q.id}">Clear response</button></div></div>`;
    }).join("")).join("")}</div>
    <div class="palette card"><h3>Question palette</h3><div class="qgrid" style="margin:12px 0" id="pal"></div>
      <div class="small muted" id="cnt"></div><button class="btn primary" id="submit" style="width:100%;justify-content:center;margin-top:12px">Submit paper</button></div></div>`;
  const ordered = groups.flatMap(([, qs]) => qs);
  const pal = () => {
    $("#pal").innerHTML = ordered.map((q, i) => `<div class="qcell ${ans[q.id] ? "done" : ""}" data-jump="${q.id}">${i + 1}</div>`).join("");
    $("#cnt").textContent = `${Object.keys(ans).length} of ${ordered.length} answered`;
  };
  pal();
  view.onchange = (e) => {
    if (e.target.type !== "radio") return;
    ans[e.target.name] = e.target.value;
    e.target.closest(".mcq").querySelectorAll(".choice").forEach((c) => c.classList.toggle("sel", c.querySelector("input").checked));
    pal();
  };
  view.onclick = (e) => {
    const j = e.target.closest("[data-jump]"); if (j) document.getElementById(`m-${j.dataset.jump}`).scrollIntoView({ behavior: "smooth", block: "center" });
    const c = e.target.closest("[data-clear]");
    if (c) { delete ans[c.dataset.clear]; document.querySelectorAll(`input[name="${c.dataset.clear}"]`).forEach((r) => { r.checked = false; r.closest(".choice").classList.remove("sel"); }); pal(); }
  };
  $("#submit").onclick = async () => {
    const left = ordered.length - Object.keys(ans).length;
    if (!(await confirmBox(left ? `${left} question(s) unanswered. Submit anyway?` : "Submit your answers?", "Submit"))) return;
    try { await onSubmit(ans); delete drafts[key]; toast("Submitted"); route(); } catch (err) { toast(err.message, true); }
  };
}
function resultView({ title, submittedAt, result, showExplanations, questions, back, onRetake, pending }) {
  view.innerHTML = `<div class="small faint">${back}</div>
    <div class="page-head"><div><h1>${esc(title)}</h1><p>Submitted ${fmtDate(submittedAt)}</p></div><button class="btn" id="retake">↻ Attempt again</button></div>
    ${result ? `<div class="kpis" style="margin-bottom:16px"><div class="kpi brand"><div class="l">Score</div><div class="v">${result.marks} / ${result.maxMarks}</div></div>
      <div class="kpi"><div class="l">Percentage</div><div class="v">${result.percentage}%</div></div><div class="kpi ok"><div class="l">Correct</div><div class="v">${result.correct}</div></div>
      <div class="kpi bad"><div class="l">Incorrect</div><div class="v">${result.incorrect}</div></div><div class="kpi skip"><div class="l">Unattempted</div><div class="v">${result.unattempted}</div></div></div>`
      : `<div class="notice" style="margin-bottom:16px">${esc(pending || "Submitted. Your teacher will release the score soon.")}</div>`}
    ${showExplanations ? questions.map((q, i) => `<div class="card mcq"><div class="row" style="justify-content:space-between"><b>Question ${i + 1} ${q.subject ? `<span class="chip ${esc(q.subject)}">${esc(q.subject)}</span>` : ""}</b>
        ${q.yourAnswer ? (q.yourAnswer === q.correct ? `<span class="chip ok">Correct +4</span>` : `<span class="chip bad">Incorrect −1</span>`) : `<span class="chip">Not attempted</span>`}</div>
      <div class="pre" style="margin-top:8px">${esc(q.question)}</div>
      ${q.questionHi ? `<div class="qtext-hi">${esc(q.questionHi)}</div>` : ""}
      ${["A", "B", "C", "D"].map((k) => {
        const en = q.options[k] || "";
        const hi = q.optionsHi?.[k] || "";
        const showHi = hi && hi.trim() !== en.trim();
        return `<div class="choice ${k === q.correct ? "right" : k === q.yourAnswer ? "wrongpick" : ""}"><b>${k}.</b><div><span>${esc(en)}</span>${showHi ? `<span class="opt-hi">${esc(hi)}</span>` : ""}</div></div>`;
      }).join("")}
      ${q.verified === false ? `<div class="small" style="color:var(--warn);margin-top:6px">⚠ The AI could not double-check this answer – confirm it with your teacher or NCERT.</div>` : ""}
      <details style="margin-top:10px"><summary style="cursor:pointer;font-weight:600;color:var(--brand)">Solution & explanation</summary>
        <div class="sol"><b>Solution.</b> ${esc(q.solution)}${q.solutionHi ? `\n<b>हल:</b> ${esc(q.solutionHi)}` : ""}</div>
        <div class="sol"><b>Explanation.</b> ${esc(q.explanation)}${q.explanationHi ? `\n<b>व्याख्या:</b> ${esc(q.explanationHi)}` : ""}</div></details></div>`).join("")
      : `<div class="card muted">Answers and explanations appear here once your teacher releases them.</div>`}`;
  $("#retake").onclick = onRetake;
}
async function myAttempt(id) {
  const x = await api(`/api/my/assignments/${id}`);
  const back = `<a href="#/my">← My practice</a>`;
  if (x.submitted && !drafts[id]) return resultView({ ...x, back, onRetake: () => { drafts[id] = {}; route(); } });
  attemptView({ title: x.title, subtitle: `${x.questions.length} questions · +4 correct, −1 incorrect, 0 unattempted`, questions: x.questions, back, key: id,
    onSubmit: (answers) => api(`/api/my/assignments/${id}/submit`, { method: "POST", body: { answers } }) });
}

// ---------- student: practice from notes (camera or PDF) ----------
let notesDraft = { files: [], text: "" };
async function notesPage() {
  const d = await api("/api/my");
  view.innerHTML = `
    <div class="page-head"><div><h1>Practice from my notes</h1><p>Photograph your notes or upload a PDF. The on-device AI reads them and writes a NEET-style practice paper for you.</p></div></div>
    <div class="card"><div class="card-head"><h3>1 · Add your notes</h3></div>
      <div class="big-actions">
        <label for="camIn"><span class="ico">📷</span>Take photos<span class="faint small" style="font-weight:500">opens the camera on a phone</span><input type="file" id="camIn" accept="image/*" capture="environment" multiple></label>
        <label for="fileIn"><span class="ico">📄</span>Upload PDF or images<span class="faint small" style="font-weight:500">PDF, JPG, PNG</span><input type="file" id="fileIn" accept="application/pdf,image/*" multiple></label></div>
      <div class="thumbs" id="thumbs"></div>
      <div class="row" style="margin-top:14px"><input type="text" id="nTitle" placeholder="Title, e.g. Plant Kingdom – class notes" style="max-width:360px"><button class="btn primary" id="readNotes">Read notes</button><button class="btn ghost" id="clearNotes">Clear</button></div></div>
    <div class="card" id="step2" ${notesDraft.text ? "" : "hidden"}><div class="card-head"><h3>2 · Check the text</h3><span class="faint small">Fix obvious reading mistakes for better questions</span></div>
      <textarea id="nText" rows="10">${esc(notesDraft.text)}</textarea>
      <div class="row" style="margin-top:12px"><label class="f" for="nCount" style="margin:0">Questions</label><select id="nCount" style="max-width:110px"><option>5</option><option selected>10</option><option>15</option><option>20</option></select>
        <button class="btn primary" id="genNotes">Generate practice paper</button></div><div id="nProg" style="margin-top:12px"></div></div>
    <div class="card"><div class="card-head"><h3>My notes papers</h3></div>
      ${d.notes.length ? `<div class="table-wrap"><table><tr><th>Paper</th><th>Created</th><th class="num">Questions</th><th class="num">Last score</th><th></th></tr>
      ${[...d.notes].reverse().map((n) => `<tr><td><b>${esc(n.title)}</b></td><td>${fmtDate(n.createdAt)}</td><td class="num">${n.questionCount}</td><td class="num">${n.lastResult ? `${n.lastResult.marks}/${n.lastResult.maxMarks}` : "—"}</td>
        <td class="num"><a class="btn sm primary" href="#/notes/${n.id}">${n.lastResult ? "Review" : "Attempt"}</a> <button class="btn sm ghost bad" data-delnote="${n.id}">Delete</button></td></tr>`).join("")}</table></div>`
      : `<div class="muted">No papers yet.</div>`}</div>`;
  const drawThumbs = () => {
    $("#thumbs").innerHTML = notesDraft.files.map((f) => (/^image\//.test(f.type) ? `<img src="${URL.createObjectURL(f)}" alt="">` : `<div class="pdf">📄<br>${esc(f.name)}</div>`)).join("");
  };
  drawThumbs();
  const addFiles = (list) => { notesDraft.files.push(...list); drawThumbs(); };
  $("#camIn").onchange = (e) => addFiles([...e.target.files]);
  $("#fileIn").onchange = (e) => addFiles([...e.target.files]);
  $("#clearNotes").onclick = () => { notesDraft = { files: [], text: "" }; route(); };
  $("#readNotes").onclick = async () => {
    if (!notesDraft.files.length) return toast("Add photos or a PDF first.", true);
    const prog = $("#readNotes"); prog.disabled = true; prog.innerHTML = `<span class="spin"></span> Reading…`;
    try {
      await loadAI();
      const r = await AI.ocr.readFiles(notesDraft.files, (f, m) => { prog.innerHTML = `<span class="spin"></span> ${esc(m)} (${Math.round(f * 100)}%)`; });
      notesDraft.text = r.text; notesDraft.title = $("#nTitle").value;
      $("#step2").hidden = false; $("#nText").value = r.text;
      toast("Notes read – check the text, then generate");
    } catch (e) { toast(e.message, true); }
    prog.disabled = false; prog.textContent = "Read notes";
  };
  $("#genNotes").onclick = async () => {
    const text = $("#nText").value.trim();
    if (text.length < 200) return toast("There is too little text. Add more notes or clearer photos.", true);
    const btn = $("#genNotes"); btn.disabled = true;
    const out = $("#nProg");
    try {
      await loadAI();
      out.innerHTML = `<div class="notice"><span class="spin"></span> <span id="nStep">Loading the on-device AI…</span></div>`;
      await AI.engine.ensureEngine();
      const syl = await getSyllabus();
      const r = await AI.pipeline.practiceFromNotes(text, Number($("#nCount").value), syl, (m) => { const s = $("#nStep"); if (s) s.textContent = m; });
      const saved = await api("/api/my/notes", { method: "POST", body: { title: $("#nTitle").value || notesDraft.title || "My notes", text, topics: r.topics, questions: r.questions } });
      notesDraft = { files: [], text: "" };
      location.hash = `#/notes/${saved.id}`;
    } catch (e) { out.innerHTML = aiProblemNotice(e.message); btn.disabled = false; }
  };
  view.onclick = async (e) => {
    const b = e.target.closest("[data-delnote]");
    if (b && (await confirmBox("Delete this notes paper?", "Delete", true))) { await api(`/api/my/notes/${b.dataset.delnote}`, { method: "DELETE" }); route(); }
  };
}
async function noteAttempt(id) {
  const n = await api(`/api/my/notes/${id}`);
  const back = `<a href="#/notes">← Practice from my notes</a>`;
  if (n.submitted && !drafts[id]) return resultView({ ...n, showExplanations: true, back, onRetake: () => { drafts[id] = {}; route(); } });
  attemptView({ title: n.title, subtitle: `${n.questions.length} questions from your notes${n.topics?.length ? " · " + n.topics.slice(0, 4).join(", ") : ""}`, questions: n.questions, back, key: id,
    onSubmit: (answers) => api(`/api/my/notes/${id}/submit`, { method: "POST", body: { answers } }) });
}

boot();
