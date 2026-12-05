// ID + password login, cookie sessions, role checks and instant revocation.
import crypto from "node:crypto";
import nodemailer from "nodemailer";
import { db, save, findUser, findUserByLoginId, normId } from "./db.js";

export const ROLES = ["superadmin", "edp", "teacher", "student"];
export const ROLE_LABEL = { superadmin: "Super admin", edp: "EDP", teacher: "Teacher", student: "Student" };

const SESSION_DAYS = 14;
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const S = () => db.state;

// ---------- password hashing ----------
export function hashPassword(password) {
  const pw = String(password || "");
  if (pw.length < 4) throw Object.assign(new Error("Password must be at least 4 characters."), { status: 400 });
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(pw, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, hex] = storedHash.split(":");
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, "hex");
  const actual = crypto.scryptSync(String(password || ""), salt, 64);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// ---------- mail ----------
let transport = null;
export const mailConfigured = () => Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
function mailer() {
  if (!mailConfigured()) return null;
  transport ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  return transport;
}
export async function sendMail(to, subject, text) {
  const t = mailer();
  if (!t) { console.log(`\n[mail not configured] To: ${to}\nSubject: ${subject}\n${text}\n`); return false; }
  await t.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text });
  return true;
}

// ---------- ID & password login ----------
export async function loginWithPassword(loginIdRaw, password) {
  const id = normId(loginIdRaw);
  const fail = (m, status = 401) => Object.assign(new Error(m), { status });
  if (!id || !password) throw fail("Enter both ID and password.", 400);
  const user = findUserByLoginId(id);
  if (!user) throw fail("Invalid ID or password.");
  if (user.approvalStatus === "pending") throw fail("Your account is awaiting Super admin approval.", 403);
  if (!user.active || user.approvalStatus === "rejected") throw fail("Your account is deactivated. Contact the Super admin.", 403);
  if (!user.passwordHash || !verifyPassword(password, user.passwordHash)) throw fail("Invalid ID or password.");
  const token = crypto.randomBytes(32).toString("base64url");
  S().sessions.push({ tokenHash: sha(token), userId: user.id, createdAt: Date.now(), expiresAt: Date.now() + SESSION_DAYS * 86_400_000 });
  user.lastLoginAt = new Date().toISOString();
  await save();
  return { token, user };
}

// ---------- sessions ----------
export function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
export function sessionCookie(token, req, maxAgeSec = SESSION_DAYS * 86400) {
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
  return `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}
export function endSession(req) {
  const t = parseCookies(req).sid;
  if (t) S().sessions = S().sessions.filter((s) => s.tokenHash !== sha(t));
  save();
}

/** Resolves the current user on EVERY request, so a deactivated account stops working immediately. */
export function currentUser(req) {
  const t = parseCookies(req).sid;
  if (!t) return null;
  const s = S().sessions.find((x) => x.tokenHash === sha(t));
  if (!s || Date.now() > s.expiresAt) return null;
  const u = findUser(s.userId);
  if (!u || !u.active) return null;
  return u;
}

export function requireAuth(...roles) {
  return (req, res, next) => {
    const u = currentUser(req);
    if (!u) return res.status(401).json({ error: "Please sign in.", code: "signed_out" });
    if (roles.length && !roles.includes(u.role)) return res.status(403).json({ error: "Your role does not allow this." });
    req.user = u;
    next();
  };
}

/** Mutating requests must come from our own front end (blocks cross-site form posts). */
export function csrfGuard(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (req.headers["x-app"] !== "1") return res.status(403).json({ error: "Request blocked." });
  next();
}

// ---------- live revocation channel (Server-Sent Events) ----------
const streams = new Map(); // userId -> Set(res)
export function openStream(req, res) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.write("retry: 3000\n\n");
  const set = streams.get(req.user.id) || new Set();
  set.add(res);
  streams.set(req.user.id, set);
  const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
  req.on("close", () => { clearInterval(ping); set.delete(res); });
}
export function notifyUser(userId, event, data = {}) {
  for (const res of streams.get(userId) || []) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
export function notifyRole(role, event, data = {}) {
  for (const u of S().users) if (u.role === role && u.active) notifyUser(u.id, event, data);
}
/** Kill every session of a user and tell their open tabs to sign out now. */
export function revokeUser(userId, reason = "Your access has been removed by the administrator.") {
  S().sessions = S().sessions.filter((s) => s.userId !== userId);
  notifyUser(userId, "revoked", { reason });
  for (const res of streams.get(userId) || []) res.end();
  streams.delete(userId);
}

export function publicUser(u) {
  const approvalStatus = u.approvalStatus || (u.active ? "approved" : "rejected");
  return {
    id: u.id, loginId: u.loginId || u.email || null, email: u.email || null, name: u.name,
    role: u.role, active: u.active, approvalStatus, hasPassword: Boolean(u.passwordHash),
    roll: u.roll || null, batch: u.batch || "", lastLoginAt: u.lastLoginAt || null,
    requestedAt: u.requestedAt || null, createdAt: u.createdAt,
  };
}

/** Make sure the configured super admin exists (first run). */
export function ensureSuperAdmin() {
  const loginId = normId(process.env.SUPERADMIN_ID || process.env.SUPERADMIN_EMAIL);
  if (!loginId) {
    if (!S().users.some((u) => u.role === "superadmin")) console.warn("No super admin yet: set SUPERADMIN_ID and SUPERADMIN_PASSWORD in .env and restart.");
    return;
  }
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginId) ? loginId : null;
  let u = findUserByLoginId(loginId);
  if (!u) {
    const initialPw = process.env.SUPERADMIN_PASSWORD || "Admin@123";
    u = {
      id: "usr_" + crypto.randomBytes(6).toString("hex"),
      loginId, email, name: "Super admin", role: "superadmin", active: true, approvalStatus: "approved",
      passwordHash: hashPassword(initialPw), createdAt: new Date().toISOString(),
    };
    S().users.push(u);
    console.log(`Super admin account created for ID: ${loginId}${process.env.SUPERADMIN_PASSWORD ? "" : " (default password: Admin@123)"}`);
  } else {
    if (!u.loginId) u.loginId = loginId;
    if (!u.passwordHash) {
      const initialPw = process.env.SUPERADMIN_PASSWORD || "Admin@123";
      u.passwordHash = hashPassword(initialPw);
      console.log(`Super admin password initialized for ID: ${u.loginId}${process.env.SUPERADMIN_PASSWORD ? "" : " (default password: Admin@123)"}`);
    }
    if (u.role !== "superadmin" || !u.active || u.approvalStatus !== "approved") {
      u.role = "superadmin"; u.active = true; u.approvalStatus = "approved";
    }
  }
  save();
}
