import {tool} from "@langchain/core/tools"
import {z} from "zod"
import { ExecRequest } from "./readFile";

const testPatchSchema = z.object({
    diff: z.string()
});

export const testPatch = tool(
    async({diff}, config) =>{
        const {exec} = config!.configurable as {exec: (e: ExecRequest)=>Promise<string>}
        // return JSON.stringify(await exec({op: "testPatch", diff}))
        return await exec({op: "testPatch", diff})
    },
    {
        name: "testPatch",
        description: "Tests the suggeted fix by the model for the failed commit",
        schema: testPatchSchema
    }
)