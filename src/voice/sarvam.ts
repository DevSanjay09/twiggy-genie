import { ServiceError } from "@/services/errors";

const SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text";
const SARVAM_TTS_URL = "https://api.sarvam.ai/text-to-speech";

export async function transcribeWithSarvam(params: {
  audioBytes: ArrayBuffer;
  mimeType: string;
  fileName?: string;
}): Promise<{ transcript: string; languageCode?: string }> {
  const apiKey = process.env.SARVAM_API_KEY?.trim() ?? "";
  if (!apiKey) {
    throw new ServiceError({
      code: "VALIDATION_ERROR",
      message: "SARVAM_API_KEY is not configured.",
      status: 503,
      nextStep: "Use typed chat or configure SARVAM_API_KEY on the server.",
    });
  }

  const form = new FormData();
  const blob = new Blob([params.audioBytes], { type: params.mimeType || "audio/webm" });
  form.append("file", blob, params.fileName ?? "clip.webm");
  form.append("model", process.env.SARVAM_STT_MODEL || "saaras:v4");
  form.append("mode", "codemix");

  const res = await fetch(SARVAM_STT_URL, {
    method: "POST",
    headers: { "api-subscription-key": apiKey },
    body: form,
  });

  if (!res.ok) {
    throw new ServiceError({
      code: "VALIDATION_ERROR",
      message: `Speech-to-text failed (HTTP ${res.status}).`,
      status: 502,
      nextStep: "Fall back to typing your message.",
    });
  }

  const data = (await res.json()) as { transcript?: string; language_code?: string };
  return {
    transcript: (data.transcript ?? "").trim(),
    languageCode: data.language_code,
  };
}

export async function synthesizeWithSarvam(
  text: string,
  targetLanguageCode = "en-IN",
): Promise<string> {
  const apiKey = process.env.SARVAM_API_KEY?.trim() ?? "";
  const speaker = process.env.SARVAM_TTS_SPEAKER?.trim() ?? "";
  if (!apiKey || !speaker) {
    throw new ServiceError({
      code: "VALIDATION_ERROR",
      message: "Voice TTS requires SARVAM_API_KEY and SARVAM_TTS_SPEAKER.",
      status: 503,
      nextStep: "Read the text reply or configure SARVAM_TTS_SPEAKER in env.",
    });
  }

  const res = await fetch(SARVAM_TTS_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "api-subscription-key": apiKey,
    },
    body: JSON.stringify({
      text: text.slice(0, 500),
      target_language_code: targetLanguageCode || "en-IN",
      model: process.env.SARVAM_TTS_MODEL || "bulbul:v4-flash",
      speaker,
    }),
  });

  if (!res.ok) {
    throw new ServiceError({
      code: "VALIDATION_ERROR",
      message: `Text-to-speech failed (HTTP ${res.status}).`,
      status: 502,
      nextStep: "Display the text reply silently.",
    });
  }

  const data = (await res.json()) as { audios?: string[] };
  const first = data.audios?.[0];
  if (!first) {
    throw new ServiceError({
      code: "VALIDATION_ERROR",
      message: "Empty audio response from TTS.",
      status: 502,
      nextStep: "Display the text reply silently.",
    });
  }
  return first;
}
