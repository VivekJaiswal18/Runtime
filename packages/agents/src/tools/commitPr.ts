import { convertToOpenAIFunction } from "@langchain/core/utils/function_calling"
import z, { config } from "zod"
import { ExecRequest } from "./readFile"
import {tool} from "@langchain/core/tools"

const commitPRSchema = z.object({
    // config: z.string(),
    // args: z.string()
})
export const commitPR = tool(
    async(diff, config)=>{
        const {exec} = config!.configurable as {exec: (e: ExecRequest) => Promise<string>}
        return JSON.stringify(await exec({op:"commitPR"}))
    },
    {
        name: "commitPR",
        description: "Pushes the fixed patch commit to the repo",
        schema: commitPRSchema
    }
)