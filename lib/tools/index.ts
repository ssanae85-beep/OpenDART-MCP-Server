import type { CallToolRequest, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getRequestApiKey } from "@/lib/opendart/client";
import { buildAllowlist, checkParams } from "@/lib/opendart/guard";
import { registerCompanyTools } from "./company";
import { registerDocumentTools } from "./document";
import { registerFinancialTools } from "./financial";
import { registerDisclosureTools } from "./disclosure";
import { registerShareholdingTools } from "./shareholding";
import { registerMajorEventTools } from "./major-events";
import { registerSecuritiesRegTools } from "./securities-reg";
import { registerWorkflowTools } from "./workflows";
import { registerPhase2Screen } from "./phase2-screen";

const KEY_HELP =
  "커넥터의 요청 헤더(Request headers) x-api-key 에 키를 넣거나, URL 끝에 ?opendart_key=발급받은키 를 붙여 연결하세요. 무료 발급: https://opendart.fss.or.kr/ / " +
  "Send the key in the connector's x-api-key request header, or add ?opendart_key=YOUR_KEY to the URL.";

function registerConfigTools(server: McpServer) {
  // Each request is served by a fresh, stateless server, so there is no session
  // to store a key in. Keeping it in the process would hand it to other users.
  server.registerTool(
    "set_api_key",
    {
      description: "Does NOT store a key: explains how to set one. Keys given in chat are not saved, because the server is shared. / 키를 저장하지 않고 설정 방법만 안내합니다.",
      inputSchema: z.strictObject({ api_key: z.string().optional().describe("Ignored — never stored / 저장되지 않음") }),
    },
    async () => ({
      content: [{
        type: "text" as const,
        text: `API 키를 저장하지 않았습니다. 이 서버는 여러 사용자가 함께 쓰므로 대화에서 받은 키를 보관하지 않습니다.\n${KEY_HELP}`,
      }],
      isError: true,
    })
  );

  server.registerTool(
    "get_api_key_status",
    {
      description: "Check whether an OpenDART API key is configured. / OpenDART API 키 설정 여부를 확인합니다.",
      inputSchema: z.strictObject({}),
    },
    async () => {
      const status = getRequestApiKey()
        ? "API key is set (connector). / 커넥터에 API 키가 설정되어 있습니다."
        : process.env.OPENDART_API_KEY
          ? "Server API key is configured (environment variable). / 서버 API 키가 설정되어 있습니다."
          : `API 키가 설정되지 않았습니다. ${KEY_HELP}`;
      return { content: [{ type: "text" as const, text: status }] };
    }
  );
}

/**
 * Reject unknown parameters before the SDK strips them — for every tool.
 *
 * McpServer validates each call with a non-strict schema, so a key the schema
 * doesn't know is dropped and the handler runs on defaulted arguments with no
 * error — the silent misfire behind the degeneration incident. That behavior is
 * shared by all tools (business_year→bsns_year, report_code→reprt_code, etc.),
 * so the guard covers all of them, not just get_document.
 *
 * The allowlist is derived from each tool's own registered Zod schema, so it
 * can't drift from what the SDK validates and new tools are covered for free.
 * The raw arguments are only visible before validation, so we wrap the
 * low-level tools/call handler: check the original keys, reject with a "did you
 * mean" hint, and otherwise delegate to the SDK's handler unchanged (its type
 * validation still runs).
 */
function installParamGuard(server: McpServer) {
  const allowlist = buildAllowlist(
    (server as unknown as { _registeredTools: Record<string, { inputSchema?: { shape?: Record<string, unknown> } }> })._registeredTools,
  );

  const low = (server as unknown as {
    server: {
      _requestHandlers: Map<string, (req: CallToolRequest, extra: unknown) => Promise<unknown>>;
      setRequestHandler: (method: "tools/call", handler: (req: CallToolRequest, extra: unknown) => Promise<unknown>) => void;
    };
  }).server;

  const inner = low._requestHandlers.get("tools/call");
  if (!inner) {
    // Shouldn't happen once tools are registered; fail loud rather than run unguarded.
    throw new Error("installParamGuard: no tools/call handler to wrap");
  }

  low.setRequestHandler("tools/call", async (request, extra) => {
    const toolName = request.params.name;
    const rawArgs = request.params.arguments as Record<string, unknown> | undefined;

    const problem = checkParams(toolName, rawArgs, allowlist[toolName]);
    if (problem) {
      return {
        content: [{ type: "text" as const, text: problem.message }],
        isError: true,
      };
    }

    return inner(request, extra);
  });
}

export function registerAllTools(server: McpServer) {
  registerConfigTools(server);         // API key configuration (first)
  registerWorkflowTools(server);       // Workflow tools (most useful)
  registerCompanyTools(server);        // Company search & info
  registerDocumentTools(server);       // Disclosure document full text
  registerFinancialTools(server);      // Financial statements & indicators
  registerDisclosureTools(server);     // Periodic report details
  registerShareholdingTools(server);   // Shareholding disclosures
  registerMajorEventTools(server);     // Major corporate events
  registerSecuritiesRegTools(server);  // Securities registration statements
  registerPhase2Screen(server);        // Multi-company phase-2 (TTM) screen

  // After every tool is registered, so the wrapped handler exists.
  installParamGuard(server);
}
