import { MessagesValue, ReducedValue, StateSchema } from "@langchain/langgraph";
import {z} from "zod";

export const FixAgentState = new StateSchema({
    messages: MessagesValue,
    deployment_id: z.number().int(),
    buildLog: z.string(),
    diff: z.string(),
    issueFile: z.string(),
    fixingPlan: z.string(),
    summary: z.string(),
    verifiedDiff: z.string().default(""),
    attempts: new ReducedValue(z.number().default(0), {reducer: (x, y)=> x + y}),
    llmCalls: new ReducedValue(
        z.number().default(0),
        {reducer: (x, y)=> x + y}
    ),
})