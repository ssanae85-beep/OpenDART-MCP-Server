import { createMcpHandler } from "mcp-handler";
import { registerAllTools } from "@/lib/tools";
import { runWithApiKey } from "@/lib/opendart/client";

// Vercel function budget. vercel.json sets the same 60s; declaring it on the
// route keeps it with the code (opendart_phase2_screen makes up to ~25 DART
// calls per request).
export const maxDuration = 60;

const mcpHandler = createMcpHandler(
  (server) => {
    registerAllTools(server);
  },
  {
    capabilities: {},
    verboseLogs: true,
  },
);

/**
 * The endpoint is public, and the largest real request (500 names to
 * phase2_screen) is a few kilobytes. mcp-handler parses the body before the
 * SDK's own 4 MiB limit applies, so the limit has to be here. Bodies that
 * declare no length are still bounded by Vercel's platform limit.
 */
const MAX_BODY_BYTES = 256 * 1024;

async function handler(req: Request) {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request body too large" } },
      { status: 413 },
    );
  }
  const key = new URL(req.url).searchParams.get("opendart_key") ?? undefined;
  return runWithApiKey(key, () => mcpHandler(req));
}

export { handler as GET, handler as POST, handler as DELETE };
