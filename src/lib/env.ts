import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1).default(""),
  APP_URL: z.string().url().default("http://localhost:3000"),
  ALLOWED_ORIGINS: z.string().default("http://localhost:3000"),
  TRAVEL_SPEED_KMPH: z.coerce.number().positive().default(20),
  ENFORCE_OPEN_HOURS: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  ORDER_SIM_SPEED: z.coerce.number().positive().default(10),
  EVAL_TOKEN_TTL_DAYS: z.coerce.number().int().min(60).default(90),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(14),
  RATE_LIMIT_CHAT_PER_DAY: z.coerce.number().int().positive().default(200),
  RATE_LIMIT_VOICE_PER_DAY: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_EVAL_PER_MIN: z.coerce.number().int().positive().default(60),
  LLM_PROVIDER: z.enum(["sarvam", "gemini"]).default("sarvam"),
  SARVAM_API_KEY: z.string().default(""),
  SARVAM_BASE_URL: z.string().default("https://api.sarvam.ai/v2"),
  SARVAM_MODEL: z.string().default("sarvam-105b"),
  SARVAM_INPUT_INR_PER_1M: z.coerce.number().min(0).default(0),
  SARVAM_OUTPUT_INR_PER_1M: z.coerce.number().min(0).default(0),
  GEMINI_API_KEY: z.string().default(""),
  GEMINI_MODEL: z.string().default("gemini-2.5-flash-lite"),
  GEMINI_INPUT_INR_PER_1M: z.coerce.number().min(0).default(0),
  GEMINI_OUTPUT_INR_PER_1M: z.coerce.number().min(0).default(0),
});

export type AppEnv = z.infer<typeof envSchema>;

let cached: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cached) {
    cached = envSchema.parse(process.env);
  }
  return cached;
}

export function getAllowedOrigins(): string[] {
  return getEnv()
    .ALLOWED_ORIGINS.split(",")
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
}
