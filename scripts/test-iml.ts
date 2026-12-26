#!/usr/bin/env bun
/**
 * Offline Make.com Custom IML Function test runner.
 *
 * Executes every `app/functions/<name>/code.js` + `test.js` inside an isolated
 * `node:vm` sandbox matching Make's documented runtime:
 * - ES6 built-ins + Buffer (NO `require`, `process`, `fetch`, `crypto`, `fs`)
 * - 5,000 UTF-16 code unit hard limit per function (`IM005` in Make API)
 * - 10,000 ms execution timeout
 * - `it(name, fn)` (strictly 2 arguments) + `assert.*` helpers
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

export const MAX_IML_FUNCTION_CHARS = 5000;
const FUNCTION_TIMEOUT_MS = 10_000;

const FORBIDDEN_PATTERNS: readonly { readonly name: string; readonly regex: RegExp }[] = [
  { name: "require()", regex: /\brequire\s*\(/u },
  { name: "import statement", regex: /^\s*import\s+/mu },
  { name: "export statement", regex: /^\s*export\s+/mu },
  { name: "process global", regex: /\bprocess\./u },
  { name: "fetch()", regex: /\bfetch\s*\(/u },
  { name: "globalThis.crypto", regex: /\bglobalThis\.crypto\b/u },
  { name: "console.log()", regex: /\bconsole\.(?:log|warn|error|info)\s*\(/u },
];

export interface ImlFunctionTestResult {
  readonly name: string;
  readonly codeUnits: number;
  readonly passed: number;
  readonly failed: readonly { readonly test: string; readonly error: string }[];
  readonly errors: readonly string[];
}

export function runSingleImlFunctionTest(
  name: string,
  codeSource: string,
  testSource: string,
): ImlFunctionTestResult {
  const errors: string[] = [];
  const failed: { test: string; error: string }[] = [];
  let passed = 0;

  // UTF-16 code units check (matches Make API `IM005` 5,000-char limit)
  if (codeSource.length > MAX_IML_FUNCTION_CHARS) {
    errors.push(
      `Function "${name}" is ${codeSource.length} UTF-16 code units (max ${MAX_IML_FUNCTION_CHARS}).`,
    );
  }

  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.regex.test(codeSource)) {
      errors.push(`Function "${name}" uses forbidden construct in Make IML runtime: ${rule.name}`);
    }
  }

  const fnNameRegex = new RegExp(`function\\s+${name}\\s*\\(`, "u");
  if (!fnNameRegex.test(codeSource)) {
    errors.push(`Function "${name}" code.js must declare \`function ${name}(...)\`.`);
  }

  if (errors.length > 0) {
    return { name, codeUnits: codeSource.length, passed: 0, failed, errors };
  }

  // Minimal verified subset of Make's `iml` built-ins for offline tests
  const iml = {
    lower: (v: unknown) => (v == null ? "" : String(v).toLowerCase()),
    upper: (v: unknown) => (v == null ? "" : String(v).toUpperCase()),
    trim: (v: unknown) => (v == null ? "" : String(v).trim()),
    replace: (v: unknown, search: string, replacement: string) =>
      String(v ?? "").split(search).join(replacement),
    parseDate: (v: unknown, format?: string) => {
      if (format === "X") {
        const secs = Number(v);
        return Number.isFinite(secs) ? new Date(secs * 1000) : null;
      }
      const d = new Date(String(v));
      return Number.isNaN(d.getTime()) ? null : d;
    },
  };

  const tests: { readonly label: string; readonly fn: () => void }[] = [];
  const sandbox: Record<string, unknown> = {
    Buffer,
    iml,
    assert,
    debug: () => {
      // Make DevTool no-op debug hook
    },
    it(label: unknown, fn: unknown) {
      if (arguments.length !== 2 || typeof label !== "string" || typeof fn !== "function") {
        throw new Error("Make IML tests require `it(name, fn)` with exactly 2 arguments.");
      }
      tests.push({ label, fn: fn as () => void });
    },
  };

  const context = vm.createContext(sandbox);

  try {
    vm.runInContext(codeSource, context, {
      filename: `${name}/code.js`,
      timeout: FUNCTION_TIMEOUT_MS,
    });
  } catch (err) {
    errors.push(`Syntax/load error in ${name}/code.js: ${String(err)}`);
    return { name, codeUnits: codeSource.length, passed: 0, failed, errors };
  }

  try {
    vm.runInContext(testSource, context, {
      filename: `${name}/test.js`,
      timeout: FUNCTION_TIMEOUT_MS,
    });
  } catch (err) {
    errors.push(`Error registering tests in ${name}/test.js: ${String(err)}`);
    return { name, codeUnits: codeSource.length, passed: 0, failed, errors };
  }

  if (tests.length === 0) {
    errors.push(`Function "${name}" registered 0 tests in test.js (vacuous pass is forbidden).`);
    return { name, codeUnits: codeSource.length, passed: 0, failed, errors };
  }

  for (const t of tests) {
    try {
      t.fn();
      passed += 1;
    } catch (err) {
      failed.push({
        test: t.label,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { name, codeUnits: codeSource.length, passed, failed, errors };
}

export function runAllImlFunctionTests(appDir: string): {
  readonly results: readonly ImlFunctionTestResult[];
  readonly totalPassed: number;
  readonly totalFailed: number;
  readonly totalErrors: number;
} {
  const functionsDir = path.join(appDir, "functions");
  if (!existsSync(functionsDir)) {
    return { results: [], totalPassed: 0, totalFailed: 0, totalErrors: 0 };
  }

  const dirs = readdirSync(functionsDir)
    .filter((entry) => statSync(path.join(functionsDir, entry)).isDirectory())
    .sort();

  const results: ImlFunctionTestResult[] = [];
  for (const fnName of dirs) {
    const codePath = path.join(functionsDir, fnName, "code.js");
    const testPath = path.join(functionsDir, fnName, "test.js");
    if (!existsSync(codePath)) {
      results.push({
        name: fnName,
        codeUnits: 0,
        passed: 0,
        failed: [],
        errors: [`Missing ${fnName}/code.js`],
      });
      continue;
    }
    if (!existsSync(testPath)) {
      results.push({
        name: fnName,
        codeUnits: readFileSync(codePath, "utf8").length,
        passed: 0,
        failed: [],
        errors: [`Missing ${fnName}/test.js`],
      });
      continue;
    }
    results.push(
      runSingleImlFunctionTest(
        fnName,
        readFileSync(codePath, "utf8"),
        readFileSync(testPath, "utf8"),
      ),
    );
  }

  return {
    results,
    totalPassed: results.reduce((acc, r) => acc + r.passed, 0),
    totalFailed: results.reduce((acc, r) => acc + r.failed.length, 0),
    totalErrors: results.reduce((acc, r) => acc + r.errors.length, 0),
  };
}

if (import.meta.main) {
  const repoRoot = path.resolve(import.meta.dir, "..");
  const appDir = path.join(repoRoot, "app");
  const summary = runAllImlFunctionTests(appDir);

  if (summary.results.length === 0) {
    console.log("IML tests: 0 functions found in app/functions/ (skipping).");
    process.exit(0);
  }

  for (const r of summary.results) {
    const status = r.failed.length === 0 && r.errors.length === 0 ? "PASS" : "FAIL";
    console.log(`[${status}] ${r.name} (${r.codeUnits}/${MAX_IML_FUNCTION_CHARS} chars) — ${r.passed} passed, ${r.failed.length} failed`);
    for (const e of r.errors) console.error(`  ERROR: ${e}`);
    for (const f of r.failed) console.error(`  FAIL (${f.test}): ${f.error}`);
  }

  console.log(
    `\nIML Summary: ${summary.results.length} functions, ${summary.totalPassed} tests passed, ${summary.totalFailed} failed, ${summary.totalErrors} errors.`,
  );
  process.exit(summary.totalFailed > 0 || summary.totalErrors > 0 ? 1 : 0);
}
