import "dotenv/config";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import express from "express";
import multer from "multer";
import { db, save, uid, upsertStudent, findAnalysis, findAssignment, findPractice, findUser, normEmail, normId } from "./lib/db.js";
import { report, practiceSummary, scoreAttempt, isEligible, classify } from "./lib/stats.js";
import {
  ROLES, ROLE_LABEL, loginWithPassword, hashPassword, sessionCookie, endSession, currentUser, requireAuth, csrfGuard,
  openStream, revokeUser, notifyUser, publicUser, ensureSuperAdmin, mailConfigured,
} from "./lib/auth.js";
import { getSyllabus, checkNTA, startMonitor } from "./lib/syllabus.js";
import { loadDemo } from "./seed/demo.js";

const PORT = Number(process.env.PORT || 3000);
const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "camera=(self)");
  next();
});
app.use(express.json({ limit: "4mb" }));
app.use(csrfGuard);
app.use(express.static("public"));
// On-device AI, OCR and PDF libraries are served from our own origin (model weights download from the internet in the browser).
app.use("/vendor/web-llm", express.static("node_modules/@mlc-ai/web-llm/lib"));
app.use("/vendor/tesseract", express.static("node_modules/tesseract.js/dist"));
app.use("/vendor/pdfjs", express.static("node_modules/pdfjs-dist/build"));

fs.mkdirSync("uploads", { recursive: true });
const upload = multer({
  dest: "uploads/",
  limits: { fileSize: 30 * 1024 * 1024, files: 40 },
  fileFilter: (_req, file, cb) => {
    const ok = /\.(pdf|png|jpe?g|webp)$/i.test(file.originalname);
    cb(ok ? null : new Error(`Unsupported file type: ${file.originalname} (use PDF, JPG, PNG or WEBP)`), ok);
  },
});

const S = () => db.state;
const STAFF = ["superadmin", "edp", "teacher"];
const REVIEWERS = ["superadmin", "teacher"];
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  if (!e.status) console.error(e);
  res.status(e.status || 500).json({ error: e.message || "Server error" });
});
const fail = (status, message) => Object.assign(new Error(message), { status });
const appUrl = (req) => process.env.APP_URL?.replace(/\/$/, "") || `${req.protocol}://${req.get("host")}`;

function analysisStatus(a) {
  if (!a.questions?.length) return a.status || "draft";
  const elig = a.questions.filter(isEligible);
  if (elig.some((q) => q.genStatus === "error")) return "attention";
  if (elig.every((q) => q.genStatus === "done")) return "ready";
  return "generating";
}
function summary(a) {
  const r = report(a.questions || []);
  return {
    id: a.id, studentName: a.studentName, roll: a.roll, batch: a.batch, testName: a.testName, keySource: a.keySource,
    createdAt: a.createdAt, status: analysisStatus(a), demo: !!a.demo,
    report: { total: r.total, correct: r.correct, incorrect: r.incorrect, unattempted: r.unattempted, marks: r.marks, maxMarks: r.maxMarks, percentage: r.percentage },
    practice: practiceSummary(a.questions || []),
  };
}

// ---------- auth ----------
app.get("/api/config", (_req, res) => res.json({ mail: mailConfigured(), institute: process.env.INSTITUTE_NAME || "NEET PracticeLab" }));

app.post("/api/auth/login", wrap(async (req, res) => {
  const { token, user } = await loginWithPassword(req.body.loginId ?? req.body.email ?? req.body.id, req.body.password);
  res.setHeader("Set-Cookie", sessionCookie(token, req));
  res.json(publicUser(user));
}));

app.post("/api/auth/logout", (req, res) => { endSession(req); res.setHeader("Set-Cookie", sessionCookie("", req, 0)); res.json({ ok: true }); });
app.get("/api/me", requireAuth(), (req, res) => res.json(publicUser(req.user)));
app.get("/api/events", requireAuth(), (req, res) => openStream(req, res));

// ---------- users & access (super admin; EDP may manage student records) ----------
function canManage(actor, target, nextRole) {
  if (actor.role === "superadmin") return true;
  if (actor.role === "edp") return (!target || target.role === "student") && (!nextRole || nextRole === "student");
  return false;
}
app.get("/api/users", requireAuth("superadmin", "edp"), (req, res) => {
  const list = S().users.filter((u) => req.user.role === "superadmin" || u.role === "student");
  res.json(list.map(publicUser).sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || (a.name || "").localeCompare(b.name || "")));
});

function validateUserInput(body, existing) {
  const rawLogin = body.loginId !== undefined ? body.loginId : (!existing && body.email !== undefined ? body.email : undefined);
  const loginId = rawLogin !== undefined ? (normId(rawLogin) || null) : (existing?.loginId ?? existing?.email ?? null);
  if (loginId && /\s/.test(loginId)) throw fail(400, "Login ID cannot contain spaces.");
  const idClash = loginId && S().users.find((u) => ((u.loginId && normId(u.loginId) === loginId) || (u.email && normEmail(u.email) === loginId)) && u.id !== existing?.id);
  if (idClash) throw fail(409, `ID "${loginId}" is already used by ${idClash.name || "another user"}.`);

  let email = body.email !== undefined ? (body.email ? normEmail(body.email) : null) : existing?.email ?? null;
  if (!email && loginId && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginId)) email = loginId;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail(400, "Enter a valid email address.");
  const clash = email && S().users.find((u) => u.email === email && u.id !== existing?.id);
  if (clash) throw fail(409, `${email} is already used by ${clash.name || "another user"}.`);

  const role = body.role ?? existing?.role ?? "student";
  if (!ROLES.includes(role)) throw fail(400, "Unknown role.");
  const roll = body.roll !== undefined ? String(body.roll || "").trim() || null : existing?.roll ?? null;
  if (role === "student" && !roll) throw fail(400, "Students need a roll number.");
  if (role === "student" && S().users.some((u) => u.role === "student" && u.roll === roll && u.id !== existing?.id)) throw fail(409, `Roll number ${roll} is already registered.`);
  return { loginId, email, role, roll };
}

app.post("/api/users", requireAuth("superadmin", "edp"), wrap(async (req, res) => {
  const { loginId, email, role, roll } = validateUserInput(req.body);
  if (!canManage(req.user, null, role)) throw fail(403, "EDP staff can only add students.");
  if (req.user.role !== "superadmin" && (req.body.password || loginId)) {
    throw fail(403, "Only the super admin can create login IDs and passwords.");
  }
  if (req.user.role === "superadmin" && role !== "student" && !loginId) throw fail(400, "Enter a login ID.");
  if (loginId && !String(req.body.password || "")) throw fail(400, "Enter a password for this user.");
  const passwordHash = req.body.password ? hashPassword(req.body.password) : null;
  const active = req.user.role === "superadmin" && req.body.active !== undefined ? !!req.body.active : true;
  const u = {
    id: uid("usr_"), loginId, email, name: String(req.body.name || "").trim() || loginId || email, role,
    active, approvalStatus: active ? "approved" : "rejected", passwordHash,
    roll: role === "student" ? roll : null, batch: String(req.body.batch || "").trim(),
    createdAt: new Date().toISOString(), createdBy: req.user.id,
  };
  S().users.push(u);
  await save();
  res.json(publicUser(u));
}));

app.post("/api/users/bulk", requireAuth("superadmin", "edp"), wrap(async (req, res) => {
  // CSV lines: loginId, password, name, role, roll, batch
  const added = [], errors = [];
  for (const [i, line] of String(req.body.csv || "").split(/\r?\n/).entries()) {
    if (!line.trim() || /^(loginid|email|id)\s*,/i.test(line)) continue;
    const [loginId, password = "", name = "", role = "student", roll = "", batch = ""] = line.split(",").map((s) => s.trim());
    try {
      const r = role.toLowerCase();
      const v = validateUserInput({ loginId, role: r, roll });
      if (!canManage(req.user, null, r)) throw fail(403, "EDP staff can only add students.");
      if (req.user.role !== "superadmin" && (password || v.loginId)) throw fail(403, "Only the super admin can set login IDs and passwords.");
      if (v.loginId && !password) throw fail(400, "Password is required when a login ID is set.");
      const u = {
        id: uid("usr_"), loginId: v.loginId, email: v.email, name: name || v.loginId || v.email, role: r,
        active: true, approvalStatus: "approved", passwordHash: password ? hashPassword(password) : null,
        roll: v.roll, batch, createdAt: new Date().toISOString(), createdBy: req.user.id,
      };
      S().users.push(u); added.push(publicUser(u));
    } catch (e) { errors.push(`Line ${i + 1}: ${e.message}`); }
  }
  await save();
  res.json({ added: added.length, errors });
}));

app.patch("/api/users/:id", requireAuth("superadmin", "edp"), wrap(async (req, res) => {
  const u = findUser(req.params.id);
  if (!u) throw fail(404, "User not found");
  if (!canManage(req.user, u, req.body.role)) throw fail(403, "You can't change this account.");
  if (req.user.role !== "superadmin" && (req.body.active !== undefined || req.body.password || req.body.loginId !== undefined)) {
    throw fail(403, "Only the super admin can manage login IDs, passwords, or activation.");
  }
  if (u.id === req.user.id && (req.body.active === false || (req.body.role && req.body.role !== "superadmin"))) throw fail(400, "You can't remove your own super admin access.");
  const { loginId, email, role, roll } = validateUserInput(req.body, u);
  const wasActive = u.active, oldRole = u.role, oldLoginId = u.loginId;
  Object.assign(u, { loginId, email, role, roll: role === "student" ? roll : null });
  if (req.body.name !== undefined) u.name = String(req.body.name).trim();
  if (req.body.batch !== undefined) u.batch = String(req.body.batch).trim();
  let passwordChanged = false;
  if (req.body.password) {
    u.passwordHash = hashPassword(req.body.password);
    passwordChanged = true;
  }
  if (req.body.active !== undefined) {
    u.active = !!req.body.active;
    u.approvalStatus = u.active ? "approved" : "rejected";
    if (u.active) { u.approvedAt ||= new Date().toISOString(); u.approvedBy ||= req.user.id; }
  }
  // Deactivating, changing login ID or changing another user's password ends their sessions immediately.
  if ((wasActive && !u.active) || oldLoginId !== u.loginId || (passwordChanged && u.id !== req.user.id)) {
    revokeUser(u.id, !u.active ? "Your account has been deactivated by the Super admin." : "Your login details were updated. Please sign in again.");
  } else if (oldRole !== u.role) notifyUser(u.id, "refresh", { reason: "Your role was changed." });
  await save();
  res.json(publicUser(u));
}));

app.post("/api/users/:id/password", requireAuth("superadmin"), wrap(async (req, res) => {
  const u = findUser(req.params.id);
  if (!u) throw fail(404, "User not found");
  u.passwordHash = hashPassword(req.body.password);
  if (u.id !== req.user.id) revokeUser(u.id, "Your password was changed by the Super admin. Please sign in again.");
  await save();
  res.json(publicUser(u));
}));

app.post("/api/users/:id/approve", requireAuth("superadmin"), wrap(async (req, res) => {
  const u = findUser(req.params.id);
  if (!u) throw fail(404, "User not found");
  const nextRole = req.body.role ?? u.role;
  const { loginId, email, role, roll } = validateUserInput({ loginId: req.body.loginId ?? u.loginId ?? u.email, role: nextRole, roll: req.body.roll !== undefined ? req.body.roll : u.roll }, u);
  if (req.body.password) u.passwordHash = hashPassword(req.body.password);
  Object.assign(u, { loginId, email, role, roll: role === "student" ? roll : null, active: true, approvalStatus: "approved", approvedAt: new Date().toISOString(), approvedBy: req.user.id });
  await save();
  res.json(publicUser(u));
}));

app.post("/api/users/:id/reject", requireAuth("superadmin"), wrap(async (req, res) => {
  const u = findUser(req.params.id);
  if (!u) throw fail(404, "User not found");
  if (u.id === req.user.id) throw fail(400, "You can't reject your own account.");
  u.active = false;
  u.approvalStatus = "rejected";
  u.rejectedAt = new Date().toISOString();
  revokeUser(u.id, "Your account was deactivated by the Super admin.");
  await save();
  res.json(publicUser(u));
}));

app.delete("/api/users/:id", requireAuth("superadmin"), wrap(async (req, res) => {
  const u = findUser(req.params.id);
  if (!u) throw fail(404, "User not found");
  if (u.id === req.user.id) throw fail(400, "You can't delete your own account.");
  revokeUser(u.id);
  S().users = S().users.filter((x) => x !== u);
  await save();
  res.json({ ok: true });
}));

// ---------- syllabus ----------
app.get("/api/syllabus", requireAuth(), (_req, res) => res.json(getSyllabus()));
app.put("/api/syllabus", requireAuth("superadmin"), wrap(async (req, res) => {
  const chapters = req.body.chapters;
  if (!chapters || typeof chapters !== "object") throw fail(400, "Missing chapters.");
  const clean = {};
  for (const [k, v] of Object.entries(chapters)) clean[String(k)] = (Array.isArray(v) ? v : []).map((s) => String(s).trim()).filter(Boolean);
  S().syllabus = { chapters: clean, updatedAt: new Date().toISOString(), updatedBy: req.user.id, basedOn: String(req.body.basedOn || "Edited by super admin") };
  await save();
  res.json(S().syllabus);
}));
app.get("/api/syllabus/monitor", requireAuth("superadmin"), (_req, res) => {
  const m = S().monitor;
  res.json({ ...m, docs: m.docs.map(({ text, ...d }) => ({ ...d, hasText: !!text, textLength: text?.length || 0 })) });
});
app.get("/api/syllabus/monitor/text", requireAuth("superadmin"), (req, res) => {
  const d = S().monitor.docs.find((x) => x.url === req.query.url);
  if (!d?.text) return res.status(404).json({ error: "No text extracted for this document." });
  res.json({ title: d.title, url: d.url, text: d.text });
});
app.post("/api/syllabus/check", requireAuth("superadmin"), wrap(async (_req, res) => { await checkNTA(); res.json({ ok: true }); }));

// ---------- overview ----------
app.get("/api/overview", requireAuth(...STAFF), (_req, res) => {
  const analyses = S().analyses;
  res.json({
    students: S().users.filter((u) => u.role === "student").length,
    staff: S().users.filter((u) => u.role !== "student").length,
    pendingUsers: S().users.filter((u) => u.approvalStatus === "pending").length,
    analyses: analyses.length,
    assignments: S().assignments.length,
    submissions: S().assignments.reduce((n, x) => n + (x.attempts?.length || 0), 0),
    practice: practiceSummary(analyses.flatMap((a) => a.questions || [])),
    syllabusChanges: S().monitor.changes.filter((c) => !S().syllabus?.updatedAt || c.at > S().syllabus.updatedAt).length,
    recent: [...analyses].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8).map(summary),
  });
});
app.post("/api/demo", requireAuth("superadmin"), wrap(async (_req, res) => { const a = loadDemo(); await save(); res.json({ id: a.id }); }));

// ---------- analyses ----------
app.get("/api/analyses", requireAuth(...STAFF), (_req, res) =>
  res.json([...S().analyses].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(summary)));

const VALID = new Set(["A", "B", "C", "D"]);
function cleanQuestion(x) {
  const o = x.options || {};
  return {
    number: Number(x.number), text: String(x.text || ""), options: { A: String(o.A || ""), B: String(o.B || ""), C: String(o.C || ""), D: String(o.D || "") },
    diagram: String(x.diagram || ""), subject: String(x.subject || "Unclassified"), chemBranch: String(x.chemBranch || "None"),
    chapter: String(x.chapter || ""), topic: String(x.topic || ""), subtopic: String(x.subtopic || ""), difficulty: String(x.difficulty || "Medium"),
    keyAnswer: String(x.keyAnswer || "UNKNOWN").toUpperCase(), studentAnswer: VALID.has(String(x.studentAnswer).toUpperCase()) ? String(x.studentAnswer).toUpperCase() : "NONE",
    keySource: ["official", "ai", "teacher"].includes(x.keySource) ? x.keySource : "official", keyConfidence: x.keyConfidence || null,
    flags: Array.isArray(x.flags) ? x.flags.map(String).slice(0, 10) : [],
  };
}

// Question paper and response sheet are mandatory; the answer key is optional.
app.post("/api/analyses", requireAuth(...STAFF),
  upload.fields([{ name: "paper", maxCount: 20 }, { name: "response", maxCount: 10 }, { name: "key", maxCount: 10 }]),
  wrap(async (req, res) => {
    const f = req.files || {};
    const reject = (status, msg) => { for (const x of Object.values(f).flat()) fs.rm(x.path, { force: true }, () => {}); return fail(status, msg); };
    let meta;
    try { meta = JSON.parse(req.body.meta || "{}"); } catch { throw reject(400, "Bad request."); }
    if (!f.paper?.length) throw reject(400, "The question paper is required.");
    if (!f.response?.length) throw reject(400, "The student's response / OMR sheet is required.");
    if (!meta.testName?.trim()) throw reject(400, "Enter the test name.");
    let student = meta.studentId ? findUser(meta.studentId) : null;
    if (!student) {
      if (!meta.name?.trim() || !meta.roll?.trim()) throw reject(400, "Choose a student or enter name and roll number.");
      student = upsertStudent({ name: meta.name.trim(), roll: meta.roll, batch: meta.batch, email: meta.email });
    }
    const questions = (meta.questions || []).map(cleanQuestion).filter((q) => q.number > 0);
    if (!questions.length) throw reject(400, "No questions were found in the paper.");
    for (const q of questions) {
      q.status = classify(q.keyAnswer, q.studentAnswer);
      q.practice = [];
      q.genStatus = isEligible(q) ? "queued" : "skipped"; // correct answers never get practice
    }
    const meta2 = (arr = []) => arr.map((x) => ({ path: x.path, originalname: x.originalname, mimetype: x.mimetype, size: x.size }));
    const a = {
      id: uid("an_"), studentId: student.id, studentName: student.name, roll: student.roll, batch: student.batch || "",
      testName: meta.testName.trim(), createdAt: new Date().toISOString(), createdBy: req.user.id,
      keySource: f.key?.length || meta.keyTyped ? "official" : "ai", extractionNotes: String(meta.notes || "").slice(0, 4000),
      files: { paper: meta2(f.paper), response: meta2(f.response), key: meta2(f.key) }, questions,
    };
    S().analyses.push(a);
    await save();
    res.json({ id: a.id });
  }));

app.get("/api/analyses/:id", requireAuth(...STAFF), (req, res) => {
  const a = findAnalysis(req.params.id);
  if (!a) return res.status(404).json({ error: "Not found" });
  const { files, ...rest } = a;
  res.json({ ...rest, status: analysisStatus(a), summary: summary(a), report: report(a.questions || []),
    assignments: S().assignments.filter((x) => x.analysisId === a.id).map(assignmentView) });
});

app.delete("/api/analyses/:id", requireAuth("superadmin", "teacher"), wrap(async (req, res) => {
  const a = findAnalysis(req.params.id);
  if (a) for (const x of Object.values(a.files || {}).flat()) fs.rm(x.path, { force: true }, () => {});
  S().analyses = S().analyses.filter((x) => x.id !== req.params.id);
  S().assignments = S().assignments.filter((x) => x.analysisId !== req.params.id);
  await save();
  res.json({ ok: true });
}));

const findQ = (req) => {
  const a = findAnalysis(req.params.id);
  const q = a?.questions.find((x) => x.number === Number(req.params.no));
  if (!q) throw fail(404, "Question not found");
  return { a, q };
};

// Correct an extracted key / response / classification – re-grades deterministically.
app.patch("/api/analyses/:id/questions/:no", requireAuth(...STAFF), wrap(async (req, res) => {
  const { q } = findQ(req);
  const keyBefore = q.keyAnswer;
  for (const k of ["keyAnswer", "studentAnswer", "subject", "chemBranch", "chapter", "topic", "subtopic", "difficulty"])
    if (req.body[k] !== undefined) q[k] = String(req.body[k]);
  if (req.body.keyAnswer !== undefined && req.body.keyAnswer !== keyBefore) {
    q.keySource = "teacher";
    q.flags = (q.flags || []).filter((f) => !/^AI-solved key|^Answer key missing/.test(f));
  }
  const was = q.status;
  q.status = classify(q.keyAnswer, q.studentAnswer);
  if (!isEligible(q)) { q.practice = []; q.genStatus = "skipped"; q.mistake = null; }
  else if (was !== q.status) { q.genStatus = "queued"; q.mistake = null; }
  await save();
  res.json(q);
}));

function cleanPractice(p, tier) {
  const o = p.options || {};
  const oHi = p.optionsHi || {};
  if (!VALID.has(p.correct)) throw fail(400, "Each practice question needs a correct option A–D.");
  for (const k of VALID) if (!String(o[k] || "").trim()) throw fail(400, "Each practice question needs four options.");
  if (!String(p.question || "").trim()) throw fail(400, "Practice question text is empty.");
  return {
    id: p.id && /^pq_/.test(p.id) ? p.id : uid("pq_"), tier: tier || p.tier,
    question: String(p.question), questionHi: String(p.questionHi || "").trim(),
    options: { A: String(o.A), B: String(o.B), C: String(o.C), D: String(o.D) },
    optionsHi: { A: String(oHi.A || "").trim(), B: String(oHi.B || "").trim(), C: String(oHi.C || "").trim(), D: String(oHi.D || "").trim() },
    correct: p.correct, solution: String(p.solution || ""), solutionHi: String(p.solutionHi || "").trim(),
    explanation: String(p.explanation || ""), explanationHi: String(p.explanationHi || "").trim(), status: "pending",
    verified: !!p.verified, verifyNote: String(p.verifyNote || ""), edited: false, createdAt: new Date().toISOString(),
  };
}

// The browser posts the result of on-device generation. Exactly five questions per eligible question.
app.put("/api/analyses/:id/questions/:no/generation", requireAuth(...STAFF), wrap(async (req, res) => {
  const { q } = findQ(req);
  if (!isEligible(q)) throw fail(400, "Correctly answered questions never get practice questions.");
  const b = req.body;
  if (!Array.isArray(b.practice) || b.practice.length !== 5) throw fail(400, "Exactly five practice questions are required.");
  const tiers = ["similar", "similar", "harder", "harder", "conceptual"];
  q.practice = b.practice.map((p, i) => cleanPractice(p, tiers[i]));
  q.mistake = q.status === "incorrect" && b.mistake ? { category: String(b.mistake.category || ""), reasoning: String(b.mistake.reasoning || "") } : null;
  for (const k of ["conceptGap", "coreConcept", "pattern", "ncertRef"]) q[k] = String(b[k] || "");
  if (Array.isArray(b.flags)) for (const fl of b.flags) if (!q.flags.includes(fl)) q.flags.push(String(fl));
  q.genStatus = "done"; q.genError = null; q.generatedBy = req.user.id; q.model = String(b.model || "");
  await save();
  res.json(q);
}));
app.post("/api/analyses/:id/questions/:no/generation-error", requireAuth(...STAFF), wrap(async (req, res) => {
  const { q } = findQ(req);
  q.genStatus = "error"; q.genError = String(req.body.message || "Generation failed").slice(0, 500);
  await save();
  res.json(q);
}));

// ---------- practice review (teachers & super admin) ----------
app.put("/api/practice/:pid", requireAuth(...REVIEWERS), wrap(async (req, res) => {
  const hit = findPractice(req.params.pid);
  if (!hit) throw fail(404, "Not found");
  const p = hit.practice;
  const next = cleanPractice({ ...p, ...req.body, options: req.body.options || p.options, optionsHi: req.body.optionsHi || p.optionsHi }, p.tier);
  const regenerated = req.body.regenerated === true;
  Object.assign(p, {
    question: next.question, questionHi: next.questionHi,
    options: next.options, optionsHi: next.optionsHi,
    correct: next.correct,
    solution: next.solution, solutionHi: next.solutionHi,
    explanation: next.explanation, explanationHi: next.explanationHi,
  });
  if (regenerated) Object.assign(p, { verified: !!req.body.verified, verifyNote: String(req.body.verifyNote || ""), edited: false, status: "pending" });
  else p.edited = true;
  await save();
  res.json(p);
}));
app.post("/api/practice/:pid/status", requireAuth(...REVIEWERS), wrap(async (req, res) => {
  const hit = findPractice(req.params.pid);
  if (!hit) throw fail(404, "Not found");
  if (!["pending", "approved", "rejected"].includes(req.body.status)) throw fail(400, "Bad status");
  hit.practice.status = req.body.status;
  await save();
  res.json(hit.practice);
}));
app.post("/api/analyses/:id/bulk-status", requireAuth(...REVIEWERS), wrap(async (req, res) => {
  const a = findAnalysis(req.params.id);
  if (!a) throw fail(404, "Not found");
  const { status, verifiedOnly, subject } = req.body;
  if (!["pending", "approved", "rejected"].includes(status)) throw fail(400, "Bad status");
  let n = 0;
  for (const q of a.questions) {
    if (subject && q.subject !== subject) continue;
    for (const p of q.practice || []) if (p.status === "pending" && (!verifiedOnly || p.verified)) { p.status = status; n++; }
  }
  await save();
  res.json({ updated: n });
}));

// ---------- assignments & share links ----------
function assignmentView(x) {
  return { ...x, questionCount: x.questions.length, attemptCount: x.attempts.length, lastAttempt: x.attempts.at(-1)?.result || null,
    shares: S().shares.filter((s) => s.refId === x.id && !s.revoked).map((s) => ({ token: s.token, includeKey: s.includeKey, createdAt: s.createdAt })) };
}
app.post("/api/analyses/:id/assign", requireAuth(...REVIEWERS), wrap(async (req, res) => {
  const a = findAnalysis(req.params.id);
  if (!a) throw fail(404, "Not found");
  const questions = [];
  for (const q of a.questions) for (const p of q.practice || []) if (p.status === "approved")
    questions.push({ ...p, originNumber: q.number, subject: q.subject, chemBranch: q.chemBranch, chapter: q.chapter, topic: q.topic });
  if (!questions.length) throw fail(400, "Approve at least one practice question before assigning.");
  const x = { id: uid("as_"), analysisId: a.id, roll: a.roll, studentId: a.studentId, studentName: a.studentName,
    title: String(req.body.title || "").trim() || `Practice – ${a.testName}`, createdAt: new Date().toISOString(), createdBy: req.user.id,
    showScore: req.body.showScore !== false, showExplanations: !!req.body.showExplanations, questions, attempts: [] };
  S().assignments.push(x);
  await save();
  res.json(assignmentView(x));
}));
app.patch("/api/assignments/:id", requireAuth(...REVIEWERS), wrap(async (req, res) => {
  const x = findAssignment(req.params.id);
  if (!x) throw fail(404, "Not found");
  for (const k of ["showScore", "showExplanations"]) if (typeof req.body[k] === "boolean") x[k] = req.body[k];
  await save();
  res.json(assignmentView(x));
}));
app.delete("/api/assignments/:id", requireAuth(...REVIEWERS), wrap(async (req, res) => {
  S().assignments = S().assignments.filter((x) => x.id !== req.params.id);
  S().shares.forEach((s) => { if (s.refId === req.params.id) s.revoked = true; });
  await save();
  res.json({ ok: true });
}));
app.post("/api/assignments/:id/share", requireAuth(...REVIEWERS), wrap(async (req, res) => {
  const x = findAssignment(req.params.id);
  if (!x) throw fail(404, "Not found");
  const s = { token: crypto.randomBytes(18).toString("base64url"), refId: x.id, includeKey: !!req.body.includeKey, createdAt: new Date().toISOString(), createdBy: req.user.id, revoked: false };
  S().shares.push(s);
  await save();
  res.json({ ...s, url: `${appUrl(req)}/share.html#${s.token}` });
}));
app.delete("/api/shares/:token", requireAuth(...REVIEWERS), wrap(async (req, res) => {
  const s = S().shares.find((x) => x.token === req.params.token);
  if (s) s.revoked = true;
  await save();
  res.json({ ok: true });
}));
// Public, read-only paper behind an unguessable link. Revoked links stop working at once.
app.get("/api/public/share/:token", (req, res) => {
  const s = S().shares.find((x) => x.token === req.params.token && !x.revoked);
  const x = s && findAssignment(s.refId);
  if (!x) return res.status(404).json({ error: "This link is no longer active." });
  res.json({ title: x.title, studentName: x.studentName, roll: x.roll, includeKey: s.includeKey, createdAt: x.createdAt,
    questions: x.questions.map((q) => ({ question: q.question, questionHi: q.questionHi || "", options: q.options, optionsHi: q.optionsHi || {}, subject: q.subject, chapter: q.chapter,
      ...(s.includeKey ? { correct: q.correct, solution: q.solution, solutionHi: q.solutionHi || "", explanation: q.explanation, explanationHi: q.explanationHi || "" } : {}) })) });
});

// ---------- students ----------
function studentHistory(s) {
  const analyses = S().analyses.filter((a) => a.studentId === s.id || a.roll === s.roll).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const assignments = S().assignments.filter((x) => x.studentId === s.id || x.roll === s.roll);
  return { analyses, assignments };
}
app.get("/api/students", requireAuth(...STAFF), (_req, res) => {
  res.json(S().users.filter((u) => u.role === "student").map((s) => {
    const { analyses, assignments } = studentHistory(s);
    const last = analyses.at(-1);
    return { ...publicUser(s), tests: analyses.length, assignments: assignments.length,
      lastTest: last ? { testName: last.testName, percentage: report(last.questions).percentage, createdAt: last.createdAt } : null };
  }));
});
app.get("/api/students/:id", requireAuth(...STAFF), (req, res) => {
  const s = findUser(req.params.id);
  if (!s || s.role !== "student") return res.status(404).json({ error: "Not found" });
  const { analyses, assignments } = studentHistory(s);
  res.json({ student: publicUser(s), analyses: analyses.map(summary), combined: report(analyses.flatMap((a) => a.questions || [])), assignments: assignments.map(assignmentView) });
});

// ---------- student portal ----------
function portalView(x) {
  const submitted = x.attempts.length > 0;
  const last = x.attempts.at(-1);
  return {
    id: x.id, title: x.title, createdAt: x.createdAt, questionCount: x.questions.length,
    submitted, showScore: x.showScore, showExplanations: x.showExplanations,
    result: submitted && x.showScore ? last.result : null, submittedAt: last?.submittedAt || null,
    questions: x.questions.map((q) => {
      const base = { id: q.id, subject: q.subject, chemBranch: q.chemBranch, chapter: q.chapter, question: q.question, questionHi: q.questionHi || "", options: q.options, optionsHi: q.optionsHi || {}, yourAnswer: last?.answers?.[q.id] || null };
      if (submitted && x.showExplanations) Object.assign(base, { correct: q.correct, solution: q.solution, solutionHi: q.solutionHi || "", explanation: q.explanation, explanationHi: q.explanationHi || "" });
      return base;
    }),
  };
}
const myAssignment = (req) => {
  const x = findAssignment(req.params.id);
  if (!x || !(x.studentId === req.user.id || (req.user.roll && x.roll === req.user.roll))) throw fail(404, "Not found");
  return x;
};
app.get("/api/my", requireAuth("student"), (req, res) => {
  const { analyses, assignments } = studentHistory(req.user);
  const notes = S().notes.filter((n) => n.userId === req.user.id);
  res.json({
    student: publicUser(req.user),
    tests: analyses.map((a) => ({ testName: a.testName, createdAt: a.createdAt, ...summary(a).report })),
    assignments: assignments.map(portalView).map(({ questions, ...rest }) => rest),
    notes: notes.map((n) => ({ id: n.id, title: n.title, createdAt: n.createdAt, questionCount: n.questions.length, lastResult: n.attempts.at(-1)?.result || null })),
  });
});
app.get("/api/my/assignments/:id", requireAuth("student"), wrap(async (req, res) => res.json(portalView(myAssignment(req)))));
app.post("/api/my/assignments/:id/submit", requireAuth("student"), wrap(async (req, res) => {
  const x = myAssignment(req);
  const answers = {};
  for (const q of x.questions) { const v = req.body.answers?.[q.id]; if (VALID.has(v)) answers[q.id] = v; }
  x.attempts.push({ submittedAt: new Date().toISOString(), answers, result: scoreAttempt(x.questions, answers) });
  await save();
  res.json(portalView(x));
}));

// Notes → practice papers. Private to the student who made them.
const myNote = (req) => {
  const n = S().notes.find((x) => x.id === req.params.id && x.userId === req.user.id);
  if (!n) throw fail(404, "Not found");
  return n;
};
app.post("/api/my/notes", requireAuth("student"), wrap(async (req, res) => {
  const qs = (req.body.questions || []).map((p) => ({ ...cleanPractice(p, p.tier || "similar"), subject: String(p.subject || ""), chapter: String(p.chapter || ""), status: "approved" }));
  if (!qs.length) throw fail(400, "No questions to save.");
  const n = { id: uid("nt_"), userId: req.user.id, title: String(req.body.title || "My notes").slice(0, 120), createdAt: new Date().toISOString(),
    topics: (req.body.topics || []).map(String).slice(0, 30), text: String(req.body.text || "").slice(0, 60_000), questions: qs, attempts: [] };
  S().notes.push(n);
  await save();
  res.json({ id: n.id });
}));
app.get("/api/my/notes/:id", requireAuth("student"), wrap(async (req, res) => {
  const n = myNote(req);
  const last = n.attempts.at(-1);
  res.json({ id: n.id, title: n.title, createdAt: n.createdAt, topics: n.topics, submitted: !!last, result: last?.result || null, submittedAt: last?.submittedAt || null,
    questions: n.questions.map((q) => ({ id: q.id, subject: q.subject, chapter: q.chapter, question: q.question, questionHi: q.questionHi || "", options: q.options, optionsHi: q.optionsHi || {}, verified: q.verified,
      yourAnswer: last?.answers?.[q.id] || null, ...(last ? { correct: q.correct, solution: q.solution, solutionHi: q.solutionHi || "", explanation: q.explanation, explanationHi: q.explanationHi || "" } : {}) })) });
}));
app.post("/api/my/notes/:id/submit", requireAuth("student"), wrap(async (req, res) => {
  const n = myNote(req);
  const answers = {};
  for (const q of n.questions) { const v = req.body.answers?.[q.id]; if (VALID.has(v)) answers[q.id] = v; }
  n.attempts.push({ submittedAt: new Date().toISOString(), answers, result: scoreAttempt(n.questions, answers) });
  await save();
  res.json({ ok: true });
}));
app.delete("/api/my/notes/:id", requireAuth("student"), wrap(async (req, res) => {
  const n = myNote(req);
  S().notes = S().notes.filter((x) => x !== n);
  await save();
  res.json({ ok: true });
}));

app.use((err, _req, res, _next) => res.status(400).json({ error: err.message }));
app.get(/^\/(?!api\/|vendor\/).*/, (_req, res) => res.sendFile(path.resolve("public/index.html")));

ensureSuperAdmin();
startMonitor();
app.listen(PORT, () => {
  console.log(`NEET PracticeLab running at http://localhost:${PORT}`);
  console.log("Auth: ID & password login enabled");
});
