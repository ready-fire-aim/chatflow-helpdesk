import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { getCfEnv } from "@/cloudflare/env";
import * as schema from "./schema";

export type DbClient = DrizzleD1Database<typeof schema>;

/**
 * Returns a Drizzle D1 client bound to the active Cloudflare Worker request or Cron `env.DB`.
 */
export function getDb(): DbClient {
  const cfEnv = getCfEnv();
  if (!cfEnv?.DB) {
    throw new Error(
      "Cloudflare D1 binding 'DB' is not available in the current execution context."
    );
  }
  const client = drizzle(cfEnv.DB as unknown as Parameters<typeof drizzle>[0], {
    schema,
  });
  return new Proxy(client, {
    get(target, prop, receiver) {
      // Cloudflare D1 does not support interactive BEGIN/COMMIT transactions across async queries.
      if (prop === "transaction") {
        return async <T>(fn: (tx: DbClient) => Promise<T>): Promise<T> => {
          return fn(target);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/**
 * Lazy request-scoped proxy so existing `import { db } from "@/db"` callers
 * automatically bind to Cloudflare D1 per request / cron invocation.
 */
export const db: DbClient = new Proxy({} as DbClient, {
  get(_target, prop, receiver) {
    const instance = getDb();
    const value = Reflect.get(instance, prop, receiver);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export * from "./sqlite-helpers";
export * from "./tenant-db";
export * from "./tenant-manager";
export * from "./transaction";
