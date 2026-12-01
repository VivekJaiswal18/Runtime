import { AIMessage, ToolMessage } from "@langchain/core/messages";
import { GraphNode } from "@langchain/langgraph"
import {toolsByName} from "../tools/tools"
import {FixAgentState} from "../utils/state"

export const toolNode: GraphNode<typeof FixAgentState> = async (state) =>{
    const lastMessage = state.messages.at(-1);

    if(lastMessage == null || !AIMessage.isInstance(lastMessage)){
        return {messages: []}
    }

    const result: ToolMessage[] = []
    let logs = state.buildLog;

    for(const toolCall of lastMessage.tool_calls ?? []){
        const toolCallId = toolCall.id;
        if(!toolCallId){
            throw new Error(`Tool call ${toolCall.name} does not have Tool name or Tool ID provided`)
        }
        const tool = toolsByName[toolCall.name]
        
    if(!tool){ 
        result.push(
            new ToolMessage({
                content: `Error running the tool ${toolCall.name}`,
                tool_call_id: toolCallId
            })
        );
        continue;
    }

    try{
        const observation = await tool.invoke(toolCall.args) //
        if(toolCall.name=="getLogs"){
            // result.push(
            //     new ToolMessage({
            //         content: String(observation),
            //         tool_call_id: toolCall.id
            //     })
            // )
            logs = String(observation)
        }
        result.push(
            new ToolMessage({
                content: String(observation),
                tool_call_id: toolCallId
            })
        )
    }
    catch(error){
        result.push(
            new ToolMessage({
                content: `Error during running toolCall ${error}`,
                tool_call_id: toolCallId
            })
        )
    }
    }

    return {messages: result, buildLog: logs}
}