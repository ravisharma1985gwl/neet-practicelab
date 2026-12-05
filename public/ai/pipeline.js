// The practice-generation workflow, run with the on-device model.
import { chatJSON, modelName } from "./engine.js";

const LETTERS = ["A", "B", "C", "D"];
const TO_LETTER = { 1: "A", 2: "B", 3: "C", 4: "D", a: "A", b: "B", c: "C", d: "D", A: "A", B: "B", C: "C", D: "D" };
const STYLE = "Write maths and chemistry in plain Unicode (v², H₂SO₄, √2, π, Δ, →, ×10⁻³), never LaTeX. Every question must be self-contained text; describe any needed figure in words.";
export const MISTAKES = ["Conceptual error", "Calculation error", "Wrong formula selection", "Misunderstanding the question", "Knowledge gap", "Application error"];
export const TIERS = ["similar", "similar", "harder", "harder", "conceptual"];
const TIER_TEXT = {
  similar: "the SAME difficulty as the original",
  harder: "SLIGHTLY HARDER than the original (one extra reasoning step or a subtler trap)",
  conceptual: "a DEEPER CONCEPTUAL question that tests why the idea works, in the same pattern",
};

// ---------------------------------------------------------------- parsing questions
function splitOptions(block) {
  const patterns = [/\(\s*([1-4])\s*\)/g, /\(\s*([A-Da-d])\s*\)/g, /(?:^|\s)([A-D])[.)]\s/g, /(?:^|\n)\s*([1-4])[.)]\s/g];
  for (const p of patterns) {
    const hits = [...block.matchAll(p)];
    for (let i = hits.length - 4; i >= 0; i--) { // the LAST run of four markers holds the options
      const run = hits.slice(i, i + 4);
      if (!run.every((h, k) => TO_LETTER[h[1]] === LETTERS[k])) continue;
      const opts = run.map((h, k) => {
        const end = k < 3 ? run[k + 1].index : block.length;
        let s = block.slice(h.index + h[0].length, end);
        if (k === 3) s = s.split(/\n\s*\n/)[0];
        return s.replace(/\s+/g, " ").trim();
      });
      if (opts.every(Boolean)) return { stem: block.slice(0, run[0].index).trim(), opts };
    }
  }
  return null;
}

/** Fast, deterministic parser for typical NEET layouts: "12. stem … (1) … (2) … (3) … (4) …". */
export function regexParseQuestions(text) {
  const t = text.replace(/\r/g, "").replace(/[ \t]+/g, " ");
  const starts = [...t.matchAll(/(?:^|\n)\s*(?:Q(?:uestion)?\s*\.?\s*(?:No\.?)?\s*)?(\d{1,3})\s*[.)]\s+/g)]
    .map((m) => ({ n: Number(m[1]), idx: m.index, body: m.index + m[0].length }));
  const seq = [];
  for (const s of starts) {
    if (!seq.length) { if (s.n <= 5 || s.n % 45 === 1) seq.push(s); continue; }
    if (s.n === seq.at(-1).n + 1) seq.push(s);
  }
  const parsed = [], failed = [];
  seq.forEach((s, i) => {
    const block = t.slice(s.body, i + 1 < seq.length ? seq[i + 1].idx : undefined).trim();
    const o = splitOptions(block);
    if (o && o.stem.length > 3) parsed.push({ number: s.n, text: o.stem, options: { A: o.opts[0], B: o.opts[1], C: o.opts[2], D: o.opts[3] } });
    else failed.push({ number: s.n, block: block.slice(0, 1800) });
  });
  return { parsed, failed };
}

const Q_ITEM = {
  type: "object",
  properties: { number: { type: "integer" }, text: { type: "string" }, A: { type: "string" }, B: { type: "string" }, C: { type: "string" }, D: { type: "string" } },
  required: ["number", "text", "A", "B", "C", "D"],
};

/** Parse the question paper: regex first, the on-device model for anything the regex could not split. */
export async function parseQuestions(text, onStep = () => {}) {
  const { parsed, failed } = regexParseQuestions(text);
  const out = [...parsed];
  if (!parsed.length && !failed.length) {
    // No numbering recognised at all: let the model read the text in chunks.
    const chunks = chunk(text, 2600);
    for (let i = 0; i < chunks.length; i++) {
      onStep(`Finding questions with AI (part ${i + 1} of ${chunks.length})…`);
      const r = await chatJSON("You transcribe multiple-choice exam questions exactly as written. Do not solve them.",
        `Extract every complete MCQ from this OCR text. Map options (1)/(2)/(3)/(4) to A/B/C/D. Skip incomplete fragments.\n\n${chunks[i]}`,
        { type: "object", properties: { questions: { type: "array", items: Q_ITEM } }, required: ["questions"] }, { temperature: 0, maxTokens: 2500 });
      for (const q of r.questions || []) out.push({ number: q.number, text: q.text, options: { A: q.A, B: q.B, C: q.C, D: q.D } });
    }
  }
  for (let i = 0; i < failed.length; i++) {
    onStep(`Reading question ${failed[i].number} with AI (${i + 1} of ${failed.length} hard-to-read)…`);
    try {
      const q = await chatJSON("You transcribe one multiple-choice exam question exactly as written. Do not solve it.",
        `OCR text of question ${failed[i].number}. Return the stem and the four options (map 1-4 to A-D). If an option is unreadable write "[unreadable]".\n\n${failed[i].block}`,
        Q_ITEM, { temperature: 0, maxTokens: 900 });
      out.push({ number: failed[i].number, text: q.text, options: { A: q.A, B: q.B, C: q.C, D: q.D }, flags: ["Read by AI from unclear text – please check"] });
    } catch { out.push({ number: failed[i].number, text: failed[i].block.slice(0, 600), options: { A: "", B: "", C: "", D: "" }, flags: ["Could not split options – please fix"] }); }
  }
  const seen = new Set();
  return out.filter((q) => (seen.has(q.number) ? false : seen.add(q.number))).sort((a, b) => a.number - b.number);
}

/** Answers like "1-A, 2 (3), Q3: C, 4. d" → {1:"A", 2:"C", …}. Numbers 1–4 map to A–D. */
export function parseAnswerText(text, maxQ = 999) {
  const map = {};
  const re = /(?:^|[\s,;|])(?:Q\.?\s*)?(\d{1,3})\s*[.):\-–=]?\s*\(?\s*([A-Da-d1-4])\s*\)?(?=[\s,;|.]|$)/g;
  for (const m of String(text).matchAll(re)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= maxQ && !(n in map)) map[n] = TO_LETTER[m[2]];
  }
  return map;
}

// ---------------------------------------------------------------- classification
const brief = (q, n = 320) => `Q${q.number}. ${q.text.slice(0, n)}\nA) ${q.options.A.slice(0, 80)} B) ${q.options.B.slice(0, 80)} C) ${q.options.C.slice(0, 80)} D) ${q.options.D.slice(0, 80)}`;
export function splitGroup(group) {
  const m = group.match(/^(.*?)\s*\((.*)\)\s*$/);
  return m ? { subject: m[1], chemBranch: m[2] } : { subject: group, chemBranch: "None" };
}

export async function classifyQuestions(questions, syllabus, onStep = () => {}) {
  const groups = Object.keys(syllabus.chapters);
  // Stage 1: subject group, 8 at a time.
  for (let i = 0; i < questions.length; i += 8) {
    const batch = questions.slice(i, i + 8);
    onStep(`Identifying subjects (${Math.min(i + 8, questions.length)} of ${questions.length})…`);
    const r = await chatJSON("You classify NEET (UG) questions by subject. Biology must be split into Botany (plants, microbes, ecology, genetics of plants) and Zoology (animals, human physiology).",
      `Subjects: ${groups.join(" | ")}\n\n${batch.map((q) => brief(q, 220)).join("\n\n")}`,
      { type: "object", properties: { items: { type: "array", items: { type: "object", properties: { number: { type: "integer" }, group: { enum: groups } }, required: ["number", "group"] } } }, required: ["items"] },
      { temperature: 0, maxTokens: 600 });
    for (const it of r.items || []) { const q = batch.find((x) => x.number === it.number); if (q) q._group = it.group; }
  }
  // Stage 2: chapter / topic / difficulty within the subject's chapter list.
  for (const g of groups) {
    const list = questions.filter((q) => (q._group || groups[0]) === g);
    const chapters = syllabus.chapters[g];
    for (let i = 0; i < list.length; i += 5) {
      const batch = list.slice(i, i + 5);
      onStep(`Mapping ${g} questions to NCERT chapters…`);
      const r = await chatJSON("You map NEET (UG) questions to the NCERT chapter they come from and judge NEET difficulty.",
        `${g} chapters:\n${chapters.map((c) => "- " + c).join("\n")}\n\nFor each question give: chapter (from the list), topic, subtopic, difficulty.\n\n${batch.map((q) => brief(q)).join("\n\n")}`,
        { type: "object", properties: { items: { type: "array", items: { type: "object", properties: { number: { type: "integer" }, chapter: { enum: chapters }, topic: { type: "string" }, subtopic: { type: "string" }, difficulty: { enum: ["Easy", "Medium", "Hard"] } }, required: ["number", "chapter", "topic", "subtopic", "difficulty"] } } }, required: ["items"] },
        { temperature: 0, maxTokens: 900 });
      for (const it of r.items || []) {
        const q = batch.find((x) => x.number === it.number);
        if (q) Object.assign(q, splitGroup(g), { chapter: it.chapter, topic: it.topic, subtopic: it.subtopic, difficulty: it.difficulty });
      }
      for (const q of batch) if (!q.chapter) Object.assign(q, splitGroup(g), { chapter: "", topic: "", subtopic: "", difficulty: "Medium" });
    }
  }
  for (const q of questions) delete q._group;
  return questions;
}

// ---------------------------------------------------------------- solving
const SOLVE_SCHEMA = { type: "object", properties: { working: { type: "string" }, answer: { enum: LETTERS } }, required: ["working", "answer"] };
export async function solve(q, temperature = 0) {
  return chatJSON("You are a NEET (UG) expert. Solve the MCQ from first principles and NCERT facts. Work briefly, then give the single best option.",
    `${q.text}\n${q.diagram ? `[Figure: ${q.diagram}]\n` : ""}A) ${q.options.A}\nB) ${q.options.B}\nC) ${q.options.C}\nD) ${q.options.D}\n\nKeep "working" under 120 words.`,
    SOLVE_SCHEMA, { temperature, maxTokens: 700 });
}

/** Build an answer key when none was uploaded. Two independent solves; disagreement = low confidence. */
export async function solveKey(questions, onStep = () => {}) {
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (q.keyAnswer && q.keyAnswer !== "UNKNOWN") continue;
    onStep(`Solving the paper to build an answer key (${i + 1} of ${questions.length})…`);
    try {
      const a = await solve(q, 0), b = await solve(q, 0.7);
      q.keyAnswer = a.answer; q.keySource = "ai";
      q.keyConfidence = a.answer === b.answer ? "medium" : "low";
      q.flags = [...(q.flags || []), `AI-solved key (${q.keyConfidence} confidence) – please check`];
    } catch { q.keyAnswer = "UNKNOWN"; q.flags = [...(q.flags || []), "Answer key missing – check manually"]; }
  }
  return questions;
}

// ---------------------------------------------------------------- generation
const PQ = {
  type: "object",
  properties: {
    question: { type: "string" }, question_hi: { type: "string" },
    A: { type: "string" }, A_hi: { type: "string" },
    B: { type: "string" }, B_hi: { type: "string" },
    C: { type: "string" }, C_hi: { type: "string" },
    D: { type: "string" }, D_hi: { type: "string" },
    correct: { enum: LETTERS },
    solution: { type: "string" }, solution_hi: { type: "string" },
    explanation: { type: "string" }, explanation_hi: { type: "string" },
  },
  required: ["question", "question_hi", "A", "A_hi", "B", "B_hi", "C", "C_hi", "D", "D_hi", "correct", "solution", "solution_hi", "explanation", "explanation_hi"],
};
const words = (s) => new Set(String(s).toLowerCase().match(/[a-z0-9₀-₉⁰-⁹]+/g) || []);
function similarity(a, b) {
  const A = words(a), B = words(b);
  let inter = 0; for (const w of A) if (B.has(w)) inter++;
  return inter / Math.max(1, A.size + B.size - inter);
}
const original = (q) => `ORIGINAL QUESTION (${q.subject}${q.chemBranch && q.chemBranch !== "None" ? " – " + q.chemBranch : ""}; chapter: ${q.chapter}; topic: ${q.topic}; difficulty: ${q.difficulty})
${q.text}
${q.diagram ? `[Figure: ${q.diagram}]\n` : ""}A) ${q.options.A}
B) ${q.options.B}
C) ${q.options.C}
D) ${q.options.D}
Correct answer: ${q.keyAnswer}`;

const SETTER = `You are a senior NEET (UG) paper-setter. Write ORIGINAL BILINGUAL (English + Hindi) MCQs that follow the current NEET (UG) syllabus and NCERT exactly.
- Test the SAME concept with the SAME question pattern and reasoning structure as the original (numerical, assertion–reason, statements, match-the-column, exception-based…).
- Each question must be genuinely new: a different situation, data or fact combination. Never copy or lightly reword the original and never only change the numbers.
- Four options, exactly one correct, plausible distractors based on real misconceptions. Facts must match NCERT.
- Bilingual requirement: write question, options A–D, solution and explanation in English AND provide exact, natural NCERT-standard Hindi (हिन्दी in Devanagari script) translations in question_hi, A_hi–D_hi, solution_hi and explanation_hi. Keep symbols, units and chemical formulas consistent.
- solution / solution_hi: short step-by-step working. explanation / explanation_hi: why the answer is right and why the distractors are wrong.
${STYLE}`;

async function analyseMistake(q, syllabusNote) {
  const situation = q.status === "incorrect"
    ? `The student chose ${q.studentAnswer} (wrong). Infer the most likely reason from what option ${q.studentAnswer} represents. Pick mistake_category from the list.`
    : `The student did not attempt it. Do NOT guess why: set mistake_category to "Not applicable" and say only that it was not attempted in mistake_reasoning. Describe the concept to master in concept_gap.`;
  return chatJSON("You are an experienced NEET faculty member analysing a student's answer.",
    `${original(q)}\n\n${situation}\n${syllabusNote}\nKeep each field under 60 words.`,
    { type: "object", properties: { mistake_category: { enum: [...MISTAKES, "Not applicable"] }, mistake_reasoning: { type: "string" }, concept_gap: { type: "string" }, core_concept: { type: "string" }, question_pattern: { type: "string" }, ncert_reference: { type: "string" } },
      required: ["mistake_category", "mistake_reasoning", "concept_gap", "core_concept", "question_pattern", "ncert_reference"] },
    { temperature: 0.2, maxTokens: 700 });
}

/** Writes questions one per call: short outputs are faster and far more reliable on small on-device models. */
async function writeQuestions(q, tier, n, avoid, extra = "") {
  const out = [];
  for (let i = 0; i < n; i++) {
    const seen = [...avoid, ...out];
    const avoidText = seen.length ? `\nDo NOT repeat these existing questions:\n${seen.map((a, k) => `(${k + 1}) ${a.question.slice(0, 140)}`).join("\n")}\n` : "";
    try {
      const p = await chatJSON(SETTER,
        `${original(q)}\n${avoidText}${extra}\nWrite ONE new bilingual (English + Hindi) MCQ of ${TIER_TEXT[tier]}. Make sure the correct answer is exactly one of the four options. Keep each language concise (question under 70 words, solution under 55 words, explanation under 45 words).`,
        PQ, { temperature: 0.8, maxTokens: 1200 });
      if (p.question && p.question_hi && similarity(p.question, q.text) < 0.6)
        out.push({
          tier, question: p.question.trim(), questionHi: p.question_hi.trim(),
          options: { A: p.A, B: p.B, C: p.C, D: p.D },
          optionsHi: { A: p.A_hi, B: p.B_hi, C: p.C_hi, D: p.D_hi },
          correct: p.correct, solution: p.solution, solutionHi: p.solution_hi,
          explanation: p.explanation, explanationHi: p.explanation_hi,
        });
    } catch { /* counted as missing; the caller retries */ }
  }
  return out;
}

async function verify(p) {
  try {
    if (!String(p.questionHi || "").trim() || !["A", "B", "C", "D"].every((k) => String(p.optionsHi?.[k] || "").trim())) {
      return { ok: false, note: "Hindi translation is incomplete" };
    }
    const s = await solve({ text: p.question, options: p.options }, 0);
    const dupOpts = new Set(Object.values(p.options).map((o) => o.trim().toLowerCase())).size < 4;
    if (dupOpts) return { ok: false, note: "Two options are identical" };
    return s.answer === p.correct ? { ok: true, note: "" } : { ok: false, note: `Independent re-solve chose ${s.answer}, key says ${p.correct}` };
  } catch (e) { return { ok: false, note: "Could not verify: " + e.message }; }
}

/** Exactly n verified questions of one tier (each failure gets one fresh retry). */
async function tierSet(q, tier, n, avoid, onStep, extra) {
  let items = [];
  for (let tries = 0; items.length < n && tries < 3; tries++) items.push(...await writeQuestions(q, tier, n - items.length, [...avoid, ...items], extra));
  if (items.length < n) throw new Error(`Could not write ${n} ${tier} question(s).`);
  const out = [];
  for (const p of items) {
    onStep(`Verifying ${tier} question ${out.length + 1}…`);
    let v = await verify(p);
    let best = { ...p, verified: v.ok, verifyNote: v.note };
    if (!v.ok) {
      onStep(`Rewriting a ${tier} question that failed verification…`);
      const [alt] = await writeQuestions(q, tier, 1, [...avoid, ...items, ...out], extra).catch(() => []);
      if (alt) { const v2 = await verify(alt); if (v2.ok) best = { ...alt, verified: true, verifyNote: "" }; }
    }
    out.push(best);
  }
  return out;
}

/** Full set for one incorrect/unattempted question: mistake analysis + exactly 5 verified MCQs. */
export async function generateForQuestion(q, syllabus, { onStep = () => {}, note = "" } = {}) {
  const syllabusNote = `Stay inside the NEET (UG) syllabus. Chapter: ${q.chapter || "unknown"}.`;
  onStep("Analysing the mistake…");
  const m = await analyseMistake(q, syllabusNote);
  const extra = (note ? `Teacher's instruction: ${note}\n` : "") + syllabusNote + `\nPattern to keep: ${m.question_pattern}. Core concept: ${m.core_concept}.`;
  const practice = [];
  for (const [tier, n] of [["similar", 2], ["harder", 2], ["conceptual", 1]]) {
    onStep(`Writing ${n} ${tier} question${n > 1 ? "s" : ""}…`);
    practice.push(...await tierSet(q, tier, n, practice, onStep, extra));
  }
  if (practice.length !== 5) throw new Error("Could not produce exactly five questions.");
  return {
    mistake: q.status === "incorrect" ? { category: m.mistake_category === "Not applicable" ? "Knowledge gap" : m.mistake_category, reasoning: m.mistake_reasoning } : null,
    conceptGap: m.concept_gap, coreConcept: m.core_concept, pattern: m.question_pattern, ncertRef: m.ncert_reference,
    practice, model: modelName(),
  };
}

/** Replace one practice question with a fresh verified one of the same tier. */
export async function regenerateOne(q, p, others, note = "", onStep = () => {}) {
  const extra = (note ? `Teacher's instruction: ${note}\n` : "") + `Stay inside the NEET (UG) syllabus. Chapter: ${q.chapter}.`;
  const [x] = await tierSet(q, p.tier, 1, [...others, p], onStep, extra);
  return x;
}

// ---------------------------------------------------------------- notes → practice paper
export function chunk(text, size) {
  const paras = String(text).split(/\n\s*\n/);
  const out = []; let cur = "";
  for (const p of paras) {
    if ((cur + "\n\n" + p).length > size && cur) { out.push(cur); cur = ""; }
    cur += (cur ? "\n\n" : "") + p;
    while (cur.length > size * 1.4) { out.push(cur.slice(0, size)); cur = cur.slice(size); }
  }
  if (cur.trim()) out.push(cur);
  return out.filter((c) => c.replace(/\s/g, "").length > 80);
}

export async function practiceFromNotes(text, count, syllabus, onStep = () => {}) {
  const parts = chunk(text, 2200);
  if (!parts.length) throw new Error("Not enough readable text in the notes. Try clearer photos or a PDF.");
  const groups = Object.keys(syllabus.chapters);
  const per = parts.map((_, i) => Math.floor(count / parts.length) + (i < count % parts.length ? 1 : 0));
  const questions = [], topics = new Set();
  for (let i = 0; i < parts.length; i++) {
    if (!per[i]) continue;
    const n = per[i];
    onStep(`Reading part ${i + 1} of ${parts.length} of your notes…`);
    const notes = `STUDENT'S NOTES (OCR, may contain errors – fix obvious OCR mistakes, ignore garbage):\n${parts[i]}`;
    const meta = await chatJSON("You identify which NEET (UG) subject and NCERT chapter a student's notes belong to.",
      `${notes}\n\nGive the subject group (${groups.join(" | ")}), the NCERT chapter, and up to 4 key topics covered.`,
      { type: "object", properties: { group: { enum: groups }, chapter: { type: "string" }, topics: { type: "array", items: { type: "string" } } }, required: ["group", "chapter", "topics"] },
      { temperature: 0, maxTokens: 250 });
    (meta.topics || []).forEach((t) => topics.add(t));
    const { subject } = splitGroup(meta.group || groups[0]);
    const local = [];
    for (let k = 0, tries = 0; k < n && tries < n + 3; tries++) {
      const focus = meta.topics?.length ? meta.topics[k % meta.topics.length] : meta.chapter;
      onStep(`Writing question ${questions.length + 1} of ${count} (${focus})…`);
      const kind = k % 3 === 2 ? "a deeper conceptual question" : k % 3 === 1 ? "an application question" : "a direct NEET-style question";
      try {
        const p = await chatJSON(SETTER.replace("follow the current NEET (UG) syllabus", "are based ONLY on the student's notes below and follow the NEET (UG) syllabus"),
          `${notes}\n\n${local.length ? `Do NOT repeat:\n${local.map((x) => "- " + x.question.slice(0, 120)).join("\n")}\n` : ""}Write ONE bilingual (English + Hindi) NEET-level MCQ (${kind}) on "${focus}", using only facts in these notes. The correct answer must be exactly one of the four options. Keep each language concise (question under 70 words, solution under 55, explanation under 45).`,
          PQ, { temperature: 0.7, maxTokens: 1200 });
        const item = {
          tier: "similar", question: p.question, questionHi: p.question_hi,
          options: { A: p.A, B: p.B, C: p.C, D: p.D },
          optionsHi: { A: p.A_hi, B: p.B_hi, C: p.C_hi, D: p.D_hi },
          correct: p.correct, solution: p.solution, solutionHi: p.solution_hi,
          explanation: p.explanation, explanationHi: p.explanation_hi,
          subject, chapter: meta.chapter,
        };
        onStep(`Checking the answer to question ${questions.length + 1}…`);
        const v = await verify(item);
        local.push(item);
        questions.push({ ...item, verified: v.ok, verifyNote: v.note });
        k++;
      } catch { /* try again */ }
    }
  }
  if (!questions.length) throw new Error("No questions could be written from these notes. Try clearer notes or a larger model.");
  return { questions, topics: [...topics].slice(0, 20) };
}
