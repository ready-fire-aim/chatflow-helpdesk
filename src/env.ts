import { z } from "zod";
import { getEnvVar } from "@/cloudflare/env";

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "staging", "production", "test"])
    .default("production"),
  NEXT_PUBLIC_APP_URL: z.string().default("http://localhost:3000"),
  NEXT_PUBLIC_HELP_CENTER_URL: z
    .string()
    .default("http://localhost:3000/help"),
  NEXT_PUBLIC_APP_NAME: z.string().default("HelpDesk"),
  AUTH_SECRET: z.string().min(16),
  ENCRYPTION_MASTER_KEY: z.string().length(64),
  HELPDESK_SETUP_PASSWORD: z.string().optional().default(""),
  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  GOOGLE_MAILBOX_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_MAILBOX_CLIENT_SECRET: z.string().optional().default(""),
  GOOGLE_MAILBOX_REDIRECT_URI: z.string().optional().default(""),
  GOOGLE_CLOUD_PROJECT_ID: z.string().optional().default(""),
  GOOGLE_PUBSUB_TOPIC: z.string().optional().default(""),
  GOOGLE_PUBSUB_TOPIC_NAME: z.string().optional().default(""),
  PUBSUB_VERIFICATION_TOKEN: z.string().optional().default(""),
  GOOGLE_PUBSUB_VERIFICATION_TOKEN: z.string().optional().default(""),
  MICROSOFT_MAILBOX_CLIENT_ID: z.string().optional().default(""),
  MICROSOFT_MAILBOX_CLIENT_SECRET: z.string().optional().default(""),
  MICROSOFT_MAILBOX_TENANT_ID: z.string().optional().default("common"),
  MICROSOFT_MAILBOX_REDIRECT_URI: z.string().optional().default(""),
  MICROSOFT_WEBHOOK_CLIENT_STATE: z.string().optional().default(""),
  ZOHO_MAILBOX_CLIENT_ID: z.string().optional().default(""),
  ZOHO_MAILBOX_CLIENT_SECRET: z.string().optional().default(""),
  ZOHO_MAILBOX_REDIRECT_URI: z.string().optional().default(""),
  ZOHO_ACCOUNTS_BASE_URL: z
    .string()
    .optional()
    .default("https://accounts.zoho.com"),
  RESEND_API_KEY: z.string().optional().default(""),
  RESEND_FROM: z.string().optional().default("HelpDesk <onboarding@resend.dev>"),
});

export type Env = z.infer<typeof envSchema>;

export function getRuntimeEnv(): Env {
  const parsed = envSchema.safeParse({
    NODE_ENV: getEnvVar("NODE_ENV", "production"),
    NEXT_PUBLIC_APP_URL: getEnvVar("NEXT_PUBLIC_APP_URL", "http://localhost:3000"),
    NEXT_PUBLIC_HELP_CENTER_URL: getEnvVar(
      "NEXT_PUBLIC_HELP_CENTER_URL",
      "http://localhost:3000/help"
    ),
    NEXT_PUBLIC_APP_NAME: getEnvVar("NEXT_PUBLIC_APP_NAME", "HelpDesk"),
    AUTH_SECRET: getEnvVar(
      "AUTH_SECRET",
      "dev-auth-secret-change-in-production-32-bytes-minimum-key"
    ),
    ENCRYPTION_MASTER_KEY: getEnvVar(
      "ENCRYPTION_MASTER_KEY",
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    ),
    HELPDESK_SETUP_PASSWORD: getEnvVar("HELPDESK_SETUP_PASSWORD"),
    GOOGLE_CLIENT_ID: getEnvVar("GOOGLE_CLIENT_ID"),
    GOOGLE_CLIENT_SECRET: getEnvVar("GOOGLE_CLIENT_SECRET"),
    GOOGLE_MAILBOX_CLIENT_ID: getEnvVar("GOOGLE_MAILBOX_CLIENT_ID"),
    GOOGLE_MAILBOX_CLIENT_SECRET: getEnvVar("GOOGLE_MAILBOX_CLIENT_SECRET"),
    GOOGLE_MAILBOX_REDIRECT_URI: getEnvVar("GOOGLE_MAILBOX_REDIRECT_URI"),
    GOOGLE_CLOUD_PROJECT_ID: getEnvVar("GOOGLE_CLOUD_PROJECT_ID"),
    GOOGLE_PUBSUB_TOPIC: getEnvVar("GOOGLE_PUBSUB_TOPIC"),
    GOOGLE_PUBSUB_TOPIC_NAME: getEnvVar("GOOGLE_PUBSUB_TOPIC_NAME"),
    PUBSUB_VERIFICATION_TOKEN: getEnvVar("PUBSUB_VERIFICATION_TOKEN"),
    GOOGLE_PUBSUB_VERIFICATION_TOKEN: getEnvVar("GOOGLE_PUBSUB_VERIFICATION_TOKEN"),
    MICROSOFT_MAILBOX_CLIENT_ID: getEnvVar("MICROSOFT_MAILBOX_CLIENT_ID"),
    MICROSOFT_MAILBOX_CLIENT_SECRET: getEnvVar("MICROSOFT_MAILBOX_CLIENT_SECRET"),
    MICROSOFT_MAILBOX_TENANT_ID: getEnvVar("MICROSOFT_MAILBOX_TENANT_ID", "common"),
    MICROSOFT_MAILBOX_REDIRECT_URI: getEnvVar("MICROSOFT_MAILBOX_REDIRECT_URI"),
    MICROSOFT_WEBHOOK_CLIENT_STATE: getEnvVar("MICROSOFT_WEBHOOK_CLIENT_STATE"),
    ZOHO_MAILBOX_CLIENT_ID: getEnvVar("ZOHO_MAILBOX_CLIENT_ID"),
    ZOHO_MAILBOX_CLIENT_SECRET: getEnvVar("ZOHO_MAILBOX_CLIENT_SECRET"),
    ZOHO_MAILBOX_REDIRECT_URI: getEnvVar("ZOHO_MAILBOX_REDIRECT_URI"),
    ZOHO_ACCOUNTS_BASE_URL: getEnvVar(
      "ZOHO_ACCOUNTS_BASE_URL",
      "https://accounts.zoho.com"
    ),
    RESEND_API_KEY: getEnvVar("RESEND_API_KEY"),
    RESEND_FROM: getEnvVar("RESEND_FROM", "HelpDesk <onboarding@resend.dev>"),
  });

  if (!parsed.success) {
    console.error("Invalid environment variables:", parsed.error.flatten().fieldErrors);
    throw new Error("Invalid environment configuration");
  }
  return parsed.data;
}

export const env = getRuntimeEnv();
