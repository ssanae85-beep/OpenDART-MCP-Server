/**
 * Calls every tool against the real DART API and reports errors and columns
 * that came back empty. Needs OPENDART_API_KEY (or .env). About 300 calls.
 *
 * For event tools it first searches recent disclosures for companies that
 * filed that kind of event, so "no data" means something.
 *
 * ERR = the call failed, NONE = no rows, PART = some columns always empty
 * (may be legitimate: nobody in the sample filled them in).
 *
 * Usage: npm run check:live
 */
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerAllTools } from "../lib/tools";

const envFile = join(__dirname, "..", ".env");
if (!process.env.OPENDART_API_KEY && existsSync(envFile)) {
  const m = readFileSync(envFile, "utf-8").match(/^\s*OPENDART_API_KEY\s*=\s*(.*?)\s*$/m);
  if (m) process.env.OPENDART_API_KEY = m[1].replace(/^["']|["']$/g, "");
}
const KEY = process.env.OPENDART_API_KEY ?? "";

/** Report names (spaces removed) that lead to each event/registration tool */
const REPORT_NAME: Record<string, RegExp> = {
  capital_increase: /\(유상증자결정\)/, free_capital_increase: /\(무상증자결정\)/, mixed_capital_increase: /유무상증자결정/,
  capital_decrease: /감자결정/, merger: /\(회사합병결정\)/, division: /\(회사분할결정\)/, division_merger: /분할합병결정/,
  business_acquisition: /영업양수결정/, business_transfer: /영업양도결정/,
  tangible_asset_acquisition: /유형자산양수결정/, tangible_asset_transfer: /유형자산양도결정/,
  other_stock_acquisition: /타법인주식및출자증권양수결정/, other_stock_transfer: /타법인주식및출자증권양도결정/,
  asset_transfer_putback: /자산양수도\(기타\)|풋백옵션/, stock_exchange_transfer: /주식교환|주식이전/,
  treasury_acquisition_decision: /자기주식취득결정/, disposal_treasury_stock: /자기주식처분결정/,
  treasury_trust_contract: /신탁계약체결결정/, treasury_trust_termination: /신탁계약해지결정/,
  convertible_bond: /전환사채권발행결정/, bond_with_warrant: /신주인수권부사채권발행결정/, exchangeable_bond: /교환사채권발행결정/,
  contingent_bond: /조건부자본증권/, stock_bond_acquisition: /주권관련사채권양수결정/, stock_bond_transfer: /주권관련사채권양도결정/,
  lawsuit: /소송등의제기/, business_suspension: /영업정지/, rehabilitation: /회생절차개시신청/, dissolution: /해산사유/,
  default_occurrence: /부도발생/, creditor_management_start: /관리절차개시/, creditor_management_stop: /관리절차중단/,
  overseas_listing_decision: /해외증권시장주권등상장결정/, overseas_delisting_decision: /해외증권시장주권등상장폐지결정/,
  overseas_listing: /해외증권시장주권등상장\)/, overseas_delisting: /해외증권시장주권등상장폐지\)/,
  equity_securities_reg: /증권신고서\(지분증권\)/, debt_securities_reg: /증권신고서\(채무증권\)/, merger_reg: /증권신고서\(합병\)/,
  division_reg: /증권신고서\(분할\)/, stock_exchange_reg: /증권신고서\(주식의포괄적/, depositary_receipts_reg: /증권신고서\(증권예탁증권\)/,
};
const SKIP = new Set(["set_api_key", "get_api_key_status", "opendart_search_company", "opendart_search_disclosure", "opendart_get_document", "opendart_phase2_screen"]);
const PERIODIC_CORPS = ["00126380", "00164779", "00382199", "00159616"];

const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");
const daysAgo = (n: number) => ymd(new Date(Date.now() - n * 86_400_000));
/** Newest year whose annual report is out for everyone (due end of March) */
const now = new Date();
const YEAR = String(now.getFullYear() - (now.getMonth() >= 3 ? 1 : 2));

async function pool(jobs: Array<() => Promise<void>>, n = 5) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) await jobs[i++](); }));
}

async function recentFilings() {
  const found: Array<{ corp_code: string; report_nm: string }> = [];
  const page = async (ty: string, bgn: string, end: string, no: number): Promise<number> => {
    const res = await fetch(`https://opendart.fss.or.kr/api/list.json?crtfc_key=${KEY}&pblntf_ty=${ty}&bgn_de=${bgn}&end_de=${end}&page_count=100&page_no=${no}`, { signal: AbortSignal.timeout(20_000) });
    const j = await res.json() as { status: string; message: string; total_page?: number; list?: typeof found };
    if (j.status !== "000" && j.status !== "013") throw new Error(`list ${j.status} ${j.message}`);
    found.push(...(j.list ?? []));
    return j.total_page ?? 0;
  };
  const more: Array<() => Promise<void>> = [];
  const windows = [0, 90, 180].map((d) => [daysAgo(d + 89), daysAgo(d)]);
  await pool(windows.flatMap(([b, e]) => ["B", "C"].map((ty) => async () => {
    const pages = await page(ty, b, e, 1);
    for (let p = 2; p <= Math.min(pages, 12); p++) more.push(async () => { await page(ty, b, e, p); });
  })));
  await pool(more);
  return found;
}

async function main() {
  if (!KEY) throw new Error("OPENDART_API_KEY is not set");
  const server = new McpServer({ name: "live", version: "0" });
  registerAllTools(server);
  const client = new Client({ name: "live", version: "0" });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(st), client.connect(ct)]);

  const filings = await recentFilings();
  const { tools } = await client.listTools();
  const report: Array<{ name: string; grade: string; detail: string }> = [];

  await pool(tools.filter((t) => !SKIP.has(t.name)).map((t) => async () => {
    const name = t.name.replace("opendart_", "");
    const props = (t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
    let argSets: Array<Record<string, unknown>>;
    let sample = "";
    if (name === "xbrl_taxonomy") argSets = [{ sj_div: "BS1" }];
    else if (props.bgn_de) {
      const corps = [...new Set(filings.filter((f) => REPORT_NAME[name]?.test(f.report_nm.replace(/\s/g, ""))).map((f) => f.corp_code))];
      sample = ` (해당 공시를 낸 회사 ${corps.length}곳)`;
      argSets = (corps.length ? corps.slice(0, 3) : ["00126380"]).map((corp_code) => ({ corp_code, bgn_de: daysAgo(365), end_de: daysAgo(0) }));
    } else if (props.bsns_year) {
      argSets = (name.startsWith("multi") ? ["00126380,00164779"] : PERIODIC_CORPS).map((corp_code) => ({ corp_code, bsns_year: YEAR, reprt_code: "11011" }));
    } else argSets = [{ corp_code: "00126380" }];

    const filled = new Map<string, boolean>();
    let rows = 0, error = "";
    for (const args of argSets) {
      const r = await client.callTool({ name: t.name, arguments: args });
      const text = (r.content as Array<{ text: string }>)[0].text;
      if (r.isError) { error = text.slice(0, 200); continue; }
      const cells = (l: string) => l.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());
      let head: string[] | null = null;
      for (const line of text.split("\n")) {
        if (!line.startsWith("|")) { head = null; continue; }
        const c = cells(line);
        if (!head) { head = c; for (const h of c) if (!filled.has(h)) filled.set(h, false); continue; }
        if (c.every((x) => /^-{3,}$/.test(x))) continue;
        rows++;
        if (c.length !== head.length) { error = `행이 깨짐: ${line.slice(0, 120)}`; continue; }
        c.forEach((v, i) => { if (v && v !== "-") filled.set(head![i], true); });
      }
    }
    const empty = [...filled].filter(([, v]) => !v).map(([h]) => h);
    const grade = error ? "ERR" : rows === 0 ? "NONE" : empty.length ? "PART" : "ok";
    report.push({ name, grade, detail: error || `${rows}행${sample}${empty.length ? ` 빈 열 ${empty.length}/${filled.size}: ${empty.join(", ")}` : ""}` });
  }));

  const order = ["ERR", "NONE", "PART", "ok"];
  report.sort((a, b) => order.indexOf(a.grade) - order.indexOf(b.grade) || a.name.localeCompare(b.name));
  for (const r of report) console.log(`${r.grade.padEnd(4)} ${r.name} ${r.detail}`);
  console.log(`\n${order.map((g) => `${g} ${report.filter((r) => r.grade === g).length}`).join(" / ")} (총 ${report.length})`);
  process.exit(report.some((r) => r.grade === "ERR") ? 1 : 0);
}

main().catch((e) => { console.error(String(e).replaceAll(KEY || "\0", "***")); process.exit(1); });
