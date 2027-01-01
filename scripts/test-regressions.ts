/**
 * Key isolation (through the real HTTP route), company search, 연결/별도
 * filtering, document paging and search. fetch is stubbed — no key, no network.
 *
 * Usage: npm run test:regressions
 */
import { createHash } from "crypto";
import { zipSync, strToU8 } from "fflate";
import { GET, DELETE, POST } from "../app/api/mcp/route";
import { searchCompanies, getListedCorpIndex } from "../lib/opendart/cache";
import { parseDocument, findInDocument, findSection, getSectionText } from "../lib/opendart/document-parser";
import { pickFsDiv } from "../lib/tools/financial";
import { latestReports } from "../lib/tools/shareholding";
import { OpenDartError } from "../lib/opendart/errors";

delete process.env.OPENDART_API_KEY;
// The sections below use made-up keys; the owner-only lock has its own section
process.env.ALLOWED_KEY_SHA256 = "any";

let failures = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) console.log(`      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`);
}

const BODY = Array.from({ length: 20000 }, (_, i) => String(i).padStart(6, "0")).join("");
const used: Array<{ corp: string | null; key: string | null }> = [];
let companyCls: Record<string, string> = {};
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input));
  const corp = url.searchParams.get("corp_code");
  used.push({ corp, key: url.searchParams.get("crtfc_key") });
  // Uneven delays so concurrent requests overlap and finish out of order
  await new Promise((r) => setTimeout(r, Math.random() * 15));
  if (url.pathname.endsWith("document.xml")) {
    const z = zipSync({ [`${url.searchParams.get("rcept_no")}.xml`]: strToU8(`<DOCUMENT><DOCUMENT-NAME>보고서</DOCUMENT-NAME><SECTION-1><TITLE>1. 본문</TITLE><P>${BODY}</P></SECTION-1></DOCUMENT>`) });
    return new Response(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer);
  }
  if (corp && companyCls[corp]) return new Response(JSON.stringify({ status: "000", message: "정상", corp_cls: companyCls[corp] }));
  return new Response(JSON.stringify({ status: "013", message: "조회된 데이타가 없습니다." }));
}) as typeof fetch;

async function post(key: string | null, name: string, args: Record<string, unknown>) {
  const res = await POST(new Request(`http://localhost/api/mcp${key ? `?opendart_key=${key}` : ""}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  }));
  const t = await res.text();
  const line = t.split("\n").find((l) => l.startsWith("data:"));
  const r = JSON.parse(line ? line.slice(5) : t).result;
  return { text: r.content[0].text as string, isError: !!r.isError };
}

async function main() {
  // mcp-handler's verbose logging drowns the results
  const log = console.log;

  log("=== one user's key never serves another ===");
  const withKey = await post("KEY_A", "opendart_get_company_info", { corp_code: "00000001" });
  check("request with a key reaches DART with it", [withKey.isError, used.at(-1)?.key], [false, "KEY_A"]);
  const n = used.length;
  const without = await post(null, "opendart_get_company_info", { corp_code: "00000002" });
  check("next request without a key is refused, DART not called", [without.isError, used.length - n], [true, 0]);
  const set = await post(null, "set_api_key", { api_key: "KEY_CHAT" });
  check("set_api_key stores nothing and says so", [set.isError, set.text.includes("저장하지 않았습니다")], [true, true]);
  check("…so the next caller still has no key", (await post(null, "opendart_get_company_info", { corp_code: "00000003" })).isError, true);

  used.length = 0;
  await Promise.all(Array.from({ length: 60 }, (_, i) => post(`KEY_${i}`, "opendart_get_company_info", { corp_code: String(10000000 + i) })));
  check("60 overlapping requests each use their own key", used.filter((u) => u.key !== `KEY_${Number(u.corp) - 10000000}`).length, 0);
  check("…and all 60 reached DART", used.length, 60);

  log("\n=== only the owner's key gets in ===");
  const knock = async (query: string, method: "initialize" | "tools/list" | "tools/call", handler = POST, verb = "POST", extra: Record<string, string> = {}) => {
    const before = used.length;
    const params = method === "tools/call" ? { name: "opendart_get_company_info", arguments: { corp_code: "00000009", api_key: "OWNER" } }
      : method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } : {};
    const res = await handler(new Request(`http://localhost/api/mcp${query}`, {
      method: verb,
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...extra },
      ...(verb === "POST" ? { body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) } : {}),
    }));
    await res.text();
    return [res.status, used.length - before];
  };
  delete process.env.ALLOWED_KEY_SHA256;
  for (const m of ["initialize", "tools/list", "tools/call"] as const) {
    check(`default lock: ${m} with no key or another key → 403, DART not called`,
      [await knock("", m), await knock(`?opendart_key=${"0".repeat(40)}`, m), await knock("?opendart_key=", m)], [[403, 0], [403, 0], [403, 0]]);
  }
  check("GET and DELETE are locked too", [await knock("", "tools/list", GET, "GET"), await knock("", "tools/list", DELETE, "DELETE")], [[403, 0], [403, 0]]);
  process.env.ALLOWED_KEY_SHA256 = ` ${createHash("sha256").update("OWNER").digest("hex").toUpperCase()} , ${"a".repeat(64)}`;
  check("an allowed key gets in", await knock("?opendart_key=OWNER", "tools/call"), [200, 1]);
  check("a second opendart_key can't smuggle another key in", await knock("?opendart_key=X&opendart_key=OWNER", "tools/call"), [403, 0]);
  check("the hash itself is not a key", await knock(`?opendart_key=${createHash("sha256").update("OWNER").digest("hex")}`, "tools/call"), [403, 0]);
  const head = (h: Record<string, string>, query = "") => knock(query, "tools/call", POST, "POST", h);
  check("the key is accepted from x-api-key and from Authorization: Bearer",
    [await head({ "x-api-key": "OWNER" }), await head({ authorization: "Bearer OWNER" }), await head({ authorization: "bearer  OWNER " }), await head({ "x-api-key": "OWNER" }, "?opendart_key=")],
    [[200, 1], [200, 1], [200, 1], [200, 1]]);
  check("…and it is the key DART gets", used.at(-1)?.key, "OWNER");
  check("a wrong key in a header is locked out", [await head({ "x-api-key": "X" }), await head({ authorization: "Bearer X" }), await head({ authorization: "OWNER" }), await head({ authorization: "Basic OWNER" })], [[403, 0], [403, 0], [403, 0], [403, 0]]);
  check("the URL key wins: a header can't rescue a wrong one", await head({ "x-api-key": "OWNER" }, "?opendart_key=X"), [403, 0]);
  process.env.ALLOWED_KEY_SHA256 = "";
  check("an empty setting stays locked for headers", await head({ "x-api-key": "OWNER" }), [403, 0]);
  check("an empty setting stays locked", await knock("?opendart_key=OWNER", "tools/call"), [403, 0]);
  process.env.ALLOWED_KEY_SHA256 = "any";

  log("\n=== oversized and malformed requests are refused at once ===");
  const send = (body: string) => POST(new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "content-length": String(body.length) },
    body,
  }));
  check("over 256 KB → 413", (await send(JSON.stringify({ q: "a".repeat(300_000) }))).status, 413);
  check("broken JSON → 400", (await send("{bad")).status, 400);
  const t0 = Date.now();
  await searchCompanies("가나".repeat(50_000), undefined, 10);
  check("a 100,000-character query returns within 2s", Date.now() - t0 < 2000, true);

  log("\n=== company search ===");
  const idx = getListedCorpIndex();
  const top = async (q: string) => (await searchCompanies(q, undefined, 10))[0]?.corp_name;
  for (const name of ["카카오", "셀트리온", "SK", "LS", "GS", "효성", "신세계", "대상"]) check(`"${name}" finds itself first`, await top(name), name);
  check("abbreviations", await Promise.all(["삼전", "현차", "현대차", "엘지전자", "현중", "한전"].map(top)), ["삼성전자", "현대자동차", "현대자동차", "LG전자", "HD현대중공업", "한국전력공사"]);
  check("typo tolerance", await top("셀트리옹"), "셀트리온");
  check("chosung", await top("ㅎㄷㅈㄷㅊ"), "현대자동차");
  const sample = [...idx.byCorp].filter((_, i) => i % 9 === 0);
  let lost = 0;
  for (const [code, v] of sample) if (!(await searchCompanies(v.name, undefined, 10)).some((r) => r.corp_code === code)) lost++;
  check(`every 9th listed company (${sample.length}) is found by its own name`, lost, 0);

  log("\n=== phase2: names shared by a delisted company ===");
  const [oldC, newC] = idx.byName.get("우리금융지주")!;
  companyCls = { [oldC]: "E", [newC]: "Y" };
  const p2 = async (items: string) => (await post("K", "opendart_phase2_screen", { items, year: 2026, quarter: 2, output: "all" })).text;
  const one = await p2("우리금융지주, SIMPAC");
  check("우리금융지주 → the listed one; SIMPAC isn't taken for a stock code", [one.includes("코드 변환 실패"), one.includes("대상 2 |")], [false, true]);
  const order = async (key: string | null, limit: number) => {
    const { text } = await post(key, "opendart_search_company", { query: "우리금융지주", limit });
    return { codes: [...text.matchAll(/\| (\d{8}) \|/g)].map((m) => m[1]), text };
  };
  const s = await order("K", 10);
  check("search puts the listed one first and marks the other", [s.codes[0], s.text.includes("현재 비상장")], [newC, true]);
  check("…even with limit=1", (await order("K", 1)).codes, [newC]);
  const noKey = await order(null, 10);
  check("without a key the search still works, and says it couldn't check", [noKey.codes.includes(newC), noKey.text.includes("확인하지 못했습니다")], [true, true]);
  companyCls = { [oldC]: "E", [newC]: "E" };
  check("neither listed → reported, not guessed", (await p2("우리금융지주")).includes("코드 변환 실패: 우리금융지주"), true);

  log("\n=== 연결/별도 ===");
  const rows = [{ corp_code: "1", fs_div: "CFS" }, { corp_code: "1", fs_div: "OFS" }, { corp_code: "2", fs_div: "OFS" }];
  const cfs = pickFsDiv(rows, "CFS", { "2": "별도만" });
  check("CFS keeps 연결; a company with only 별도 stays, and is named", [cfs.items.map((r) => `${r.corp_code}${r.fs_div}`), cfs.note.includes("별도만")], [["1CFS", "2OFS"], true]);
  check("OFS keeps 별도, no note", [pickFsDiv(rows, "OFS").items.length, pickFsDiv(rows, "OFS").note], [2, ""]);

  log("\n=== ownership reports ===");
  const many = Array.from({ length: 250 }, (_, i) => ({ rcept_no: String(20250000000000 + i) }));
  const latest = latestReports(many);
  check("newest 200 of 250, and says so", [latest.items.length, latest.items[0].rcept_no, latest.note.includes("250건 중 최신 200건")], [200, "20250000000249", true]);

  log("\n=== document paging at the ceiling loses nothing ===");
  for (const max_chars of [20000, 49900, 50000]) {
    let offset = 0, got = "", pages = 0, over = false;
    for (; pages < 20; pages++) {
      const { text } = await post("K", "opendart_get_document", { rcept_no: "20240101000001", mode: "section", section: "1", max_chars, offset });
      over ||= text.length > 50000;
      got += text.match(/\d{200,}/)?.[0] ?? "";
      const next = text.match(/이어서 보려면 offset=(\d+)/);
      if (!next) break;
      offset = Number(next[1]);
    }
    check(`max_chars=${max_chars}: pages join back to the original, each within 50,000`, [got === BODY, over], [true, false]);
  }

  log("\n=== document search ===");
  const many75 = findInDocument(parseDocument(`<D><SECTION-1><TITLE>A</TITLE><P>${"충당부채 ".repeat(75)}</P></SECTION-1></D>`), "충당부채", 15);
  check("counts every hit, not just the first 20", [many75.groups[0].count, many75.totalHits], [75, 75]);
  const bare = parseDocument("<D><P>머리말</P><P>충당부채 내용</P></D>");
  const hit = findInDocument(bare, "충당부채", 15).groups[0];
  check("a filing without titles is searchable, and the hit is readable as section 0",
    getSectionText(bare, findSection(bare, String(hit?.sectionIndex))!).slice(hit?.offsets[0]), "충당부채 내용");
  const pre = findInDocument(parseDocument("<D><P>충당부채 머리말</P><SECTION-1><TITLE>A</TITLE><P>본문</P></SECTION-1></D>"), "충당부채", 15);
  check("text before the first title is searched", pre.groups.map((g) => g.sectionIndex), [0]);

  log("\n=== DART status codes ===");
  check("800 is maintenance, not a quota", [new OpenDartError("800", "x").message.includes("점검"), new OpenDartError("800", "x").message.includes("한도")], [true, false]);
  check("DART's own message is kept", new OpenDartError("100", "x", "필수값(idx_cl_code)이 누락되었습니다.").message.includes("idx_cl_code"), true);

  log(`\n${failures === 0 ? "ALL PASSED" : `${failures} FAILURE(S)`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error("CRASH:", e); process.exit(1); });
