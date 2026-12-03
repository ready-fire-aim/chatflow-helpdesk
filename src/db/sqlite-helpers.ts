import { sql, type AnyColumn, type SQL } from "drizzle-orm";

/**
 * Case-insensitive LIKE helper for Cloudflare D1 / SQLite (replaces PostgreSQL `ilike`).
 */
export function ciLike(column: AnyColumn, pattern: string): SQL {
  return sql`LOWER(${column}) LIKE LOWER(${pattern})`;
}
