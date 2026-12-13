import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().positive().default(4000),
  API_VERSION: z.string().default("v1"),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://fincore_app:change_me_postgres_password@localhost:5432/fincore_db"),
  REDIS_URL: z
    .string()
    .min(1)
    .default("redis://:change_me_redis_password@localhost:6379/0"),
  JWT_ACCESS_SECRET: z.string().min(16).default("replace_with_64_char_random_hex_access_secret"),
  JWT_REFRESH_SECRET: z.string().min(16).default("replace_with_64_char_random_hex_refresh_secret"),
  JWT_ACCESS_TTL: z.string().default("15m"),
  JWT_REFRESH_TTL: z.string().default("7d"),
  REAUTH_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  WEBHOOK_SIGNING_SECRET: z.string().min(8).default("replace_with_webhook_hmac_secret"),
  PAYMENT_SANDBOX_MODE: z.enum(["simulated", "sandbox"]).default("simulated"),
  RISK_AI_SERVICE_URL: z.string().url().default("http://localhost:8000"),
  INTERNAL_SERVICE_TOKEN: z.string().min(8).default("replace_with_internal_service_bearer_token"),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(120),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  FINCORE_STORAGE_MODE: z.enum(["postgres", "memory"]).default("postgres"),
});

export type ApiEnv = z.infer<typeof EnvSchema>;

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): ApiEnv {
  return EnvSchema.parse(raw);
}
