import {tool} from "@langchain/core/tools"
import {z} from "zod"
import { ExecRequest } from "./readFile";

const testPatchSchema = z.object({
    diff: z.string(),
    // newText: z.string(),
    // oldText: z.string(),
    // path: z.string(),
});

export const testPatch = tool(
    async({diff}, config) =>{
        const {exec} = config!.configurable as {exec: (e: ExecRequest)=>Promise<string>}
        // return JSON.stringify(await exec({op: "testPatch", diff}))
        return await exec({op: "testPatch", diff})
    },
    {
        name: "testPatch",
        description: "Apply edits to a clean copy of the project and run the build. Each edit replaces oldText with newText in path; oldText must match the file EXACTLY once (copy it from readFile, without line numbers). " +
      "Returns { applied, buildPassed, logTail } or an error saying why an edit didn't match. A different build error than before means progress. Use this to verify every fix.",
        schema: testPatchSchema
    }
)