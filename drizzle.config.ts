import { defineConfig } from "drizzle-kit";

export default defineConfig({
  out: "./src/db/d1-migrations",
  schema: "./src/db/schema/index.ts",
  dialect: "sqlite",
  verbose: true,
  strict: true,
});
