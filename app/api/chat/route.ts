import { NextRequest, NextResponse } from "next/server";
import { processMessage } from "@/lib/assistant";
import { sanitizeSession } from "@/lib/session";
import { loadSession, saveSession } from "@/lib/store";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as {
      message?: string;
      session?: unknown;
      sessionId?: string;
      history?: Array<{ role?: string; text?: string }>;
    };
    if (typeof body.message !== "string" || !body.message.trim()) {
      return NextResponse.json({ error: "Напишите сообщение." }, { status: 400 });
    }
    if (body.message.length > 4000) {
      return NextResponse.json({ error: "Сообщение слишком длинное. Максимум 4000 символов." }, { status: 413 });
    }

    const prior = body.sessionId && /^[a-zA-Z0-9_-]{1,100}$/.test(body.sessionId)
      ? await loadSession(body.sessionId).catch(() => null)
      : null;
    const current = prior ?? sanitizeSession(body.session);
    const history = Array.isArray(body.history)
      ? body.history.slice(-12).flatMap((entry) =>
          (entry?.role === "user" || entry?.role === "assistant") && typeof entry.text === "string"
            ? [{ role: entry.role, text: entry.text.slice(0, 2000) } as { role: "user" | "assistant"; text: string }]
            : []
        )
      : [];
    const result = await processMessage(body.message, current, history);
    await saveSession(result.session).catch(() => undefined);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gemini временно недоступен.";
    const status = message.includes("GEMINI_API_KEY") ? 503 : 502;
    return NextResponse.json({
      error: status === 503
        ? message
        : "Не удалось получить ответ от Gemini. Проверьте подключение и попробуйте ещё раз."
    }, { status });
  }
}
