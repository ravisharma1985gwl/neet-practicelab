// NEET (UG) syllabus: the working chapter list used for classification and question generation,
// plus a monitor that checks the official NTA website for new or changed syllabus documents.
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { db, save } from "./db.js";

const require = createRequire(import.meta.url);
const NTA_PAGES = (process.env.NTA_PAGES || "https://neet.nta.nic.in/").split(",").map((s) => s.trim()).filter(Boolean);
const MATCH = /syllabus|information bulletin|public notice.*syllabus/i;

/** Starting list (NCERT Class 11–12, rationalised). Super admins should confirm it against the NTA PDF. */
export const DEFAULT_SYLLABUS = {
  Physics: [
    "Units and Measurements", "Motion in a Straight Line", "Motion in a Plane", "Laws of Motion", "Work, Energy and Power",
    "System of Particles and Rotational Motion", "Gravitation", "Mechanical Properties of Solids", "Mechanical Properties of Fluids",
    "Thermal Properties of Matter", "Thermodynamics", "Kinetic Theory", "Oscillations", "Waves",
    "Electric Charges and Fields", "Electrostatic Potential and Capacitance", "Current Electricity", "Moving Charges and Magnetism",
    "Magnetism and Matter", "Electromagnetic Induction", "Alternating Current", "Electromagnetic Waves", "Ray Optics and Optical Instruments",
    "Wave Optics", "Dual Nature of Radiation and Matter", "Atoms", "Nuclei", "Semiconductor Electronics", "Experimental Skills",
  ],
  "Chemistry (Physical)": [
    "Some Basic Concepts of Chemistry", "Structure of Atom", "Thermodynamics", "Equilibrium", "Redox Reactions",
    "Solutions", "Electrochemistry", "Chemical Kinetics",
  ],
  "Chemistry (Inorganic)": [
    "Classification of Elements and Periodicity in Properties", "Chemical Bonding and Molecular Structure", "The p-Block Elements",
    "The d- and f-Block Elements", "Coordination Compounds",
  ],
  "Chemistry (Organic)": [
    "Organic Chemistry – Some Basic Principles and Techniques", "Hydrocarbons", "Haloalkanes and Haloarenes",
    "Alcohols, Phenols and Ethers", "Aldehydes, Ketones and Carboxylic Acids", "Amines", "Biomolecules (Chemistry)",
    "Principles Related to Practical Chemistry",
  ],
  Botany: [
    "The Living World", "Biological Classification", "Plant Kingdom", "Morphology of Flowering Plants", "Anatomy of Flowering Plants",
    "Cell: The Unit of Life", "Cell Cycle and Cell Division", "Photosynthesis in Higher Plants", "Respiration in Plants",
    "Plant Growth and Development", "Sexual Reproduction in Flowering Plants", "Principles of Inheritance and Variation",
    "Molecular Basis of Inheritance", "Microbes in Human Welfare", "Organisms and Populations", "Ecosystem", "Biodiversity and Conservation",
  ],
  Zoology: [
    "Animal Kingdom", "Structural Organisation in Animals", "Biomolecules", "Breathing and Exchange of Gases", "Body Fluids and Circulation",
    "Excretory Products and their Elimination", "Locomotion and Movement", "Neural Control and Coordination",
    "Chemical Coordination and Integration", "Human Reproduction", "Reproductive Health", "Evolution", "Human Health and Disease",
    "Biotechnology: Principles and Processes", "Biotechnology and its Applications",
  ],
};

export function getSyllabus() {
  return db.state.syllabus || { chapters: DEFAULT_SYLLABUS, updatedAt: null, updatedBy: null, basedOn: "Default NCERT list – not yet confirmed against NTA" };
}

// ---------- NTA monitor ----------
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const strip = (s) => s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

async function fetchWithTimeout(url, ms = 30_000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { "User-Agent": "Mozilla/5.0 (NEET practice syllabus monitor)" } });
    if (!r.ok) throw new Error(`${url} answered ${r.status}`);
    return r;
  } finally { clearTimeout(t); }
}

async function pdfText(buf) {
  const pdfjs = require("pdfjs-dist/legacy/build/pdf.js");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, isEvalSupported: false }).promise;
  let out = "";
  for (let i = 1; i <= Math.min(doc.numPages, 60); i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    out += tc.items.map((x) => x.str + (x.hasEOL ? "\n" : " ")).join("") + "\n\n";
  }
  return out.replace(/[ \t]+/g, " ").trim();
}

let running = null;
export function checkNTA() {
  running ??= (async () => {
    const m = db.state.monitor;
    const found = [];
    for (const page of NTA_PAGES) {
      const html = await (await fetchWithTimeout(page)).text();
      for (const a of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        const title = strip(a[2]) || strip(a[0].match(/title\s*=\s*["']([^"']+)/i)?.[1] || "");
        if (!MATCH.test(title)) continue;
        const url = new URL(a[1], page).href;
        if (!found.some((f) => f.url === url)) found.push({ title, url, page });
      }
    }
    const now = new Date().toISOString();
    for (const f of found) {
      let doc = m.docs.find((d) => d.url === f.url);
      try {
        const buf = Buffer.from(await (await fetchWithTimeout(f.url, 60_000)).arrayBuffer());
        const hash = sha(buf);
        if (!doc) {
          doc = { ...f, hash, firstSeen: now, lastChanged: now };
          m.docs.push(doc);
          if (m.lastChecked) m.changes.unshift({ at: now, kind: "new", title: f.title, url: f.url });
        } else if (doc.hash !== hash) {
          doc.hash = hash; doc.lastChanged = now; doc.title = f.title;
          m.changes.unshift({ at: now, kind: "changed", title: f.title, url: f.url });
        }
        if (/syllabus/i.test(f.title) && (!doc.text || doc.textHash !== hash) && /%PDF/.test(buf.subarray(0, 5).toString())) {
          doc.text = (await pdfText(buf)).slice(0, 200_000);
          doc.textHash = hash;
        }
        doc.lastSeen = now; doc.error = null;
      } catch (e) {
        if (doc) doc.error = e.message;
      }
    }
    m.lastChecked = now;
    m.lastError = null;
    m.changes = m.changes.slice(0, 50);
    await save();
    return m;
  })().catch(async (e) => {
    db.state.monitor.lastError = e.message;
    db.state.monitor.lastChecked = new Date().toISOString();
    await save();
    throw e;
  }).finally(() => { running = null; });
  return running;
}

export function startMonitor() {
  const run = () => checkNTA().then(() => console.log("NTA syllabus check done")).catch((e) => console.warn("NTA syllabus check failed:", e.message));
  setTimeout(run, 5_000);
  setInterval(run, 24 * 3600_000);
}
