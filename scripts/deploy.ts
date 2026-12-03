/**
 * Cloudflare 1-Click & Zero-CLI Deployment Orchestrator.
 *
 * Executed automatically by Cloudflare Workers Builds (`npm run deploy`):
 *  1. Applies Cloudflare D1 SQLite migrations to the provisioned `DB` binding.
 *  2. Compiles the Next.js app for Cloudflare Workers via `@opennextjs/cloudflare`.
 *  3. Deploys the Worker + Cron Triggers + static assets via `wrangler deploy`.
 *  4. Auto-generates & uploads persistent secrets (`AUTH_SECRET`, `ENCRYPTION_MASTER_KEY`)
 *     ONLY if they do not already exist on the Worker (preserving sessions & OAuth tokens
 *     across every future re-deploy).
 */

import crypto from "crypto";
import { spawnSync } from "child_process";

const REQUIRED_AUTO_SECRETS = ["AUTH_SECRET", "ENCRYPTION_MASTER_KEY"] as const;

const CHILD_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  CI: process.env.CI || "1",
};

function runStep(command: string, args: string[], label: string): void {
  console.log(`\n==> ${label}`);
  const result = spawnSync(command, args, {
    stdio: "inherit",
    shell: process.platform === "win32",
    env: CHILD_ENV,
  });
  if (result.status !== 0) {
    throw new Error(`Step failed (${label}) with exit code ${result.status}`);
  }
}

function getExistingSecretNames(): Set<string> {
  const result = spawnSync("npx", ["wrangler", "secret", "list", "--format", "json"], {
    encoding: "utf8",
    shell: process.platform === "win32",
    env: CHILD_ENV,
  });
  if (result.status !== 0 || !result.stdout) {
    return new Set();
  }
  try {
    const parsed = JSON.parse(result.stdout) as Array<{ name?: string }>;
    return new Set(
      parsed
        .map((entry) => entry?.name)
        .filter((name): name is string => Boolean(name))
    );
  } catch {
    return new Set();
  }
}

function putSecret(name: string, value: string): void {
  const result = spawnSync("npx", ["wrangler", "secret", "put", name], {
    input: `${value}\n`,
    stdio: ["pipe", "inherit", "inherit"],
    shell: process.platform === "win32",
    env: CHILD_ENV,
  });
  if (result.status !== 0) {
    throw new Error(`Failed to upload Cloudflare Worker secret '${name}'`);
  }
}

function ensurePersistentSecrets(): void {
  console.log("\n==> Ensuring persistent Cloudflare Worker secrets");
  const existing = getExistingSecretNames();

  for (const secretName of REQUIRED_AUTO_SECRETS) {
    if (existing.has(secretName)) {
      console.log(`  - ${secretName}: already configured (preserving existing value)`);
      continue;
    }

    const value =
      process.env[secretName]?.trim() || crypto.randomBytes(32).toString("hex");
    console.log(`  - ${secretName}: generating and uploading persistent secret...`);
    putSecret(secretName, value);
  }
}

function main(): void {
  const skipMigrations = process.env.SKIP_D1_MIGRATIONS === "1";

  if (!skipMigrations) {
    runStep(
      "npx",
      ["wrangler", "d1", "migrations", "apply", "DB", "--remote"],
      "Applying Cloudflare D1 migrations"
    );
  }

  runStep(
    "npx",
    ["opennextjs-cloudflare", "build"],
    "Building Next.js application for Cloudflare Workers"
  );

  runStep(
    "npx",
    ["wrangler", "deploy"],
    "Deploying Worker, Cron Triggers, and Assets to Cloudflare"
  );

  ensurePersistentSecrets();

  console.log(
    "\nCloudflare deployment complete! Open your Worker URL to finish setup at /first-run.\n"
  );
}

main();
