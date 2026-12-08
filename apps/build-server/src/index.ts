import {publishSanboxConfig, startBuildJobConsumer, startFixJobConsumer, stopSandboxConsumer} from "@repo/kafka";
import {DescribeTasksCommand, ECSClient, ECSManagedResources$, LaunchType, RunTaskCommand, StopTaskCommand, waitUntilTasksRunning, type RunTaskCommandInput, type RunTaskCommandOutput} from "@aws-sdk/client-ecs";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { S3Client, PutObjectCommand, JournalTableConfigurationUpdates$, GetObjectAclCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import {prisma} from "@repo/db" 
import { createHmac } from "crypto";

const ecs = new ECSClient({
    region: process.env.REGION!
});

const s3Client = new S3Client({
region: process.env.S3_REGION!
})

 const taskArnbyId = new Map<string, string>();

startBuildJobConsumer(async(jobId, repoUrl, branch)=>{
    const presignedUrl = await getPresignedUrlZip(jobId)
    const response =     await ecs.send(
        new RunTaskCommand({
            cluster: process.env.CLUSTER,
            taskDefinition: process.env.BUILD_TASK_DEFINITION,
            launchType: process.env.LAUNCH_TYPE as LaunchType,
            networkConfiguration:{
                awsvpcConfiguration: {
                    subnets: process.env.SUBNET!.split(","),
                    securityGroups: process.env.SECURITY_GROUPS!.split(","),
                    // securityGroups: [process.env.SECURITY_GROUPS!],
                    assignPublicIp: "ENABLED",
                }
            },
            overrides: {
                containerOverrides:[{
                    name: "build-runner-task-config-container-1-fargate",
                    environment: [
                        {
                            name: "JOB_ID",
                            value: jobId,
                        },
                        {
                            name: "GIT_REPOSITORY_LINK",
                            value: repoUrl,
                        },
                        {
                            name: "BRANCH",
                            value: branch
                        },
                        {
                            name: "PRESIGNED_URL",
                            value: presignedUrl
                        }
                    ],
                }],
            },
        })
    )
    if (response.failures?.length){
        console.error(response.failures)
    }
    else{
        console.log(response.$metadata)
    }
})
let response: RunTaskCommandOutput;
startFixJobConsumer(async(jobId, deploymentId, commitSha, CONFIG)=>{
    const preSignedUrlCheckout = await getPresignedUrlCheckout(jobId);
    const presignedUrlFixedCommit = await getPresignedUrlFixedCommit(jobId);
    const execToken = getExecToken(jobId)
    // if(diff.ok) diff.text()
    // const buildLogs = await prisma.deployment.findUnique({
    //     where:{
    //         id: deploymentId
    //     }
    // })
    response = await ecs.send(
    // const response = await ecs.send(
        new RunTaskCommand({
            cluster: process.env.CLUSTER,
            taskDefinition: process.env.BUILD_TASK_DEFINITION,
            launchType: process.env.LAUNCH_TYPE as LaunchType,
            networkConfiguration:{
                awsvpcConfiguration: {
                    subnets: process.env.SUBNET!.split(","),
                    securityGroups: process.env.SECURITY_GROUPS!.split(","),
                    // securityGroups: [process.env.SECURITY_GROUPS!],
                    assignPublicIp: "DISABLED",
                }
            },
            overrides: {
                containerOverrides:[{
                    name: "build-runner-task-config-container-1-fargate",
                    environment: [
                        {
                            name: "JOB_ID",
                            value: jobId,
                        },
                        {
                            name: "SOURCE_CHECKOUT_PRESIGNED_URL",
                            value: preSignedUrlCheckout,
                        },
                        {
                            name: "DEPLOYMENT_ID",
                            value: String(deploymentId)
                        },
                        {
                            name: "EXEC_TOKEN",
                            value: execToken
                        },
                        {
                            name: "COMMIT_SHA",
                            value: commitSha
                        },
                        {
                            name: "CONFIG",
                            value: CONFIG,
                        },
                        {
                            name: "PRESIGNED_URL_FIXED_COMMIT",
                            value: presignedUrlFixedCommit
                        }
                    ],
                }],
            },
        })
    
    )
    if (response.failures?.length){
        console.error(response.failures)
    }
    // else{
    //     console.log(response.$metadata)
    // }
    const taskArn = response!.tasks?.[0]?.taskArn;
    if(!taskArn) throw new Error("ECS Task did not return ARN")
    taskArnbyId.set(jobId, taskArn)
    
        await waitUntilTasksRunning(
            {client: ecs, maxWaitTime: 120},
            {cluster: process.env.CLUSTER!, tasks: [taskArn]}
        )
        const described = await ecs.send(
            new DescribeTasksCommand({
                cluster: process.env.CLUSTER!,
                tasks: [taskArn],
            })
        )
    
        const task = described.tasks?.[0];
        const sandboxIP = task?.attachments
        ?.find((attachment) => attachment.type === "ElasticNetworkInterface")
        ?.details?.find((detail) => detail.name === "privateIPv4Address")
        ?.value;
    
        if (!sandboxIP) throw new Error("Could not get the sandbox task's private IP");
    
        // const sandboxUrl = `http://${sandboxIP}:8080`;
        await publishSanboxConfig({jobId, sandboxIP})
})

stopSandboxConsumer(async(jobId)=>{
    const taskArn = taskArnbyId.get(jobId);
    if(!taskArn) console.error("ECS did not return task ARN")
    await ecs.send(new StopTaskCommand({
        cluster: process.env.CLUSTER!,
        task: taskArn,
        reason: `Quick-fix job ${jobId} finished`
        }))
        taskArnbyId.delete(jobId)
})

async function getPresignedUrlZip(jobId: string){
    const command = new PutObjectCommand({
        Bucket: process.env.BUCKET,
        Key: `artifacts/${jobId}/dist.zip`,
        ContentType: 'application/zip'
    })

    const url = await getSignedUrl(
        s3Client,
        command,
        {
            expiresIn: 600
        }
    );

    return url

}

async function getPresignedUrlCheckout(jobId: string){
    const command = new GetObjectCommand({
        Bucket: process.env.CHECKOUT_BUCKET,
        Key: `failedCheckout/${jobId}/checkout.zip`,
        // ContentType: ""
    })

    const url = await getSignedUrl(
        s3Client,
        command,
        {
            expiresIn: 300
        }
    )

    return url
}
async function getPresignedUrlFixedCommit(jobId: string){
    const command = new PutObjectCommand({
        Bucket: process.env.CHECKOUT_BUCKET,
        Key: `fixedCommit/${jobId}/`,
        ContentType: ""
    })

    const url = await getSignedUrl(
        s3Client,
        command,
        {
            expiresIn: 300
        }
    )

    return url
}

const getExecToken = (jobId: string) =>{
    const token = createHmac("sha256", process.env.EXEC_TOKEN_SECRET!).update(`exec:${jobId}`).digest("hex")
    return token
}