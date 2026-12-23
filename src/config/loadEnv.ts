import fs from "node:fs";
import path from "node:path";

/**
 * Loads `.env.local` then `.env` from `cwd` without overriding variables that
 * are already set in `targetEnv` (matching Next.js precedence).
 */
export function loadEnvFiles(
  cwd: string = process.cwd(),
  targetEnv: Record<string, string | undefined> = process.env,
): string[] {
  const loaded: string[] = [];

  for (const filename of [".env.local", ".env"]) {
    const filePath = path.join(cwd, filename);
    if (!fs.existsSync(filePath)) {
      continue;
    }

    const content = fs.readFileSync(filePath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) {
        continue;
      }

      const normalized = line.startsWith("export ")
        ? line.slice("export ".length).trim()
        : line;
      const equalsIndex = normalized.indexOf("=");
      if (equalsIndex <= 0) {
        continue;
      }

      const key = normalized.slice(0, equalsIndex).trim();
      if (!key || targetEnv[key] !== undefined) {
        continue;
      }

      let value = normalized.slice(equalsIndex + 1).trim();
      if (
        value.length >= 2 &&
        ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'")))
      ) {
        value = value.slice(1, -1);
      }

      targetEnv[key] = value;
    }

    loaded.push(filename);
  }

  return loaded;
}
