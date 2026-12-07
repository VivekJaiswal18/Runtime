import { GraphNode } from "@langchain/langgraph"
import { modelWithTools } from "../tools/tools"
import { SystemMessage,  } from "@langchain/core/messages"
import {FixAgentState} from "../utils/state"
import {SYSTEM} from "../utils/prompts" 

export const llmCall: GraphNode<typeof FixAgentState> = async(state) =>{
    const response = await modelWithTools.invoke([
        new SystemMessage(SYSTEM),
        ...state.messages,
    ])
    return{
        messages: [response],
        llmCalls: 1
    }
}