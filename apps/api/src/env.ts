import { z } from "zod";

const envSchema = z
  .object({
    MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\/.+/),
    LINE_LOGIN_CHANNEL_ID: z.string().regex(/^\d+$/),
    JWT_SECRET: z.string().min(32),
    LINE_MESSAGING_TOKEN: z.string().min(1).optional(),
    LINE_MESSAGING_SECRET: z.string().min(1).optional(),
    LINE_EMPLOYEE_RICH_MENU_ID: z
      .string()
      .regex(/^richmenu-[a-f0-9]{32}$/)
      .optional(),
    LINE_ADMIN_RICH_MENU_ID: z
      .string()
      .regex(/^richmenu-[a-f0-9]{32}$/)
      .optional(),
    LINE_LIFF_URL: z
      .string()
      .regex(/^https:\/\/liff\.line\.me\/[a-zA-Z0-9-]+\/?$/)
      .optional(),
    CRON_SECRET: z.string().min(16).optional(),
    FIREBASE_STORAGE_BUCKET: z.string().min(1).optional(),
    FIREBASE_SERVICE_ACCOUNT: z.string().min(1).optional(),
    FIREBASE_SERVICE_ACCOUNT_FILE: z.string().min(1).optional(),
    FIREBASE_STORAGE_EMULATOR_HOST: z.string().min(1).optional(),
    BACKDATE_DAYS: z.coerce.number().int().min(0).max(90).default(3),
    APP_ORIGIN: z
      .url()
      .transform((value) => new URL(value).origin)
      .optional(),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    VERCEL_ENV: z.enum(["development", "preview", "production"]).optional(),
    DEV_LOGIN_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
  })
  .superRefine((env, context) => {
    if (env.NODE_ENV === "production" && !env.APP_ORIGIN) {
      context.addIssue({
        code: "custom",
        path: ["APP_ORIGIN"],
        message: "Required in production",
      });
    }
  });

export function readEnv(input: NodeJS.ProcessEnv = process.env) {
  const result = envSchema.safeParse(input);
  if (!result.success) {
    const names = result.error.issues.map((issue) => issue.path.join("."));
    throw new Error(`Invalid API environment: ${names.join(", ")}`);
  }
  return result.data;
}

export type Env = ReturnType<typeof readEnv>;

export function devLoginIsEnabled(env = readEnv()) {
  return (
    env.DEV_LOGIN_ENABLED &&
    (env.VERCEL_ENV === "preview" ||
      (env.VERCEL_ENV !== "production" && env.NODE_ENV !== "production"))
  );
}
