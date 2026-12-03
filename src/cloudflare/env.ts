import { AsyncLocalStorage } from "node:async_hooks";
import { getCloudflareContext } from "@opennextjs/cloudflare";

export interface CloudflareD1Database {
  prepare(query: string): unknown;
  batch<T = unknown>(statements: unknown[]): Promise<T[]>;
  exec(query: string): Promise<unknown>;
  dump(): Promise<ArrayBuffer>;
}

export interface CloudflareR2ObjectBody {
  arrayBuffer(): Promise<ArrayBuffer>;
  httpMetadata?: Record<string, string | undefined>;
}

export interface CloudflareR2Bucket {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | ReadableStream | string | Blob,
    options?: Record<string, unknown>
  ): Promise<unknown>;
  get(key: string): Promise<CloudflareR2ObjectBody | null>;
  delete(keys: string | string[]): Promise<void>;
}

export interface CloudflareEmailBinding {
  send(message: unknown): Promise<void>;
}

export interface CloudflareExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface CloudflareEnv {
  DB: CloudflareD1Database;
  FILES: CloudflareR2Bucket;
  EMAIL?: CloudflareEmailBinding;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  AUTH_SECRET?: string;
  ENCRYPTION_MASTER_KEY?: string;
  HELPDESK_SETUP_PASSWORD?: string;
  NEXT_PUBLIC_APP_URL?: string;
  NEXT_PUBLIC_HELP_CENTER_URL?: string;
  NEXT_PUBLIC_APP_NAME?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_MAILBOX_CLIENT_ID?: string;
  GOOGLE_MAILBOX_CLIENT_SECRET?: string;
  GOOGLE_MAILBOX_REDIRECT_URI?: string;
  MICROSOFT_MAILBOX_CLIENT_ID?: string;
  MICROSOFT_MAILBOX_CLIENT_SECRET?: string;
  MICROSOFT_MAILBOX_TENANT_ID?: string;
  MICROSOFT_MAILBOX_REDIRECT_URI?: string;
  ZOHO_MAILBOX_CLIENT_ID?: string;
  ZOHO_MAILBOX_CLIENT_SECRET?: string;
  ZOHO_MAILBOX_REDIRECT_URI?: string;
  ZOHO_ACCOUNTS_BASE_URL?: string;
  [key: string]: unknown;
}

interface StoredCfContext {
  env: CloudflareEnv;
  ctx?: CloudflareExecutionContext;
}

const cfContextStore = new AsyncLocalStorage<StoredCfContext>();

export function runWithCloudflareContext<T>(
  env: CloudflareEnv,
  ctx: CloudflareExecutionContext | undefined,
  fn: () => Promise<T>
): Promise<T> {
  return cfContextStore.run({ env, ctx }, fn);
}

export function getCfEnv(): CloudflareEnv {
  const stored = cfContextStore.getStore();
  if (stored?.env) {
    return stored.env;
  }
  try {
    const cf = getCloudflareContext();
    if (cf?.env) {
      return cf.env as unknown as CloudflareEnv;
    }
  } catch {
    // Fallback outside Workers request context (e.g., build-time static analysis)
  }
  return {} as CloudflareEnv;
}

export function getCfExecutionContext(): CloudflareExecutionContext | undefined {
  const stored = cfContextStore.getStore();
  if (stored?.ctx) {
    return stored.ctx;
  }
  try {
    const cf = getCloudflareContext();
    return cf?.ctx as unknown as CloudflareExecutionContext | undefined;
  } catch {
    return undefined;
  }
}

export function getEnvVar(key: string, fallback = ""): string {
  const cfEnv = getCfEnv();
  const fromCf = cfEnv[key];
  if (typeof fromCf === "string" && fromCf.trim().length > 0) {
    return fromCf.trim();
  }
  const fromProcess = process.env[key];
  if (typeof fromProcess === "string" && fromProcess.trim().length > 0) {
    return fromProcess.trim();
  }
  return fallback;
}
