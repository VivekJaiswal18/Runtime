import { StructuredToolInterface } from "@langchain/core/tools"
import {searchLog} from "./searchLog"
import { ChatOpenAI } from "@langchain/openai"
import { searchDiff } from "./searchDiff"
import { applyFix } from "./applyFix"
import { testPatch } from "./testPatch"
import { grep, readFile } from "./readFile"
import { commitPR } from "./commitPr"


const model = new ChatOpenAI({
    model: "nvidia/nemotron-3-ultra-550b-a55b:free", //put in env
    temperature: 0,
    maxRetries: 3,
    timeout: 120_000,
    configuration: {baseURL: process.env.LLM_BASE_URL}
})

const tools: StructuredToolInterface[] = [searchLog, searchDiff, applyFix, testPatch, grep, readFile, commitPR]
export const toolsByName = Object.fromEntries(tools.map((t)=> [t.name, t]))
export const modelWithTools = model.bindTools(tools)
// export const toolsByName: Record<string, typeof searchLog> = {
//     [searchLog.name]: searchLog, 
// }
// const tools = Object.values(toolsByName)