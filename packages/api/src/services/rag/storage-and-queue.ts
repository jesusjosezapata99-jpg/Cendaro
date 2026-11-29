/**
 * Cendaro — Private Supabase Storage & Durable PostgreSQL Ingestion Queue
 *
 * Powers Universal Document Ingestion (`<= 50 MB` across PDF, XLSX, XLS, CSV, JPG, PNG, WEBP)
 * without hitting Vercel's `4.5 MB` serverless payload ceiling or holding Supavisor (`:6543`)
 * connections open during Gemini multimodal / embedding HTTP I/O:
 *   1. `createWorkspaceDocumentUploadUrl`: issues short-lived signed upload URLs anchored strictly
 *      under `workspace-documents/{workspaceId}/{year}/{uuid}-{safeFileName}`.
 *   2. `enqueueDocumentIngestionJob`: writes durable job rows in `public.document_ingestion_job`.
 *   3. `processIngestionJobBatch`: claims queued jobs via `FOR UPDATE SKIP LOCKED` in `<5 ms`,
 *      releases the DB connection while running VLM/tabular extraction + FX conversion + embeddings,
 *      and atomically persists `rag_documents`, `rag_document_chunks`, `rag_document_items`,
 *      `rag_pii_vault`, and `rag_audit_log`.
 */

import * as crypto from "node:crypto";
import * as zlib from "node:zlib";
import { createClient } from "@supabase/supabase-js";
import { and, desc, eq, sql } from "drizzle-orm";

import type { getDb } from "@cendaro/db/client";
import type {
  ExtractedDocumentItem,
  ImportCurrency,
  RagDocumentType,
  RagEnqueueIngestionJobInput,
} from "@cendaro/validators";
import { documentIngestionJob } from "@cendaro/db/schema";
import {
  compileTabularRowsDeterministically,
  isHelperWorksheetName,
  roundMoney2,
  unrollMergedSheetRows,
} from "@cendaro/validators";

import { logger } from "../../logger";
import { runInWorkspaceRls, runInWorkspaceRlsReadonly } from "../../trpc";
import {
  extractItemsFromDocumentWithGemini,
  inferTabularSchema,
  lookupSavedTemplateProfile,
} from "../ai";
import {
  convertImportAmountToUsd,
  resolveWorkspaceImportRates,
} from "../ai/import-currency";
import { sha256Hex } from "./audit";
import { chunkPackingList, chunkRawCommercialDocument } from "./chunker";
import { sanitizeDocumentStructuralContent } from "./guardrails";
import { persistPreparedIngest, prepareIngestPayload } from "./ingest";

type Db = ReturnType<typeof getDb>;

export const WORKSPACE_DOCUMENTS_BUCKET = "workspace-documents";
export const MAX_STORAGE_DOCUMENT_BYTES = 50 * 1024 * 1024; // 50 MB

function isMissingSchemaError(err: unknown): boolean {
  const code =
    (err as { code?: string } | null)?.code ??
    (err as { cause?: { code?: string } } | null)?.cause?.code;
  return code === "42P01" || code === "42703";
}

export function sanitizeStorageFileName(fileName: string): string {
  const cleaned = fileName
    .normalize("NFKC")
    .replace(/[/\\?%*:|"<>]/g, "_")
    .replace(/\.\.+/g, ".")
    .replace(/\s+/g, "_")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : "documento.bin";
}

export function buildWorkspaceStoragePath(
  workspaceId: string,
  fileName: string,
): string {
  const year = new Date().getUTCFullYear();
  const id = crypto.randomUUID();
  const safeName = sanitizeStorageFileName(fileName);
  return `${workspaceId}/${year}/${id}-${safeName}`;
}

export function assertTenantStoragePath(
  storagePath: string,
  workspaceId: string,
): string {
  const trimmed = storagePath.trim().replace(/^\/+/, "");
  if (
    trimmed.includes("..") ||
    trimmed.includes("\\") ||
    /%2e/i.test(trimmed) ||
    !trimmed.toLowerCase().startsWith(`${workspaceId.toLowerCase()}/`)
  ) {
    throw new Error(
      "Ruta de almacenamiento inválida o fuera del workspace activo (V-12)",
    );
  }
  return trimmed;
}

function createServiceStorageClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) {
    return null;
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface SignedUploadUrlResult {
  bucket: string;
  storagePath: string;
  canonicalUri: string;
  signedUrl: string | null;
  token: string | null;
  directUploadSupported: boolean;
}

/**
 * Generates a tenant-scoped signed upload URL in `workspace-documents`.
 * When `SUPABASE_SERVICE_ROLE_KEY` is unavailable (offline dev/test), returns
 * `directUploadSupported: false` so the UI falls back seamlessly to inline payload ingestion.
 */
export async function createWorkspaceDocumentUploadUrl(params: {
  workspaceId: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
}): Promise<SignedUploadUrlResult> {
  if (
    params.fileSizeBytes <= 0 ||
    params.fileSizeBytes > MAX_STORAGE_DOCUMENT_BYTES
  ) {
    throw new Error(
      "El tamaño del archivo debe estar entre 1 byte y 50 MB (52,428,800 bytes)",
    );
  }

  const storagePath = buildWorkspaceStoragePath(
    params.workspaceId,
    params.fileName,
  );
  const canonicalUri = `storage://${WORKSPACE_DOCUMENTS_BUCKET}/${storagePath}`;
  const admin = createServiceStorageClient();

  if (!admin) {
    return {
      bucket: WORKSPACE_DOCUMENTS_BUCKET,
      storagePath,
      canonicalUri,
      signedUrl: null,
      token: null,
      directUploadSupported: false,
    };
  }

  const { data, error } = await admin.storage
    .from(WORKSPACE_DOCUMENTS_BUCKET)
    .createSignedUploadUrl(storagePath);

  if (error || !data.signedUrl) {
    logger.warn(
      "Signed storage upload URL unavailable; falling back to inline mode",
      { module: "storage-and-queue", workspaceId: params.workspaceId },
      error,
    );
    return {
      bucket: WORKSPACE_DOCUMENTS_BUCKET,
      storagePath,
      canonicalUri,
      signedUrl: null,
      token: null,
      directUploadSupported: false,
    };
  }

  return {
    bucket: WORKSPACE_DOCUMENTS_BUCKET,
    storagePath,
    canonicalUri,
    signedUrl: data.signedUrl,
    token: data.token,
    directUploadSupported: true,
  };
}

/**
 * Downloads a tenant-verified object buffer from `workspace-documents`.
 */
export async function downloadWorkspaceDocumentBuffer(
  storagePath: string,
  workspaceId: string,
): Promise<Buffer> {
  const cleanPath = assertTenantStoragePath(storagePath, workspaceId);
  const admin = createServiceStorageClient();
  if (!admin) {
    throw new Error(
      "Almacenamiento privado Supabase no configurado en este entorno",
    );
  }

  const { data, error } = await admin.storage
    .from(WORKSPACE_DOCUMENTS_BUCKET)
    .download(cleanPath);

  if (error) {
    throw new Error(
      `No se pudo leer el archivo desde la bóveda documental: ${error.message}`,
    );
  }

  const arrayBuffer = await data.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_STORAGE_DOCUMENT_BYTES) {
    throw new Error("El archivo descargado excede el límite de 50 MB");
  }
  return Buffer.from(arrayBuffer);
}

// ──────────────────────────────────────────────
// Zero-Dependency Server CSV & Minimal XLSX Reader Fallback
// ──────────────────────────────────────────────

export function parseCsvRowsServer(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i] ?? "";
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell.trim());
      cell = "";
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) {
      rows.push(row);
    }
  }
  return rows;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function colLettersToIndex(letters: string): number {
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.toUpperCase().charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

/**
 * Zero-dependency OpenXML `.xlsx` ZIP reader using `node:zlib` (`inflateRawSync`)
 * for server-only background ingestion jobs when pre-parsed sheets weren't attached.
 */
export function parseXlsxSheetsServer(
  buf: Buffer,
): { sheetName: string; rows: string[][] }[] {
  const entries = new Map<string, Buffer>();
  let offset = 0;
  let totalUncompressed = 0;
  const MAX_UNCOMPRESSED = 40 * 1024 * 1024;

  while (offset + 30 <= buf.length) {
    const sig = buf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) break;

    const entryName = buf
      .subarray(nameStart, nameStart + nameLen)
      .toString("utf8");
    if (
      entryName === "xl/sharedStrings.xml" ||
      entryName === "xl/workbook.xml" ||
      /^xl\/worksheets\/sheet\d+\.xml$/i.test(entryName)
    ) {
      const slice = buf.subarray(dataStart, dataEnd);
      const raw =
        method === 0
          ? slice
          : method === 8
            ? zlib.inflateRawSync(slice, { maxOutputLength: 15 * 1024 * 1024 })
            : null;
      if (raw) {
        totalUncompressed += raw.length;
        if (totalUncompressed > MAX_UNCOMPRESSED) {
          throw new Error("El libro Excel descomprimido excede 40 MB");
        }
        entries.set(entryName, raw);
      }
    }
    offset = dataEnd;
  }

  const sharedStrings: string[] = [];
  const sstXml = entries.get("xl/sharedStrings.xml")?.toString("utf8") ?? "";
  if (sstXml) {
    for (const siMatch of sstXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
      const inner = siMatch[1] ?? "";
      const parts: string[] = [];
      for (const tMatch of inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) {
        parts.push(decodeXmlEntities(tMatch[1] ?? ""));
      }
      sharedStrings.push(parts.join(""));
    }
  }

  const sheetNames: string[] = [];
  const wbXml = entries.get("xl/workbook.xml")?.toString("utf8") ?? "";
  for (const sMatch of wbXml.matchAll(/<sheet\b[^>]*\bname="([^"]+)"/g)) {
    sheetNames.push(decodeXmlEntities(sMatch[1] ?? ""));
  }

  const sheetsOut: { sheetName: string; rows: string[][] }[] = [];
  const sheetEntries = [...entries.entries()]
    .filter(([k]) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));

  for (let sIdx = 0; sIdx < sheetEntries.length; sIdx++) {
    const pair = sheetEntries[sIdx];
    if (!pair) continue;
    const sheetName = sheetNames[sIdx] ?? `Hoja ${sIdx + 1}`;
    if (isHelperWorksheetName(sheetName)) continue;

    const xml = pair[1].toString("utf8");
    const grid: string[][] = [];

    for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const rowXml = rowMatch[1] ?? "";
      const rowArr: string[] = [];
      for (const cMatch of rowXml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cMatch[1] ?? "";
        const cellBody = cMatch[2] ?? "";
        const refMatch = /\br="([A-Z]+)\d+"/i.exec(attrs);
        const colIdx = refMatch?.[1]
          ? colLettersToIndex(refMatch[1])
          : rowArr.length;
        const typeMatch = /\bt="([^"]+)"/.exec(attrs);
        const cellType = typeMatch?.[1] ?? "";

        let val: string;
        if (cellType === "inlineStr") {
          const tMatch = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/.exec(cellBody);
          val = decodeXmlEntities(tMatch?.[1] ?? "");
        } else {
          const vMatch = /<v>([\s\S]*?)<\/v>/.exec(cellBody);
          const rawV = vMatch?.[1] ?? "";
          if (cellType === "s") {
            const sstIdx = Number.parseInt(rawV, 10);
            val = sharedStrings[sstIdx] ?? "";
          } else {
            val = decodeXmlEntities(rawV);
          }
        }
        while (rowArr.length <= colIdx) rowArr.push("");
        rowArr[colIdx] = val.trim();
      }
      if (rowArr.some((c) => c.length > 0)) {
        grid.push(rowArr);
      }
    }

    // Parse `<mergeCell ref="A1:C2"/>` ranges if present
    const merges: {
      s: { r: number; c: number };
      e: { r: number; c: number };
    }[] = [];
    for (const mMatch of xml.matchAll(
      /<mergeCell\b[^>]*\bref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/gi,
    )) {
      const c1 = colLettersToIndex(mMatch[1] ?? "A");
      const r1 = Math.max(0, Number.parseInt(mMatch[2] ?? "1", 10) - 1);
      const c2 = colLettersToIndex(mMatch[3] ?? "A");
      const r2 = Math.max(0, Number.parseInt(mMatch[4] ?? "1", 10) - 1);
      merges.push({ s: { r: r1, c: c1 }, e: { r: r2, c: c2 } });
    }

    const unrolled =
      merges.length > 0 ? unrollMergedSheetRows(grid, merges) : grid;
    if (unrolled.length > 0) {
      sheetsOut.push({ sheetName, rows: unrolled });
    }
  }

  return sheetsOut;
}

// ──────────────────────────────────────────────
// Durable Queue Operations
// ──────────────────────────────────────────────

export async function enqueueDocumentIngestionJob(
  poolDb: Db,
  workspaceId: string,
  userId: string,
  input: RagEnqueueIngestionJobInput & {
    inlineText?: string;
    inlineBase64?: string;
    extractedSheets?: { sheetName: string; rows: string[][] }[];
  },
) {
  const cleanPath = assertTenantStoragePath(input.storagePath, workspaceId);

  return runInWorkspaceRls(poolDb, workspaceId, async (tx) => {
    const [job] = await tx
      .insert(documentIngestionJob)
      .values({
        workspaceId,
        storagePath: cleanPath,
        fileName: input.fileName.slice(0, 256),
        mimeType: input.mimeType.slice(0, 128),
        fileSizeBytes: input.fileSizeBytes,
        fileSha256: input.fileSha256 ?? null,
        documentType: input.documentType,
        sourceModule: input.sourceModule,
        sourceEntityId: input.sourceEntityId ?? null,
        status: "queued",
        stage: "queued",
        totalUnits: 1,
        processedUnits: 0,
        payload: {
          title: input.title ?? input.fileName,
          supplierId: input.supplierId ?? null,
          containerId: input.containerId ?? null,
          currencyOverride: input.currencyOverride ?? null,
          exchangeRateOverride: input.exchangeRateOverride ?? null,
          ...(input.inlineText ? { inlineText: input.inlineText } : {}),
          ...(input.inlineBase64 ? { inlineBase64: input.inlineBase64 } : {}),
          ...(input.extractedSheets
            ? { extractedSheets: input.extractedSheets }
            : {}),
        },
        createdBy: userId,
      })
      .returning();

    return job ?? null;
  });
}

export async function listWorkspaceIngestionJobs(
  poolDb: Db,
  workspaceId: string,
  limit = 25,
) {
  try {
    return await runInWorkspaceRlsReadonly(poolDb, workspaceId, (tx) =>
      tx
        .select({
          id: documentIngestionJob.id,
          documentId: documentIngestionJob.documentId,
          fileName: documentIngestionJob.fileName,
          mimeType: documentIngestionJob.mimeType,
          fileSizeBytes: documentIngestionJob.fileSizeBytes,
          documentType: documentIngestionJob.documentType,
          sourceModule: documentIngestionJob.sourceModule,
          sourceEntityId: documentIngestionJob.sourceEntityId,
          status: documentIngestionJob.status,
          stage: documentIngestionJob.stage,
          totalUnits: documentIngestionJob.totalUnits,
          processedUnits: documentIngestionJob.processedUnits,
          attemptCount: documentIngestionJob.attemptCount,
          errorMessage: documentIngestionJob.errorMessage,
          createdAt: documentIngestionJob.createdAt,
          updatedAt: documentIngestionJob.updatedAt,
        })
        .from(documentIngestionJob)
        .where(eq(documentIngestionJob.workspaceId, workspaceId))
        .orderBy(desc(documentIngestionJob.createdAt))
        .limit(Math.min(100, Math.max(1, limit))),
    );
  } catch (err) {
    if (isMissingSchemaError(err)) return [];
    throw err;
  }
}

function mapDocTypeToImportDomain(docType: RagDocumentType) {
  if (docType === "packing_list" || docType === "bill_of_lading") {
    return "packing_list" as const;
  }
  if (docType === "inventory_sheet") {
    return "inventory" as const;
  }
  return "catalog" as const;
}

/**
 * Claims up to `maxJobs` pending jobs for `workspaceId` using `FOR UPDATE SKIP LOCKED`,
 * executes extraction + embeddings OUTSIDE any DB transaction, and persists results atomically.
 */
export async function processIngestionJobBatch(
  poolDb: Db,
  workspaceId: string,
  options?: { maxJobs?: number; jobId?: string },
): Promise<{
  claimed: number;
  completed: number;
  failed: number;
  documentIds: string[];
}> {
  if (
    typeof (poolDb as unknown as { transaction?: unknown }).transaction !==
    "function"
  ) {
    return { claimed: 0, completed: 0, failed: 0, documentIds: [] };
  }

  const maxJobs = Math.min(5, Math.max(1, options?.maxJobs ?? 2));
  let claimedJobs: (typeof documentIngestionJob.$inferSelect)[];

  try {
    claimedJobs = await runInWorkspaceRls(poolDb, workspaceId, async (tx) => {
      const specificFilter = options?.jobId
        ? sql`AND id = ${options.jobId}::uuid`
        : sql``;
      const claimRes = await tx.execute<{ id: string }>(sql`
        UPDATE public.document_ingestion_job
        SET status = 'processing',
            stage = 'extracting',
            attempt_count = attempt_count + 1,
            locked_until = now() + interval '3 minutes',
            updated_at = now()
        WHERE id IN (
          SELECT id
          FROM public.document_ingestion_job
          WHERE workspace_id = ${workspaceId}::uuid
            ${specificFilter}
            AND (
              status = 'queued'
              OR (status = 'processing' AND locked_until < now() AND attempt_count < 3)
            )
          ORDER BY created_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT ${maxJobs}
        )
        RETURNING id
      `);

      if (claimRes.rows.length === 0) return [];
      const ids = claimRes.rows.map((r) => r.id);
      const rows: (typeof documentIngestionJob.$inferSelect)[] = [];
      for (const id of ids) {
        const [found] = await tx
          .select()
          .from(documentIngestionJob)
          .where(
            and(
              eq(documentIngestionJob.id, id),
              eq(documentIngestionJob.workspaceId, workspaceId),
            ),
          )
          .limit(1);
        if (found) rows.push(found);
      }
      return rows;
    });
  } catch (err) {
    if (isMissingSchemaError(err)) {
      return { claimed: 0, completed: 0, failed: 0, documentIds: [] };
    }
    throw err;
  }

  if (claimedJobs.length === 0) {
    return { claimed: 0, completed: 0, failed: 0, documentIds: [] };
  }

  const rates = await runInWorkspaceRlsReadonly(poolDb, workspaceId, (tx) =>
    resolveWorkspaceImportRates(tx, workspaceId),
  );

  let completed = 0;
  let failed = 0;
  const documentIds: string[] = [];

  for (const job of claimedJobs) {
    try {
      const payload = (job.payload ?? {}) as Record<string, unknown>;
      const title =
        typeof payload.title === "string" && payload.title.trim().length > 0
          ? payload.title.trim()
          : job.fileName;
      const containerId =
        typeof payload.containerId === "string" ? payload.containerId : null;
      const supplierId =
        typeof payload.supplierId === "string" ? payload.supplierId : null;
      const currencyOverride =
        typeof payload.currencyOverride === "string"
          ? (payload.currencyOverride as ImportCurrency)
          : null;
      const rateOverride =
        typeof payload.exchangeRateOverride === "number"
          ? payload.exchangeRateOverride
          : null;

      let fileBuf: Buffer | null = null;
      if (
        typeof payload.inlineBase64 === "string" &&
        payload.inlineBase64.length > 0
      ) {
        fileBuf = Buffer.from(payload.inlineBase64, "base64");
      } else if (
        typeof payload.inlineText !== "string" &&
        !Array.isArray(payload.extractedSheets)
      ) {
        fileBuf = await downloadWorkspaceDocumentBuffer(
          job.storagePath,
          workspaceId,
        );
      }

      const computedSha256 =
        job.fileSha256 ??
        (fileBuf ? sha256Hex(fileBuf.toString("base64")) : null);
      const lowerMime = job.mimeType.toLowerCase();
      const lowerName = job.fileName.toLowerCase();
      const targetDomain = mapDocTypeToImportDomain(job.documentType);

      let extractedItems: ExtractedDocumentItem[] = [];
      let rawNarrativeText =
        typeof payload.inlineText === "string" ? payload.inlineText : "";
      let detectedCurrency: ImportCurrency = currencyOverride ?? "USD";
      let detectedDocNumber: string | null = null;

      // 1. Tabular sheets (browser pre-extracted OR server CSV/XLSX parser)
      const preExtractedSheets = Array.isArray(payload.extractedSheets)
        ? (payload.extractedSheets as { sheetName: string; rows: string[][] }[])
        : null;

      if (
        preExtractedSheets ||
        lowerName.endsWith(".csv") ||
        lowerMime.includes("csv") ||
        lowerName.endsWith(".xlsx") ||
        lowerMime.includes("spreadsheetml")
      ) {
        const sheets =
          preExtractedSheets ??
          (lowerName.endsWith(".csv") || lowerMime.includes("csv")
            ? [
                {
                  sheetName: "CSV",
                  rows: parseCsvRowsServer(fileBuf?.toString("utf8") ?? ""),
                },
              ]
            : fileBuf
              ? parseXlsxSheetsServer(fileBuf)
              : []);

        const textLines: string[] = [];
        for (const sheet of sheets) {
          if (sheet.rows.length < 2) continue;
          const savedProfile = await runInWorkspaceRlsReadonly(
            poolDb,
            workspaceId,
            (tx) =>
              lookupSavedTemplateProfile(
                tx,
                workspaceId,
                targetDomain,
                sheet.rows.slice(0, 30),
                supplierId ?? undefined,
              ),
          );
          const schema = await inferTabularSchema({
            workspaceId,
            userId: job.createdBy,
            input: {
              targetDomain,
              filename: job.fileName,
              sheetName: sheet.sheetName,
              supplierId: supplierId ?? undefined,
              sampleRows: sheet.rows.slice(0, 30),
              totalRowCount: sheet.rows.length,
            },
            savedProfile,
            poolDb,
          });
          if (!currencyOverride) {
            detectedCurrency = schema.transformRules.currency;
          }
          const compiled = compileTabularRowsDeterministically(
            sheet.rows,
            schema,
          );
          extractedItems.push(...compiled);

          const hdr = schema.detectedHeaders.join(" | ");
          textLines.push(`### Hoja: ${sheet.sheetName}\n| ${hdr} |`);
          for (const r of sheet.rows.slice(
            schema.headerRowIndex + 1,
            schema.headerRowIndex + 120,
          )) {
            textLines.push(`| ${r.join(" | ")} |`);
          }
        }
        if (!rawNarrativeText) {
          rawNarrativeText = textLines.join("\n");
        }
      } else if (
        lowerMime === "application/pdf" ||
        lowerName.endsWith(".pdf")
      ) {
        const pdfBase64 = fileBuf ? fileBuf.toString("base64") : undefined;
        const docRes = await extractItemsFromDocumentWithGemini({
          workspaceId,
          userId: job.createdBy,
          filename: job.fileName,
          targetDomain,
          extractedText: rawNarrativeText || undefined,
          pdfBase64,
          poolDb,
        });
        extractedItems = docRes.items;
        detectedDocNumber = docRes.documentNumber;
        if (!currencyOverride) detectedCurrency = docRes.currency;
      } else if (
        lowerMime.startsWith("image/") ||
        /\.(jpg|jpeg|png|webp)$/i.test(lowerName)
      ) {
        const imgMime = lowerMime.includes("png")
          ? "image/png"
          : lowerMime.includes("webp")
            ? "image/webp"
            : "image/jpeg";
        const docRes = await extractItemsFromDocumentWithGemini({
          workspaceId,
          userId: job.createdBy,
          filename: job.fileName,
          targetDomain,
          imageBase64: fileBuf ? fileBuf.toString("base64") : undefined,
          imageMimeType: imgMime,
          poolDb,
        });
        extractedItems = docRes.items;
        detectedDocNumber = docRes.documentNumber;
        if (!currencyOverride) detectedCurrency = docRes.currency;
      } else if (!rawNarrativeText && fileBuf) {
        rawNarrativeText = sanitizeDocumentStructuralContent(
          fileBuf.toString("utf8"),
        );
      }

      // 2. Apply multi-currency conversion to USD (`roundMoney2`) for `rag_document_items`
      const normalizedRagItems = extractedItems.map((it, idx) => {
        const itemCurr =
          currencyOverride ??
          (it.currency !== "USD" ? it.currency : detectedCurrency);
        const origPrice = it.originalUnitCost ?? it.unitCost ?? null;
        const fx = convertImportAmountToUsd(
          origPrice,
          itemCurr,
          rates,
          rateOverride,
        );
        const lineTotalUsd =
          fx.amountUsd !== null && it.quantity > 0
            ? roundMoney2(fx.amountUsd * it.quantity)
            : null;
        return {
          lineNumber: idx + 1,
          pageNumber: it.pageNumber ?? null,
          sku: it.skuAutoGenerated ? null : it.sku,
          barcode: it.barcode ?? null,
          description: it.nameOriginal ?? it.name,
          descriptionEs: it.name,
          quantity: it.quantity,
          uom: "UND",
          bultos: it.bultos ?? null,
          unidPerCaja: it.unidPerCaja ?? null,
          unitPriceOriginal: origPrice,
          currency: itemCurr,
          exchangeRateToUsd: fx.exchangeRateToUsd,
          unitPriceUsd: fx.amountUsd,
          lineTotalUsd,
          weightKg: it.weightKg ?? null,
          volumeCbm: it.volumeCbm ?? null,
          hsCode: it.hsCode ?? null,
          confidence: it.confidence,
          mathVerified: it.mathVerified,
        };
      });

      // 3. Build structure-aware chunks
      const chunkBundle =
        job.documentType === "packing_list" && normalizedRagItems.length > 0
          ? chunkPackingList({
              header: {
                containerNumber: detectedDocNumber ?? undefined,
                notes: containerId
                  ? `Contenedor vinculado: ${containerId}`
                  : undefined,
              },
              items: normalizedRagItems.map((ri) => ({
                sku: ri.sku ?? undefined,
                description: ri.description,
                translatedName: ri.descriptionEs,
                quantity: ri.quantity,
                uom: ri.uom,
                unitCostFob: ri.unitPriceUsd ?? undefined,
                totalCostFob: ri.lineTotalUsd ?? undefined,
                weightKg: ri.weightKg ?? undefined,
                volumeCbm: ri.volumeCbm ?? undefined,
              })),
            })
          : chunkRawCommercialDocument(
              rawNarrativeText.trim().length > 0
                ? rawNarrativeText
                : normalizedRagItems
                    .map(
                      (ri) =>
                        `Línea ${ri.lineNumber} | SKU: ${ri.sku ?? "S/N"} | ${ri.descriptionEs} | Cant: ${ri.quantity} | USD: ${ri.unitPriceUsd ?? 0}`,
                    )
                    .join("\n"),
              {
                documentType: job.documentType,
                documentNumber: detectedDocNumber ?? undefined,
                title,
              },
            );

      const canonicalFileUrl = `storage://${WORKSPACE_DOCUMENTS_BUCKET}/${job.storagePath}`;
      const enrichedMeta = {
        ...chunkBundle.metadata,
        ...(containerId ? { containerId } : {}),
        ...(supplierId ? { supplierId } : {}),
      };

      const ingestInput = {
        documentType: job.documentType,
        documentNumber: detectedDocNumber ?? undefined,
        title,
        fileUrl: canonicalFileUrl,
        fileName: job.fileName,
        fileSha256: computedSha256 ?? undefined,
        mimeType: job.mimeType,
        fileSizeBytes: job.fileSizeBytes,
        sourceModule: job.sourceModule,
        sourceEntityId: job.sourceEntityId ?? containerId ?? undefined,
        metadata: enrichedMeta,
        chunks: chunkBundle.chunks.slice(0, 500),
        items: normalizedRagItems.slice(0, 10_000),
      };

      // Update stage before external embedding call
      await runInWorkspaceRls(poolDb, workspaceId, (tx) =>
        tx
          .update(documentIngestionJob)
          .set({ stage: "embedding", updatedAt: new Date() })
          .where(
            and(
              eq(documentIngestionJob.id, job.id),
              eq(documentIngestionJob.workspaceId, workspaceId),
            ),
          ),
      );

      const prepared = await prepareIngestPayload(ingestInput, workspaceId);

      const persisted = await runInWorkspaceRls(
        poolDb,
        workspaceId,
        async (tx) => {
          const docRes = await persistPreparedIngest(
            tx,
            {
              workspace: { workspaceId },
              user: job.createdBy ? { id: job.createdBy } : undefined,
            },
            ingestInput,
            prepared,
          );

          await tx
            .update(documentIngestionJob)
            .set({
              documentId: docRes.documentId,
              status: "completed",
              stage: "indexed",
              processedUnits: job.totalUnits,
              lockedUntil: null,
              errorMessage: null,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(documentIngestionJob.id, job.id),
                eq(documentIngestionJob.workspaceId, workspaceId),
              ),
            );

          return docRes;
        },
        { statementTimeoutMs: 20_000 },
      );

      completed++;
      documentIds.push(persisted.documentId);
    } catch (jobErr) {
      failed++;
      const errMsg =
        jobErr instanceof Error
          ? jobErr.message.slice(0, 500)
          : "Error procesando documento";
      const terminal = job.attemptCount >= 3;
      try {
        await runInWorkspaceRls(poolDb, workspaceId, (tx) =>
          tx
            .update(documentIngestionJob)
            .set({
              status: terminal ? "failed" : "queued",
              stage: terminal ? "failed" : "retry_scheduled",
              lockedUntil: null,
              errorMessage: errMsg,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(documentIngestionJob.id, job.id),
                eq(documentIngestionJob.workspaceId, workspaceId),
              ),
            ),
        );
      } catch {
        // Ignore secondary status update failure
      }
    }
  }

  return {
    claimed: claimedJobs.length,
    completed,
    failed,
    documentIds,
  };
}
