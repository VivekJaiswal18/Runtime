import {tool} from "@langchain/core/tools"
import { xid, z } from "zod"

const readFileSchema = z.object({
    path: z.string(),
    start: z.number().int().optional(),
    end: z.number().int().optional(),
})

export const ExecRequest = z.discriminatedUnion("op",[
    z.object({op: z.literal("readFile"), path: z.string(), start: z.number().int().optional(), end: z.number().int().optional()}),
    z.object({op: z.literal("applyFix"), diff: z.string()}),
    z.object({op: z.literal("grep"), pattern: z.string()}),
    z.object({op: z.literal("testPatch"), diff: z.string()}),
    z.object({op: z.literal("commitPR")}),
    z.object({op: z.literal("getPatch")})
    // z.object({op: z.literal("runBuild")}),
])

export type ExecRequest = z.infer<typeof ExecRequest>

export const readFile = tool(
    async (args, config)=> {
        const {exec} = config!.configurable as {exec: (r: ExecRequest)=> Promise<string>}
        return exec({op: "readFile", ...args})
    },
        {
            name: "ReadFile",
            description: "Reads the file",
            schema: readFileSchema
})