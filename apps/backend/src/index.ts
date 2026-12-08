import "dotenv/config";
import express from "express";
import { prisma } from "@repo/db";
import {publishBuildJob, startAiConsumer, publishFixJob, SandboxConfigConsumer, publishStopSandbox} from "@repo/kafka";
import {v4, validate} from "uuid";
import {compare, hash} from "bcrypt";
import {generateAccessToken, generateRefreshToken, chunkBuildLogs, generateSummary, indexDeploymentLogsSummary, getExecToken, waitHealthy, failFix} from "./utils.ts";
import {authenticate,  AuthReq} from "./middlewares/auth.middleware.ts";
import cors from "cors";
import cookieParser from "cookie-parser"
import test from "./deploy/deploy.ts";
import {indexDeploymentLogs, validatePatch}  from "./utils.ts"
import {HumanMessage} from "@langchain/core/messages"
import {ExecRequest} from "@repo/agents"
import { base64url } from "zod";
import {makeExec, agent} from "@repo/agents"
import crypto, { randomUUID } from "node:crypto"
import { diff } from "node:util";

const app = express(); 
app.use(cookieParser());
app.use(cors({
    origin: "http://runtime-frontend-lb-305484414.ap-southeast-2.elb.amazonaws.com",
    credentials: true
}))

app.use(express.json());

// startLogStreamConsumer(async (jobId, log)=>{
    
// })
//v1 saving build logs in db v2 - save in object store and summary in db
startAiConsumer(async (jobId, logs, status)=>{
    try{
        console.log(`jobId ${jobId}, logs ${logs} reached backend`)
        const logText = Array.isArray(logs) ? logs.join("\n") : logs;
        // if(build_status == true){
        const deployment = await prisma.deployment.update({
        where: {id: Number(jobId)},
        data: {
            logs: logText,
            // status: status
        }
        })
        // }
        // else{
        //   const deployment = await prisma.deployment.update({
        // where: {id: Number(jobId)},
        // data: {
        //     logs: logText,
        //     status: "failed"
        // }
        // })  
        // }
    const response = await indexDeploymentLogs(jobId, logs)
    const summary = await generateSummary(logs)
    console.log("summary from backend", summary)
    await indexDeploymentLogsSummary(jobId, summary)
    await prisma.deployment.update({
        where: {id: Number(jobId)},
        data: {summary: summary}
    })
}
catch(error){
    console.log("Error in aiConsumer", error)
    throw error;
    }
})

SandboxConfigConsumer(async (jobId, sandboxIP)=>{ //taskARN
    const url = `http://${sandboxIP}:8080`
    let fixId: number | undefined = undefined;
    const execToken = getExecToken(jobId)
    try{
        await waitHealthy(url, execToken)
        const exec = makeExec(url, execToken)
        const fix = await prisma.fix.findFirst({
            where: {
                jobId: jobId
            }
        })
        if(!fix) throw new Error("Fix attemot not found")
        fixId = fix.id
    const fixAttempt = await agent.invoke({
        deployment_id: fix.deploymentId,
        buildLog: fix.BuildLogs,
        diff: fix.gitDiff,
        issueFile: "",
        fixingPlan: "",
        summary: fix.buildSummary,
        messages: [(new HumanMessage(`Summary: ${fix.buildSummary}\nLog tail:\n${fix.BuildLogs.split("\n").slice(-200).join("\n")}`))],
        // messages: [new HumanMessage(`Parsed errors: ${JSON.stringify(d.parsedErrors)}\nSummary: ${buildLog.summary}\nLog tail:\n${buildLog.logs.split("\n").slice(-200).join("\n")}`,
    },
    {
        configurable: {exec}, recursionLimit: 40,
    }
)

    if(!fixAttempt.verifiedDiff){
        const reason = String(fixAttempt.messages.at(-1)?.content ?? "no verified fix recieved")
        await failFix(jobId, reason);
        return;
    }

    const {diff, files} = JSON.parse(await exec({op: "getPatch"}))
    // const {diff, files} = await exec({op: "getPatch"})
    const valid = validatePatch(diff)
        if(!valid.ok){
        await failFix(jobId, valid.reason)
        return
        }

        await prisma.fix.update({
            where: {
                id: fix.id,
            },
            data:{
                status: "passed",
                fixSummary: String(fixAttempt.messages.at(-1)?.content ?? "").slice(0, 2000),
                fixDiff: diff
            }
        })
}
catch(error){
    if (fixId !== undefined) await failFix(jobId, String(error).slice(0, 2000))
    else console.error("Fix consumer failed before fix row loaded", error)
}
finally{
    publishStopSandbox(jobId)
}
})

app.post("/signup", async (req, res)=>{
    try {
        const {username, email, password} = req.body;
        const hashPassword = await hash(password, 10)
        
        const user = await prisma.user.create({
            data:{
                username,
                email,
                password:hashPassword
            }
        });
        const refreshToken = await generateRefreshToken(user)
        const accessToken = await generateAccessToken(user)
        await prisma.user.update({
            where: {id: user.id},
            data: {refreshToken: refreshToken}
        })
        res.cookie("refreshToken", refreshToken, {httpOnly: true, secure: false, sameSite: "lax", maxAge: 10 * 24 * 60 * 60 * 1000})
        res.status(200).json({accessToken})
    }
    catch(error){
            console.log(error);
            res.status(500).json("User Signup not done")
        }
    });
    app.post("/login", async (req, res)=>{
        try{
            const {email, password} = req.body;
            const user = await prisma.user.findUnique({
                where: {
                    email: email
                }
            })
            if (!user){
                return res.status(401).json("User not found")
    }
    
    const isPasswordValid = await compare(password, user.password)
    if (!isPasswordValid){
        return res.status(401).json("Password incorrect")
    }
    
    const accessToken = await generateAccessToken(user)
    const refreshToken = await generateRefreshToken(user)
    res.cookie("refreshToken", refreshToken, {httpOnly: true, secure: false, sameSite: "lax", maxAge: 10 * 24 * 60 * 60 * 1000})
    res.status(200).json({accessToken})
}
catch(error){
    res.status(500).json(`Error ${error}`)
    }
});

app.post("/logout", authenticate, async(req, res)=>{
    try{
        const {user} = req as AuthReq;
        await prisma.user.update({
            where: {id: user.id},
            data: {refreshToken: null} 
        })
        res.clearCookie("refreshToken", {
            httpOnly: true,
            secure: false,
            sameSite: "lax"
        });
        res.status(200).json("User logged out successfully")
    }
    catch(error){
        return res.status(500).json("User not logged out successfully")
    }
})

app.post("/deploy", authenticate, async (req, res)=>{
    const {user} = req as AuthReq;
    const {repoUrl, branch, name} = req.body;
    try{
        const project = await prisma.project.create({
            
            data:  {
            userId: user.id,
            repoUrl: repoUrl,
            name: name
        }
    })    

    const deployment = await prisma.deployment.create({
        data: {
            projectId: project.id,
            deploymentUrl: "",
            status: "queued",
            logs: "",
            summary: "",
            //@ts-ignore
            commitHash: "",
            branch: branch
        }
    })
    await publishBuildJob({
        jobId: String(deployment.id), 
        name: name, 
        repoUrl: repoUrl,
        branch
    });
    
    res.status(200).send(`${name} is queued for deployment!`)
}
catch(error){
    res.status(501).json(`Error queuing your project ${name} with error - ${error}`)
    }
});

app.post("/deployments/:deploymentId/quick-fix", authenticate, async(req, res) =>{
    const deploymentId = Number(req.params.deploymentId);
    // if (!Number.isInteger(deploymentId) || deploymentId <= 0) return res.status(400).json({error: "Invalid deploymentId"})
    try{
    // const deploymentId = req.params.deploymentId as string;
    const githubToken = req.cookies.githubToken; //handle accessToken server side and not store it in cookies
    // const jobId = Math.random().toString(36).substring(2, 10);
    const jobId = randomUUID();
    // const fixContext = await getFixContext(deploymentId);
    // if(!deploymentId) throw new Error("No deploymentId provided")
    const buildLog = await prisma.deployment.findFirst({
        where:{
            id: deploymentId
        },
        select:{
            logs: true,
            summary: true,
            commitHash: true
        }
    })
    if (!buildLog) return res.status(404).json({error: "Deployment not found"})
    // const result = await runQuickFix(deploymentId, buildLog.commitHash)//enqueue and return 202 and update will show from SSE as it is a long runnning task
    // const commitHash = result.commitHash
    // const publishFix = {jobId, deploymentId, commitHash}
    const gitDiff = await fetch(`https://api.github.com/repos/{owner}/{repo}/compare/{baseSha}...{failedSha}`, {
        method: "GET",
       headers: {
           Accept: "application/vnd.github.diff",
           Authorization: `Bearer ${githubToken}`,
           "X-GitHub-Api-Version": "2026-03-10",
           "User-Agent": "runtime"
       }
    })
    if(!gitDiff.ok) return res.status(404).json({error: "Git diff missing"})
    const diffText = await gitDiff.text()
    // Large strings in state get persisted if you add a checkpointer later. That’s fine for now. If it becomes a problem, store log and diff in the workspace as files and have the tools read from disk, which matches the sandbox design.


    interface BuildConfig {
        rootDirectory: string;                 
        installCommand: string;               
        buildCommand: string;                  
        env: Record<string, string>;           
    }
    const CONFIG: BuildConfig = JSON.parse(process.env.BUILD_CONFIG!);
    // const execToken = crypto.randomBytes(32).toString("hex")
    const execToken = getExecToken(jobId)
    const fix = await prisma.fix.create({
        data:{
            jobId: jobId,
            deploymentId: deploymentId,
            commitHash: buildLog.commitHash,
            BuildLogs: buildLog.logs,
            status: "queued",
            fixSummary: "",
            linesChanged: "",
            fixDiff: "",
            buildSummary: buildLog.summary,
            gitDiff: diffText
        }
    })
    if(!fix) return res.status(429).json({error: "quick fix not started due to db error"})
    const publishFix = {
        jobId, 
        deploymentId: deploymentId, 
        commitHash: buildLog.commitHash, 
        diff: diffText, 
        CONFIG: JSON.stringify(CONFIG), 
        execToken
        // githubToken, 
    }

    await publishFixJob(publishFix)

    res.status(202).json({status: "Quick Fix is started"})
    } //here if there is no params then also it will give the same error as if the quick fix failed
    catch(error){
        // res.status(501).json(`Failed to resolve error for deployment ${deploymentId}`)
        res.status(501).json(`Failed to start quick-fix for deployment ${deploymentId}`)
    }
});

app.post("/deployments", async (req, res)=>{
    const response = await test("this is for testing")
    // console.log(JSON.stringify(response, null, 2));
    res.json(response)
    //@ts-ignore
    // console.log(response.data[0].embedding.length)
})

app.post("/test", async(req, res)=>{
    const {jobId, logs} = req.body
    try{
    console.log("175")
    const response = await indexDeploymentLogs(jobId, logs)
    console.log("174")
    console.log(response)
    const summary = await generateSummary(logs)
    console.log("summary from generateSummary", summary)
    const summaryvector = await indexDeploymentLogsSummary(jobId, summary)
    console.log("summaryvector", summaryvector)
    res.status(200).json(`Response ${response} and Summary ${summary} and summaryvector ${summaryvector}`)
}
catch(error){
    res.status(401).json(`Error from route ${error}`)
}
})

// callback url - http://runtime-backend-lb-396229780.ap-southeast-2.elb.amazonaws.com/api/github/callback
// app.get("/api/github/callback", async(req, res)=>{

//     const code = req.query.code;
//     const response = await fetch("https://github.com/login/oauth/access_token", {
//         method: "POST",
//         {
//             client_id: process.env.GITHUB_CLIENT_ID,
//             client_secret: process.env.GITHUB_CLIENT_SECRET,
//             code
//         },
//         {
//             headers:{
//                 Accept:"application/json"
//             }
//         }
//     }
//     );


    // const accessToken = response.data.access_token;


    // save token in database linked to user

    // res.redirect(
    //     "http://localhost:3000/projects"
    // );

// })

// })
app.listen(8080);