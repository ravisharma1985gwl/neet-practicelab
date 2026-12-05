// On-device language model (WebLLM + WebGPU). No API key: the model downloads once over the
// user's internet connection, is cached by Chrome, and then runs entirely on this device.
import * as webllm from "/vendor/web-llm/index.js";

export const PRESETS = [
  { id: "quality", label: "Best quality", model: "Qwen2.5-7B-Instruct-q4f16_1-MLC", size: "≈ 5 GB download", need: "Desktop or laptop with a dedicated GPU / 8 GB+ graphics memory" },
  { id: "balanced", label: "Balanced", model: "Qwen2.5-3B-Instruct-q4f16_1-MLC", size: "≈ 2.5 GB download", need: "Most laptops and desktops" },
  { id: "light", label: "Light (phones)", model: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC", size: "≈ 1.6 GB download", need: "Phones and low-memory devices; lower question quality" },
];

const isMobile = () => /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
let engine = null, loadedModel = null, loading = null, f16 = null;
const listeners = new Set();
export const status = { state: "idle", progress: 0, text: "", model: null, error: null };
const emit = () => listeners.forEach((fn) => fn({ ...status }));
export const onStatus = (fn) => { listeners.add(fn); fn({ ...status }); return () => listeners.delete(fn); };

export async function gpuInfo() {
  if (!navigator.gpu) return { ok: false, reason: "This browser has no WebGPU. Use the latest Chrome (desktop or Android) or Edge." };
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return { ok: false, reason: "No compatible graphics adapter was found. Update Chrome and your graphics drivers." };
    f16 = adapter.features.has("shader-f16");
    return { ok: true, f16, maxBuffer: adapter.limits.maxBufferSize };
  } catch (e) { return { ok: false, reason: e.message }; }
}

export function defaultPreset() {
  if (isMobile()) return "light";
  return (navigator.deviceMemory || 8) >= 8 ? "balanced" : "light";
}
export function chosenPreset() {
  try { return localStorage.getItem("ai.preset") || defaultPreset(); } catch { return defaultPreset(); }
}
export function choosePreset(id) { try { localStorage.setItem("ai.preset", id); } catch {} }

function modelFor(presetId) {
  let model = (PRESETS.find((p) => p.id === presetId) || PRESETS[1]).model;
  // GPUs without 16-bit float shaders need the 32-bit variant of the same model.
  if (f16 === false) {
    const alt = model.replace("q4f16_1", "q4f32_1");
    if (webllm.prebuiltAppConfig.model_list.some((m) => m.model_id === alt)) model = alt;
  }
  return model;
}

/** Load (or reuse) the chosen model. Shows download progress through onStatus. */
export async function ensureEngine() {
  const g = await gpuInfo();
  if (!g.ok) { Object.assign(status, { state: "error", error: g.reason }); emit(); throw new Error(g.reason); }
  const model = modelFor(chosenPreset());
  if (engine && loadedModel === model) return engine;
  if (loading) return loading;
  Object.assign(status, { state: "loading", progress: 0, text: "Preparing the on-device AI…", model, error: null }); emit();
  loading = (async () => {
    const init = { initProgressCallback: (r) => { status.progress = r.progress; status.text = r.text; emit(); } };
    if (engine) await engine.reload(model);
    else engine = await webllm.CreateWebWorkerMLCEngine(new Worker(new URL("./llm-worker.js", import.meta.url), { type: "module" }), model, init);
    loadedModel = model;
    Object.assign(status, { state: "ready", progress: 1, text: "On-device AI ready", model }); emit();
    return engine;
  })().catch((e) => {
    Object.assign(status, { state: "error", error: friendly(e) }); emit();
    throw new Error(friendly(e));
  }).finally(() => { loading = null; });
  return loading;
}
function friendly(e) {
  const m = String(e?.message || e);
  if (/memory|OOM|allocate|buffer/i.test(m)) return "This device ran out of graphics memory for the selected model. Choose a lighter model in AI settings.";
  if (/fetch|network|Failed to fetch/i.test(m)) return "The model could not be downloaded. Check the internet connection and try again.";
  return m;
}

export const modelName = () => loadedModel;
export async function isCached(presetId) {
  try { return await webllm.hasModelInCache(modelFor(presetId)); } catch { return false; }
}
export async function deleteCached(presetId) {
  try { await webllm.deleteModelAllInfoInCache(modelFor(presetId)); } catch {}
}

/**
 * Ask the model for JSON that matches `schema` (grammar-constrained decoding guarantees valid JSON).
 * One automatic retry on a parse failure.
 */
export async function chatJSON(system, user, schema, { temperature = 0.4, maxTokens = 1500, signal } = {}) {
  const eng = await ensureEngine();
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
    const tooLong = attempt && lastCall.finish === "length";
    const r = await eng.chat.completions.create({
      messages: [{ role: "system", content: system }, { role: "user", content: user + (tooLong ? "\n\nYour previous answer was cut off because it was too long. Be much briefer." : "") }],
      response_format: { type: "json_object", schema: JSON.stringify(schema) },
      temperature: attempt ? Math.min(0.2, temperature) : temperature,
      max_tokens: maxTokens,
    });
    const text = r.choices?.[0]?.message?.content || "";
    lastCall.raw = text; lastCall.finish = r.choices?.[0]?.finish_reason; lastCall.usage = r.usage;
    try { return JSON.parse(text); } catch { /* retry */ }
  }
  throw new Error("The on-device AI returned an unreadable answer.");
}

/** Diagnostics for the most recent call (raw text, finish reason, token usage). */
export const lastCall = { raw: "", finish: null, usage: null };

/** Short benchmark: tokens per second and a rough minutes-per-question estimate for this device. */
export async function speedTest() {
  const t = Date.now();
  await chatJSON("Answer briefly.", "Name three NCERT Class 11 Biology chapters and one fact about each.",
    { type: "object", properties: { items: { type: "array", items: { type: "string" } } }, required: ["items"] }, { temperature: 0, maxTokens: 200 });
  const x = lastCall.usage?.extra || {};
  const tps = x.decode_tokens_per_s || (lastCall.usage?.completion_tokens || 0) / ((Date.now() - t) / 1000);
  // One incorrect question ≈ analysis + 5 questions + 5 independent re-solves ≈ 3,500 generated tokens.
  return { tokensPerSecond: Math.round(tps * 10) / 10, minutesPerQuestion: Math.max(1, Math.round(3500 / Math.max(tps, 0.1) / 60)) };
}

export async function interrupt() { try { await engine?.interruptGenerate(); } catch {} }
