import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, ".tmp-tests", "exchange");
const aliasDir = path.join(outDir, "@");
const dbDir = mkdtempSync(path.join(tmpdir(), "nelsdaq-test-"));
const dbPath = path.join(dbDir, "test.db");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    shell: false,
    ...options,
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function rewriteAliases(dir) {
  for (const entry of readdirSync(dir)) {
    const file = path.join(dir, entry);
    if (statSync(file).isDirectory()) {
      rewriteAliases(file);
      continue;
    }
    if (!file.endsWith(".js")) continue;
    const relDir = path.relative(path.dirname(file), aliasDir).replaceAll("\\", "/") || ".";
    const source = readFileSync(file, "utf8").replaceAll("\"@/", `"${relDir}/`);
    writeFileSync(file, source);
  }
}

try {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(aliasDir, { recursive: true });

  run(process.execPath, ["node_modules/typescript/bin/tsc", "--project", "tests/tsconfig.json"]);

  cpSync(path.join(outDir, "lib"), path.join(aliasDir, "lib"), { recursive: true });
  rewriteAliases(outDir);

  const testFile = path.join(outDir, "tests", "exchange-engine.test.js");
  run(process.execPath, ["--conditions=react-server", "--test", testFile], {
    env: { ...process.env, NELSDAQ_DB_PATH: dbPath },
  });
} finally {
  rmSync(outDir, { recursive: true, force: true });
  rmSync(dbDir, { recursive: true, force: true });
}
