// Tiny JSON-file datastore. Writes are atomic (temp file + rename) and serialized.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
fs.mkdirSync(DATA_DIR, { recursive: true });

export const uid = (prefix = "") => prefix + crypto.randomBytes(6).toString("hex");
export const normEmail = (e) => String(e || "").trim().toLowerCase();
export const normId = (id) => String(id || "").trim().toLowerCase();

const empty = () => ({
  users: [], sessions: [],
  analyses: [], assignments: [], shares: [], notes: [],
  syllabus: null, monitor: { lastChecked: null, docs: [], changes: [] },
});

let state = empty();
if (fs.existsSync(DB_FILE)) {
  try {
    const raw = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    state = { ...empty(), ...raw };
    // Migrate students from the first version (no logins) into users.
    for (const s of raw.students || []) {
      if (!state.users.some((u) => u.roll === s.roll))
        state.users.push({ id: s.id, email: null, name: s.name, role: "student", active: true, roll: s.roll, batch: s.batch || "", createdAt: s.createdAt });
    }
    delete state.students;
    delete state.otps;
    for (const u of state.users) {
      if (!u.loginId && u.email) u.loginId = normId(u.email);
    }
  } catch (e) { console.error("Could not read db.json, starting empty:", e.message); }
}

let writing = Promise.resolve();
export function save() {
  const snapshot = JSON.stringify(state, null, 1);
  writing = writing.then(() => {
    const tmp = DB_FILE + ".tmp";
    fs.writeFileSync(tmp, snapshot);
    fs.renameSync(tmp, DB_FILE);
  }).catch((e) => console.error("DB write failed:", e));
  return writing;
}

export const db = { get state() { return state; } };

/** Students are users with role "student". They may exist without login credentials yet. */
export function upsertStudent({ name, roll, batch, email, loginId }) {
  roll = String(roll).trim();
  const idNorm = normId(loginId || email);
  let s = state.users.find((u) => u.role === "student" && u.roll === roll);
  if (!s) {
    s = {
      id: uid("usr_"), loginId: idNorm || null, email: email ? normEmail(email) : null,
      name, role: "student", active: true, roll, batch: batch || "", createdAt: new Date().toISOString(),
    };
    state.users.push(s);
  } else {
    if (name) s.name = name;
    if (batch) s.batch = batch;
    if (email && !s.email) s.email = normEmail(email);
    if (idNorm && !s.loginId) s.loginId = idNorm;
  }
  return s;
}

export const findAnalysis = (id) => state.analyses.find((a) => a.id === id);
export const findAssignment = (id) => state.assignments.find((a) => a.id === id);
export const findUser = (id) => state.users.find((u) => u.id === id);
export const findUserByEmail = (email) => state.users.find((u) => u.email && u.email === normEmail(email));
export const findUserByLoginId = (loginId) => {
  const k = normId(loginId);
  if (!k) return null;
  return state.users.find((u) => (u.loginId && normId(u.loginId) === k) || (u.email && normEmail(u.email) === k));
};

export function findPractice(pid) {
  for (const a of state.analyses) {
    for (const q of a.questions || []) {
      const p = (q.practice || []).find((x) => x.id === pid);
      if (p) return { analysis: a, question: q, practice: p };
    }
  }
  return null;
}
