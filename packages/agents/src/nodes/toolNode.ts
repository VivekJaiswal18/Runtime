import { AIMessage, ToolMessage } from "@langchain/core/messages";
import { GraphNode } from "@langchain/langgraph"
import {toolsByName} from "../tools/tools"
import {FixAgentState} from "../utils/state"
import { RunnableConfig } from "@langchain/core/runnables";
import { updateForInStatement } from "typescript/unstable/ast/factory";
// import { config } from "process";


const parse = (s: string) => {
    try{
        return JSON.stringify(s);
    }
    catch{
        return null;
    }
}
const clip = (s: string, max = 6000) =>{
    (s.length > max ? s.slice(0, max) + "\n ...[truncated. narrow your query]": s );
}

export const toolNode: GraphNode<typeof FixAgentState> = async (state, config) =>{
    const lastMessage = state.messages.at(-1);

    if(lastMessage == null || !AIMessage.isInstance(lastMessage)){
        return {messages: []}
    }
    const toolConfig = {
            ...config,
                configurable:{
                    ...config.configurable,
                    buildLog: logs,
                    // buildLog: state.buildLog,
                    diff: state.diff
                }
        };
    const result: ToolMessage[] = []
    let attempts = 0;
    let verifiedDiff = "";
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
                content: `Error running unkown tool ${toolCall.name}`,
                tool_call_id: toolCallId
            })
        );
        continue;
    }

    try{
        // const toolConfig = {
        //     ...config,
        //         configurable:{
        //             ...config.configurable,
        //             buildLog: logs,
        //             // buildLog: state.buildLog,
        //             diff: state.diff
        //         }
        // };
        const observation = await tool.invoke(toolCall.args, toolConfig)
        // if(toolCall.name=="getLogs"){
            // result.push(
            //     new ToolMessage({
            //         content: String(observation),
            //         tool_call_id: toolCall.id
            //     })
            // )
        //     logs = String(observation)
        // }
        // result.push(
        //     new ToolMessage({
        //         content: String(observation),
        //         tool_call_id: toolCallId
        //     })
        // )
        if(toolCall.name === "testPatch"){
            attempts += 1;
            const res = parse(observation);
            if(res?.buildPassed === true && typeof res.diff === "string") verifiedDiff = res.diff
        }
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
    // return {messages: result, ...(buildLog ? {logs} : {}), ...(verifiedDiff ? {verifiedDiff}: {})
}