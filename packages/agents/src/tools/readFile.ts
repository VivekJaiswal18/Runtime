import {tool} from "@langchain/core/tools"
import { z } from "zod"

const readFileSchema = z.object({
    path: z.string(),
    start: z.number().int().optional(),
    end: z.number().int().optional(),
})

export const grepSchema = z.object({
    pattern: z.string().min(1).max(200)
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
            name: "readFile",
            description: "Read a source file with line numbers (default first 200 lines). Always read the exact lines before editing them; never edit from memory.",
            schema: readFileSchema
})


export const grep = tool(
  async ( args, config) =>{
    const {exec} = config!.configurable as {exec: (r: ExecRequest)=> Promise<string>}
    return exec({op: "grep", ...args})
  },
    { 
        name: "grep", 
        description: "Search tracked source files with an extended regex. Returns file:line:text.", 
        schema: grepSchema,
    },
);