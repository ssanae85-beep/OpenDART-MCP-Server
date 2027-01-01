import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getJson, resolveApiKey } from "@/lib/opendart/client";
import { formatApiError, isNoData } from "@/lib/opendart/errors";
import { formatGenericTableMd, RECEIPT_COLUMNS, type TableColumn } from "@/lib/opendart/formatters";

const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

function registerEventTool(server: McpServer, { name, title, description, endpoint, columns }: EventTool) {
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

        const items = data.list as Array<Record<string, unknown>>;
        const md = formatGenericTableMd(items, title, [...RECEIPT_COLUMNS, ...columns]);
        return { content: [{ type: "text" as const, text: md }] };
      } catch (err) {
        return { content: [{ type: "text" as const, text: formatApiError(err) }], isError: true };
      }
    }
  );
}

export interface EventTool {
  name: string;
  title: string;
  description: string;
  endpoint: string;
  columns: TableColumn[];
}

/**
 * Endpoint and field names are checked against DART's published spec by
 * scripts/test-dart-spec.ts: a wrong name doesn't fail at runtime, it renders "-".
 * 주식배당결정 has no API in that spec, so there is no tool for it.
 */
export const EVENT_TOOLS: EventTool[] = [
  {
    name: "opendart_capital_increase", title: "유상증자 결정 (Paid Capital Increase)",
    description: "Get paid-in capital increase decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "piicDecsn",
    columns: [{ key: "ic_mthn", label: "증자방식" }, { key: "nstk_ostk_cnt", label: "신주 보통주수" }, { key: "nstk_estk_cnt", label: "신주 기타주식수" }, { key: "fv_ps", label: "액면가" }, { key: "bfic_tisstk_ostk", label: "증자전 보통주총수" }, { key: "fdpp_op", label: "운영자금" }, { key: "fdpp_fclt", label: "시설자금" }, { key: "fdpp_bsninh", label: "영업양수자금" }, { key: "fdpp_dtrp", label: "채무상환자금" }, { key: "fdpp_ocsa", label: "타법인증권취득자금" }, { key: "fdpp_etc", label: "기타자금" }],
  },
  {
    name: "opendart_free_capital_increase", title: "무상증자 결정 (Free Capital Increase)",
    description: "Get free capital increase decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "fricDecsn",
    columns: [{ key: "nstk_ostk_cnt", label: "신주 보통주수" }, { key: "nstk_estk_cnt", label: "신주 기타주식수" }, { key: "nstk_ascnt_ps_ostk", label: "1주당 배정(보통주)" }, { key: "nstk_asstd", label: "신주배정기준일" }, { key: "nstk_lstprd", label: "상장예정일" }],
  },
  {
    name: "opendart_mixed_capital_increase", title: "유무상증자 결정 (Mixed Capital Increase)",
    description: "Get mixed paid/free capital increase decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "pifricDecsn",
    columns: [{ key: "piic_nstk_ostk_cnt", label: "유상 신주 보통주" }, { key: "piic_ic_mthn", label: "유상 증자방식" }, { key: "piic_fdpp_op", label: "운영자금" }, { key: "piic_fdpp_fclt", label: "시설자금" }, { key: "piic_fdpp_bsninh", label: "영업양수자금" }, { key: "piic_fdpp_dtrp", label: "채무상환자금" }, { key: "piic_fdpp_ocsa", label: "타법인증권취득자금" }, { key: "piic_fdpp_etc", label: "기타자금" }, { key: "fric_nstk_ostk_cnt", label: "무상 신주 보통주" }, { key: "fric_nstk_ascnt_ps_ostk", label: "무상 1주당 배정" }, { key: "fric_nstk_asstd", label: "무상 신주배정기준일" }],
  },
  {
    name: "opendart_capital_decrease", title: "감자 결정 (Capital Decrease)",
    description: "Get capital reduction decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "crDecsn",
    columns: [{ key: "crstk_ostk_cnt", label: "감자 보통주수" }, { key: "crstk_estk_cnt", label: "감자 기타주식수" }, { key: "cr_rt_ostk", label: "감자비율 보통주(%)" }, { key: "bfcr_cpt", label: "감자전 자본금" }, { key: "atcr_cpt", label: "감자후 자본금" }, { key: "cr_std", label: "감자기준일" }, { key: "cr_mth", label: "감자방법" }, { key: "cr_rs", label: "감자사유" }],
  },
  {
    name: "opendart_merger", title: "합병 결정 (Merger Decision)",
    description: "Get merger decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "cmpMgDecsn",
    columns: [{ key: "mgptncmp_cmpnm", label: "합병상대방" }, { key: "mgptncmp_rl_cmpn", label: "회사와의 관계" }, { key: "mg_rt", label: "합병비율" }, { key: "mg_stn", label: "합병형태" }, { key: "mg_mth", label: "합병방법" }, { key: "mg_pp", label: "합병목적" }],
  },
  {
    name: "opendart_division", title: "회사분할 결정 (Division Decision)",
    description: "Get corporate division decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "cmpDvDecsn",
    columns: [{ key: "dvfcmp_cmpnm", label: "분할설립회사" }, { key: "atdv_excmp_cmpnm", label: "존속회사" }, { key: "dv_rt", label: "분할비율" }, { key: "dv_mth", label: "분할방법" }, { key: "dv_trfbsnprt_cn", label: "이전 사업·재산" }, { key: "dvdt", label: "분할기일" }],
  },
  {
    name: "opendart_division_merger", title: "분할합병 결정 (Division-Merger Decision)",
    description: "Get corporate division-merger decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "cmpDvmgDecsn",
    columns: [{ key: "mgptncmp_cmpnm", label: "합병상대방" }, { key: "dvfcmp_cmpnm", label: "분할설립회사" }, { key: "dvmg_rt", label: "분할합병비율" }, { key: "mg_stn", label: "합병형태" }, { key: "dvmg_mth", label: "분할합병방법" }, { key: "dv_trfbsnprt_cn", label: "이전 사업·재산" }],
  },
  {
    name: "opendart_business_acquisition", title: "영업양수 결정 (Business Acquisition)",
    description: "Get business acquisition decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "bsnInhDecsn",
    columns: [{ key: "inh_bsn", label: "양수영업" }, { key: "inh_prc", label: "양수가액(원)" }, { key: "dlptn_cmpnm", label: "거래상대방" }, { key: "dlptn_rl_cmpn", label: "회사와의 관계" }, { key: "inh_pp", label: "양수목적" }, { key: "inh_prd_inh_std", label: "양수기준일" }],
  },
  {
    name: "opendart_business_transfer", title: "영업양도 결정 (Business Transfer)",
    description: "Get business transfer decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "bsnTrfDecsn",
    columns: [{ key: "trf_bsn", label: "양도영업" }, { key: "trf_prc", label: "양도가액(원)" }, { key: "dlptn_cmpnm", label: "거래상대방" }, { key: "dlptn_rl_cmpn", label: "회사와의 관계" }, { key: "trf_pp", label: "양도목적" }, { key: "trf_prd_trf_std", label: "양도기준일" }],
  },
  {
    name: "opendart_tangible_asset_acquisition", title: "유형자산 양수 결정 (Tangible Asset Acquisition)",
    description: "Get tangible asset acquisition decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "tgastInhDecsn",
    columns: [{ key: "ast_sen", label: "자산구분" }, { key: "ast_nm", label: "자산명" }, { key: "inhdtl_inhprc", label: "양수금액(원)" }, { key: "inhdtl_tast_vs", label: "총자산대비(%)" }, { key: "dlptn_cmpnm", label: "거래상대방" }, { key: "dlptn_rl_cmpn", label: "회사와의 관계" }, { key: "inh_pp", label: "양수목적" }, { key: "inh_prd_inh_std", label: "양수기준일" }],
  },
  {
    name: "opendart_tangible_asset_transfer", title: "유형자산 양도 결정 (Tangible Asset Transfer)",
    description: "Get tangible asset transfer decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "tgastTrfDecsn",
    columns: [{ key: "ast_sen", label: "자산구분" }, { key: "ast_nm", label: "자산명" }, { key: "trfdtl_trfprc", label: "양도금액(원)" }, { key: "trfdtl_tast_vs", label: "총자산대비(%)" }, { key: "dlptn_cmpnm", label: "거래상대방" }, { key: "dlptn_rl_cmpn", label: "회사와의 관계" }, { key: "trf_pp", label: "양도목적" }, { key: "trf_prd_trf_std", label: "양도기준일" }],
  },
  {
    name: "opendart_other_stock_acquisition", title: "타법인 주식 취득 결정 (Other Corp Stock Acquisition)",
    description: "Get other corporation stock acquisition decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "otcprStkInvscrInhDecsn",
    columns: [{ key: "iscmp_cmpnm", label: "발행회사" }, { key: "inhdtl_stkcnt", label: "양수주식수" }, { key: "inhdtl_inhprc", label: "양수금액(원)" }, { key: "inhdtl_ecpt_vs", label: "자기자본대비(%)" }, { key: "atinh_eqrt", label: "양수후 지분율(%)" }, { key: "dlptn_cmpnm", label: "거래상대방" }, { key: "dlptn_rl_cmpn", label: "회사와의 관계" }, { key: "inh_pp", label: "양수목적" }, { key: "inh_prd", label: "양수예정일" }],
  },
  {
    name: "opendart_other_stock_transfer", title: "타법인 주식 처분 결정 (Other Corp Stock Transfer)",
    description: "Get other corporation stock transfer decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "otcprStkInvscrTrfDecsn",
    columns: [{ key: "iscmp_cmpnm", label: "발행회사" }, { key: "trfdtl_stkcnt", label: "양도주식수" }, { key: "trfdtl_trfprc", label: "양도금액(원)" }, { key: "trfdtl_ecpt_vs", label: "자기자본대비(%)" }, { key: "attrf_eqrt", label: "양도후 지분율(%)" }, { key: "dlptn_cmpnm", label: "거래상대방" }, { key: "dlptn_rl_cmpn", label: "회사와의 관계" }, { key: "trf_pp", label: "양도목적" }, { key: "trf_prd", label: "양도예정일" }],
  },
  {
    name: "opendart_asset_transfer_putback", title: "자산양수도 (풋백옵션) (Asset Transfer/Putback)",
    description: "Get asset transfer and put-back option details.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "astInhtrfEtcPtbkOpt",
    columns: [{ key: "rp_rsn", label: "보고사유" }, { key: "ast_inhtrf_prc", label: "자산양수도 가액" }],
  },
  {
    name: "opendart_stock_exchange_transfer", title: "주식교환/이전 결정 (Stock Exchange Transfer)",
    description: "Get stock exchange and transfer decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "stkExtrDecsn",
    columns: [{ key: "extr_sen", label: "구분" }, { key: "extr_tgcmp_cmpnm", label: "대상법인" }, { key: "extr_tgcmp_rl_cmpn", label: "회사와의 관계" }, { key: "extr_rt", label: "교환·이전 비율" }, { key: "extr_stn", label: "형태" }, { key: "extr_pp", label: "목적" }, { key: "extrsc_extrdt", label: "교환·이전일" }],
  },
  {
    name: "opendart_treasury_acquisition_decision", title: "자기주식 취득 결정 (Treasury Stock Acquisition)",
    description: "Get treasury stock acquisition decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "tsstkAqDecsn",
    columns: [{ key: "aqpln_stk_ostk", label: "취득예정 보통주수" }, { key: "aqpln_stk_estk", label: "취득예정 기타주식수" }, { key: "aqpln_prc_ostk", label: "취득예정금액 보통주(원)" }, { key: "aqpln_prc_estk", label: "취득예정금액 기타주식(원)" }, { key: "aqexpd_bgd", label: "시작일" }, { key: "aqexpd_edd", label: "종료일" }, { key: "aq_mth", label: "취득방법" }, { key: "aq_pp", label: "취득목적" }],
  },
  {
    name: "opendart_disposal_treasury_stock", title: "자기주식 처분 결정 (Treasury Stock Disposal)",
    description: "Get treasury stock disposal decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "tsstkDpDecsn",
    columns: [{ key: "dppln_stk_ostk", label: "처분예정 보통주수" }, { key: "dppln_stk_estk", label: "처분예정 기타주식수" }, { key: "dpstk_prc_ostk", label: "주당 처분가격 보통주(원)" }, { key: "dppln_prc_ostk", label: "처분예정금액 보통주(원)" }, { key: "dppln_prc_estk", label: "처분예정금액 기타주식(원)" }, { key: "dpprpd_bgd", label: "시작일" }, { key: "dpprpd_edd", label: "종료일" }, { key: "dp_pp", label: "처분목적" }],
  },
  {
    name: "opendart_treasury_trust_contract", title: "자기주식신탁 체결 (Treasury Trust Contract)",
    description: "Get treasury stock trust contract decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "tsstkAqTrctrCnsDecsn",
    columns: [{ key: "ctr_prc", label: "계약금액(원)" }, { key: "ctr_pd_bgd", label: "시작일" }, { key: "ctr_pd_edd", label: "종료일" }, { key: "ctr_pp", label: "계약목적" }, { key: "ctr_cns_int", label: "계약체결기관" }],
  },
  {
    name: "opendart_treasury_trust_termination", title: "자기주식신탁 해지 (Treasury Trust Termination)",
    description: "Get treasury stock trust contract termination decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "tsstkAqTrctrCcDecsn",
    columns: [{ key: "ctr_prc_bfcc", label: "해지전 계약금액(원)" }, { key: "ctr_prc_atcc", label: "해지후 계약금액(원)" }, { key: "cc_pp", label: "해지목적" }, { key: "cc_int", label: "해지기관" }, { key: "cc_prd", label: "해지예정일" }, { key: "tp_rm_atcc", label: "신탁재산 반환방법" }],
  },
  {
    name: "opendart_convertible_bond", title: "전환사채 발행 결정 (Convertible Bond)",
    description: "Get convertible bond issuance decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "cvbdIsDecsn",
    columns: [{ key: "bd_tm", label: "회차" }, { key: "bd_knd", label: "사채종류" }, { key: "bd_fta", label: "권면총액(원)" }, { key: "cv_prc", label: "전환가액(원/주)" }, { key: "cv_rt", label: "전환비율(%)" }, { key: "cvisstk_cnt", label: "전환 주식수" }, { key: "cvisstk_tisstk_vs", label: "주식총수 대비(%)" }, { key: "bd_intr_ex", label: "표면이자율(%)" }, { key: "bd_intr_sf", label: "만기이자율(%)" }, { key: "bd_mtd", label: "만기일" }, { key: "cvrqpd_bgd", label: "전환청구 시작" }, { key: "cvrqpd_edd", label: "전환청구 종료" }, { key: "pymd", label: "납입일" }, { key: "fdpp_op", label: "운영자금" }, { key: "fdpp_fclt", label: "시설자금" }, { key: "fdpp_bsninh", label: "영업양수자금" }, { key: "fdpp_dtrp", label: "채무상환자금" }, { key: "fdpp_ocsa", label: "타법인증권취득자금" }, { key: "fdpp_etc", label: "기타자금" }],
  },
  {
    name: "opendart_bond_with_warrant", title: "신주인수권부사채 발행 결정 (Bond with Warrant)",
    description: "Get warrant bond issuance decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "bdwtIsDecsn",
    columns: [{ key: "bd_tm", label: "회차" }, { key: "bd_knd", label: "사채종류" }, { key: "bd_fta", label: "권면총액(원)" }, { key: "ex_prc", label: "행사가액(원/주)" }, { key: "ex_rt", label: "행사비율(%)" }, { key: "nstk_isstk_cnt", label: "행사 주식수" }, { key: "nstk_isstk_tisstk_vs", label: "주식총수 대비(%)" }, { key: "bd_intr_ex", label: "표면이자율(%)" }, { key: "bd_intr_sf", label: "만기이자율(%)" }, { key: "bd_mtd", label: "만기일" }, { key: "expd_bgd", label: "행사 시작" }, { key: "expd_edd", label: "행사 종료" }, { key: "pymd", label: "납입일" }, { key: "fdpp_op", label: "운영자금" }, { key: "fdpp_fclt", label: "시설자금" }, { key: "fdpp_bsninh", label: "영업양수자금" }, { key: "fdpp_dtrp", label: "채무상환자금" }, { key: "fdpp_ocsa", label: "타법인증권취득자금" }, { key: "fdpp_etc", label: "기타자금" }],
  },
  {
    name: "opendart_exchangeable_bond", title: "교환사채 발행 결정 (Exchangeable Bond)",
    description: "Get exchangeable bond issuance decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "exbdIsDecsn",
    columns: [{ key: "bd_tm", label: "회차" }, { key: "bd_knd", label: "사채종류" }, { key: "bd_fta", label: "권면총액(원)" }, { key: "extg", label: "교환대상" }, { key: "ex_prc", label: "교환가액(원/주)" }, { key: "ex_rt", label: "교환비율(%)" }, { key: "extg_stkcnt", label: "교환 주식수" }, { key: "extg_tisstk_vs", label: "주식총수 대비(%)" }, { key: "bd_intr_ex", label: "표면이자율(%)" }, { key: "bd_intr_sf", label: "만기이자율(%)" }, { key: "bd_mtd", label: "만기일" }, { key: "exrqpd_bgd", label: "교환청구 시작" }, { key: "exrqpd_edd", label: "교환청구 종료" }, { key: "pymd", label: "납입일" }, { key: "fdpp_op", label: "운영자금" }, { key: "fdpp_fclt", label: "시설자금" }, { key: "fdpp_bsninh", label: "영업양수자금" }, { key: "fdpp_dtrp", label: "채무상환자금" }, { key: "fdpp_ocsa", label: "타법인증권취득자금" }, { key: "fdpp_etc", label: "기타자금" }],
  },
  {
    name: "opendart_contingent_bond", title: "조건부자본증권 발행 결정 (Contingent Bond)",
    description: "Get contingent capital securities issuance decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "wdCocobdIsDecsn",
    columns: [{ key: "bd_tm", label: "회차" }, { key: "bd_knd", label: "사채종류" }, { key: "bd_fta", label: "권면총액(원)" }, { key: "bd_mtd", label: "만기일" }, { key: "dbtrs_sc", label: "채무재조정 범위" }, { key: "pymd", label: "납입일" }, { key: "fdpp_op", label: "운영자금" }, { key: "fdpp_fclt", label: "시설자금" }, { key: "fdpp_bsninh", label: "영업양수자금" }, { key: "fdpp_dtrp", label: "채무상환자금" }, { key: "fdpp_ocsa", label: "타법인증권취득자금" }, { key: "fdpp_etc", label: "기타자금" }],
  },
  {
    name: "opendart_stock_bond_acquisition", title: "주식관련사채 양수 결정 (Stock Bond Acquisition)",
    description: "Get stock-related bond acquisition decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "stkrtbdInhDecsn",
    columns: [{ key: "bdiscmp_cmpnm", label: "사채 발행회사" }, { key: "tm", label: "회차" }, { key: "knd", label: "사채종류" }, { key: "inhdtl_bd_fta", label: "권면총액(원)" }, { key: "inhdtl_inhprc", label: "양수금액(원)" }, { key: "dlptn_cmpnm", label: "거래상대방" }, { key: "dlptn_rl_cmpn", label: "회사와의 관계" }, { key: "inh_pp", label: "양수목적" }, { key: "inh_prd", label: "양수예정일" }],
  },
  {
    name: "opendart_stock_bond_transfer", title: "주식관련사채 양도 결정 (Stock Bond Transfer)",
    description: "Get stock-related bond transfer decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "stkrtbdTrfDecsn",
    columns: [{ key: "bdiscmp_cmpnm", label: "사채 발행회사" }, { key: "tm", label: "회차" }, { key: "knd", label: "사채종류" }, { key: "trfdtl_bd_fta", label: "권면총액(원)" }, { key: "trfdtl_trfprc", label: "양도금액(원)" }, { key: "dlptn_cmpnm", label: "거래상대방" }, { key: "dlptn_rl_cmpn", label: "회사와의 관계" }, { key: "trf_pp", label: "양도목적" }, { key: "trf_prd", label: "양도예정일" }],
  },
  {
    name: "opendart_overseas_listing_decision", title: "해외상장 결정 (Overseas Listing Decision)",
    description: "Get overseas securities market listing decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "ovLstDecsn",
    columns: [{ key: "lstprstk_ostk_cnt", label: "상장예정 보통주수" }, { key: "lstprstk_estk_cnt", label: "상장예정 기타주식수" }, { key: "lstex_nt", label: "거래소(국가)" }, { key: "lstpp", label: "상장목적" }, { key: "lstprd", label: "상장예정일" }],
  },
  {
    name: "opendart_overseas_delisting_decision", title: "해외상장폐지 결정 (Overseas Delisting Decision)",
    description: "Get overseas securities market delisting decision reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "ovDlstDecsn",
    columns: [{ key: "dlststk_ostk_cnt", label: "폐지 보통주수" }, { key: "dlststk_estk_cnt", label: "폐지 기타주식수" }, { key: "lstex_nt", label: "거래소(국가)" }, { key: "dlst_prd", label: "폐지(예정)일" }, { key: "dlst_rs", label: "폐지사유" }],
  },
  {
    name: "opendart_overseas_listing", title: "해외상장 (Overseas Listing)",
    description: "Get overseas securities market listing status.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "ovLst",
    columns: [{ key: "lststk_ostk_cnt", label: "상장 보통주수" }, { key: "lststk_estk_cnt", label: "상장 기타주식수" }, { key: "lstex_nt", label: "거래소(국가)" }, { key: "stk_cd", label: "종목명(코드)" }, { key: "lstd", label: "상장일" }],
  },
  {
    name: "opendart_overseas_delisting", title: "해외상장폐지 (Overseas Delisting)",
    description: "Get overseas securities market delisting status.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "ovDlst",
    columns: [{ key: "dlststk_ostk_cnt", label: "폐지 보통주수" }, { key: "dlststk_estk_cnt", label: "폐지 기타주식수" }, { key: "lstex_nt", label: "거래소(국가)" }, { key: "tredd", label: "매매종료일" }, { key: "dlst_rs", label: "폐지사유" }],
  },
  {
    name: "opendart_creditor_management_start", title: "채권은행관리절차 개시 (Creditor Management Start)",
    description: "Get creditor bank management procedure initiation reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "bnkMngtPcbg",
    columns: [{ key: "mngt_pcbg_dd", label: "개시 결정일" }, { key: "mngt_int", label: "관리기관" }, { key: "mngt_pd", label: "관리기간" }, { key: "mngt_rs", label: "관리사유" }],
  },
  {
    name: "opendart_creditor_management_stop", title: "채권은행관리절차 중단 (Creditor Management Stop)",
    description: "Get creditor bank management procedure termination reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "bnkMngtPcsp",
    columns: [{ key: "mngt_pcsp_dd", label: "중단 결정일" }, { key: "mngt_int", label: "관리기관" }, { key: "sp_rs", label: "중단사유" }, { key: "ft_ctp", label: "향후대책" }],
  },
  {
    name: "opendart_default_occurrence", title: "채무불이행 (Default Occurrence)",
    description: "Get information on corporate defaults.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "dfOcr",
    columns: [{ key: "dfd", label: "최종부도일" }, { key: "df_amt", label: "부도금액" }, { key: "df_bnk", label: "부도발생은행" }, { key: "df_cn", label: "부도내용" }, { key: "df_rs", label: "부도사유" }],
  },
  {
    name: "opendart_lawsuit", title: "소송 제기 (Lawsuit Filing)",
    description: "Get lawsuit filings and legal actions.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "lwstLg",
    columns: [{ key: "icnm", label: "사건명" }, { key: "ac_ap", label: "원고·신청인" }, { key: "rq_cn", label: "청구내용" }, { key: "cpct", label: "관할법원" }, { key: "lgd", label: "제기일" }, { key: "cfd", label: "확인일" }, { key: "ft_ctp", label: "향후대책" }],
  },
  {
    name: "opendart_business_suspension", title: "영업정지 (Business Suspension)",
    description: "Get business suspension details.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "bsnSp",
    columns: [{ key: "bsnsp_rm", label: "정지분야" }, { key: "bsnsp_amt", label: "정지금액" }, { key: "sl_vs", label: "매출액 대비(%)" }, { key: "bsnsp_cn", label: "정지내용" }, { key: "bsnsp_rs", label: "정지사유" }, { key: "bsnsp_af", label: "영향" }, { key: "bsnspd", label: "정지일" }],
  },
  {
    name: "opendart_rehabilitation", title: "회생절차 개시 (Rehabilitation Filing)",
    description: "Get rehabilitation procedure filing reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "ctrcvsBgrq",
    columns: [{ key: "apcnt", label: "신청인" }, { key: "cpct", label: "관할법원" }, { key: "rq_rs", label: "신청사유" }, { key: "rqd", label: "신청일" }, { key: "ft_ctp_sc", label: "향후대책" }],
  },
  {
    name: "opendart_dissolution", title: "해산사유 발생 (Dissolution Event)",
    description: "Get dissolution event occurrence reports.\nArgs: corp_code, bgn_de, end_de",
    endpoint: "dsRsOcr",
    columns: [{ key: "ds_rs", label: "해산사유" }, { key: "ds_rsd", label: "사유발생일" }],
  },
];

export function registerMajorEventTools(server: McpServer) {
  for (const t of EVENT_TOOLS) registerEventTool(server, t);
}
