import { createMcpHandler } from "mcp-handler";
import { registerAllTools } from "@/lib/tools";
import { runWithApiKey } from "@/lib/opendart/client";
import { isAllowedKey } from "@/lib/opendart/access";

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
  const key = new URL(req.url).searchParams.get("opendart_key") ?? undefined;
  // First, before any tool is built: a stranger's request should cost nothing.
  // 403, not 401 — MCP clients answer 401 by starting an OAuth login.
  if (!isAllowedKey(key)) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "This server is private. / 이 서버는 소유자의 키로만 쓸 수 있습니다. 키를 바꾸셨다면 서버의 허용 키도 바꿔야 합니다." } },
      { status: 403 },
    );
  }
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request body too large" } },
      { status: 413 },
    );
  }
  return runWithApiKey(key, () => mcpHandler(req));
}

export { handler as GET, handler as POST, handler as DELETE };
