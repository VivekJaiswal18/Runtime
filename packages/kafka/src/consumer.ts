import { Consumer, EachMessagePayload } from "kafkajs";
import getKafka from "./client";
import { TOPICS } from "./topics";

const consumerInstance = new Map<string, Consumer>();

// export type build_status = "failed" | "built"
export type build_status = "built" | "failed"

const getConsumer = async (groupId: string): Promise<Consumer> => {
    if (consumerInstance.has(groupId)) return consumerInstance.get(groupId)!;

    const consumer = getKafka().consumer({groupId});
    await consumer.connect();
    consumerInstance.set(groupId, consumer)
    return consumer;
    
}

// export const startLogStreamConsumer =  async (onMessage: (jobId: number, log: string)=> void) => {
export const startLogStreamConsumer =  async (onMessage: (jobId: string, log: string)=> void) => {
    const consumer = await getConsumer("frontend-log-consumer");
    await consumer.subscribe({topic: TOPICS.BUILD_LOG, fromBeginning: false});
    await consumer.run({
      eachMessage: async ({message}: EachMessagePayload) =>{
        const {jobId, log} = JSON.parse(message.value?.toString() || '{}');
        if (jobId && log) onMessage(jobId, log);
      }
    });
};

// export const startBuildJobConsumer = async (onJob: (jobId: number, repoUrl: string, branch: string)=> void)=>{
export const startBuildJobConsumer = async (onJob: (jobId: string, repoUrl: string, branch: string)=> void)=>{
    const consumer = await getConsumer("build-job-consumer");
    await consumer.subscribe({topic: TOPICS.BUILD_JOB, fromBeginning: false});
    await consumer.run({
        eachMessage: async ({message}: EachMessagePayload) =>{
          const {jobId, repoUrl, branch} = JSON.parse(message.value?.toString() || '{}');
            if (jobId)  onJob(jobId, repoUrl, branch);
        }
    })
}

export const startAiConsumer = async (onBuildComplete: (jobId: string, logs: string[], status: build_status)=> Promise<void>) =>{
// export const startAiConsumer = async (onBuildComplete: (jobId: number, logs: string[])=> void) =>{
  const consumer = await getConsumer("ai-consumer")
  await consumer.subscribe({topic: TOPICS.BUILD_LOG, fromBeginning: false})
  const logsBuffer = new Map<string, string[]>();
  await consumer.run({
    eachMessage: async ({message}: EachMessagePayload)=>{
      const {jobId, log, type} = JSON.parse(message.value?.toString() || '{}')

      if(!jobId || typeof log !== "string") return

      if (!logsBuffer.get(jobId)) logsBuffer.set(jobId, []);

      let logs = logsBuffer.get(jobId) || [];
      if(type === "log"){
        logsBuffer.get(jobId)?.push(log)
      }
      if(type === "error"){
        logsBuffer.get(jobId)?.push(log)
        await onBuildComplete(jobId, logs, "failed")
        logsBuffer.delete(jobId)
      }
      if(type === "done"){
        logsBuffer.get(jobId)?.push(log)
        await onBuildComplete(jobId, logs, "built")
        logsBuffer.delete(jobId)
      }
    }
  });
}

export const startDBLogConsumer = async (onBuildLog: (jobId: string, logs: string)=> Promise<void>) =>{
  const consumer = await getConsumer("db-log-consumer");
  await consumer.subscribe({topic: TOPICS.BUILD_LOG, fromBeginning: false});
  await consumer.run({
    eachMessage: async ({ message }: EachMessagePayload) =>{
      const {jobId, log} = JSON.parse(message.value?.toString() || '{}')
      if (jobId) await onBuildLog(jobId, log)
    }
  });
};

export const startDBJobConsumer = async (onBuildJob: (jobId: string, name: string, repoUrl: string, branch: string) => Promise<void>) =>{
  const consumer = await getConsumer("db-job-consumer");
  await consumer.subscribe({topic: TOPICS.BUILD_JOB, fromBeginning: false});
  await consumer.run({
    eachMessage: async ({message}: EachMessagePayload) => {
      const {jobId, name, repoUrl, branch} = JSON.parse(message.value?.toString() || '{}')
      if (jobId) await onBuildJob(jobId, name, repoUrl, branch)
    }
  });
};

export const startFixJobConsumer = async(onFixJob: (jobId: string, deplopymentId: number, commitHash: string, diff: string, CONFIG: string, execToken: string)=>Promise<void>)=>{
    const consumer = await getConsumer("fix-job-consumer");
    await consumer.subscribe({topic: TOPICS.FIX_JOB, fromBeginning: false})
    await consumer.run({
      eachMessage: async ({message}: EachMessagePayload) =>{
        const {jobId, deploymentId, commitHash, diff, CONFIG, execToken} = JSON.parse(message.value?.toString() || '{}')
        if (jobId && deploymentId) await  onFixJob(jobId, deploymentId,  commitHash, diff, CONFIG, execToken)
      }
    });
}

export const SandboxConfigConsumer = async (onSanboxConfig: (jobId: string, sandboxIP: string) => Promise<void>) =>{
  const consumer = await getConsumer("sandbox-config")
  await consumer.subscribe({topic: TOPICS.SANDBOX_CONFIG, fromBeginning: false})
  await consumer.run({
    eachMessage: async({message}: EachMessagePayload) =>{
      const {jobId, sandboxIP} = JSON.parse(message.value?.toString() || '{}')
      if(jobId && sandboxIP) await onSanboxConfig(jobId, sandboxIP)
    }
  })
}

export const stopSandboxConsumer = async(onStopSandbox: (jobId: string)=> Promise<void>) =>{
  const consumer = await getConsumer("stop-sandbox")
  await consumer.subscribe({topic: TOPICS.STOP_SANDBOX,  fromBeginning: false})
  await consumer.run({
    eachMessage: async({message}: EachMessagePayload)=>{
      const {jobId} = JSON.parse(message.value?.toString() || "{}")
      if(jobId) await onStopSandbox(jobId)
    }
  })
}