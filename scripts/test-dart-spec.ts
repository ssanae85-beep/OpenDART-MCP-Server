/**
 * Every tool against DART's published API spec. No API key, no network.
 *
 * A wrong field name doesn't fail at runtime — it renders "-" — and a stubbed
 * response built from the same wrong name passes. So each tool is run against a
 * row that records which fields it reads, and those are checked against the
 * spec, along with the endpoint and its required parameters.
 *
 * fixtures/dart-spec.json was extracted from https://opendart.fss.or.kr/guide/
 * on 2027-01-01: endpoint → { req: required params, keys: { field: 설명 } }.
 *
 * Usage: npm run test:spec
 */
import { readFileSync } from "fs";
import { join } from "path";
import { McpServer } from "@modelcontextprotocol/server";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { registerAllTools } from "../lib/tools";

process.env.OPENDART_API_KEY = "test-key-not-real";
const SPEC = JSON.parse(readFileSync(join(__dirname, "fixtures", "dart-spec.json"), "utf-8")) as
  Record<string, { req: string[]; keys: Record<string, string> }>;

let failures = 0;
function check(label: string, actual: unknown, expected: unknown, quiet = false) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  if (!ok || !quiet) console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) console.log(`      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`);
}

/** No DART JSON endpoint behind these, or their own test covers the fields */
const SKIP = new Set(["set_api_key", "get_api_key_status", "opendart_search_company", "opendart_get_document", "opendart_phase2_screen"]);
/** The shared statement formatter probes fields only some of these three send */
const SHARED_FORMATTER = new Set(["fnlttSinglAcnt", "fnlttMultiAcnt", "fnlttSinglAcntAll"]);
/** 증권신고서: rows sit in group[].list */
const GROUPED = new Set(["estkRs", "bdRs", "stkdpRs", "mgRs", "extrRs", "dvRs"]);

const SAMPLE: Record<string, unknown> = {
  corp_code: "00126380", bsns_year: "2025", reprt_code: "11011", bgn_de: "20260101", end_de: "20261231", sj_div: "BS1",
};

let calls: Array<{ endpoint: string; sent: string[]; read: Set<string> }> = [];
let fixed: Record<string, unknown> | null = null;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input));
  const endpoint = url.pathname.split("/").pop()!.replace(/\.(json|xml)$/, "");
  const call = { endpoint, sent: [...url.searchParams.keys()].filter((k) => k !== "crtfc_key"), read: new Set<string>() };
  calls.push(call);
  const row = fixed ?? new Proxy({}, {
    get: (_t, k) => { if (typeof k !== "string") return undefined; call.read.add(k); return "1"; },
  });
  const rows = endpoint === "company" ? {} : GROUPED.has(endpoint) ? { group: [{ title: "일반사항", list: [row] }] } : { list: [row], total_count: 1, total_page: 1 };
  return { ok: true, status: 200, json: async () => ({ status: "000", message: "정상", ...rows }) };
}) as unknown as typeof fetch;

async function main() {
  const server = new McpServer({ name: "t", version: "0" });
  registerAllTools(server);
  const client = new Client({ name: "c", version: "0" });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(st), client.connect(ct)]);
  const run = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    return { text: (r.content as Array<{ text: string }>)[0].text, isError: !!r.isError };
  };

  console.log("=== every tool vs the spec ===");
  const { tools } = await client.listTools();
  let checked = 0;
  for (const t of tools) {
    if (SKIP.has(t.name)) continue;
    const props = Object.keys((t.inputSchema as { properties?: object }).properties ?? {});
    calls = [];
    const r = await run(t.name, Object.fromEntries(Object.entries(SAMPLE).filter(([k]) => props.includes(k))));
    check(`${t.name} runs`, r.isError ? r.text : "ok", "ok", true);
    check(`${t.name} calls DART`, calls.length > 0, true, true);
    for (const c of calls) {
      const spec = SPEC[c.endpoint];
      check(`${t.name}: endpoint ${c.endpoint} exists`, !!spec, true, true);
      if (!spec) continue;
      check(`${t.name}: required params of ${c.endpoint} are sent`, spec.req.filter((p) => !c.sent.includes(p)), [], true);
      if (!SHARED_FORMATTER.has(c.endpoint)) {
        check(`${t.name}: fields read from ${c.endpoint} exist`, [...c.read].filter((k) => !(k in spec.keys)), [], true);
      }
    }
    checked++;
  }
  check(`${checked} tools checked`, checked, tools.length - SKIP.size);

  // Right field, wrong label is invisible to the check above, so pin the ones
  // that were mislabelled. Values are real rows.
  console.log("\n=== labels match what the field means ===");
  const cell = (md: string, label: string) => {
    const [h, , row] = md.split("\n").filter((l) => l.startsWith("|")).map((l) => l.split("|").slice(1, -1).map((x) => x.trim()));
    return row[h.indexOf(label)];
  };
  const periodic = { corp_code: "00126380", bsns_year: "2025", reprt_code: "11011" };
  const event = { corp_code: "00126380", bgn_de: "20260101", end_de: "20261231" };

  fixed = { fo_bbm: "DX", sexdstn: "남", rgllbr_co: "37,787", cnttk_co: "332", sm: "38,119", fyer_salary_totamt: "TOTAL", jan_salary_am: "AVERAGE" };
  let md = (await run("opendart_employee_status", periodic)).text;
  check("직원: 정규직/계약직/합계", [cell(md, "정규직"), cell(md, "계약직"), cell(md, "합계")], ["37,787", "332", "38,119"]);
  check("직원: 연간급여총액 and 1인평균급여 not swapped", [cell(md, "연간급여총액"), cell(md, "1인평균급여")], ["TOTAL", "AVERAGE"]);

  fixed = { rcept_no: "20261002000272", fdpp_op: "999,999,395", fdpp_bsninh: "-", fdpp_dtrp: "2,000,000,000" };
  md = (await run("opendart_capital_increase", event)).text;
  check("유상증자: 운영자금 / 영업양수자금 / 채무상환자금", [cell(md, "운영자금"), cell(md, "영업양수자금"), cell(md, "채무상환자금")], ["999,999,395", "-", "2,000,000,000"]);
  check("접수일 derived from the receipt number", cell(md, "접수일"), "2026-10-02");

  // 삼성전자 2025: two rows differ only in stock_knd
  fixed = { se: "주당 현금배당금(원)", stock_knd: "우선주", thstrm: "1,669", frmtrm: "1,447", lwfr: "1,445" };
  md = (await run("opendart_dividend_info", periodic)).text;
  check("배당: 주식종류 shown next to 구분", [cell(md, "구분"), cell(md, "주식종류"), cell(md, "당기")], ["주당 현금배당금(원)", "우선주", "1,669"]);

  // 삼성전자 2025: 직접취득 and 신탁 rows share the same 취득방법 대분류
  fixed = { acqs_mth1: "배당가능이익범위 이내 취득", acqs_mth2: "직접취득", acqs_mth3: "장내직접취득", stock_knd: "보통주", trmend_qy: "91,828,987" };
  md = (await run("opendart_treasury_stock", periodic)).text;
  check("자기주식: 중분류·소분류 tell the rows apart", [cell(md, "취득방법"), cell(md, "중분류"), cell(md, "소분류"), cell(md, "기말수량")], ["배당가능이익범위 이내 취득", "직접취득", "장내직접취득", "91,828,987"]);

  fixed = { rcept_no: "20261002000272", bd_tm: "39", bd_knd: "무보증 사모전환사채" };
  md = (await run("opendart_convertible_bond", event)).text;
  check("전환사채: 회차 / 사채종류", [cell(md, "회차"), cell(md, "사채종류")], ["39", "무보증 사모전환사채"]);

  fixed = { rcept_no: "20261002000272", nstk_asstd: "2026년 06월 05일" };
  md = (await run("opendart_free_capital_increase", event)).text;
  check("무상증자: 신주배정기준일", cell(md, "신주배정기준일"), "2026년 06월 05일");

  fixed = { adtor: "삼정|회계법인", bsns_year: "제57기 \n(당기)" };
  md = (await run("opendart_auditor_opinion", periodic)).text;
  check("line breaks and pipes don't split a row", md.split("\n").filter((l) => l.startsWith("|")).length, 3);

  fixed = { corp_code: "00126380", idx_nm: "ROE", idx_val: "10" };
  calls = [];
  md = (await run("opendart_multi_financial_index", { ...periodic, corp_code: "00126380,00164779" })).text;
  check("다중 재무지표: company named, 4 ratio groups fetched", [cell(md, "회사명"), calls.length], ["삼성전자", 4]);

  console.log(`\n${failures === 0 ? "ALL PASSED" : `${failures} FAILURE(S)`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error("CRASH:", e); process.exit(1); });
