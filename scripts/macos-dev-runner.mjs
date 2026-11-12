#!/usr/bin/env node

import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

if (process.platform !== "darwin") {
  console.error("The macOS development runner can only run on macOS.");
  process.exit(1);
}

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runnerPath = fileURLToPath(import.meta.url);

// Tauri's --runner replaces the Cargo executable. Proxy Cargo first and add a
// target runner, which receives the actual compiled binary after `cargo run`.
if (process.argv[2] !== "--launch-bundle") {
  const target = process.arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
  const runnerConfiguration = `target.${target}.runner = [${JSON.stringify(runnerPath)}, "--launch-bundle"]`;
  const cargo = spawn("cargo", ["--config", runnerConfiguration, ...process.argv.slice(2)], {
    cwd: process.cwd(),
    env: process.env,
    stdio: "inherit",
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => cargo.kill(signal));
  }
  cargo.on("error", (error) => {
    console.error(`Unable to start Cargo: ${error.message}`);
    process.exitCode = 1;
  });
  cargo.on("exit", (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exitCode = code ?? 1;
  });
} else {
const sourceExecutable = process.argv[3];
const applicationArguments = process.argv.slice(4);
if (!sourceExecutable) {
  console.error("Cargo did not provide a development executable to the runner.");
  process.exit(1);
}

const appRoot = path.join(projectRoot, "src-tauri", "target", "debug", "Notes App Dev.app");
const contents = path.join(appRoot, "Contents");
const macOSDirectory = path.join(contents, "MacOS");
const resourcesDirectory = path.join(contents, "Resources");
const bundledExecutable = path.join(macOSDirectory, "notes-app");

fs.mkdirSync(macOSDirectory, { recursive: true });
fs.mkdirSync(resourcesDirectory, { recursive: true });
fs.copyFileSync(path.resolve(sourceExecutable), bundledExecutable);
fs.chmodSync(bundledExecutable, 0o755);

const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleDisplayName</key><string>Notes App Dev</string>
  <key>CFBundleExecutable</key><string>notes-app</string>
  <key>CFBundleIdentifier</key><string>com.notesapp.desktop</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>Notes App Dev</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>0.1.0</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrefersDisplaySafeAreaCompatibilityMode</key><false/>
  <key>NSMicrophoneUsageDescription</key>
  <string>Voice-follow scrolling uses the microphone to keep the teleprompter aligned with your reading.</string>
  <key>NSSpeechRecognitionUsageDescription</key>
  <string>Speech recognition matches your reading position with the teleprompter text.</string>
</dict>
</plist>
`;

fs.writeFileSync(path.join(contents, "Info.plist"), infoPlist);
fs.writeFileSync(path.join(contents, "PkgInfo"), "APPL????");
execFileSync(
  "/usr/bin/codesign",
  ["--force", "--deep", "--sign", "-", appRoot],
  { stdio: "inherit" },
);

const child = spawn("/usr/bin/open", ["-W", "-n", appRoot, "--args", ...applicationArguments], {
  cwd: projectRoot,
  env: process.env,
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("error", (error) => {
  console.error(`Unable to start the macOS development app: ${error.message}`);
  process.exitCode = 1;
});

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
}
