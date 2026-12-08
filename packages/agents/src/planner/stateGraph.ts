import { START, StateGraph, END } from "@langchain/langgraph"
import { FixAgentState } from "../utils/state"
import {HumanMessage} from "@langchain/core/messages"
import {llmCall} from "../nodes/modelNode"
import {toolNode} from "../nodes/toolNode"
import { afterTools, shouldContinue } from "../nodes/conditionalEdge"

export const agent = new StateGraph(FixAgentState)
    .addNode("llmCall", llmCall)
    .addNode("toolNode", toolNode)
    .addEdge(START, "llmCall")
    .addConditionalEdges("llmCall", shouldContinue, ["toolNode", END])
    .addConditionalEdges("toolNode", afterTools, ["llmCall", END])
    .compile();


// const result =  agent.invoke({
//     messages: [new HumanMessage("The deployment is failing during the build check the build logs and the build log summary to find the root cause of this failure")]
// })