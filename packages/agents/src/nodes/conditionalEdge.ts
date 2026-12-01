import { AIMessage } from "@langchain/core/messages";
import { ConditionalEdgeRouter, END } from "@langchain/langgraph";
import { FixAgentState } from "../utils/state";

export const shouldContinue: ConditionalEdgeRouter<{InputSchema: typeof FixAgentState, Nodes: "toolNode"}> = (state) =>{
    const lastMessage = state.messages.at(-1);

    if(!lastMessage || !AIMessage.isInstance(lastMessage)){
        return END;
    }

    if(lastMessage.tool_calls?.length){
        return "toolNode"
    }

    return END;
}