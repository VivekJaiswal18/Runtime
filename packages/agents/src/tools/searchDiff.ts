import { tool } from "@langchain/core/tools";
import { diff } from "util";
import {z} from "zod";
import { clip, ctxOf, toRegex } from "./searchLog";

const diffSchema = z.object({
    deployment_id: z.number().int(),
    commitSha: z.string()
})
// export const searchDiff = tool(
    // async (deployment_id, commitSha) =>{
        //add if branch to check if the build sandbox is still running (in TTL) then get the diff/tar from there or make it store the tar in s3 and get from there the tar or checkout

    //     const diff = ;

    //     return diff;
    // },
    // {
    //     name: "searchDiff",
    //     description: "Get Diff for the failed commit",
    //     schema: diffSchema
    // }
// )

interface FileDiff { 
    path: string; 
    hunks: string[]; 
    added: number; 
    removed: number 
}

function parseDiff(diff: string): FileDiff[] {
    return diff.split(/^diff --git /m).slice(1).map((chunk) => {
    const [head = "", ...rest] = chunk.split("\n");
    const path = head.match(/ b\/(.+)$/)?.[1] ?? head;
    const [, ...hunks] = rest.join("\n").split(/^(?=@@ )/m); // first part is file header
    const lines = hunks.flatMap((h) => h.split("\n"));
    return {
      path, hunks,
      added: lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).length,
      removed: lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).length,
    };
  });
}

export const searchDiff = tool(
  async ({ file, query, maxHunks }, config) => {
    const diff = ctxOf(config).diff;
    if (!diff) return "No diff available. Use readFile or grep on the source instead.";

    const files = parseDiff(diff);
    if (!file && !query) {
      return `${files.length} files changed:\n` + files.map((f) => `${f.path} (+${f.added} -${f.removed})`).join("\n");
    }

    const re = query ? toRegex(query) : undefined;
    const out: string[] = [];
    for (const f of files.filter((x) => !file || x.path.includes(file))) {
      for (const h of f.hunks) {
        const touches = !re || h.split("\n").some((l) => /^[+-]/.test(l) && re.test(l));
        if (touches) out.push(`## ${f.path}\n${h}`);
      }
    }
    if (out.length === 0) return "No matching hunks. Call searchDiff with no args to list changed files.";
    return clip(`${out.length} matching hunks, showing ${Math.min(out.length, maxHunks)}:\n${out.slice(0, maxHunks).join("\n")}`);
  },
  {
    name: "searchDiff",
    description:
      "Search changes since the last successful deploy. No args: list changed files. " +
      "file: show hunks for a path (substring). query: find hunks whose added/removed lines match.",
    schema: z.object({
      file: z.string().optional(),
      query: z.string().optional(),
      maxHunks: z.number().int().min(1).max(10).default(5),
    }),
  },
)
// };