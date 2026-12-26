import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import { getEnv } from "@/lib/env";

export interface SelectedModel {
  model: LanguageModel;
  name: string;
  provider: "sarvam" | "gemini";
}

export function selectLanguageModel(): SelectedModel | null {
  const env = getEnv();

  if (env.LLM_PROVIDER === "sarvam" && env.SARVAM_API_KEY.trim().length > 0) {
    const sarvam = createOpenAI({
      baseURL: env.SARVAM_BASE_URL,
      apiKey: env.SARVAM_API_KEY,
    });
    return {
      model: sarvam.chat(env.SARVAM_MODEL),
      name: env.SARVAM_MODEL,
      provider: "sarvam",
    };
  }

  if (env.GEMINI_API_KEY.trim().length > 0) {
    const google = createGoogleGenerativeAI({ apiKey: env.GEMINI_API_KEY });
    return {
      model: google(env.GEMINI_MODEL),
      name: env.GEMINI_MODEL,
      provider: "gemini",
    };
  }

  if (env.SARVAM_API_KEY.trim().length > 0) {
    const sarvam = createOpenAI({
      baseURL: env.SARVAM_BASE_URL,
      apiKey: env.SARVAM_API_KEY,
    });
    return {
      model: sarvam.chat(env.SARVAM_MODEL),
      name: env.SARVAM_MODEL,
      provider: "sarvam",
    };
  }

  return null;
}
