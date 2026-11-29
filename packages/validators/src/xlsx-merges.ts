/**
 * Cendaro — Isomorphic Worksheet Merge Unroller & Multi-Row Header Composer
 *
 * Solves real-world messy supplier spreadsheets (Chinese export packing lists,
 * wholesale price sheets, warehouse inventory templates) that rely on:
 *   1. Horizontal merged group headers (e.g. Row 5 merges D5:E5 = "PACKING",
 *      Row 6 has subheaders D6 = "CTNS", E6 = "PCS/CTN").
 *   2. Vertical merged column headers (e.g. A5:A6 = "ITEM NO", leaving A6 blank).
 *   3. Multi-sheet workbooks containing instruction/legend/summary helper tabs.
 */

export interface MergeRange {
  s: { r: number; c: number };
  e: { r: number; c: number };
}

const HELPER_SHEET_PATTERNS = [
  /^instrucciones$/i,
  /^instructions$/i,
  /^leyenda$/i,
  /^legend$/i,
  /^referencia$/i,
  /^valores\s*v[aá]lidos$/i,
  /^ayuda$/i,
  /^help$/i,
  /^plantilla\s*info$/i,
  /^说明$/,
  /^填写说明$/,
];

/**
 * Returns true when a worksheet tab name is a non-data instruction/legend sheet.
 */
export function isHelperWorksheetName(sheetName: string): boolean {
  const clean = sheetName.trim();
  if (!clean) return true;
  return HELPER_SHEET_PATTERNS.some((re) => re.test(clean));
}

/**
 * Propagates merged cell values into a 2D string matrix and composes 2-row
 * hierarchical headers when a horizontal group merge sits directly above a
 * subheader row.
 */
export function unrollMergedSheetRows(
  rawRows: readonly (readonly unknown[])[],
  merges?: readonly MergeRange[] | null,
): string[][] {
  if (rawRows.length === 0) return [];

  let maxCols = 0;
  for (const row of rawRows) {
    if (row.length > maxCols) maxCols = row.length;
  }
  if (merges) {
    for (const m of merges) {
      if (m.e.c + 1 > maxCols) maxCols = m.e.c + 1;
    }
  }
  if (maxCols === 0) return [];

  const grid: string[][] = rawRows.map((row) => {
    const out = new Array<string>(maxCols).fill("");
    for (let c = 0; c < row.length; c++) {
      const val = row[c];
      out[c] =
        typeof val === "string"
          ? val.trim()
          : typeof val === "number" ||
              typeof val === "boolean" ||
              typeof val === "bigint"
            ? String(val)
            : val instanceof Date
              ? val.toISOString()
              : "";
    }
    return out;
  });

  if (!merges || merges.length === 0) {
    return grid.filter((r) => r.some((cell) => cell.length > 0));
  }

  // Track horizontal header group merges in the top 30 rows so we can compose
  // parent + child headers (e.g., "PACKING" + "CTNS" -> "CTNS" or "PACKING CTNS").
  const horizontalHeaderMerges: MergeRange[] = [];

  for (const m of merges) {
    const sr = Math.max(0, m.s.r);
    const er = Math.min(grid.length - 1, m.e.r);
    const sc = Math.max(0, m.s.c);
    const ec = Math.min(maxCols - 1, m.e.c);
    if (sr > er || sc > ec) continue;

    const anchorVal = grid[sr]?.[sc] ?? "";
    if (!anchorVal) continue;

    const rowSpan = er - sr + 1;
    const colSpan = ec - sc + 1;

    // Vertical-only merge in header zone (top 30 rows): copy anchor downward so
    // whichever header row wins has the full column label (e.g. A5:A6 "ITEM NO").
    if (colSpan === 1 && rowSpan >= 2 && rowSpan <= 4 && sr < 30) {
      for (let r = sr + 1; r <= er; r++) {
        const targetRow = grid[r];
        if (targetRow && !targetRow[sc]) {
          targetRow[sc] = anchorVal;
        }
      }
      continue;
    }

    // Horizontal group merge in header zone (1 row tall, >= 2 cols wide, < full table width)
    if (rowSpan === 1 && colSpan >= 2 && colSpan <= 8 && sr < 29) {
      horizontalHeaderMerges.push({ s: { r: sr, c: sc }, e: { r: er, c: ec } });
    }
  }

  // Compose 2-row hierarchical headers where a horizontal group merge has non-empty
  // subheaders on row `sr + 1`
  for (const hm of horizontalHeaderMerges) {
    const parentRow = grid[hm.s.r];
    const childRow = grid[hm.s.r + 1];
    if (!parentRow || !childRow) continue;

    const parentLabel = parentRow[hm.s.c] ?? "";
    if (!parentLabel) continue;

    let subheaderCount = 0;
    for (let c = hm.s.c; c <= hm.e.c; c++) {
      if ((childRow[c] ?? "").length > 0) {
        subheaderCount++;
      }
    }
    if (subheaderCount >= 2) {
      // Child row is the true granular header row! Ensure any unmerged sibling columns
      // on parentRow that left childRow empty also inherit their header down to childRow.
      for (let c = 0; c < maxCols; c++) {
        const pVal = parentRow[c] ?? "";
        const cVal = childRow[c] ?? "";
        if (c >= hm.s.c && c <= hm.e.c) {
          // Keep concise subheader if self-descriptive (e.g. "CTNS", "PCS/CTN"),
          // otherwise prepend parent label (e.g. "PRECIO USD" when parent="PRECIO", child="USD").
          if (cVal && !cVal.toLowerCase().includes(parentLabel.toLowerCase())) {
            const isShortUnitOnly = /^(?:usd|cny|rmb|ves|eur|bs|kg|cbm)$/i.test(
              cVal,
            );
            if (isShortUnitOnly) {
              childRow[c] = `${parentLabel} ${cVal}`.trim();
            }
          }
        } else if (pVal && !cVal) {
          childRow[c] = pVal;
          parentRow[c] = "";
        } else if (pVal && pVal === cVal) {
          parentRow[c] = "";
        }
      }
      // Blank out the merged group label on parentRow so the header scanner picks childRow
      parentRow[hm.s.c] = "";
    }
  }

  return grid.filter((r) => r.some((cell) => cell.length > 0));
}
