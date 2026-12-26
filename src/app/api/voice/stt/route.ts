import { NextResponse } from "next/server";
import { requireSessionOrBearer } from "@/services/auth";
import { checkRateLimit } from "@/services/rate-limit";
import { ServiceError } from "@/services/errors";
import { transcribeWithSarvam } from "@/voice/sarvam";
import { getEnv } from "@/lib/env";
import { errorResponse } from "@/lib/http";

const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

export async function POST(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    await checkRateLimit({
      key: `voice:${user.id}`,
      limit: getEnv().RATE_LIMIT_VOICE_PER_DAY,
      windowSeconds: 86_400,
    });

    const form = await req.formData();
    const file = form.get("audio");
    if (!(file instanceof File)) {
      throw new ServiceError({
        code: "VALIDATION_ERROR",
        message: "Missing audio file field.",
        status: 400,
        nextStep: "Send multipart/form-data with an 'audio' file.",
      });
    }
    if (file.size === 0 || file.size > MAX_AUDIO_BYTES) {
      throw new ServiceError({
        code: "VALIDATION_ERROR",
        message: "Audio file must be between 1 byte and 5 MB.",
        status: 400,
        nextStep: "Record a shorter clip (max 25 seconds).",
      });
    }

    const bytes = await file.arrayBuffer();
    const result = await transcribeWithSarvam({
      audioBytes: bytes,
      mimeType: file.type,
      fileName: file.name || "clip.webm",
    });
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
