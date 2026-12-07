import { AIMessage } from "@langchain/core/messages";
import { ConditionalEdgeRouter, END } from "@langchain/langgraph";
import { FixAgentState } from "../utils/state";


const MAX_ATTEMPTS = 3, MAX_LLM_CALLS = 25;

export const shouldContinue: ConditionalEdgeRouter<{InputSchema: typeof FixAgentState, Nodes: "toolNode"}> = (state) =>{
    const lastMessage = state.messages.at(-1);

    if(!lastMessage || !AIMessage.isInstance(lastMessage) || !lastMessage.tool_calls?.length){
        return END;
    }

    // if(lastMessage.tool_calls?.length){
    //     return "toolNode"
    // }
    if(state.llmCalls >= MAX_LLM_CALLS) return END

    return "toolNode";
}

export const afterTools: ConditionalEdgeRouter<{ InputSchema: typeof FixAgentState; Nodes: "llmCall" }> = (state) => {
  if (state.verifiedDiff) return END;                    // build passed in the sandbox
  if (state.attempts >= MAX_ATTEMPTS) return END;        // give up; the user can retry with the history
  return "llmCall";
};