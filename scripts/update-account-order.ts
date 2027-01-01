/**
 * Standard account order updater.
 * Saves the order of DART's standard accounts (XBRL taxonomy) per statement
 * form, which lib/opendart/account-order.ts uses to sort full statements.
 * The taxonomy changes rarely; run by hand when DART revises it.
 *
 * Usage: OPENDART_API_KEY=your_key npx tsx scripts/update-account-order.ts
 */

import { writeFileSync } from "fs";
import { join } from "path";
import { getJson } from "../lib/opendart/client";
import { bareAccountId, FORMS } from "../lib/opendart/account-order";

async function main() {
  const order: Record<string, string[]> = {};
  for (const form of Object.values(FORMS).flat()) {
    const data = await getJson("xbrlTaxonomy", { sj_div: form }, process.env.OPENDART_API_KEY ?? "");
    const ids = ((data.list ?? []) as Array<Record<string, unknown>>)
      .map((r) => bareAccountId(r.account_id))
      .filter((id) => id && !id.endsWith("Abstract"));
    // An empty or cut list would silently unsort every statement
    if (ids.length < 20) throw new Error(`${form}: only ${ids.length} accounts received`);
    order[form] = [...new Set(ids)];
    console.log(`${form}: ${order[form].length}`);
  }
  writeFileSync(join(process.cwd(), "data", "account-order.json"), JSON.stringify(order) + "\n");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
