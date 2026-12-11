import { spawn } from "node:child_process";
import readline from "node:readline";
import { access, lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { publishBuildLog, disconnectProducer } from "@repo/kafka";

const APP = "/work/app", ZIP = "/work/dist.zip";
const MAX_ZIP_BYTES = 200 * 1024 * 1024, MAX_LOG_BYTES = 5 * 1024 * 1024;

const Cfg = z.object({
  rootDirectory: z.string().default("."),
  installCommand: z.string().optional(),
  buildCommand: z.string().default("npm run build"),
  outputDir: z.string().default("dist"),
  env: z.record(z.string(), z.string()).default({}),
});
type Cfg = z.infer<typeof Cfg>;

const must = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`Missing ${k}`);
  return v;
};

function safeSub(base: string, rel: string) {
  const full = path.resolve(base, rel);
  if (full !== base && !full.startsWith(base + path.sep)) throw new Error(`Path escapes the project: ${rel}`);
  return full;
}

function validateRepo(link: string) {
  const u = new URL(link);
  if (u.protocol !== "https:" || !["github.com", "gitlab.com"].includes(u.hostname) || u.username || u.password || u.port)
    throw new Error("Unsupported repository link");
  if (!/^\/[\w.-]+\/[\w.-]+(\.git)?\/?$/.test(u.pathname)) throw new Error("Unsupported repository link");
  return u.toString();
}

function validateBranch(b: string) {
  if (!/^\w[\w./-]{0,200}$/.test(b) || b.includes("..")) throw new Error("Invalid branch name");
  return b;
}

type LogType = "log" | "error" | "done";

function createLogSink(jobId: string, secrets: string[]) {
  const masks = secrets.filter((s) => s.length >= 6);
  const mask = (s: string) => masks.reduce((t, v) => t.split(v).join("***"), s);
  let buf: string[] = [], bytes = 0, truncated = false;
  let chain: Promise<unknown> = Promise.resolve();

  const send = (log: string, type: LogType) =>
    (chain = chain
      .then(() => publishBuildLog({ jobId, log, type }))
      .catch((e) => console.error("kafka publish failed", e)));

  const flush = () => {
    if (!buf.length) return chain;
    const log = buf.join("\n");
    buf = [];
    return send(log, "log");
  };
  const timer = setInterval(() => void flush(), 250);

  return {
    line(l: string) {
      if (truncated) return;
      bytes += l.length + 1;
      if (bytes > MAX_LOG_BYTES) { truncated = true; buf.push("[log output truncated]"); return; }
      buf.push(mask(l.slice(0, 4000)));
      if (buf.length >= 100) void flush();
    },
    async final(log: string, type: "error" | "done") {
      clearInterval(timer);
      await flush();
      await send(mask(log), type);
    },
    async close() { clearInterval(timer); await flush(); await chain; },
  };
}
type Sink = ReturnType<typeof createLogSink>;

function runUser(file: string, args: string[], o: { cwd: string; env?: Record<string, string>; timeoutMs: number; onLine?: (l: string) => void }) {
  return new Promise<number>((resolve) => {
    const child = spawn(file, args, {
      cwd: o.cwd, uid: 1001, gid: 1001, detached: true,
      env: {
        PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/work/home", CI: "1",
        COREPACK_HOME: "/work/home/.corepack", npm_config_cache: "/work/home/.npm", GIT_TERMINAL_PROMPT: "0",
        ...o.env,                                   
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const s of [child.stdout, child.stderr]) readline.createInterface({ input: s }).on("line", (l) => o.onLine?.(l));
    const timer = setTimeout(() => { try { process.kill(-child.pid!, "SIGKILL"); } catch {} }, o.timeoutMs);
    child.on("close", (c) => { clearTimeout(timer); resolve(c ?? -1); });
    child.on("error", () => { clearTimeout(timer); resolve(-1); });
  });
}

async function step(name: string, cmd: string, cwd: string, env: Record<string, string>, log: Sink, timeoutMs = 600_000) {
  log.line(`$ ${name}`);
  const code = await runUser("sh", ["-c", cmd], { cwd, env, timeoutMs, onLine: log.line });
  if (code !== 0) throw new Error(`${name} failed with exit code ${code}`);
}

async function detectInstall(dir: string) {
  const has = (f: string) => access(path.join(dir, f)).then(() => true, () => false);
  if (await has("pnpm-lock.yaml")) return "pnpm install --frozen-lockfile";
  if (await has("yarn.lock")) return "yarn install --frozen-lockfile";
  if (await has("package-lock.json")) return "npm ci";
  return "npm install";
}

async function main() {
  const jobId = must("JOB_ID");
  const cfg = Cfg.parse(process.env.BUILD_CONFIG ? JSON.parse(process.env.BUILD_CONFIG) : {});
  const log = createLogSink(jobId, [...Object.values(cfg.env), process.env.PRESIGNED_URL ?? ""]);
  let exitCode = 1;

  try {
    const repoUrl = validateRepo(must("GIT_REPOSITORY_LINK"));
    const branch = validateBranch(must("BRANCH"));
    const presigned = must("PRESIGNED_URL");
    log.line("Build Started");

    const clone = await runUser("git", ["clone", "--depth=1", "--single-branch", "--branch", branch, "--", repoUrl, APP],
      { cwd: "/work", timeoutMs: 300_000, onLine: log.line });
    if (clone !== 0) throw new Error("Could not clone the repository (check the URL and branch)");

    const root = safeSub(APP, cfg.rootDirectory);
    await step("install", cfg.installCommand ?? (await detectInstall(root)), root, cfg.env, log);
    await step("build", cfg.buildCommand, root, { ...cfg.env, NODE_ENV: "production" }, log);

    await new Promise((r) => spawn("pkill", ["-KILL", "-u", "1001"]).on("close", r).on("error", r));

    const out = safeSub(root, cfg.outputDir);
    const st = await lstat(out).catch(() => null);
    if (!st?.isDirectory()) throw new Error(`Output directory "${cfg.outputDir}" was not found after the build`);

    const links: string[] = [];
    await runUser("find", [out, "-type", "l"], { cwd: APP, timeoutMs: 30_000, onLine: (l) => links.push(l) });
    if (links.length) throw new Error("Build output contains symlinks, which are not allowed");

    const zip = await runUser("zip", ["-qr", ZIP, "."], { cwd: out, timeoutMs: 120_000, onLine: log.line });
    if (zip !== 0) throw new Error("Could not package the build output");
    const zst = await lstat(ZIP);
    if (!zst.isFile() || zst.size > MAX_ZIP_BYTES) throw new Error("Build output is too large (limit 200 MB)");

    const res = await fetch(presigned, {
      method: "PUT",
      body: new Uint8Array(await readFile(ZIP)),
      headers: { "Content-Type": "application/zip" },   
    });
    if (!res.ok) throw new Error(`Artifact upload failed (HTTP ${res.status})`);

    await log.final("Build Complete", "done");         
    exitCode = 0;
  } catch (e) {
    await log.final(e instanceof Error ? e.message : String(e), "error");
  } finally {
    await log.close();
    await disconnectProducer();                                 
    process.exit(exitCode);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });










// const repoDir = "cd home/app/output";
// const repoDir = "cwd cd home/app/output && npm install && npm run build";

// const jobId = process.env.JOB_ID!;
// //run and install command from the user
// const repo = "cd /home/app/output && npm install && npm run build";
// if(!process.env.PRESIGNED_URL){
//     throw new Error("Missing Presigned upload URL!")
// }
// // const uploadZip = `cd /home/app/output && zip -r dist.zip dist && curl --upload-file dist.zip "${process.env.PRESIGNED_URL}"`
// //check for static or server site
// const distZip = `cd /home/app/output && zip -r dist.zip dist`
// const execAsync = promisify(exec)

// await publishBuildLog({
//     jobId: jobId,
//     log: "Build Started",
//     type: "log"
// })
// const build = exec(repo);

// build.stdout?.on('data', async (data)=>{
//     try{
//     await publishBuildLog({
//         jobId: jobId,
//         log: data.toString(),
//         type: "log"
//     })
//     }
//     catch(error){
//         console.log("Kafka log publish failed", error)
//     }
// });

// build.stderr?.on('data', async (data)=>{
//     try{
//     await publishBuildLog({
//         jobId: jobId,
//         log: data.toString(),
//         type: "log"
//     })
//     }
//     catch(error){
//         console.log("Kafka log publish failed", error)
//     }
// })

// build.on('close', async(code)=>{
//     try{
//         if(code !== 0){
//             await publishBuildLog({
//                 jobId,
//                 log:`Error during build with exit code: ${code}`,
//                 type:"error"
//             });
//             return;
//         }

//         await publishBuildLog({
//             jobId,
//             log:"Build Complete",
//             type:"done"
//         });
//         // const localDir = "home/app/output/dist"
//         // await upoadDist(localDir, jobId)
        
//         //if (staticSite){
//         await execAsync(distZip)/*}*/
//         exec("ls /home/app/output/dist", (err, stdout, stderr)=>{
//             if(err){
//                 console.log("Error in runner", err)
//             }
//         console.log(stdout)
//         })
//         const zipPath = "/home/app/output/dist.zip"
//         const fileSize = (await stat(zipPath)).size;
//         // const distFiles = await readdir(distPath, {withFileTypes: true, recursive: true})
//         // const distFiles = await readdir("/home/app/output/dist.zip", {withFileTypes: true, recursive: true})
//         // for (const file of distFiles){
            
//         //     if(!file.isFile()) continue

//         //     const filePath = path.join(distPath, file.name)
//         //     const content = await readFile(filePath)
//         //     await fetch("http://", {
//         //         method: "PUT",
//         //         body: content,
//         //         headers:{
//         //             ContentType: "application/octet-stream"
//         //         }
//         //     })
//         //     const uploadDist = await fetch(process.env.PRESIGNED_URL!, {
//         //         method: "PUT",
//         //         body: file,
//         //         headers: {
//         //             ContentType: "application/octet-stream"
//         //         },
//         //     })
//         // }
//         const buffer = await readFile(zipPath);
//         const uploadZipDist = await fetch(process.env.PRESIGNED_URL!, {
//                 method: "PUT",
//                 body: new Uint8Array(buffer),
//                 headers: {
//                     "Content-Type": "application/zip",
//                     "Content-Length": fileSize.toString()
//                 },
//             })
//             if (!uploadZipDist.ok){//try catch
//                 throw new Error(`Error in uploading build artifacts to S3 ${uploadZipDist.status}`)
//             }
//         exec("ls /home/app/output/dist.zip", (err, stdout, stderr)=>{
//             if(err){
//                 console.log("Error in runner zip", err)
//             }
//         console.log(stdout)
//         })
//     }
//     finally{
//         setTimeout(()=>{
//             process.exit(code ?? 0)
//         },1000)
//     }
// });

// build.on("error", async(error) =>{
//     await publishBuildLog({
//         jobId: jobId,
//         log: `Error: ${error.message}`,
//         type: "error"
//     })
//     process.exit(1)
// })

// // async function upoadDist(localDir: string, s3prefix: string){
// //     const entries  = await readdir(localDir, {recursive: true, withFileTypes: true})
// //     for (const entry in entries){
// //         if (!entry.isFile()) continue;
        
// //         const 
// //     }
// // }