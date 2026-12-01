import {ToolNode} from "@langchain/langgraph/prebuilt"
import {tool} from "@langchain/core/tools"
import {z} from "zod"
import {prisma} from "@repo/db"
import type { RunnableConfig } from "@langchain/core/runnables";

const LogsSchema = z.object({
    deployment_id: z.number().int(),
    // log: z.string()
});

// export const getLogs = tool(
//     async({deployment_id}) =>{
    //     const deployment = await prisma.deployment.findUnique({
    //         where: {
    //             id: deployment_id
    //         },
    //         select: {
    //             logs: true
    //         }
    // })
    // const logs = deployment?.logs; 
    // return logs ?? "No logs found for this deployment"

//     const logs = 


//     },
//     {
//         name: "getLogs",
//         description: "Get build logs from the deployment",
//         schema: LogsSchema
//     }
// )

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const ERROR_RE = /\b(error|failed|failure|fatal|exception|ERR!|TS\d{4}|exit code|cannot find|not found|unexpected)\b/i;
export const MAX_CHARS = 6000;

export const ctxOf = (c?: RunnableConfig) =>
  (c?.configurable ?? {}) as { buildLog?: string; diff?: string };

export function toRegex(q: string): RegExp {
  try { return new RegExp(q, "i"); }
  catch { return new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); }
}

export const clip = (s: string, max = MAX_CHARS) =>
  s.length > max ? s.slice(0, max) + `\n... [truncated at ${max} chars, narrow your query]` : s;

function windows(hits: number[], total: number, ctx: number): [number, number][] {
  const out: [number, number][] = [];
  for (const i of hits) {
    const s = Math.max(0, i - ctx), e = Math.min(total - 1, i + ctx);
    const prev = out.at(-1);
    if (prev && s <= prev[1] + 1) prev[1] = Math.max(prev[1], e);
    else out.push([s, e]);
  }
  return out;
}

const render = (lines: string[], wins: [number, number][]) =>
  wins.map(([s, e]) => lines.slice(s, e + 1).map((l, k) => `${s + k + 1}: ${l}`).join("\n")).join("\n--\n");

export const searchLog = tool(
  async ({ query, startLine, endLine, context, maxMatches }, config) => {
    const raw = ctxOf(config).buildLog;
    if (!raw) return "No build log available.";
    const lines = raw.replace(ANSI, "").split("\n");

    if (startLine !== undefined) {
      const s = Math.max(1, startLine);
      const e = Math.min(lines.length, endLine ?? s + 40);
      return clip(render(lines, [[s - 1, e - 1]]));
    }

    const re = query ? toRegex(query) : ERROR_RE;
    const hits = lines.flatMap((l, i) => (re.test(l) ? [i] : []));

    if (hits.length === 0) {
      const tailStart = Math.max(0, lines.length - 30);
      return `${lines.length} lines; no ${query ? `matches for "${query}"` : "error-like lines"}. Last 30 lines:\n` +
        render(lines, [[tailStart, lines.length - 1]]);
    }

    const shown = hits.slice(0, maxMatches);
    const header = `${lines.length} lines; ${hits.length} ${query ? "matches" : "error-like lines"}, showing first ${shown.length}.`;
    return clip(`${header}\n${render(lines, windows(shown, lines.length, context))}`);
  },
  {
    name: "searchLog",
    description:
      "Search the build log without loading it all. No args: returns error-like lines with context. " +
      "query: regex or text search. startLine/endLine: read a specific line range (use line numbers from earlier results).",
    schema: z.object({
      query: z.string().optional().describe("Regex or plain text to search for"),
      startLine: z.number().int().optional(),
      endLine: z.number().int().optional(),
      context: z.number().int().min(0).max(10).default(3),
      maxMatches: z.number().int().min(1).max(30).default(10),
    }),
  },
);