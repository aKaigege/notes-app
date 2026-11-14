#!/usr/bin/env node

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const forwarded = process.argv.slice(2);
const isDev = forwarded[0] === "dev";
const isMacDev = process.platform === "darwin" && isDev;
const alreadyHasConfig = forwarded.some(
  (argument) => argument === "--config" || argument.startsWith("--config="),
);
const alreadyHasRunner = forwarded.some(
  (argument) => argument === "--runner" || argument.startsWith("--runner="),
);

if (isDev && !alreadyHasConfig) {
  forwarded.push("--config", path.join(projectRoot, "src-tauri", "tauri.dev.conf.json"));
}

if (isMacDev && !alreadyHasRunner) {
  forwarded.splice(1, 0, "--runner", path.join(projectRoot, "scripts", "macos-dev-runner.mjs"));
}

const executable = path.join(
  projectRoot,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "tauri.cmd" : "tauri",
);

if (process.env.NOTES_TAURI_DRY_RUN === "1") {
  console.log(JSON.stringify({ platform: process.platform, executable, arguments: forwarded }));
  process.exit(0);
}

const child = spawn(executable, forwarded, {
  cwd: projectRoot,
  env: process.env,
  stdio: "inherit",
  shell: process.platform === "win32",
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("error", (error) => {
  console.error(`Unable to start Tauri: ${error.message}`);
  process.exitCode = 1;
});

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
