import {searchLog} from "./searchLog"
import { ChatOpenAI } from "@langchain/openai"

const model = new ChatOpenAI({
    model: "nvidia/nemotron-3-ultra-550b-a55b:free",
    temperature: 0,
    maxRetries: 3,
    timeout: 120_000,
    configuration: {baseURL: process.env.LLM_BASE_URL}
})

export const toolsByName: Record<string, typeof searchLog> = {
    [searchLog.name]: searchLog, 
}
const tools = Object.values(toolsByName)
export const modelWithTools = model.bindTools(tools)