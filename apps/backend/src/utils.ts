import jwt from "jsonwebtoken";
import {QdrantClient} from "@qdrant/js-client-rest";
import embedding from "./deploy/deploy.ts"
import { OpenRouter } from "@openrouter/sdk";
import { v4 } from "uuid";
import {Octokit} from "octokit";
import { createHmac } from "crypto";
import { prisma } from "@repo/db";

interface userPayload{
    id: number,
    username: string
    email: string,
}

const client = new QdrantClient({
    url: process.env.VECTOR_DB_CLUSTER_ENDPOINT!,
    apiKey: process.env.VECTOR_DB_API_KEY!
});

export function generateRefreshToken(user: userPayload){
    return jwt.sign(
        {
            id: user.id,
            username: user.username,
            email: user.email
        },
        process.env.JWT_REFRESH_SECRET!,
        {
            expiresIn: '10d'
        }
    )
}

export async function generateAccessToken(user: userPayload){
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      email: user.email,
    },
    process.env.JWT_ACCESS_SECRET!,
    {
      expiresIn: "6h"
    }
  )
}



export type fixContext = {
  presignedURL: string,
  gitDiff: string,
  commitSHA: string
}

type ChunkOptions = {
  maxChars?: number;   
  overlapLines?: number; 
};
  
  export function chunkBuildLogs(
    logLines: string[],
    options: ChunkOptions = {}
  ): string[] {
    const maxChars = options.maxChars ?? 1500;
    const overlapLines = options.overlapLines ?? 2;
  
    const lines = logLines
      .join("\n")
      .split("\n")
      .map((line) => line.trimEnd())
      .filter((line) => line.length > 0)
      .filter((line) => !isNoiseLine(line));
  
    if (lines.length === 0) return [];
  
    const chunks: string[] = [];
    let current: string[] = [];
    let currentLen = 0;
  
    for (const line of lines) {
      const lineLen = line.length + 1;
  
      if (lineLen > maxChars) {
        if (current.length > 0) {
          chunks.push(current.join("\n"));
          current = [];
          currentLen = 0;
        }
        for (let i = 0; i < line.length; i += maxChars) {
          chunks.push(line.slice(i, i + maxChars));
        }
        continue;
      }
  
      if (currentLen + lineLen > maxChars && current.length > 0) {
        chunks.push(current.join("\n"));
  
        current = current.slice(-overlapLines);
        currentLen = current.reduce((sum, l) => sum + l.length + 1, 0);
      }
  
      current.push(line);
      currentLen += lineLen;
    }
  
    if (current.length > 0) {
      chunks.push(current.join("\n"));
    }
  
    return chunks;
  }
  
  function isNoiseLine(line: string): boolean {
    return (
      // line.startsWith("npm warn") === false && false || 
      /^\s*$/.test(line) ||
      line.includes("\r") 
    );
  }
      
  export async function indexDeploymentLogs(
    // deployment_id: string,
    jobId: string,
    logs: string[]
  ){
    
    const chunks = chunkBuildLogs(logs)
    for (let i= 0; i < chunks.length; i++){
      const text = chunks[i];
      const response = await embedding(text!)
      console.log("utils", response)
      //@ts-ignore
      const vector = response.data[0].embedding; 
      console.log("utils vector", vector)
      try{
        const res = await client.upsert("deploymen_logs", {
            points: [
                {
                    id: v4(),
                    vector,
                    payload: {
                        jobId, 
                        chunkIndex: i,
                        totalChunks: chunks.length,
                        text,
                        type: "log"
                    }
                }
            ]
        })
        console.log("util res", res)
      }
      catch(error){
        console.log("util error", error)
      }

    }
  }

  export async function indexDeploymentLogsSummary(
    // deployment_id: string,
    jobId: string,
    logSummary: string
  ){

    if (!logSummary.trim) return;

        const response = await embedding(logSummary)
        // @ts-ignore
        const vector = response.data[0].embedding; 

        await client.upsert("deployment-summary", {
            points: [
                {
                    // id: `${deployment_id}`,
                    // id: `${jobId}`,
                    id: v4(),
                    vector,
                    payload: {
                        // deployment_id, 
                        jobId,
                        text: logSummary,
                        type: "summary"
                    }
                }
            ]
        })

        // console.log("from utils", point)

    }

//@ts-ignore
  export async function generateSummary(/*deployment_id,*/ logs){
    
    const openroter = new OpenRouter({
        apiKey: process.env.OPENROUTER_API_KEY
    })
    const logText = Array.isArray(logs) ? logs.join("\n") : logs;
    const response = await openroter.chat.send({
      chatRequest:{
        model: "openai/gpt-oss-120b:free",
        messages: [
            {
                role: "system",
                content: "Summarize this deployment build logs in 4-5 sentences. Focus on outcome, errors and key steps. Be concise."
            },
            {
                role: "user",
                content: logText
            }
        ],
        stream: false
      }
    })
    return response.choices[0]?.message.content
  }

  // export type fixResult = {
    // commitHash: string,
    // result: any
  // }

  // export async function runQuickFix(deploymentId: number, commitHash: string)
  // // : Promise<fixResult>
  // {
  //   const createFix = await prisma.fix.create({
  //     data: {

  //       deploymentId: deploymentId,
  //       // attemptCount: "",
  //       // fixCount: "",
  //       commitHash: commitHash,
  //       fixDiff: "",
  //       fixSummary: "",
  //       linesChanged: ""
  //     }
  //   })

  //   // const commitHash = createFix.commitHash;

  //   // publishFixJob(
  //   // const result = await agent.invoke({
  //   //     messages: [new HumanMessage(`This is the failed deployment ${deploymentId}. Check the build logs and the build log summary and find out the root cause of the error in deployment`)]
  //   // })

  //   const res = {
  //     // commitHash,
  //     // result
  //     createFix
  //   }
  //   return res
  //   // return result
  // }

  async function commitFix(oc: Octokit, repo: { owner: string; repo: string }, baseSha: string, branch: string, files: Record<string, string>, message: string) {
  const baseCommit = await oc.rest.git.getCommit({ ...repo, commit_sha: baseSha });
  const tree = await oc.rest.git.createTree({
    ...repo,
    base_tree: baseCommit.data.tree.sha,
    tree: Object.entries(files).map(([path, content]) => ({ path, mode: "100644" as const, type: "blob" as const, content })),
  });
  const commit = await oc.rest.git.createCommit({ ...repo, message, tree: tree.data.sha, parents: [baseSha] });
  await oc.rest.git.createRef({ ...repo, ref: `refs/heads/${branch}`, sha: commit.data.sha });
  return commit.data.sha;
}

export type PatchCheck =
  | { ok: true; files: string[]; touchesDeps: boolean }
  | { ok: false; reason: string };

 const DENY = [/^\.git(\/|$)/, /^\.github\//, /(^|\/)\.env(\.|$)/, /(^|\/)\.npmrc$/, /(^|\/)Dockerfile/i, /^\.husky\//];
const DEP_FILES = [/(^|\/)package\.json$/, /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/];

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


export const getExecToken = (jobId: string) =>{
    const token = createHmac("sha256", process.env.EXEC_TOKEN_SECRET!).update(`exec:${jobId}`).digest("hex")
    return token
}

export const waitHealthy = async (url: string, execToken: string) =>{
  const res = await fetch(url, {
    method: "GET",
    headers: {
      authorization: execToken
    }
  })
  if(!res.ok) 
  return JSON.stringify({error: "Sandbox nto set up yet"})
}

export const failFix = async (jobId: string, reason: string) =>{
  const result = await prisma.fix.update({
    where: {
      jobId: jobId
    },
  data: {
    fixSummary: reason,
    status: "failed"
  }
  })
}

  // export async function getFixContext(deploymentId: string): Promise<fixContext>{
  //   const createFix = await prisma.fix.update({
  //     where: {
  //       id: deploymentId
  //     },
  //     data:{
  //       fixCount: {
  //         incremenat: 1
  //       }
  //     }
  //   }) 

  //   //presigned URL s3
  //   //gitdiff
  //   const context = {
  //     presignedURL: "",
  //     gitDiff: "",
  //     commitSHA: "" 
  //   }
  //   return context
  // }