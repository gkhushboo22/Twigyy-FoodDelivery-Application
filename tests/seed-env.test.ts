import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadEnvFiles } from "@/config/loadEnv";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "twiggy-env-test-"));
  tempDirs.push(dir);
  return dir;
}

describe("loadEnvFiles", () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loads .env.local before .env and never overrides already-set env vars", () => {
    const dir = makeTempDir();
    fs.writeFileSync(
      path.join(dir, ".env"),
      [
        "# comment line",
        "FROM_ENV=base-value",
        "SHARED_KEY=from-env",
        "EXISTING_KEY=from-env",
        'QUOTED_KEY="hello world"',
      ].join("\n"),
      "utf8",
    );
    fs.writeFileSync(
      path.join(dir, ".env.local"),
      ["SHARED_KEY=from-env-local", "LOCAL_ONLY='local-val'"].join("\n"),
      "utf8",
    );

    const targetEnv: Record<string, string | undefined> = {
      EXISTING_KEY: "already-set",
    };

    const loaded = loadEnvFiles(dir, targetEnv);
    expect(loaded).toEqual([".env.local", ".env"]);
    expect(targetEnv.EXISTING_KEY).toBe("already-set");
    expect(targetEnv.SHARED_KEY).toBe("from-env-local");
    expect(targetEnv.FROM_ENV).toBe("base-value");
    expect(targetEnv.LOCAL_ONLY).toBe("local-val");
    expect(targetEnv.QUOTED_KEY).toBe("hello world");
  });

  it("succeeds silently when neither .env.local nor .env exists", () => {
    const dir = makeTempDir();
    const targetEnv: Record<string, string | undefined> = {};
    expect(loadEnvFiles(dir, targetEnv)).toEqual([]);
  });
});
