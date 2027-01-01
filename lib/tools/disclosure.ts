import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getJson, resolveApiKey } from "@/lib/opendart/client";
import { formatApiError, isNoData } from "@/lib/opendart/errors";
import { formatGenericTableMd, formatTotalSharesMd, type TableColumn } from "@/lib/opendart/formatters";

const periodicParams = z.strictObject({
  corp_code: z.string().length(8).describe("8-digit company code"),
  bsns_year: z.string().regex(/^\d{4}$/).describe(
    "Fiscal year the report COVERS (YYYY). '2025년 사업보고서' → bsns_year='2025'. Do NOT subtract 1 from the year the user mentions."
  ),
  reprt_code: z.enum(["11011", "11012", "11013", "11014"]).describe(
    "11011=Annual, 11012=Semi-annual, 11013=Q1, 11014=Q3"
  ),
  api_key: z.string().optional().describe("Optional: your own OpenDART API key"),
});

const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

function registerPeriodicTool(server: McpServer, { name, title, description, endpoint, columns }: PeriodicTool) {
  server.registerTool(
    name,
    { title, description, inputSchema: periodicParams, annotations },
    async (params) => {
      try {
        const key = resolveApiKey(params.api_key);
        const data = await getJson(endpoint, {
          corp_code: params.corp_code,
          bsns_year: params.bsns_year,
          reprt_code: params.reprt_code,
        }, key);

        if (isNoData(data.status as string)) {
          return { content: [{ type: "text" as const, text: `No data found. / 데이터 없음 (${endpoint})` }] };
        }

        const items = data.list as Array<Record<string, unknown>>;
        const md = typeof columns === "function" ? columns(items, title) : formatGenericTableMd(items, title, columns);
        return { content: [{ type: "text" as const, text: md }] };
      } catch (err) {
        return { content: [{ type: "text" as const, text: formatApiError(err) }], isError: true };
      }
    }
  );
}

export interface PeriodicTool {
  name: string;
  title: string;
  description: string;
  endpoint: string;
  columns: TableColumn[] | ((items: Array<Record<string, unknown>>, title: string) => string);
}

/**
 * Endpoint and field names are checked against DART's published spec by
 * scripts/test-dart-spec.ts: a wrong name doesn't fail at runtime, it renders "-".
 */
export const PERIODIC_TOOLS: PeriodicTool[] = [
  // --- Shareholders ---
  {
    name: "opendart_largest_shareholder", title: "최대주주 현황 (Largest Shareholder)",
    description: "Get largest shareholder status including name, ownership ratio, and relationship.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "hyslrSttus",
    columns: [{ key: "nm", label: "성명" }, { key: "relate", label: "관계" }, { key: "stock_knd", label: "주식종류" }, { key: "bsis_posesn_stock_co", label: "기초주식수" }, { key: "trmend_posesn_stock_co", label: "기말주식수" }, { key: "trmend_posesn_stock_qota_rt", label: "지분율(%)" }],
  },

  {
    name: "opendart_largest_shareholder_change", title: "최대주주 변동 (Shareholder Change)",
    description: "Get changes in the largest shareholder.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "hyslrChgSttus",
    columns: [{ key: "change_on", label: "변동일" }, { key: "mxmm_shrholdr_nm", label: "최대주주명" }, { key: "posesn_stock_co", label: "소유주식수" }, { key: "qota_rt", label: "지분율(%)" }, { key: "change_cause", label: "변동사유" }],
  },

  {
    name: "opendart_minority_shareholder", title: "소액주주 현황 (Minority Shareholder)",
    description: "Get minority/small shareholder status.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "mrhlSttus",
    columns: [{ key: "se", label: "구분" }, { key: "shrholdr_co", label: "주주수" }, { key: "shrholdr_tot_co", label: "전체주주수" }, { key: "shrholdr_rate", label: "비율(%)" }, { key: "hold_stock_co", label: "보유주식수" }, { key: "stock_tot_co", label: "발행주식총수" }, { key: "hold_stock_rate", label: "보유비율(%)" }],
  },

  // --- Executives & Employees ---
  {
    name: "opendart_executive_status", title: "임원 현황 (Executive Status)",
    description: "Get executive/director roster with positions and compensation.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "exctvSttus",
    columns: [{ key: "nm", label: "성명" }, { key: "sexdstn", label: "성별" }, { key: "birth_ym", label: "출생년월" }, { key: "ofcps", label: "직위" }, { key: "rgist_exctv_at", label: "등기여부" }, { key: "fte_at", label: "상근여부" }, { key: "chrg_job", label: "담당업무" }],
  },

  {
    name: "opendart_employee_status", title: "직원 현황 (Employee Status)",
    description: "Get employee headcount, average tenure, and average salary.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "empSttus",
    columns: [{ key: "fo_bbm", label: "사업부문" }, { key: "sexdstn", label: "성별" }, { key: "rgllbr_co", label: "정규직" }, { key: "cnttk_co", label: "계약직" }, { key: "sm", label: "합계" }, { key: "avrg_cnwk_sdytrn", label: "평균근속(년)" }, { key: "fyer_salary_totamt", label: "연간급여총액" }, { key: "jan_salary_am", label: "1인평균급여" }, { key: "rm", label: "비고" }],
  },

  {
    name: "opendart_outside_director", title: "사외이사 현황 (Outside Director Status)",
    description: "Get board size and outside-director headcount with appointments, dismissals and resignations. 개인별 명단은 opendart_executive_status.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "outcmpnyDrctrNdChangeSttus",
    columns: [{ key: "drctr_co", label: "이사 수" }, { key: "otcmp_drctr_co", label: "사외이사 수" }, { key: "apnt", label: "선임" }, { key: "rlsofc", label: "해임" }, { key: "mdstrm_resig", label: "중도퇴임" }],
  },

  // --- Compensation ---
  {
    name: "opendart_individual_compensation", title: "이사/감사 개인별 보수 (Individual Compensation)",
    description: "Get director and auditor individual compensation.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "hmvAuditIndvdlBySttus",
    columns: [{ key: "nm", label: "성명" }, { key: "ofcps", label: "직위" }, { key: "mendng_totamt", label: "보수총액" }, { key: "mendng_totamt_ct_incls_mendng", label: "보수총액에 포함되지 않은 보수" }],
  },

  {
    name: "opendart_total_compensation", title: "이사/감사 전체 보수 (Total Compensation)",
    description: "Get aggregate director and auditor compensation.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "hmvAuditAllSttus",
    columns: [{ key: "nmpr", label: "인원수" }, { key: "mendng_totamt", label: "보수총액" }, { key: "jan_avrg_mendng_am", label: "1인당평균보수" }, { key: "rm", label: "비고" }],
  },

  {
    name: "opendart_top5_compensation", title: "보수 상위 5인 (Top 5 Compensation)",
    description: "Get individual compensation for top 5 highest-paid executives (500M+ KRW).\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "indvdlByPay",
    columns: [{ key: "nm", label: "성명" }, { key: "ofcps", label: "직위" }, { key: "mendng_totamt", label: "보수총액" }, { key: "mendng_totamt_ct_incls_mendng", label: "보수총액에 포함되지 않은 보수" }],
  },

  {
    name: "opendart_unregistered_exec_compensation", title: "미등기임원 보수 (Unregistered Exec Compensation)",
    description: "Get unregistered executive compensation.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "unrstExctvMendngSttus",
    columns: [{ key: "se", label: "구분" }, { key: "nmpr", label: "인원수" }, { key: "fyer_salary_totamt", label: "연간급여총액" }, { key: "jan_salary_am", label: "1인평균급여" }, { key: "rm", label: "비고" }],
  },

  {
    name: "opendart_compensation_approval", title: "보수 승인 총액 (Compensation Approval)",
    description: "Get approved compensation total amounts.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "drctrAdtAllMendngSttusGmtsckConfmAmount",
    columns: [{ key: "se", label: "구분" }, { key: "nmpr", label: "인원수" }, { key: "gmtsck_confm_amount", label: "주주총회 승인금액" }, { key: "rm", label: "비고" }],
  },

  // --- Shares & Treasury ---
  {
    name: "opendart_total_shares", title: "주식 총수 (Total Shares)",
    description: "Get share counts by class (보통주·우선주·합계): 발행할 주식의 총수(authorized, isu_stock_totqy), 발행주식의 총수(issued, istc_totqy), 자기주식수(tesstk_co), 유통주식수(distb_stock_co).\n시가총액·주당 지표에는 '발행주식의 총수'를 쓸 것 — '발행할 주식의 총수'는 정관상 수권주식수다.\n합계는 원문 값 그대로이며, 보통+우선과 다르면 비고에 '원문 합계 불일치'.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "stockTotqySttus",
    columns: formatTotalSharesMd,
  },

  {
    name: "opendart_stock_issuance_status", title: "증자/감자 현황 (Stock Issuance Status)",
    description: "Get capital increase/decrease details.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "irdsSttus",
    columns: [{ key: "isu_dcrs_de", label: "변동일" }, { key: "isu_dcrs_stle", label: "발행/감소형태" }, { key: "isu_dcrs_stock_knd", label: "주식종류" }, { key: "isu_dcrs_qy", label: "수량" }, { key: "isu_dcrs_mstvdv_fval_amount", label: "주당 액면가액" }, { key: "isu_dcrs_mstvdv_amount", label: "주당 가액" }],
  },

  {
    name: "opendart_treasury_stock", title: "자기주식 (Treasury Stock)",
    description: "Get treasury stock acquisition and disposal status.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "tesstkAcqsDspsSttus",
    columns: [{ key: "acqs_mth1", label: "취득방법" }, { key: "acqs_mth2", label: "중분류" }, { key: "acqs_mth3", label: "소분류" }, { key: "stock_knd", label: "주식종류" }, { key: "bsis_qy", label: "기초수량" }, { key: "change_qy_acqs", label: "취득수량" }, { key: "change_qy_dsps", label: "처분수량" }, { key: "change_qy_incnr", label: "소각수량" }, { key: "trmend_qy", label: "기말수량" }],
  },

  // --- Audit ---
  {
    name: "opendart_auditor_opinion", title: "감사인/감사의견 (Auditor Opinion)",
    description: "Get external auditor name and audit opinion.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "accnutAdtorNmNdAdtOpinion",
    columns: [{ key: "bsns_year", label: "사업연도" }, { key: "adtor", label: "감사인" }, { key: "adt_opinion", label: "감사의견" }, { key: "adt_reprt_spcmnt_matter", label: "특기사항" }, { key: "emphs_matter", label: "강조사항" }, { key: "core_adt_matter", label: "핵심감사사항" }],
  },

  {
    name: "opendart_audit_service_contract", title: "회계감사 계약 (Audit Service Contract)",
    description: "Get audit service engagement status.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "adtServcCnclsSttus",
    columns: [{ key: "bsns_year", label: "사업연도" }, { key: "adtor", label: "감사인" }, { key: "cn", label: "내용" }, { key: "mendng", label: "보수" }, { key: "tot_reqre_time", label: "총소요시간" }, { key: "adt_cntrct_dtls_mendng", label: "계약 보수" }, { key: "adt_cntrct_dtls_time", label: "계약 시간" }, { key: "real_exc_dtls_mendng", label: "실제 보수" }, { key: "real_exc_dtls_time", label: "실제 시간" }],
  },

  {
    name: "opendart_non_audit_service", title: "비감사 서비스 (Non-Audit Service)",
    description: "Get non-audit service engagement details.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "accnutAdtorNonAdtServcCnclsSttus",
    columns: [{ key: "bsns_year", label: "사업연도" }, { key: "cntrct_cncls_de", label: "계약체결일" }, { key: "servc_cn", label: "용역내용" }, { key: "servc_exc_pd", label: "수행기간" }, { key: "servc_mendng", label: "보수" }, { key: "rm", label: "비고" }],
  },

  // --- Investments ---
  {
    name: "opendart_investment_in_others", title: "타법인 출자 현황 (Investment in Others)",
    description: "Get investments in other corporations.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "otrCprInvstmntSttus",
    columns: [{ key: "inv_prm", label: "법인명" }, { key: "frst_acqs_de", label: "최초취득일" }, { key: "invstmnt_purps", label: "출자목적" }, { key: "frst_acqs_amount", label: "최초취득금액" }, { key: "bsis_blce_qy", label: "기초잔액수량" }, { key: "trmend_blce_qy", label: "기말잔액수량" }, { key: "trmend_blce_qota_rt", label: "기말지분율(%)" }],
  },

  // --- Debt Securities ---
  {
    name: "opendart_debt_securities", title: "채무증권 발행실적 (Debt Securities Issued)",
    description: "Get debt security issuance records.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "detScritsIsuAcmslt",
    columns: [{ key: "isu_cmpny", label: "발행회사" }, { key: "scrits_knd_nm", label: "증권종류" }, { key: "isu_mth_nm", label: "발행방법" }, { key: "isu_de", label: "발행일" }, { key: "facvalu_totamt", label: "권면총액" }, { key: "intrt", label: "이자율" }, { key: "evl_grad_instt", label: "평가등급" }, { key: "mtd", label: "만기일" }, { key: "repy_at", label: "상환여부" }, { key: "mngt_cmpny", label: "주관회사" }],
  },

  {
    name: "opendart_commercial_paper", title: "기업어음 잔액 (Commercial Paper Balance)",
    description: "Get corporate note outstanding balance.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "entrprsBilScritsNrdmpBlce",
    columns: [{ key: "remndr_exprtn1", label: "구분" }, { key: "remndr_exprtn2", label: "발행방법" }, { key: "sm", label: "합계" }, { key: "de10_below", label: "10일 이하" }, { key: "de10_excess_de30_below", label: "10~30일" }, { key: "de30_excess_de90_below", label: "30~90일" }, { key: "de90_excess_de180_below", label: "90~180일" }, { key: "de180_excess_yy1_below", label: "180일~1년" }, { key: "yy1_excess_yy2_below", label: "1~2년" }, { key: "yy2_excess_yy3_below", label: "2~3년" }, { key: "yy3_excess", label: "3년 초과" }],
  },

  {
    name: "opendart_short_term_bond", title: "단기사채 잔액 (Short-term Bond Balance)",
    description: "Get short-term bond outstanding balance.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "srtpdPsndbtNrdmpBlce",
    columns: [{ key: "remndr_exprtn1", label: "구분" }, { key: "remndr_exprtn2", label: "발행방법" }, { key: "sm", label: "합계" }, { key: "de10_below", label: "10일 이하" }, { key: "de10_excess_de30_below", label: "10~30일" }, { key: "de30_excess_de90_below", label: "30~90일" }, { key: "de90_excess_de180_below", label: "90~180일" }, { key: "de180_excess_yy1_below", label: "180일~1년" }, { key: "isu_lmt", label: "발행한도" }, { key: "remndr_lmt", label: "잔여한도" }],
  },

  {
    name: "opendart_corporate_bond", title: "회사채 잔액 (Corporate Bond Balance)",
    description: "Get corporate bond outstanding balance.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "cprndNrdmpBlce",
    columns: [{ key: "remndr_exprtn1", label: "구분" }, { key: "remndr_exprtn2", label: "발행방법" }, { key: "sm", label: "합계" }, { key: "yy1_below", label: "1년 이하" }, { key: "yy1_excess_yy2_below", label: "1~2년" }, { key: "yy2_excess_yy3_below", label: "2~3년" }, { key: "yy3_excess_yy4_below", label: "3~4년" }, { key: "yy4_excess_yy5_below", label: "4~5년" }, { key: "yy5_excess_yy10_below", label: "5~10년" }, { key: "yy10_excess", label: "10년 초과" }],
  },

  {
    name: "opendart_new_capital_securities", title: "신종자본증권 잔액 (New Capital Securities Balance)",
    description: "Get hybrid security outstanding balance.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "newCaplScritsNrdmpBlce",
    columns: [{ key: "remndr_exprtn1", label: "구분" }, { key: "remndr_exprtn2", label: "발행방법" }, { key: "sm", label: "합계" }, { key: "yy1_below", label: "1년 이하" }, { key: "yy1_excess_yy5_below", label: "1~5년" }, { key: "yy5_excess_yy10_below", label: "5~10년" }, { key: "yy10_excess_yy15_below", label: "10~15년" }, { key: "yy15_excess_yy20_below", label: "15~20년" }, { key: "yy20_excess_yy30_below", label: "20~30년" }, { key: "yy30_excess", label: "30년 초과" }],
  },

  {
    name: "opendart_contingent_capital", title: "조건부자본증권 잔액 (Contingent Capital Balance)",
    description: "Get contingent capital security outstanding balance.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "cndlCaplScritsNrdmpBlce",
    columns: [{ key: "remndr_exprtn1", label: "구분" }, { key: "remndr_exprtn2", label: "발행방법" }, { key: "sm", label: "합계" }, { key: "yy1_below", label: "1년 이하" }, { key: "yy1_excess_yy2_below", label: "1~2년" }, { key: "yy2_excess_yy3_below", label: "2~3년" }, { key: "yy3_excess_yy4_below", label: "3~4년" }, { key: "yy4_excess_yy5_below", label: "4~5년" }, { key: "yy5_excess_yy10_below", label: "5~10년" }, { key: "yy10_excess_yy20_below", label: "10~20년" }, { key: "yy20_excess_yy30_below", label: "20~30년" }, { key: "yy30_excess", label: "30년 초과" }],
  },

  // --- Fund Usage ---
  {
    name: "opendart_public_offering_fund", title: "공모자금 사용내역 (Public Offering Fund Usage)",
    description: "Get public offering proceeds usage details.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "pssrpCptalUseDtls",
    columns: [{ key: "se_nm", label: "구분" }, { key: "tm", label: "회차" }, { key: "pay_de", label: "납입일" }, { key: "pay_amount", label: "납입금액" }, { key: "rs_cptal_use_plan_useprps", label: "계획 용도" }, { key: "rs_cptal_use_plan_prcure_amount", label: "계획 금액" }, { key: "real_cptal_use_dtls_cn", label: "실제 사용내용" }, { key: "real_cptal_use_dtls_amount", label: "실제 사용금액" }, { key: "dffrnc_occrrnc_resn", label: "차이 사유" }],
  },

  {
    name: "opendart_private_placement_fund", title: "사모자금 사용내역 (Private Placement Fund Usage)",
    description: "Get private placement proceeds usage details.\nArgs: corp_code, bsns_year, reprt_code",
    endpoint: "prvsrpCptalUseDtls",
    columns: [{ key: "se_nm", label: "구분" }, { key: "tm", label: "회차" }, { key: "pay_de", label: "납입일" }, { key: "pay_amount", label: "납입금액" }, { key: "mtrpt_cptal_use_plan_useprps", label: "계획 용도" }, { key: "mtrpt_cptal_use_plan_prcure_amount", label: "계획 금액" }, { key: "real_cptal_use_dtls_cn", label: "실제 사용내용" }, { key: "real_cptal_use_dtls_amount", label: "실제 사용금액" }, { key: "dffrnc_occrrnc_resn", label: "차이 사유" }],
  },
];

export function registerDisclosureTools(server: McpServer) {
  for (const t of PERIODIC_TOOLS) registerPeriodicTool(server, t);
}
