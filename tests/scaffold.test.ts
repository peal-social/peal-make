import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { renderPealIconPng } from "../scripts/generate-icon.ts";
import { buildSyncPlan } from "../scripts/sync-make.ts";
import { MAX_IML_FUNCTION_CHARS, runSingleImlFunctionTest } from "../scripts/test-iml.ts";
import { stripJsonComments, validateApp } from "../scripts/validate.ts";

const REPO_ROOT = path.resolve(import.meta.dir, "..");

describe("peal-make scaffold & verification tooling", () => {
  it("validates the repository cleanly against Make editor schemas & OpenAPI contract", () => {
    const report = validateApp(REPO_ROOT);
    expect(report.errors).toStrictEqual([]);
    expect(report.filesValidated).toBeGreaterThanOrEqual(1);
  });

  it("strips JSONC line and block comments without corrupting URLs inside strings", () => {
    const input = `{
      // line comment
      "url": "https://api.peal.social/v1/usage", /* inline */
      "note": "keep // inside string"
    }`;
    const parsed = JSON.parse(stripJsonComments(input)) as Record<string, string>;
    expect(parsed.url).toBe("https://api.peal.social/v1/usage");
    expect(parsed.note).toBe("keep // inside string");
  });

  it("executes valid Make IML function tests and rejects forbidden Node built-ins or vacuous tests", () => {
    const ok = runSingleImlFunctionTest(
      "sampleHelper",
      "function sampleHelper(x) { return x === 0 ? 0 : x === false ? false : String(x); }",
      `
      it("preserves 0", () => { assert.strictEqual(sampleHelper(0), 0); });
      it("preserves false", () => { assert.strictEqual(sampleHelper(false), false); });
      `,
    );
    expect(ok.errors).toStrictEqual([]);
    expect(ok.failed).toStrictEqual([]);
    expect(ok.passed).toBe(2);

    const forbidden = runSingleImlFunctionTest(
      "badHelper",
      'function badHelper() { const c = require("crypto"); return c; }',
      'it("runs", () => { assert.ok(true); });',
    );
    expect(forbidden.errors.length).toBeGreaterThan(0);

    const tooLong = runSingleImlFunctionTest(
      "hugeHelper",
      `function hugeHelper() { return "${"a".repeat(MAX_IML_FUNCTION_CHARS + 10)}"; }`,
      'it("runs", () => { assert.ok(true); });',
    );
    expect(tooLong.errors.some((e) => e.includes("UTF-16"))).toBe(true);

    const vacuous = runSingleImlFunctionTest("emptyTests", "function emptyTests() { return 1; }", "");
    expect(vacuous.errors.some((e) => e.includes("0 tests"))).toBe(true);
  });

  it("generates a Make-compliant 512x512 transparent RGBA PNG icon under 500 kB", () => {
    const iconPath = path.join(REPO_ROOT, "assets", "icon.png");
    expect(existsSync(iconPath)).toBe(true);

    const diskPng = readFileSync(iconPath);
    const renderedPng = renderPealIconPng();
    expect(diskPng.equals(renderedPng)).toBe(true);

    // PNG signature
    expect(diskPng.subarray(0, 8)).toStrictEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    // IHDR width & height = 512x512, colorType = 6 (RGBA)
    expect(diskPng.readUInt32BE(16)).toBe(512);
    expect(diskPng.readUInt32BE(20)).toBe(512);
    expect(diskPng[25]).toBe(6);
    // File size <= 500 kB
    expect(diskPng.length).toBeLessThanOrEqual(500 * 1024);
  });

  it("builds a deterministic offline sync plan", () => {
    const plan = buildSyncPlan(REPO_ROOT);
    expect(plan.app.name).toBe("peal");
    expect(plan.app.version).toBe(1);
    expect(plan.app.theme).toBe("#415eee");
    expect(plan.hasIcon).toBe(true);
  });
});
