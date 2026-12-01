import {searchLog} from "./searchLog"
import { ChatOpenAI } from "@langchain/openai"

const model = new ChatOpenAI({
    model: "nvidia/nemotron-3-ultra-550b-a55b:free",
    temperature: 0,
})

export const toolsByName: Record<string, typeof searchLog> = {
    [searchLog.name]: searchLog, 
}
const tools = Object.values(toolsByName)
export const modelWithTools = model.bindTools(tools)