import { GraphNode } from "@langchain/langgraph"
import { modelWithTools } from "../tools/tools"
import { SystemMessage,  } from "@langchain/core/messages"
import {FixAgentState} from "../utils/state"

export const llmCall: GraphNode<typeof FixAgentState> = async(state) =>{
    const response = await modelWithTools.invoke([
        new SystemMessage(
            "You are a senior engineer and you have to solve the error during deployment. Check all the build logs and log summary to find the root cause of this error and solve it."
        ),
        ...state.messages,
    ])
    return{
        messages: [response],
        llmCalls: 1
    }
}