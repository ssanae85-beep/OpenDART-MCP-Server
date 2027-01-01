/**
 * Parser for OpenDART disclosure documents (document.xml).
 *
 * DART filings are tag soup rather than strict XML — unescaped entities and
 * unclosed elements are common — so this uses tolerant scanning instead of a
 * real XML parser, which would reject whole documents over minor defects.
 */

/**
 * Elements that establish document hierarchy. A TITLE's depth is the stack
 * depth where it appears.
 *
 * DOCUMENT/BODY/LIBRARY are deliberately excluded. LIBRARY is a layout
 * container, not a heading level, and filings nest it freely — 삼성전자's
 * 사업보고서 opens 27 of them. Counting it made every title after a nested
 * LIBRARY look one level deeper, which put 연결재무제표 and the notes *inside*
 * 요약재무정보 and stretched that section to 4.4M chars.
 */
const STRUCTURAL_TAGS = new Set([
  "PART",
  "SECTION-1",
  "SECTION-2",
  "SECTION-3",
  "SECTION-4",
]);

const TAG_RE = /<(\/?)([A-Za-z][A-Za-z0-9-]*)([^>]*?)(\/?)>/g;

export interface DocSection {
  /** 1-based position in the table of contents */
  index: number;
  /** Nesting level relative to the shallowest title, 0 = top */
  depth: number;
  title: string;
  /** Offset of this section's <TITLE> tag; where the previous section ends */
  titleStart: number;
  /** Offset in the raw document where this section's body starts (after </TITLE>) */
  start: number;
  /** Offset where this section ends (exclusive); includes nested subsections */
  end: number;
}

export interface ParsedDocument {
  docName: string;
  companyName: string;
  raw: string;
  sections: DocSection[];
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  // DART's own line break, all over pre-2010s filings. Table cells and titles
  // collapse it to a space, so a row stays on one line.
  cr: "\n",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body: string) => {
    if (body.startsWith("#")) {
      const code = body[1] === "x" || body[1] === "X"
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[body.toLowerCase()] ?? match;
  });
}

/** Collapse a fragment to a single line with all markup removed. */
function inlineText(fragment: string): string {
  return decodeEntities(fragment.replace(TAG_RE, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * DART table cells are not just TD/TH:
 *   TD  static cell            TH  header cell
 *   TE  XBRL-tagged value      TU  form field value
 * The financial statement notes are almost entirely TE, and cover pages use TU,
 * so ignoring them drops every number while leaving the labels behind.
 *
 * The (?![\w-]) guards stop <TABLE> from matching <TABLE-GROUP>, which wraps
 * tables and would otherwise be parsed as one.
 */
const TABLE_RE = /<TABLE(?![\w-])[^>]*>([\s\S]*?)<\/TABLE\s*>/gi;
const ROW_RE = /<TR(?![\w-])[^>]*>([\s\S]*?)<\/TR\s*>/gi;
const CELL_RE = /<(T[DHEU])(?![\w-])[^>]*>([\s\S]*?)<\/\1\s*>/gi;

/**
 * Render a table as pipe-separated rows.
 * Cells are flattened first, otherwise their inner <P> tags split one row
 * across several lines. Nested tables are not expected in DART filings.
 */
function renderTable(inner: string): string {
  const rows: string[] = [];

  ROW_RE.lastIndex = 0;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = ROW_RE.exec(inner)) !== null) {
    const cells: string[] = [];

    CELL_RE.lastIndex = 0;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = CELL_RE.exec(rowMatch[1])) !== null) {
      cells.push(inlineText(cellMatch[2]));
    }

    if (cells.length > 0) rows.push(cells.join(" | "));
  }

  return rows.length > 0 ? `\n${rows.join("\n")}\n` : "";
}

/**
 * Strip markup from a document fragment and return readable text.
 * Table rows become pipe-separated lines so financial tables stay legible.
 */
export function extractText(fragment: string): string {
  let text = fragment;

  // Drop comments and processing instructions; unwrap CDATA
  text = text.replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/<\?[\s\S]*?\?>/g, "");
  text = text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");

  // 거래소 수시공시 are HTML pages: dropping only the tags would leave the CSS as text
  text = text.replace(/<STYLE(?![\w-])[^>]*>[\s\S]*?<\/STYLE\s*>/gi, "");

  // Tables first: cells must be flattened before <P> turns into a line break
  text = text.replace(TABLE_RE, (_m, inner: string) => renderTable(inner));

  // Structure-bearing tags become line breaks before everything else is dropped
  text = text.replace(/<\/(TR|P|TITLE|SPAN-TITLE)\s*>/gi, "\n");
  text = text.replace(/<(BR|P)\s*\/?>/gi, "\n");
  text = text.replace(/<\/(SECTION-1|SECTION-2|SECTION-3|SECTION-4|PART)\s*>/gi, "\n\n");

  text = text.replace(TAG_RE, "");
  text = decodeEntities(text);

  return text
    .split("\n")
    .map((line) => line.replace(/[^\S\n]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function readTagText(raw: string, openTagEnd: number, tagName: string): { text: string; end: number } {
  const closeRe = new RegExp(`</${tagName}\\s*>`, "i");
  const rest = raw.slice(openTagEnd);
  const match = rest.match(closeRe);
  if (!match || match.index === undefined) {
    return { text: "", end: openTagEnd };
  }
  return {
    text: inlineText(rest.slice(0, match.index)),
    end: openTagEnd + match.index + match[0].length,
  };
}

function readFirstTagText(raw: string, tagName: string): string {
  const openRe = new RegExp(`<${tagName}(\\s[^>]*)?>`, "i");
  const match = raw.match(openRe);
  if (!match || match.index === undefined) return "";
  return readTagText(raw, match.index + match[0].length, tagName).text;
}

/**
 * Build the section tree by scanning tags once, tracking structural depth.
 * A section runs until the next title at the same or shallower depth, so a
 * parent section naturally includes its children.
 */
export function parseDocument(xml: string): ParsedDocument {
  const sections: DocSection[] = [];
  const stack: string[] = [];

  TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = TAG_RE.exec(xml)) !== null) {
    const isClose = match[1] === "/";
    const name = match[2].toUpperCase();
    const selfClosing = match[4] === "/";

    if (name === "TITLE" && !isClose && !selfClosing) {
      const openTagEnd = match.index + match[0].length;
      const { text, end } = readTagText(xml, openTagEnd, "TITLE");
      if (text) {
        sections.push({
          index: sections.length + 1,
          depth: stack.length,
          title: text,
          titleStart: match.index,
          start: end,
          end: xml.length,
        });
      }
      TAG_RE.lastIndex = end > openTagEnd ? end : openTagEnd;
      continue;
    }

    if (!STRUCTURAL_TAGS.has(name) || selfClosing) continue;

    if (isClose) {
      const at = stack.lastIndexOf(name);
      if (at !== -1) stack.length = at;
    } else {
      stack.push(name);
    }
  }

  // A section ends where the next same-or-shallower title's tag begins, so the
  // next section's title text does not bleed into this one's body.
  for (let i = 0; i < sections.length; i++) {
    for (let j = i + 1; j < sections.length; j++) {
      if (sections[j].depth <= sections[i].depth) {
        sections[i].end = sections[j].titleStart;
        break;
      }
    }
  }

  // Normalize away the DOCUMENT/BODY/LIBRARY wrapper depth so the TOC starts at 0
  const minDepth = sections.reduce((m, s) => Math.min(m, s.depth), Infinity);
  if (Number.isFinite(minDepth)) {
    for (const s of sections) s.depth -= minDepth;
  }

  return {
    docName: readFirstTagText(xml, "DOCUMENT-NAME"),
    companyName: readFirstTagText(xml, "COMPANY-NAME"),
    raw: xml,
    sections,
  };
}

/**
 * Everything before the first title — the whole text when a filing has no
 * titles at all. Addressed as section "0", so a hit there can be read.
 */
export function preamble(doc: ParsedDocument): DocSection {
  const end = doc.sections[0]?.titleStart ?? doc.raw.length;
  return { index: 0, depth: 0, title: doc.sections.length ? "문서 앞부분" : "문서 전체 (제목 없음)", titleStart: 0, start: 0, end };
}

/** Find a section by 1-based TOC index (0 = text before the first title) or by title keyword (case/space-insensitive). */
export function findSection(doc: ParsedDocument, query: string): DocSection | null {
  const q = query.trim();
  if (!q) return null;

  if (/^\d+$/.test(q)) {
    if (parseInt(q, 10) === 0) return preamble(doc);
    return doc.sections.find((s) => s.index === parseInt(q, 10)) ?? null;
  }

  const norm = (s: string) => s.toLowerCase().replace(/\s/g, "");
  const nq = norm(q);

  return (
    doc.sections.find((s) => norm(s.title) === nq) ??
    doc.sections.find((s) => norm(s.title).includes(nq)) ??
    null
  );
}

export function getSectionText(doc: ParsedDocument, section: DocSection): string {
  return extractText(doc.raw.slice(section.start, section.end));
}

/**
 * The text belonging to a section itself, excluding nested subsections: from
 * its title to the next title of any depth. These ranges partition the
 * document, so scanning them visits every character exactly once.
 *
 * This is a prefix of getSectionText(), so an offset found here is also a valid
 * offset into the full section.
 */
function ownTextRange(doc: ParsedDocument, i: number): [number, number] {
  const s = doc.sections[i];
  const nextTitleStart = doc.sections[i + 1]?.titleStart ?? s.end;
  return [s.start, Math.min(s.end, nextTitleStart)];
}

/**
 * Hits grouped by section rather than listed flat.
 *
 * A flat list is worse than useless here: "충당부채" hits 비나텍's 연결 주석 19
 * times, which would fill any reasonable cap and hide the 별도 주석 (17 more
 * hits) entirely. Grouping guarantees every section that mentions the keyword
 * is reported.
 */
export interface FindGroup {
  sectionIndex: number;
  sectionTitle: string;
  count: number;
  /** The first 20 offsets within that section's text — pass one straight back as offset */
  offsets: number[];
  /** Context around the first hit */
  snippet: string;
}

export interface FindResult {
  groups: FindGroup[];
  totalHits: number;
  /** Sections searched — the whole document, or one subtree */
  scope: string;
}

/**
 * Lower-cased text with every whitespace character removed, plus the index in
 * the original of each remaining code unit — so a hit in the compact form maps
 * back to an offset the caller can read from. The " | " that extractText puts
 * between table cells is ours, not the filing's, so it goes too: "정기예금 등"
 * split over two cells still matches.
 */
function compactText(text: string): { compact: string; origin: number[] } {
  let compact = "";
  const origin: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) continue;
    if (ch === "|" && text[i - 1] === " " && text[i + 1] === " ") continue;
    const lc = ch.toLowerCase();
    compact += lc;
    for (let k = 0; k < lc.length; k++) origin.push(i);
  }
  return { compact, origin };
}

const SNIPPET_BEFORE = 60;
const SNIPPET_AFTER = 140;

/**
 * Locate a keyword across a filing and report where to read it.
 *
 * Needed because filings disagree on structure: when notes live in one untitled
 * blob, findSection can't reach them and paging by hand through 74k chars is
 * not a plan.
 */
export function findInDocument(
  doc: ParsedDocument,
  query: string,
  maxGroups: number,
  within?: DocSection
): FindResult {
  // Whitespace is ignored on both sides: filings break "정기예금 등" across table
  // cells and lines, or write it "정기예금등". Offsets and snippets still point
  // into the original text.
  const q = query.replace(/\s+/g, "").toLowerCase();
  const groups: FindGroup[] = [];
  if (q === "") return { groups, totalHits: 0, scope: within ? `${within.index}. ${within.title}` : "전체 문서" };
  let totalHits = 0;

  for (let i = -1; i < doc.sections.length; i++) {
    const s = i === -1 ? preamble(doc) : doc.sections[i];

    if (within && (s.titleStart < within.titleStart || s.end > within.end)) continue;

    const [from, to] = i === -1 ? [s.start, s.end] : ownTextRange(doc, i);
    if (to <= from) continue;

    const text = extractText(doc.raw.slice(from, to));
    const { compact: haystack, origin } = compactText(text);

    const offsets: number[] = [];
    let count = 0;
    let snippet = "";

    let idx = haystack.indexOf(q);
    while (idx !== -1) {
      totalHits++;
      count++;
      const start = origin[idx];
      if (offsets.length === 0) {
        const end = origin[idx + q.length - 1] + 1;
        snippet = text
          .slice(Math.max(0, start - SNIPPET_BEFORE), end + SNIPPET_AFTER)
          .replace(/\s+/g, " ")
          .trim();
      }
      if (offsets.length < 20) offsets.push(start);
      idx = haystack.indexOf(q, idx + q.length);
    }

    if (offsets.length > 0) {
      groups.push({
        sectionIndex: s.index,
        sectionTitle: s.title,
        count,
        offsets,
        snippet,
      });
    }
  }

  // Densest section first — that's usually the note itself rather than a
  // passing mention in a statement line item.
  groups.sort((a, b) => b.count - a.count || a.sectionIndex - b.sectionIndex);

  return {
    groups: groups.slice(0, maxGroups),
    totalHits,
    scope: within ? `${within.index}. ${within.title}` : "전체 문서",
  };
}

export interface Truncated {
  text: string;
  truncated: boolean;
  totalChars: number;
}

export function truncate(text: string, maxChars: number): Truncated {
  const totalChars = text.length;
  if (totalChars <= maxChars) return { text, truncated: false, totalChars };
  return { text: text.slice(0, maxChars), truncated: true, totalChars };
}

export interface Page {
  text: string;
  totalChars: number;
  /** 0-based offset of the first character returned */
  start: number;
  /** exclusive offset of the last character returned */
  end: number;
  hasMore: boolean;
  /** offset left nothing to show */
  beyondEnd: boolean;
}

/**
 * Window into a long section.
 *
 * Not every filing splits its notes into titled sections — 비나텍's 사업보고서
 * puts all 397k chars of them under one title, with the note headings as plain
 * paragraphs. Without paging, everything past the first window is unreachable.
 */
export function paginate(text: string, offset: number, maxChars: number): Page {
  const totalChars = text.length;
  const start = Math.min(Math.max(0, offset), totalChars);
  const end = Math.min(start + maxChars, totalChars);
  return {
    text: text.slice(start, end),
    totalChars,
    start,
    end,
    hasMore: end < totalChars,
    beyondEnd: offset > 0 && offset >= totalChars,
  };
}
