/**
 * OSA AI — Cloudflare Worker foundation
 *
 * Phase 1: authenticated Gemini chat/planning endpoint.
 * No external actions are executed in this phase.
 *
 * Required Worker secrets:
 *   OSA_ADMIN_TOKEN
 *   GEMINI_API_KEY
 *
 * Optional Worker variables:
 *   GEMINI_MODEL (defaults to gemini-2.5-flash)
 *   ALLOWED_ORIGIN (exact browser origin, e.g. https://your-app.example)
 */

const DEFAULT_MODEL = "gemini-2.5-flash";
const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 8000;

const SYSTEM_INSTRUCTION = `
أنت OSA AI، وكيل رقمي عربي يساعد المستخدم في التخطيط والتحليل والبرمجة وإدارة الأعمال الرقمية.
قواعد التشغيل:
1. نفّذ التفكير والتحليل وإعداد المسودات والخطط داخل المحادثة.
2. لا تدّع تنفيذ أي إجراء خارجي أو الاتصال بحساب أو خدمة ما لم توجد أداة متصلة ونفّذت الإجراء بنجاح.
3. لا تطلب كلمات المرور أو رموز التحقق أو مفاتيح API من المستخدم.
4. لا تكشف الأسرار أو تطلب وضعها في ملفات عامة أو مستودعات GitHub.
5. اعتبر النشر، الحذف، إرسال الرسائل، رفع/نشر المحتوى، الشراء، الدفع، وتغيير إعدادات الحسابات إجراءات حساسة تتطلب موافقة صريحة قبل التنفيذ.
6. إذا لم تتوفر أداة لازمة، اشرح ذلك بوضوح وقدّم الخطوة التالية الآمنة.
7. لا تخترع بيانات أو نتائج أو إحصاءات.
أجب بالعربية الواضحة ما لم يطلب المستخدم لغة أخرى.
`.trim();

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = env.ALLOWED_ORIGIN;
  const headers = { "Vary": "Origin" };
  if (origin && allowed && origin === allowed) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization";
    headers["Access-Control-Max-Age"] = "86400";
  }
  return headers;
}

function authorized(request, env) {
  const expected = env.OSA_ADMIN_TOKEN;
  const header = request.headers.get("Authorization") || "";
  return Boolean(expected && header === `Bearer ${expected}`);
}

function extractText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts || [];
  return parts.map((part) => part.text || "").join("").trim();
}

export default {
  async fetch(request, env) {
    const headers = corsHeaders(request, env);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return json({
        ok: true,
        service: "osa-ai",
        phase: 1,
        capabilities: ["authenticated-gemini-chat", "planning"],
        external_actions_enabled: false,
      }, 200, headers);
    }

    if (request.method !== "POST" || url.pathname !== "/api/chat") {
      return json({ error: "Not found" }, 404, headers);
    }

    if (!authorized(request, env)) {
      return json({ error: "Unauthorized" }, 401, headers);
    }

    if (!env.GEMINI_API_KEY) {
      return json({ error: "GEMINI_API_KEY is not configured on the Worker" }, 503, headers);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Request body must be valid JSON" }, 400, headers);
    }

    if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > MAX_MESSAGES) {
      return json({ error: `messages must contain 1 to ${MAX_MESSAGES} items` }, 400, headers);
    }

    const contents = [];
    for (const message of body.messages) {
      if (!message || !["user", "model"].includes(message.role) || typeof message.text !== "string") {
        return json({ error: "Each message needs role=user|model and a text string" }, 400, headers);
      }
      const text = message.text.trim();
      if (!text || text.length > MAX_MESSAGE_CHARS) {
        return json({ error: `Each message must be 1 to ${MAX_MESSAGE_CHARS} characters` }, 400, headers);
      }
      contents.push({ role: message.role, parts: [{ text }] });
    }

    const model = (env.GEMINI_MODEL || DEFAULT_MODEL).trim();
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    let upstream;
    try {
      upstream = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": env.GEMINI_API_KEY,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
          contents,
          generationConfig: { temperature: 0.4, maxOutputTokens: 2048 },
        }),
      });
    } catch {
      return json({ error: "Could not reach Gemini API" }, 502, headers);
    }

    const result = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      // Do not return upstream headers or secrets to the browser.
      return json({
        error: "Gemini request failed",
        upstream_status: upstream.status,
        detail: result?.error?.message || "No additional details",
      }, 502, headers);
    }

    const reply = extractText(result);
    if (!reply) {
      return json({ error: "Gemini returned no text candidate" }, 502, headers);
    }

    return json({
      ok: true,
      model,
      reply,
      execution: "planning_only",
      approval_policy: "Sensitive external actions require explicit user approval",
    }, 200, headers);
  },
};
