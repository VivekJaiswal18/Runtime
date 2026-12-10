import fs from "node:fs/promises"
import express from "express"
import cors from "cors"
import {z} from "zod"
import {applyFix, safePath, getPatch, runUntrustedArgs, setupWorkspace, testPatch, killSandboxProcs} from "./utils"
import { timingSafeEqual } from "node:crypto"

const app = express()

// app.use(cors({
//     origin: "",
//     credentials: true
// }))

app.use(express.json({limit:"1mb"}))
let ready = false;
const TOKEN = Buffer.from(process.env.EXEC_TOKEN!);
app.use((req, res, next)=>{
    const t = Buffer.from((req.get("authorization") ?? "").replace(/^Bearer /, ""))
    if (t.length===TOKEN.length && timingSafeEqual(t, TOKEN)) return next()
    res.sendStatus(401)
})

let chain: Promise<unknown> = Promise.resolve();
const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
};

export const ExecRequest = z.discriminatedUnion("op",[
    z.object({op: z.literal("readFile"), path: z.string(), start: z.number().int().optional(), end: z.number().int().optional()}),
    z.object({op: z.literal("applyFix"), diff: z.string()}),
    z.object({op: z.literal("grep"), pattern: z.string()}),
    z.object({op: z.literal("testPatch"), diff: z.string()}),
    z.object({op: z.literal("commitPR")}),
    z.object({op: z.literal("getPatch")})
    // z.object({op: z.literal("runBuild")}),
])

app.get("/health", async(req, res)=>{
    return res.sendStatus(ready? 200 : 503)
})

app.post("/exec", async(req, res)=>{
    if (!ready) return res.status(503).json({error: "Sanbox not ready"})
    const result = ExecRequest.safeParse(req.body)
    if(!result.success) return res.status(400).json({error: result.error.message})
    const exec = result.data
    try{
        const result = await serial( async() =>{
            switch(exec.op){
            case "readFile": {
                const lines = (await fs.readFile(await safePath(exec.path), "utf8")).split("\n");
                return { out: lines.slice((exec.start ?? 1) - 1, exec.end ?? 200).join("\n").slice(0, 8000) }
                // return res.json({ out: lines.slice((exec.start ?? 1) - 1, exec.end ?? 200).join("\n").slice(0, 8000) })
            }
            case "applyFix": {
                const result = await applyFix(exec.diff)
                // const result = await testPatch(exec.diff)
                return {result: result}
                // return res.status(200).json({result: result})
            }
            case "grep": {
                 const r = await runUntrustedArgs(
            "git",
            ["grep", "-nIE", "-e", exec.pattern, "--", ".", ":(exclude,glob)**/.env*"],
            { timeoutMs: 10_000, maxBytes: 200_000 },
          );
          if (r.code === 1) return res.json({ out: "no matches" });
          if (r.code !== 0) throw new Error(r.stderr.slice(0, 500));
          const result =  { out: r.stdout.split("\n").slice(0, 60).join("\n").slice(0, 8000) };
          return {result : result}
        //   return res.json({result : result})
            }
            // case "testPatch": {
            //     return await testPatch(exec.diff) //use oldtext newtext
            // } //only usign applyFix for both applying and testing the fix patch
            case "getPatch": {
                return await getPatch();
                // return res.json({result: result})
            }
        }});

        return res.json(result)
        
    }
    catch(error){
        return res.status(500).json({error: `Error in performing operation inside the sandbox. ${error}`})
    }
    finally{
        await killSandboxProcs()
    }
})

app.listen(8080, "0.0.0.0")

setupWorkspace()
  .then(() => { ready = true; })
  .catch((e) => { console.error("setup failed", e); process.exit(1); });