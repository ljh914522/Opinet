/**
 * File: src/lib/env.mjs
 * Purpose: Project core logic with inline documentation.
 */

import fs from "node:fs/promises";
import path from "node:path";

/**
 * loadDotEnv: exported async routine.
 */
export async function loadDotEnv(envPath = ".env") {
  const absPath = path.resolve(envPath);
  let raw = "";
  try {
    raw = await fs.readFile(absPath, "utf8");
  } catch {
    return;
  }

  for (const line of raw.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const idx = trimmed.indexOf("=");
    if (idx <= 0) continue;

    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[key] = value;
  }
}



