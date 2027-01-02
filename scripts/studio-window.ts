/**
 * `pnpm studio`: the Studio of this checkout in the desktop window.
 *
 * The shell opens the hosted Studio unless its cloud preference says `local`, which only an unpackaged
 * development build reads. This starts `products/cloud` from source at the address that preference stands for,
 * sets the preference in a profile of its own and opens the shell. Nothing here is part of a packaged app.
 *
 * Projects and the window's profile live in OD_STUDIO_HOME, `~/.open-design-next` by default.
 * `pnpm studio --build` builds the Studio again even when its source has not changed.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const product = join(repo, "products/cloud");
const shell = join(repo, "apps/desktop");
const home = resolve(process.env["OD_STUDIO_HOME"] ?? join(homedir(), ".open-design-next"));
const data = join(home, "studio");
const profile = join(home, "window");
const START_TIMEOUT_MS = 60_000;

function npm(...args: string[]): void {
  execFileSync("npm", args, { cwd: product, stdio: "inherit", shell: process.platform === "win32" });
}

function buildStudio(): void {
  const built = join(product, "studio/build/.built-from");
  const source = execFileSync("git", ["rev-parse", "HEAD:products/cloud"], { cwd: repo, encoding: "utf8" }).trim();
  const last = existsSync(built) ? readFileSync(built, "utf8") : undefined;
  if (last === source && !process.argv.includes("--build")) return;
  console.log("Building the Studio. This takes a few minutes.");
  if (last !== source) npm("ci", "--no-audit", "--no-fund");
  npm("run", "build:studio");
  writeFileSync(built, source);
}

/** The data folder of the Studio that answers at this address, if one does. */
async function running(studio: string): Promise<string | undefined> {
  try {
    const response = await fetch(new URL("/api/health", studio), { signal: AbortSignal.timeout(1500) });
    const health = await response.json() as { service?: unknown; dataDirectory?: unknown; ready?: unknown };
    return health.service === "motion-preview" && health.ready === true ? String(health.dataDirectory) : "";
  } catch (error) {
    return (error as { cause?: { code?: string } }).cause?.code === "ECONNREFUSED" ? undefined : "";
  }
}

async function startStudio(studio: string): Promise<ChildProcess | undefined> {
  const owner = await running(studio);
  if (owner === data) return undefined;
  if (owner !== undefined) throw new Error(`${studio} is already in use. Stop what runs there first.`);
  const log = join(home, "studio.log");
  const output = openSync(log, "w", 0o600);
  const server = spawn(process.execPath, ["--experimental-strip-types", "server.ts"], {
    cwd: product, stdio: ["ignore", output, output],
    env: { ...process.env, PORT: new URL(studio).port, APP_DATA_DIR: data, APP_HEADLESS: "1" },
  });
  closeSync(output);
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (await running(studio) !== data) {
    if (server.exitCode !== null || Date.now() > deadline) {
      server.kill();
      throw new Error(`The Studio did not start. See ${log}`);
    }
    await new Promise(next => { setTimeout(next, 250); });
  }
  return server;
}

async function openWindow(): Promise<number> {
  const { readCloud } = await import(join(shell, "dist/cloud.js")) as typeof import("../apps/desktop/src/cloud.ts");
  const { targets } = await import(join(shell, "dist/cloud-build.js")) as typeof import("../apps/desktop/src/cloud-build.ts");
  const preference = readCloud(profile, false);
  if (preference.current !== "local") preference.save?.("local");
  const server = await startStudio(targets.local);
  console.log(`Studio: ${targets.local}  Projects: ${data}`);
  try {
    const window = spawn(process.execPath, [join(shell, "node_modules/electron/cli.js"), `--user-data-dir=${profile}`,
      ...process.argv.slice(2).filter(arg => arg !== "--build"), shell], { stdio: "inherit" });
    return await new Promise((done, failed) => {
      window.once("error", failed);
      window.once("exit", code => { done(code ?? 1); });
      for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { window.kill(signal); });
    });
  } finally {
    server?.kill();
  }
}

mkdirSync(data, { recursive: true });
mkdirSync(profile, { recursive: true });
buildStudio();
process.exitCode = await openWindow();
