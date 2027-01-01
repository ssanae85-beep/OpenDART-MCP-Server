import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getJson, resolveApiKey } from "@/lib/opendart/client";
import { formatApiError, isNoData } from "@/lib/opendart/errors";
import { formatGroupedMd, type TableColumn } from "@/lib/opendart/formatters";

const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

function registerSecRegTool(server: McpServer, { name, title, description, endpoint, columns }: SecRegTool) {
  server.registerTool(
    name,
    {
      title,
      description,
      inputSchema: z.strictObject({
        corp_code: z.string().length(8).describe("8-digit company code"),
        bgn_de: z.string().regex(/^\d{8}$/).describe("Start date (YYYYMMDD)"),
        end_de: z.string().regex(/^\d{8}$/).describe("End date (YYYYMMDD)"),
        api_key: z.string().optional().describe("Optional: your own API key"),
      }),
      annotations,
    },
    async (params) => {
      try {
        const key = resolveApiKey(params.api_key);
        const data = await getJson(endpoint, {
          corp_code: params.corp_code,
          bgn_de: params.bgn_de,
          end_de: params.end_de,
        }, key);

        if (isNoData(data.status as string)) {
          return { content: [{ type: "text" as const, text: `No ${title} data found. / 데이터 없음` }] };
        }

        // group[].{title, list}, unlike every other endpoint's flat list
        const md = formatGroupedMd(data.group as Parameters<typeof formatGroupedMd>[0], title, columns);
        return { content: [{ type: "text" as const, text: md }] };
      } catch (err) {
        return { content: [{ type: "text" as const, text: formatApiError(err) }], isError: true };
      }
    }
  );
}

const EQUITY: TableColumn[] = [{ key: "stksen", label: "증권종류" }, { key: "stkcnt", label: "증권수량" }, { key: "fv", label: "액면가액" }, { key: "slprc", label: "모집(매출)가액" }, { key: "slta", label: "모집(매출)총액" }, { key: "slmthn", label: "모집(매출)방법" }, { key: "sbd", label: "청약기일" }, { key: "pymd", label: "납입기일" }, { key: "asstd", label: "배정기준일" }, { key: "actsen", label: "인수인구분" }, { key: "actnmn", label: "인수인" }, { key: "udtcnt", label: "인수수량" }, { key: "udtamt", label: "인수금액" }, { key: "udtmth", label: "인수방법" }, { key: "se", label: "구분" }, { key: "amt", label: "금액" }, { key: "hdr", label: "보유자" }, { key: "rl_cmp", label: "회사와의 관계" }, { key: "bfsl_hdstk", label: "매출전 보유수" }, { key: "slstk", label: "매출수" }, { key: "atsl_hdstk", label: "매출후 보유수" }, { key: "rpt_rcpn", label: "주요사항보고서 접수번호" }];

const DEBT: TableColumn[] = [{ key: "tm", label: "회차" }, { key: "bdnmn", label: "채무증권명" }, { key: "slmth", label: "모집(매출)방법" }, { key: "fta", label: "권면총액" }, { key: "slta", label: "모집(매출)총액" }, { key: "isprc", label: "발행가액" }, { key: "intr", label: "이자율" }, { key: "isrr", label: "발행수익률" }, { key: "rpd", label: "상환기일" }, { key: "cdrt_int", label: "신용등급" }, { key: "sbd", label: "청약기일" }, { key: "pymd", label: "납입기일" }, { key: "mngt_cmp", label: "사채관리회사" }, { key: "actsen", label: "인수인구분" }, { key: "actnmn", label: "인수인" }, { key: "udtcnt", label: "인수수량" }, { key: "udtamt", label: "인수금액" }, { key: "udtmth", label: "인수방법" }, { key: "se", label: "구분" }, { key: "amt", label: "금액" }];

/** 합병·주식교환·분할 share one layout */
const REORG: TableColumn[] = [{ key: "stn", label: "형태" }, { key: "ctrd", label: "계약일" }, { key: "gmtsck_shddstd", label: "주주확정일" }, { key: "ap_gmtsck", label: "승인 주주총회일" }, { key: "aprskh_pd_bgd", label: "매수청구 시작" }, { key: "aprskh_pd_edd", label: "매수청구 종료" }, { key: "aprskh_prc", label: "매수청구 가격" }, { key: "mgdt_etc", label: "기일" }, { key: "rt_vl", label: "비율·가액" }, { key: "exevl_int", label: "외부평가기관" }, { key: "grtmn_etc", label: "교부금" }, { key: "kndn", label: "종류" }, { key: "cnt", label: "수량" }, { key: "fv", label: "액면가액" }, { key: "slprc", label: "모집(매출)가액" }, { key: "slta", label: "모집(매출)총액" }, { key: "cmpnm", label: "회사명" }, { key: "sen", label: "구분" }, { key: "tast", label: "총자산" }, { key: "cpt", label: "자본금" }, { key: "isstk_knd", label: "발행주식 종류" }, { key: "isstk_cnt", label: "발행주식수" }, { key: "rpt_rcpn", label: "주요사항보고서 접수번호" }];

export interface SecRegTool {
  name: string;
  title: string;
  description: string;
  endpoint: string;
  columns: TableColumn[];
}

/** Names are checked against DART's published spec by scripts/test-dart-spec.ts. */
export const SECREG_TOOLS: SecRegTool[] = [
  {
    name: "opendart_equity_securities_reg", title: "지분증권 신고서 (Equity Securities Registration)",
    description: "Get equity securities summary from registration statements.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "estkRs",
    columns: EQUITY,
  },
  {
    name: "opendart_debt_securities_reg", title: "채무증권 신고서 (Debt Securities Registration)",
    description: "Get debt securities summary from registration statements.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "bdRs",
    columns: DEBT,
  },
  {
    name: "opendart_depositary_receipts_reg", title: "예탁증권 신고서 (Depositary Receipts Registration)",
    description: "Get depositary receipts summary from registration statements.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "stkdpRs",
    columns: EQUITY,
  },
  {
    name: "opendart_merger_reg", title: "합병 신고서 (Merger Registration)",
    description: "Get merger summary from registration statements.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "mgRs",
    columns: REORG,
  },
  {
    name: "opendart_stock_exchange_reg", title: "주식교환 신고서 (Stock Exchange Registration)",
    description: "Get stock exchange/transfer summary from registration statements.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "extrRs",
    columns: REORG,
  },
  {
    name: "opendart_division_reg", title: "분할 신고서 (Division Registration)",
    description: "Get company division summary from registration statements.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "dvRs",
    columns: REORG,
  },
];

export function registerSecuritiesRegTools(server: McpServer) {
  for (const t of SECREG_TOOLS) registerSecRegTool(server, t);
}
