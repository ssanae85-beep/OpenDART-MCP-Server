type Row = Record<string, unknown>;

/**
 * Standard forms to try per statement; the one holding most of the company's
 * accounts is used. BS: current/non-current, by liquidity. IS: by function, by
 * nature. CIS: D* are the single-statement forms that include the 손익계산서.
 * CF: indirect, direct.
 */
export const FORMS: Record<string, string[]> = {
  BS: ["BS1", "BS3"],
  IS: ["IS1", "IS3"],
  CIS: ["DCIS1", "DCIS3", "DCIS5", "DCIS7", "CIS1", "CIS3"],
  CF: ["CF3", "CF1"],
};

/** DART writes the same account as ifrs_X, ifrs-full_X or dart_X depending on the year and filer. */
export const bareAccountId = (id: unknown) => String(id ?? "").replace(/^(ifrs-full|ifrs|dart)_/, "");

/** Rows that own the rows under them */
const HEADS = new Set([
  "CurrentAssets", "NoncurrentAssets", "CurrentLiabilities", "NoncurrentLiabilities", "EquityAttributableToOwnersOfParent",
  "OtherComprehensiveIncomeThatWillNotBeReclassifiedToProfitOrLossNetOfTax", "OtherComprehensiveIncomeThatWillBeReclassifiedToProfitOrLossNetOfTax",
  "OtherComprehensiveIncomeThatWillNotBeReclassifiedToProfitOrLossBeforeTax", "OtherComprehensiveIncomeThatWillBeReclassifiedToProfitOrLossBeforeTax",
  "CashFlowsFromUsedInOperatingActivities", "CashFlowsFromUsedInInvestingActivities", "CashFlowsFromUsedInFinancingActivities",
]);
/** Rows that end a group without starting one */
const ALONE = new Set([
  "Assets", "Liabilities", "Equity", "NoncontrollingInterests", "EquityAndLiabilities", "ComprehensiveIncome",
  "IncreaseDecreaseInCashAndCashEquivalentsBeforeEffectOfExchangeRateChanges", "EffectOfExchangeRateChangesOnCashAndCashEquivalents",
  "IncreaseDecreaseInCashAndCashEquivalents", "CashAndCashEquivalentsAtBeginningOfPeriodCf", "CashAndCashEquivalentsAtEndOfPeriodCf",
]);

/**
 * Accounts filers use often that the published forms lack, placed just before
 * (-) or after (+) a listed one. First match wins.
 */
const PLACED: Record<string, Array<[RegExp, "-" | "+", string]>> = {
  IS: [
    [/^(SellingGeneralAndAdministrativeExpense|OperatingExpense|ProfitLossFromOperatingActivities)$/, "-", "OperatingIncomeLoss"],
    [/^(ShareOfProfitLossOfAssociates|OtherIncomeExpenseFromSubsidiaries|NonOperating)/, "-", "ProfitLossBeforeTax"],
    [/^ComprehensiveIncomeFrom\w+AttributableTo/, "+", "ComprehensiveIncomeAttributableToNoncontrollingInterests"],
    [/^(ProfitLoss|Income)From\w+AttributableTo/, "+", "ProfitLossAttributableToNoncontrollingInterests"],
  ],
  CF: [
    [/^ProfitLoss$/, "+", "ProfitLossForStatementOfCashFlows"],
    [/^(Net)?Cash[Ff]lowsFromUsedInOperations$/, "-", "DividendsPaidClassifiedAsOperatingActivities"],
    [/^AdjustmentsFor/, "-", "DividendsPaidClassifiedAsOperatingActivities"],
    [/^CashAndCashEquivalents$/, "+", "CashAndCashEquivalentsAtEndOfPeriodCf"],
  ],
};
PLACED.CIS = PLACED.IS;

/**
 * Company-made income statement accounts share one ID, so only the name tells
 * where they belong. Limited to lines every company puts in the same place.
 */
const PLACED_BY_NAME: Array<[RegExp, string]> = [
  [/포괄|재측정|자본변동|이익잉여금|환산손익/, "ComprehensiveIncome"],
  [/^(계속|중단)(영업|사업)/, "ProfitLoss"],
  [/지분법|관계기업|관계회사|공동기업|영업외|금융손익/, "ProfitLossBeforeTax"],
];
/** 주당손익 lines close the statement, which is where unplaced rows go anyway */
const PER_SHARE = /주당/;

interface Form {
  index: Map<string, number>;
  /** id → the head of the group it sits in, "" for none */
  group: Map<string, string>;
  /** head → index of the group's last row */
  end: Map<string, number>;
  /** BS only: where 자산총계, 부채총계 and 자본총계 sit, each below its rows */
  totals: number[];
}

const forms = new Map<string, Form>();

function formOf(name: string): Form {
  const known = forms.get(name);
  if (known) return known;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ids = (require("@/data/account-order.json") as Record<string, string[]>)[name];
  const form: Form = { index: new Map(), group: new Map(), end: new Map(), totals: [] };
  let head = "";
  ids.forEach((id, i) => {
    if (HEADS.has(id)) head = id;
    else if (ALONE.has(id)) head = "";
    form.index.set(id, i);
    form.group.set(id, head);
    if (head) form.end.set(head, i);
    if (name.startsWith("BS") && /^(Assets|Liabilities|Equity)$/.test(id)) form.totals.push(i);
  });
  forms.set(name, form);
  return form;
}

/**
 * DART sends accounts alphabetically by account ID, so 영업이익 precedes 매출원가
 * precedes 매출액. This puts one statement's rows in DART's standard account
 * order. Rows are only moved: none is added, dropped or changed.
 *
 * An account the form lacks (usually one the company made up) goes to the end of
 * the group DART listed it in. An income statement has no such groups, so there
 * it goes to the bottom and is returned in `loose` for the caller to point out.
 *
 * Banks and insurers file no 유동/비유동 split and mostly accounts these
 * non-financial forms lack. Sorting would only shuffle those, so a statement
 * with no skeleton and few known accounts keeps DART's order.
 */
export function inStandardOrder(statement: string, rows: Row[]): { rows: Row[]; sorted: boolean; loose: Row[] } {
  const names = FORMS[statement];
  if (!names) return { rows, sorted: false, loose: [] };
  const ids = rows.map((r) => bareAccountId(r.account_id));
  const fit = (f: Form) => ids.filter((id) => f.index.has(id)).length;
  const form = names.map(formOf).reduce((a, b) => (fit(b) > fit(a) ? b : a));

  const has = (id: string) => ids.includes(id);
  const skeleton =
    statement === "BS" ? has("CurrentAssets") && has("CurrentLiabilities")
    : statement === "CF" ? has("CashFlowsFromUsedInOperatingActivities") && has("CashFlowsFromUsedInInvestingActivities")
    : false;

  let group = "";
  let last: number | undefined;
  const keyed = rows.map((row, i) => {
    const id = ids[i];
    const at = form.index.get(id);
    if (at !== undefined) {
      group = form.group.get(id)!;
      last = at;
      return { row, key: at };
    }
    if (HEADS.has(id)) group = id;
    for (const [pattern, side, anchor] of PLACED[statement] ?? []) {
      const near = form.index.get(anchor);
      if (near !== undefined && pattern.test(id)) return { row, key: side === "-" ? near - 0.5 : near + 0.5 };
    }
    if (group) return { row, key: (form.end.get(group) ?? Infinity) + 0.7 };
    if (statement === "BS" && last !== undefined) {
      // DART lists each total above its rows, and 부채총계 after 부채와자본총계
      const total = form.totals.find((t) => t >= last!) ?? form.index.get("Liabilities")!;
      return { row, key: total - 0.5 };
    }
    // 연결범위변동, 매각예정 대체 and the like: between the three activities and 기초현금
    if (statement === "CF") return { row, key: form.index.get("EffectOfExchangeRateChangesOnCashAndCashEquivalents")! + 0.5 };
    const name = String(row.account_nm ?? "").trim();
    if (!PER_SHARE.test(name)) {
      for (const [pattern, anchor] of PLACED_BY_NAME) {
        const near = form.index.get(anchor);
        if (near !== undefined && pattern.test(name)) return { row, key: near - 0.5 };
      }
    }
    return { row, key: Infinity };
  });
  const loose = keyed.filter((k) => k.key === Infinity && !PER_SHARE.test(String(k.row.account_nm ?? ""))).map((k) => k.row);
  if (!skeleton && (fit(form) * 2 < rows.length || loose.length * 5 > rows.length)) return { rows, sorted: false, loose: [] };
  // Array.sort is stable: rows with the same key keep DART's order
  keyed.sort((a, b) => (a.key === b.key ? 0 : a.key - b.key));
  return { rows: keyed.map((k) => k.row), sorted: true, loose };
}
