import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises" 
import path from "node:path"
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { promisify } from "node:util";

const DENY = [/^\.git(\/|$)/, /^\.github\//, /(^|\/)\.env(\.|$)/, /(^|\/)\.npmrc$/, /(^|\/)Dockerfile/i, /^\.husky\//];
const DEP_FILES = [/(^|\/)package\.json$/, /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/];
const ROOT = "/work/app"

// const reset = () => runUntrustedAsync("git checkout -q -- . && git clean -fdq");

export type PatchCheck =
  | { ok: true; files: string[]; touchesDeps: boolean }
  | { ok: false; reason: string };

const NO_READ = /(^|\/)(\.git|\.env[^/]*)(\/|$)/;

export function validatePatch(diff: string, maxBytes = 200_000, maxFiles = 20): PatchCheck {
  if (!diff.trim()) return { ok: false, reason: "empty patch" };
  if (Buffer.byteLength(diff) > maxBytes) return { ok: false, reason: "patch too large" };
  if (/^(GIT binary patch|Binary files )/m.test(diff)) return { ok: false, reason: "binary changes not allowed" };
  if (/^(new|deleted) file mode 120000/m.test(diff)) return { ok: false, reason: "symlinks not allowed" };
  if (/^(old|new) mode /m.test(diff)) return { ok: false, reason: "mode changes not allowed" };

  const files = [...new Set([...diff.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].flatMap((m) => [m[1], m[2]]).filter((p): p is string => p !== undefined))];
  if (files.length === 0) return { ok: false, reason: "no files in patch" };
  if (files.length > maxFiles) return { ok: false, reason: "too many files" };

  const bad = files.find((p) => p.startsWith("/") || p.split("/").includes("..") || DENY.some((r) => r.test(p)));
  if (bad) return { ok: false, reason: `blocked path: ${bad}` };

  return { ok: true, files, touchesDeps: files.some((p) => DEP_FILES.some((r) => r.test(p))) };
}

type RunOpts = { cwd?: string; timeoutMs?: number; maxBytes?: number; env?: Record<string, string> };


// export function runUntrustedAsync(cmd: string, opts: { cwd?: string; timeoutMs?: number; maxBytes?: number, env?: Record<string, string>} = {}) {
export function runCore(file: string, args: string[], opts: { cwd?: string; timeoutMs?: number; maxBytes?: number, env?: Record<string, string>} = {}) {
  const { cwd = "/work/app", timeoutMs = 300_000, maxBytes = 1_000_000, env = {}} = opts;
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    // const child = spawn("sh", ["-c", cmd], {
      const child = spawn(file, args, {
      cwd, uid: 1001, gid: 1001, detached: true,            // own process group so we can kill children
      env: { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/work/home", CI: "1", ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "", stderr = "";
    const add = (s: string, c: Buffer) => (s.length < maxBytes ? s + c.toString() : s);
    child.stdout.on("data", (c) => (stdout = add(stdout, c)));
    child.stderr.on("data", (c) => (stderr = add(stderr, c)));
    const timer = setTimeout(() => { try { process.kill(-child.pid!, "SIGKILL"); } catch {} }, timeoutMs);
    child.on("close", (code) => { clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr }); });
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: String(e) }); });
  });
}

export const runUntrustedArgs = (file: string, args: string[], opts?: RunOpts) => runCore(file, args, opts)
export const runUntrustedAsync = (cmd: string, opts?: RunOpts) => runCore("sh", ["-c", cmd], opts)

const reset = () => runUntrustedAsync("git reset -q --hard HEAD && git clean -fdq");


export const applyFix = async(diff: string)=>{
  const validate = validatePatch(diff);
  if(!validate.ok) return {applied: false, error: validate.reason}

  await reset();

  // await fs.writeFile("/work/candidate.diff", diff);  
  await writeAsSandbox("/work/candidate.diff", diff);  
  const check = await runUntrustedAsync("git apply --check /work/candidate.diff");
  if (check.code !== 0) return { applied: false, error: check.stderr.slice(0, 1500) };
  const apply = await runUntrustedAsync("git apply /work/candidate.diff");
  if (apply.code !== 0) { await reset(); return { applied: false, error: apply.stderr.slice(0, 1500) }; }
  const build = await runBuildAsUnprivileged({reinstall: validate.touchesDeps});
  if (!build.ok) await reset();                
  return { applied: true, buildPassed: build.ok, logTail: build.log.slice(-3000) };

} 

export async function testPatch(edits: { path: string; oldText: string; newText: string }[]) {
  await reset();
  for (const e of edits) {
    const file = await safePath(e.path);
    // const src = await fs.readFile(file, "utf8");
    const src =  await readAsSandbox(file);
    const n = src.split(e.oldText).length - 1;
    if (n !== 1) {
      await reset();
      return { applied: false, error: n === 0
        ? `oldText not found in ${e.path}. Re-read the file and copy the text exactly.`
        : `oldText matches ${n} places in ${e.path}. Include more surrounding lines.` };
    }
    // await fs.writeFile(file, src.replace(e.oldText, () => e.newText));
    await writeAsSandbox(file, src.replace(e.oldText, () => e.newText));
  }
  await runUntrustedAsync("git add -A");
  const diff = (await runUntrustedAsync("git diff --cached --no-renames")).stdout;
  const v = validatePatch(diff);
  if (!v.ok) { await reset(); return { applied: false, error: v.reason }; }

  const build = await runBuildAsUnprivileged({ reinstall: v.touchesDeps });
  if (!build.ok) { await reset(); return { applied: true, buildPassed: false, phase: build.phase, logTail: build.log.slice(-3000) }; }
  return { applied: true, buildPassed: true, diff, touchesDeps: v.touchesDeps };
}

// export async function getPatch(){
//  const diff = (await runUntrustedAsync("git diff --binary")).stdout;
//   const files = (await runUntrustedAsync("git diff --name-only")).stdout.split("\n").filter(Boolean);
//   const contents = Object.fromEntries(
//     await Promise.all(files.map(async (f) => [f, await fs.readFile(path.join(ROOT, f), "utf8")])),
//   );
//   return { diff, files: contents }; 
// }

export async function getPatch() {
  await runUntrustedAsync("git add -A");
  const diff = (await runUntrustedAsync("git diff --cached --no-renames")).stdout;
  const changed = (await runUntrustedAsync("git diff --cached --no-renames --name-status")).stdout
    .split("\n").filter(Boolean).map((l) => l.split("\t") as [string, string]);

  const files: Record<string, string | null> = {};            // null = deleted
  for (const [status, file] of changed) {
    // files[file] = status === "D" ? null : await fs.readFile(await safePath(file), "utf8");
    files[file] = status === "D" ? null : await readAsSandbox(await safePath(file));
  }
  // return { diff, files };
  return JSON.stringify({ diff, files });
}

//three runs of automatic llm trying to fix the issue iteratively then it stops if user wants to do that again it will redo the fix attempt but this time with all the context (of 3 tries) of the errors it solved and the build output(errors, logs, diff?, parts it fixed) so it performs better from the first attempt.

// export async function grep(){

// }

export async function safePath(p: string){
  const root = await fs.realpath(ROOT)
  const real = await fs.realpath(path.resolve(root, p));
  if(real !==ROOT && !real.startsWith(ROOT+path.sep)) throw new Error("Path escapes the workspace")
  if (NO_READ.test(path.relative(root, real))) throw new Error("path not allowed");
  return real;  
}

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
let building = false;                            
const CONFIG = JSON.parse(process.env.CONFIG!)    

export async function runBuildAsUnprivileged(opts: { reinstall?: boolean } = {}) {
  if (building) throw new Error("build already running");  // map to HTTP 409
  building = true;
  try {
    const cwd = path.join(ROOT, CONFIG.rootDirectory);
    const env = { ...CONFIG.env, NODE_ENV: "production" };
    let log = "";

    // Reinstall only when the patch touched package.json or a lockfile
    if (opts.reinstall) {
      const install = await runUntrustedAsync(
        CONFIG.installCommand.replace("--frozen-lockfile", "--no-frozen-lockfile"),
        { cwd, env, timeoutMs: 300_000 },
      );
      log += install.stdout + install.stderr;
      if (install.code !== 0) return { ok: false, phase: "install" as const, log: tail(log) };
    }

    const build = await runUntrustedAsync(CONFIG.buildCommand, { cwd, env, timeoutMs: 300_000 });
    log += build.stdout + build.stderr;
    return { ok: build.code === 0, phase: "build" as const, log: tail(log) };
  } finally {
    building = false;
  }   
}

const tail = (s: string, max = 8000) => {
  const clean = s.replace(ANSI, "");
  return clean.length > max ? clean.slice(-max) : clean;
};


export async function setupWorkspace() {
  for (const dir of ["/work/home", ROOT]) {
    await fs.mkdir(dir, { recursive: true });
    await fs.chown(dir, 1001, 1001);
  }
  const res = await fetch(process.env.SOURCE_CHECKOUT_PRESIGNED_URL!);
  if (!res.ok || !res.body) throw new Error(`source download failed: ${res.status}`);
  await pipeline(Readable.fromWeb(res.body as any), createWriteStream("/work/source.tgz"));

  // extract as the unprivileged user so a malicious tarball can't write outside /work/app
  const tar = await runUntrustedArgs("tar", ["-xzf", "/work/source.tgz", "--strip-components=1", "-C", ROOT]);
  if (tar.code !== 0) throw new Error(`extract failed: ${tar.stderr}`);

  const base = await runUntrustedAsync(
    "git init -q && printf 'node_modules\\ndist\\nbuild\\n.next\\n.turbo\\n' >> .git/info/exclude" +
    " && git add -A && git -c user.email=x@x -c user.name=x commit -qm baseline",
  );
  if (base.code !== 0) throw new Error(`baseline failed: ${base.stderr}`);

  // restore dependencies once (a lockfile-keyed cache would slot in here)
  const install = await runUntrustedAsync(CONFIG.installCommand, {
    cwd: path.join(ROOT, CONFIG.rootDirectory), env: CONFIG.env, timeoutMs: 600_000,
  });
  if (install.code !== 0) throw new Error(`install failed: ${install.stderr.slice(-500)}`);
}

export async function readAsSandbox(file: string, maxBytes = 1_000_000) {
  const r = await runUntrustedArgs("head", ["-c", String(maxBytes), "--", file], { maxBytes: maxBytes + 1024 });
  if (r.code !== 0) throw new Error(r.stderr.slice(0, 300));
  return r.stdout;
}

export async function writeAsSandbox(file: string, content: string) {
  const tmp = `/work/tmp-${process.pid}-${Date.now()}`;     
  await fs.writeFile(tmp, content, { mode: 0o644 });
  try {
    const r = await runUntrustedArgs("cp", ["--", tmp, file]); 
    if (r.code !== 0) throw new Error(r.stderr.slice(0, 300));
  } finally { await fs.rm(tmp, { force: true }); }
}

const execFileP = promisify(execFile)
export const killSandboxProcs = () => execFileP("pkill", ["-KILL", "-u", "1001"]).catch(() => {});