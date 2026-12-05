// Deterministic grading and reporting. NEET marking: +4 correct, -1 incorrect, 0 unattempted.
export const MARKS = { correct: 4, incorrect: -1, unattempted: 0 };
export const SUBJECTS = ["Physics", "Chemistry", "Zoology", "Botany"];
export const TIERS = ["similar", "similar", "harder", "harder", "conceptual"];

/** Classify one question from the official key and the student's response. Never uses AI. */
export function classify(keyAnswer, studentAnswer) {
  const key = String(keyAnswer || "").toUpperCase();
  const ans = String(studentAnswer || "").toUpperCase();
  if (key === "BONUS") return "correct"; // NTA awards full marks for dropped/bonus questions
  if (!["A", "B", "C", "D"].includes(ans)) return "unattempted";
  // Some official keys accept more than one option, e.g. "A,C"
  const accepted = key.split(/[^A-D]+/).filter(Boolean);
  return accepted.includes(ans) ? "correct" : "incorrect";
}

export const isEligible = (q) => q.status === "incorrect" || q.status === "unattempted";

function bucket() { return { total: 0, correct: 0, incorrect: 0, unattempted: 0, marks: 0 }; }
function add(b, status) { b.total++; b[status]++; b.marks += MARKS[status]; }
const acc = (b) => (b.correct + b.incorrect ? Math.round((b.correct / (b.correct + b.incorrect)) * 100) : null);

export function report(questions = []) {
  const all = bucket();
  const bySubject = {};
  const byChapter = {};
  const mistakes = {};
  for (const q of questions) {
    add(all, q.status);
    const subj = q.subject || "Unclassified";
    const subLabel = subj === "Chemistry" && q.chemBranch && q.chemBranch !== "None" ? `Chemistry (${q.chemBranch})` : subj;
    bySubject[subj] ??= { ...bucket(), branches: {} };
    add(bySubject[subj], q.status);
    if (subj === "Chemistry") {
      bySubject[subj].branches[subLabel] ??= bucket();
      add(bySubject[subj].branches[subLabel], q.status);
    }
    const ck = `${subj}::${q.chapter || "Unknown chapter"}`;
    byChapter[ck] ??= { subject: subj, chapter: q.chapter || "Unknown chapter", ...bucket() };
    add(byChapter[ck], q.status);
    if (q.status === "incorrect" && q.mistake?.category) mistakes[q.mistake.category] = (mistakes[q.mistake.category] || 0) + 1;
    if (q.status === "unattempted") mistakes["Not attempted (concept gap)"] = (mistakes["Not attempted (concept gap)"] || 0) + 1;
  }
  const chapters = Object.values(byChapter).map((c) => ({ ...c, accuracy: acc(c) }));
  const weakChapters = chapters
    .filter((c) => c.incorrect + c.unattempted > 0)
    .map((c) => ({ ...c, lost: c.total * 4 - c.marks }))
    .sort((a, b) => b.lost - a.lost || (a.accuracy ?? 0) - (b.accuracy ?? 0));
  const maxMarks = all.total * 4;
  return {
    total: all.total,
    correct: all.correct,
    incorrect: all.incorrect,
    unattempted: all.unattempted,
    marks: all.marks,
    maxMarks,
    negativeMarks: all.incorrect,
    percentage: maxMarks ? Math.round((all.marks / maxMarks) * 1000) / 10 : 0,
    accuracy: acc(all),
    subjects: Object.fromEntries(Object.entries(bySubject).map(([k, v]) => [k, { ...v, accuracy: acc(v),
      branches: Object.fromEntries(Object.entries(v.branches).map(([bk, bv]) => [bk, { ...bv, accuracy: acc(bv) }])) }])),
    chapters,
    weakChapters,
    mistakes,
  };
}

export function practiceSummary(questions = []) {
  const s = { eligible: 0, generated: 0, approved: 0, rejected: 0, pending: 0, unverified: 0, complete: 0 };
  for (const q of questions) {
    if (!isEligible(q)) continue;
    s.eligible++;
    const p = q.practice || [];
    if (p.length === 5) s.complete++;
    for (const x of p) {
      s.generated++;
      s[x.status] = (s[x.status] || 0) + 1;
      if (!x.verified) s.unverified++;
    }
  }
  return s;
}

/** Score a practice attempt. */
export function scoreAttempt(questions, answers) {
  const r = { total: questions.length, correct: 0, incorrect: 0, unattempted: 0, marks: 0 };
  for (const q of questions) {
    const a = answers[q.id];
    const st = !a ? "unattempted" : a === q.correct ? "correct" : "incorrect";
    r[st]++;
    r.marks += MARKS[st];
  }
  r.maxMarks = r.total * 4;
  r.percentage = r.maxMarks ? Math.round((r.marks / r.maxMarks) * 1000) / 10 : 0;
  return r;
}
