import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionOrBearer } from "@/services/auth";
import { checkRateLimit } from "@/services/rate-limit";
import { synthesizeWithSarvam } from "@/voice/sarvam";
import { getEnv } from "@/lib/env";
import { errorResponse } from "@/lib/http";

const ttsSchema = z.object({
  text: z.string().min(1).max(500),
  language_code: z.string().min(2).max(16).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    await checkRateLimit({
      key: `voice:${user.id}`,
      limit: getEnv().RATE_LIMIT_VOICE_PER_DAY,
      windowSeconds: 86_400,
    });

    const body = ttsSchema.parse(await req.json());
    const audioBase64 = await synthesizeWithSarvam(body.text, body.language_code ?? "en-IN");
    return NextResponse.json({ audio_base64: audioBase64, mime_type: "audio/wav" });
  } catch (err) {
    return errorResponse(err);
  }
}
