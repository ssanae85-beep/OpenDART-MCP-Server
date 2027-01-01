import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { formatApiError } from "@/lib/opendart/errors";
import { searchCompanies, getListedCorpIndex } from "@/lib/opendart/cache";
import { getJson, resolveApiKey } from "@/lib/opendart/client";

type Company = Awaited<ReturnType<typeof searchCompanies>>[number];

/**
 * 30 names belong to two companies that both carry a stock code, nearly always
 * a delisted one and its successor (삼성물산, 우리금융지주). The name list can't
 * tell them apart, so ask DART and put the one still on a market first.
 */
async function checkSharedNames(results: Company[], apiKey?: string) {
  const byName = getListedCorpIndex().byName;
  const shared = results.filter((r) => r.stock_code && (byName.get(r.corp_name)?.length ?? 0) > 1);
  const delisted = new Set<string>();
  if (shared.length === 0) return { results, delisted, note: "" };
  try {
    const key = resolveApiKey(apiKey);
    await Promise.all(shared.map(async (r) => {
      const info = await getJson("company", { corp_code: r.corp_code }, key);
      if (!["Y", "K", "N"].includes(String(info.corp_cls))) delisted.add(r.corp_code);
    }));
  } catch (err) {
    return { results, delisted: new Set<string>(), note: `이름이 같은 회사가 있으나 현재 상장 여부를 확인하지 못했습니다: ${formatApiError(err)}` };
  }
  // Reorder within each shared name only; the rest of the ranking stands
  const sorted = [...results];
  for (const name of new Set(shared.map((r) => r.corp_name))) {
    const at = sorted.flatMap((r, i) => (r.corp_name === name && r.stock_code ? [i] : []));
    const group = at.map((i) => sorted[i]).sort((a, b) => Number(delisted.has(a.corp_code)) - Number(delisted.has(b.corp_code)));
    at.forEach((i, k) => { sorted[i] = group[k]; });
  }
  return { results: sorted, delisted, note: "" };
}

export function registerWorkflowTools(server: McpServer) {
  server.registerTool(
    "opendart_search_company",
    {
      title: "회사 검색 (Search Company)",
      description: `Search for companies by Korean/English name, stock code, or corp code.
Supports fuzzy matching: chosung search (ㅎㄷㅈㄷㅊ→현대자동차), abbreviations (삼전→삼성전자), and typo tolerance.
Returns matching companies with their corp_code (needed for other tools).

Examples:
  - query="삼성전자" → finds Samsung Electronics
  - query="005930" → finds by stock code
  - query="삼전" → finds Samsung Electronics (abbreviation)
  - query="ㅎㄷㅈㄷㅊ" → finds Hyundai Motor (chosung)

Args:
  - query: Company name, stock code, or corp code
  - limit: Max results (default: 10)`,
      inputSchema: z.strictObject({
        query: z.string().min(1).describe("Company name, stock code, or corp code"),
        limit: z.number().int().min(1).max(30).default(10).describe("Max results"),
        api_key: z.string().optional().describe("Optional: your own API key"),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params) => {
      try {
        // At least 2, so a limit of 1 can't cut off the listed one of a shared name
        const found = await searchCompanies(params.query, params.api_key, Math.max(params.limit, 2));
        const checked = await checkSharedNames(found, params.api_key);
        const results = checked.results.slice(0, params.limit);

        if (results.length === 0) {
          return { content: [{ type: "text" as const, text: `No companies found for "${params.query}". / "${params.query}"에 대한 검색 결과가 없습니다.\n\nTips: 정확한 회사명, 종목코드(6자리), 또는 기업코드(8자리)를 입력하세요.` }] };
        }

        const lines = [
          `## 회사 검색 결과 (Company Search Results) - "${params.query}"`,
          "",
          "| 회사명 (Company) | 고유번호 (Corp Code) | 종목코드 (Stock) | 시장 (Market) |",
          "|------------------|---------------------|------------------|---------------|",
        ];

        for (const r of results) {
          const market = checked.delisted.has(r.corp_code) ? "현재 비상장 (옛 종목코드)" : r.stock_code ? "상장" : "비상장";
          lines.push(`| ${r.corp_name} | ${r.corp_code} | ${r.stock_code || "-"} | ${market} |`);
        }

        if (checked.note) lines.push("", `> ⚠️ ${checked.note}`);
        lines.push("", `> Use corp_code with other opendart tools to get detailed information.`);

        return { content: [{ type: "text" as const, text: lines.join("\n") }] };
      } catch (err) {
        return { content: [{ type: "text" as const, text: formatApiError(err) }], isError: true };
      }
    }
  );
}
