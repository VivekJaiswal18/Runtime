import {tool} from "@langchain/core/tools"
import {z} from "zod"
import { ExecRequest } from "./readFile"

const applyFixSchema = z.object({
    sha: z.string(),
    deploymentId: z.number().int(),
    filePaths: z.array(
        z.object({
        filePath: z.string().min(1),
        code: z.string()
    })),
    diff: z.string()
})
export const applyFix = tool(
    async ({diff}, config)=>{
        const {exec} = config!.configurable as {
            exec: (r: ExecRequest) => Promise<string>
        };
        return exec({op: "applyFix", diff})
    },
    {
        name: "applyFix",
        description: "Applies and builds the fix suggested by the LLM to the failed commit",
        schema: applyFixSchema
    }
)


    // function applyFix ({sha, deploymentId, filePath}: {sha: string, deploymentId: number, filePath: {filePath: string, code: string}}){