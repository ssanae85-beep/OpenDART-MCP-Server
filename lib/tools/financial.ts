import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getJson, resolveApiKey } from "@/lib/opendart/client";
import { formatApiError, isNoData } from "@/lib/opendart/errors";
import { formatFinancialTableMd, formatGenericTableMd, type FinancialContext } from "@/lib/opendart/formatters";
import { getCorpNames } from "@/lib/opendart/cache";

const reprtCodeSchema = z.enum(["11011", "11012", "11013", "11014"]).describe(
  "Report type: 11011=Annual, 11012=Semi-annual, 11013=Q1, 11014=Q3"
);

const fsDiv = z.enum(["OFS", "CFS"]).default("CFS").describe(
  "Financial statement type: OFS=Individual, CFS=Consolidated (default)"
);

/**
 * fnlttSinglAcnt/fnlttMultiAcnt have no fs_div parameter: they always return
 * both 연결 and 별도. Keep the basis that was asked for, per company, falling
 * back to the other for a company that files only one — and say so.
 */
export function pickFsDiv(items: Array<Record<string, unknown>>, want: string, names: Record<string, string> = {}) {
  const corpOf = (r: Record<string, unknown>) => String(r.corp_code ?? "");
  const have = new Set(items.filter((r) => r.fs_div === want).map(corpOf));
  const missing = [...new Set(items.map(corpOf))].filter((c) => !have.has(c));
  const label = want === "CFS" ? ["연결", "별도"] : ["별도", "연결"];
  const who = missing.map((c) => names[c]).filter(Boolean).join(", ");
  return {
    items: items.filter((r) => r.fs_div === want || !have.has(corpOf(r))),
    note: missing.length ? `\n\n> ${label[0]}재무제표가 없어 ${label[1]}재무제표로 표시${who ? `: ${who}` : ""}` : "",
  };
}

/** DART's ratio groups. idx_cl_code is mandatory there, so "all" means four calls. */
const INDEX_CLASSES = { M210000: "수익성", M220000: "안정성", M230000: "성장성", M240000: "활동성" } as const;
const idxClass = z.enum(["M210000", "M220000", "M230000", "M240000"]).optional().describe(
  "지표분류: M210000=수익성, M220000=안정성, M230000=성장성, M240000=활동성. 생략하면 4개 분류를 모두 조회"
);
const idxFsDiv = z.enum(["OFS", "CFS"]).optional().describe(
  "무시됨: DART 재무지표 API는 연결/별도 구분을 제공하지 않는다"
);

async function fetchIndex(endpoint: string, params: Record<string, string>, cls: string | undefined, key: string) {
  const res = await Promise.all((cls ? [cls] : Object.keys(INDEX_CLASSES)).map((idx_cl_code) => getJson(endpoint, { ...params, idx_cl_code }, key)));
  return res.flatMap((d) => (isNoData(d.status as string) ? [] : (d.list as Array<Record<string, unknown>>) ?? []));
}

const INDEX_FS_NOTE = "\n\n> fs_div는 적용되지 않음: DART 재무지표 API는 연결/별도 구분을 제공하지 않는다";

function registerFinancialTool(
  server: McpServer,
  name: string,
  title: string,
  description: string,
  endpoint: string,
  extraSchema: Record<string, z.ZodTypeAny>,
  formatFn: (data: Record<string, unknown>, context: FinancialContext) => string
) {
  server.registerTool(
    name,
    {
      title,
      description,
      inputSchema: z.strictObject({
        corp_code: z.string().length(8).describe("8-digit company code"),
        bsns_year: z.string().regex(/^\d{4}$/).describe(
          "Fiscal year the report COVERS (YYYY). '2025년 사업보고서' → bsns_year='2025'. Do NOT subtract 1 from the year the user mentions."
        ),
        reprt_code: reprtCodeSchema,
        ...extraSchema,
        api_key: z.string().optional().describe("Optional: your own OpenDART API key"),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: Record<string, unknown>) => {
      try {
        const key = resolveApiKey(params.api_key as string | undefined);
        const queryParams: Record<string, string> = {
          corp_code: params.corp_code as string,
          bsns_year: params.bsns_year as string,
          reprt_code: params.reprt_code as string,
        };
        if (params.fs_div) queryParams.fs_div = params.fs_div as string;

        const data = await getJson(endpoint, queryParams, key);
        if (isNoData(data.status as string)) {
          return { content: [{ type: "text" as const, text: `No data found. / 조회된 데이터가 없습니다. (${endpoint})` }] };
        }

        const md = formatFn(data, {
          bsns_year: params.bsns_year as string,
          reprt_code: params.reprt_code as string,
          fs_div: params.fs_div as string | undefined,
        });
        return { content: [{ type: "text" as const, text: md }] };
      } catch (err) {
        return { content: [{ type: "text" as const, text: formatApiError(err) }], isError: true };
      }
    }
  );
}

export function registerFinancialTools(server: McpServer) {
  // Single company key accounts
  registerFinancialTool(
    server,
    "opendart_single_financial_accounts",
    "단일회사 주요계정 (Single Company Key Accounts)",
    `금액 전용(매출·영업이익·순이익·자산·부채·자본).
비율(ROE·부채비율·성장률)이 필요하면 financial_index를 쓸 것 — 응답이 훨씬 작다.
당기·전기·전전기 3개 시점을 함께 반환하므로, 5개년이면 2회로 충분하다.
연도별로 반복 호출하지 말 것.
※ 분기 보고서(11013/11012/11014)는 '당기 3개월'과 '당기 누계' 두 열을 함께
  반환한다. 분기 단독 수치가 필요하면 반드시 '당기 3개월' 열을 쓸 것 —
  누계 열에서 직접 차감하지 말 것.
  단, '당기 3개월'이 비어 있는 구간에서만 차감으로 산출한다:
  Q1=11013 / Q2=11012-11013 / Q3=11014-11012 / Q4=11011-11014
  차감은 손익·현금흐름에만 적용하고, 재무상태표 항목은 시점값이므로 차감하지 않는다.

Get key financial account items (revenue, operating profit, net income, assets, liabilities, equity) for a single company.
Returns a markdown table with current, prior, and pre-prior period amounts.

Args:
  - corp_code: 8-digit company code
  - bsns_year: Business year (e.g., "2024")
  - reprt_code: Report type (11011=Annual, 11012=Semi-annual, 11013=Q1, 11014=Q3)
  - fs_div: OFS=Individual, CFS=Consolidated (default: CFS)

※ 데이터 커버리지: OpenDART API 스펙상 bsns_year는 2015년 이후만 제공된다.
  연간은 2015년 조회분부터 응답이 있고, 전전기 열까지 포함하면 2013년 수치까지
  소급된다. 분기는 2016년부터다(실측). 그 이전은 빈 응답이므로 재시도하지 말 것.
  2015년 이전 재무 수치가 필요하면 get_document로 원문을 읽어야 한다.`,
    "fnlttSinglAcnt",
    { fs_div: fsDiv },
    (data, context) => {
      const { items, note } = pickFsDiv(data.list as Array<Record<string, unknown>>, context.fs_div ?? "CFS");
      return formatFinancialTableMd(items, "단일회사 주요계정 (Key Accounts)", { groupByFsDiv: true, context }) + note;
    }
  );

  // Multi company key accounts
  server.registerTool(
    "opendart_multi_financial_accounts",
    {
      title: "다중회사 주요계정 (Multi-Company Key Accounts)",
      description: `여러 회사 비교는 반드시 이것. 회사별로 single_*을 반복 호출하지 말 것.
최대 100개사를 1회로 처리한다.

Get key financial accounts for multiple companies at once (up to 100).

Args:
  - corp_code: Comma-separated 8-digit codes (e.g., "00126380,00164779")
  - bsns_year: Business year
  - reprt_code: Report type
  - fs_div: OFS or CFS`,
      inputSchema: z.strictObject({
        corp_code: z.string().describe("Comma-separated 8-digit codes (max 100)"),
        bsns_year: z.string().regex(/^\d{4}$/).describe(
          "Fiscal year the report COVERS (YYYY). '2025년 사업보고서' → bsns_year='2025'. Do NOT subtract 1."
        ),
        reprt_code: reprtCodeSchema,
        fs_div: fsDiv,
        api_key: z.string().optional(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params) => {
      try {
        const key = resolveApiKey(params.api_key);
        const data = await getJson("fnlttMultiAcnt", {
          corp_code: params.corp_code,
          bsns_year: params.bsns_year,
          reprt_code: params.reprt_code,
        }, key);

        if (isNoData(data.status as string)) {
          return { content: [{ type: "text" as const, text: "No data found." }] };
        }

        const all = data.list as Array<Record<string, unknown>>;
        // fnlttMultiAcnt identifies companies by code only
        const corpNames = getCorpNames(all.map((i) => String(i.corp_code ?? "")));
        const { items, note } = pickFsDiv(all, params.fs_div, corpNames);
        const md = formatFinancialTableMd(items, "다중회사 주요계정 (Multi-Company Accounts)", {
          groupByFsDiv: true,
          context: {
            bsns_year: params.bsns_year,
            reprt_code: params.reprt_code,
            fs_div: params.fs_div,
          },
          corpNames,
        });
        return { content: [{ type: "text" as const, text: md + note }] };
      } catch (err) {
        return { content: [{ type: "text" as const, text: formatApiError(err) }], isError: true };
      }
    }
  );

  // Full financial statement
  registerFinancialTool(
    server,
    "opendart_full_financial_statement",
    "전체 재무제표 (Full Financial Statement)",
    `Get the complete financial statement with all account line items for a company.
Returns BS, IS, CIS and CF tables (자본변동표/SCE is left out). May return many rows.

※ 분기·반기 보고서:
  - 손익·포괄손익은 '3개월'과 '누계'가 별도 열이다. 기간 누계 수치는 '누계' 열에서 읽을 것.
  - 현금흐름표는 누계로만 공시되므로 '당기 누계'·'전기 누계' 열만 있다.
    순이익과 영업활동현금흐름을 비교할 때는 둘 다 누계 열을 쓸 것.
※ 같은 계정명이 여러 번 나오면 행 이름 뒤에 [account_id]가 붙는다.
  예) 지배기업 소유주지분 [ProfitLossAttributableToOwnersOfParent · 당기순이익 귀속]
      지배기업 소유주지분 [ComprehensiveIncomeAttributableToOwnersOfParent · 총포괄손익 귀속]
  지배기업 귀속 순이익은 앞의 것이다.

Args:
  - corp_code, bsns_year, reprt_code, fs_div`,
    "fnlttSinglAcntAll",
    { fs_div: fsDiv },
    (data, context) => formatFinancialTableMd(
      data.list as Array<Record<string, unknown>>,
      "전체 재무제표 (Full Statement)",
      { groupByFsDiv: true, context, fullStatement: true }
    )
  );

  // Single company financial index
  server.registerTool(
    "opendart_single_financial_index",
    {
      title: "주요 재무지표 (Financial Indicators)",
      description: `재무비율 전용(수익성·안정성·성장성·활동성).
금액이 아니라 비율을 물으면 먼저 이것을 쓴다. accounts보다 응답이 작다.
※ 단, 이 도구는 accounts와 달리 요청한 1개 연도만 반환한다.
  다년치가 필요하면 연도 수만큼 호출해야 하며, 사전에 호출 수를 알릴 것.
※ 과거 연도는 제공되지 않는다 (실측 기준 2023년 이후만 응답이 있고,
  그 이전은 status 013으로 빈다). 빈 응답이 오면 재시도하지 말 것.
  → 2023년 이전을 포함한 다년 비율이 필요하면, 이 도구 대신
    single_financial_accounts로 원계정을 받아 비율을 계산하는 편이 호출 수가 적다
    (accounts는 1회에 3개 시점을 반환한다).

Get key financial ratios and indicators for a company.
Returns profitability, stability, growth, and activity ratios.

Args:
  - corp_code, bsns_year, reprt_code, idx_cl_code (optional — 생략하면 전체)`,
      inputSchema: z.strictObject({
        corp_code: z.string().length(8).describe("8-digit company code"),
        bsns_year: z.string().regex(/^\d{4}$/).describe(
          "Fiscal year the report COVERS (YYYY). '2025년 사업보고서' → bsns_year='2025'. Do NOT subtract 1 from the year the user mentions."
        ),
        reprt_code: reprtCodeSchema,
        fs_div: idxFsDiv,
        idx_cl_code: idxClass,
        api_key: z.string().optional().describe("Optional: your own OpenDART API key"),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params) => {
      try {
        const key = resolveApiKey(params.api_key);
        const items = await fetchIndex("fnlttSinglIndx", {
          corp_code: params.corp_code, bsns_year: params.bsns_year, reprt_code: params.reprt_code,
        }, params.idx_cl_code, key);
        if (items.length === 0) {
          return { content: [{ type: "text" as const, text: "No data found. / 조회된 데이터가 없습니다. (fnlttSinglIndx)" }] };
        }
        const md = formatGenericTableMd(items, "주요 재무지표 (Financial Indicators)", [
          { key: "idx_cl_nm", label: "지표분류" },
          { key: "idx_nm", label: "지표명" },
          { key: "idx_val", label: "지표값" },
        ]);
        return { content: [{ type: "text" as const, text: md + (params.fs_div ? INDEX_FS_NOTE : "") }] };
      } catch (err) {
        return { content: [{ type: "text" as const, text: formatApiError(err) }], isError: true };
      }
    }
  );

  // Multi company financial index
  server.registerTool(
    "opendart_multi_financial_index",
    {
      title: "다중회사 재무지표 (Multi-Company Indicators)",
      description: `Compare financial indicators across multiple companies.

Args:
  - corp_code: Comma-separated codes
  - bsns_year, reprt_code, idx_cl_code (optional — 생략하면 전체)`,
      inputSchema: z.strictObject({
        corp_code: z.string().describe("Comma-separated 8-digit codes"),
        bsns_year: z.string().regex(/^\d{4}$/).describe(
          "Fiscal year the report COVERS (YYYY). '2025년 사업보고서' → bsns_year='2025'. Do NOT subtract 1."
        ),
        reprt_code: reprtCodeSchema,
        fs_div: idxFsDiv,
        idx_cl_code: idxClass,
        api_key: z.string().optional(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params) => {
      try {
        const key = resolveApiKey(params.api_key);
        const items = await fetchIndex("fnlttCmpnyIndx", {
          corp_code: params.corp_code, bsns_year: params.bsns_year, reprt_code: params.reprt_code,
        }, params.idx_cl_code, key);
        if (items.length === 0) {
          return { content: [{ type: "text" as const, text: "No data found. / 조회된 데이터가 없습니다. (fnlttCmpnyIndx)" }] };
        }
        // The response identifies companies by code only
        const names = getCorpNames(items.map((i) => String(i.corp_code ?? "")));
        const md = formatGenericTableMd(items, "다중회사 재무지표", [
          { key: "corp_code", label: "회사명", get: (r) => names[String(r.corp_code)] ?? r.corp_code },
          { key: "idx_cl_nm", label: "분류" },
          { key: "idx_nm", label: "지표명" },
          { key: "idx_val", label: "지표값" },
        ]);
        return { content: [{ type: "text" as const, text: md + (params.fs_div ? INDEX_FS_NOTE : "") }] };
      } catch (err) {
        return { content: [{ type: "text" as const, text: formatApiError(err) }], isError: true };
      }
    }
  );

  // XBRL Taxonomy
  server.registerTool(
    "opendart_xbrl_taxonomy",
    {
      title: "XBRL 택사노미 (XBRL Taxonomy)",
      description: `Get XBRL taxonomy - standardized account classification codes used in financial statements.

Args:
  - sj_div: Statement type (BS1=BS-individual, BS2=BS-consolidated, IS1=IS-individual, IS2=IS-consolidated, etc.)`,
      inputSchema: z.strictObject({
        sj_div: z.string().describe("Statement division code (e.g., BS1, BS2, IS1, IS2, CF1, CF2)"),
        api_key: z.string().optional(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params) => {
      try {
        const key = resolveApiKey(params.api_key);
        const data = await getJson("xbrlTaxonomy", { sj_div: params.sj_div }, key);

        if (isNoData(data.status as string)) {
          return { content: [{ type: "text" as const, text: "No taxonomy data found." }] };
        }

        const items = data.list as Array<Record<string, unknown>>;
        const md = formatGenericTableMd(items, "XBRL 택사노미", [
          { key: "sj_div", label: "구분" },
          { key: "account_id", label: "계정ID" },
          { key: "account_nm", label: "계정명" },
          { key: "data_tp", label: "데이터유형" },
        ]);
        return { content: [{ type: "text" as const, text: md }] };
      } catch (err) {
        return { content: [{ type: "text" as const, text: formatApiError(err) }], isError: true };
      }
    }
  );

  // Dividend info
  registerFinancialTool(
    server,
    "opendart_dividend_info",
    "배당 정보 (Dividend Info)",
    `Get dividend-related information for a company.
Returns dividend per share, payout ratio, yield, and other dividend details.
주당 배당금과 수익률은 보통주·우선주가 따로 나온다 ('주식종류' 열, '-'는 공시에 표시가 없는 것).

Args:
  - corp_code, bsns_year, reprt_code`,
    "alotMatter",
    {},
    (data) => {
      const items = data.list as Array<Record<string, unknown>>;
      return formatGenericTableMd(items, "배당 관련 사항 (Dividend Info)", [
        { key: "se", label: "구분" },
        // 보통주 and 우선주 come as two rows with the same 구분
        { key: "stock_knd", label: "주식종류" },
        { key: "thstrm", label: "당기" },
        { key: "frmtrm", label: "전기" },
        { key: "lwfr", label: "전전기" },
      ]);
    }
  );
}
