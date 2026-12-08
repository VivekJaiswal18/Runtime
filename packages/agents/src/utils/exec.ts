import { ExecRequest } from "../tools/readFile";

export const makeExec = (baseUrl: string, token: string) => 
    async (req: ExecRequest) => {
        const timeout = req.op === "testPatch" ? 360_000 : 300_000;
        const res = await fetch(`${baseUrl}/exec`, {
            method: "POST",
            headers: {
                authorization: `Bearer ${token}`,
                "content-type": "application/json"
            },
            body:JSON.stringify(req),
            signal: AbortSignal.timeout(timeout)
        })
        const body = await res.json()
        if(!res.ok) throw new Error(body.error ?? `sandbox error ${res.status}`)

        return body
            // return JSON.stringify(body) ?? ""
}