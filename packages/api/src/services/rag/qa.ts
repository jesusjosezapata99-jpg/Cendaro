/**
 * Cendaro — Dual-Path Grounded Document Q&A Service (`rag.askDocuments` & Copilot `document_rag_qa`)
 *
 * Combines:
 *   1. Quantitative SQL Path: exact `SUM`/`COUNT`/`AVG` math over `rag_document_items`
 *      with `@cendaro/validators` `roundMoney2` (never trusting an LLM to sum 500 rows).
 *   2. Hybrid Retrieval + Reranker Path: `searchRagChunks` (pgvector + FTS RRF k=60)
 *      followed by Stage-2 listwise reranking (`rerankRagCandidates`).
 *   3. Grounded Synthesis + Clickable Citations: spotlighted `<document_evidence>` prompt
 *      with strict source attribution, role-based cost redaction, and `scanOutputDLP`.
 */

import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod/v4";

import type {
  RagAccessRole,
  RagAskDocumentsInput,
  RagDocumentCitation,
  RagDocumentType,
} from "@cendaro/validators";
import { ragDocumentItems, ragDocuments } from "@cendaro/db/schema";
import { roundMoney2 } from "@cendaro/validators";

import { runInWorkspaceRlsReadonly } from "../../trpc";
import {
  generateStructuredJson,
  isGenerativeAiConfigured,
} from "../ai/gemini-structured";
import {
  areRagGuardrailsEnabled,
  evaluateInputGuardrails,
  RagGuardrailViolationError,
  sanitizeDocumentStructuralContent,
  scanOutputDLP,
} from "./guardrails";
import { rerankRagCandidates } from "./reranker";
import {
  buildRagDocRoleSqlFilter,
  buildRagDocVendorSqlFilter,
  MANAGEMENT_ROLES,
  prepareSafeRagQueryEmbedding,
  redactConfidentialContent,
  searchRagChunks,
} from "./search";

const QUANTITATIVE_QUERY_REGEX =
  /\b(cuant[oa]s?|total(?:es)?|suma(?:r)?|promedio|unidades?|bultos?|cajas?|cartones?|peso|kg|kilos?|volumen|cbm|m3|lineas?|items?|productos?\s+en|valor|monto|importe)\b/i;

const QUALITATIVE_OR_SPECIFIC_FILTER_REGEX =
  /\b(quien(?:es)?|como|por\s+que|cual\s+es\s+(?:la\s+|el\s+)?(?:clausula|condicion|garantia|direccion|fecha|naviera|puerto|proveedor)|condiciones?|garantias?|clausulas?|penalidad|incoterm|puerto|naviera|buque|vencimiento|pago|cuenta|iban|rif|sku)\b|[a-z]{2,}[-_]\d{2,}/i;

const GROUNDED_ANSWER_ZOD_SCHEMA = z.object({
  answer: z.string().min(1).max(2_400),
  cited_chunk_ids: z.array(z.string().max(128)).max(12).default([]),
});

export interface TabularMathSummary {
  matchedDocuments: number;
  matchedItems: number;
  totalQuantity: number;
  totalCartons: number;
  totalWeightKg: number;
  totalVolumeCbm: number;
  totalUsd: number | null;
  topItems: {
    sku: string | null;
    description: string;
    quantity: number;
    uom: string | null;
    lineTotalUsd: number | null;
    documentTitle: string;
  }[];
}

export interface AskDocumentsResponse {
  question: string;
  answer: string;
  mode: "hybrid_sql_rag" | "hybrid_rag" | "no_evidence";
  tabularSummary: TabularMathSummary | null;
  citations: RagDocumentCitation[];
  latencyMs: number;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function resolveCitationHref(
  documentId: string,
  _documentType: RagDocumentType,
  metadata: Record<string, unknown>,
): string {
  const docMeta = (metadata.documentMetadata ?? metadata) as Record<
    string,
    unknown
  >;
  const containerId =
    typeof metadata.containerId === "string"
      ? metadata.containerId
      : typeof docMeta.containerId === "string"
        ? docMeta.containerId
        : null;
  if (containerId && UUID_REGEX.test(containerId)) {
    return `/containers/${containerId}`;
  }
  const orderId =
    typeof metadata.orderId === "string"
      ? metadata.orderId
      : typeof docMeta.orderId === "string"
        ? docMeta.orderId
        : null;
  if (orderId && UUID_REGEX.test(orderId)) {
    return `/orders/${orderId}`;
  }
  return `/documents?doc=${documentId}`;
}

export async function answerWorkspaceDocumentsQuestion(
  ctx: {
    db: NodePgDatabase<Record<string, unknown>>;
    workspace: { workspaceId: string; role: RagAccessRole };
    user: { id: string; vendorId?: string };
  },
  input: RagAskDocumentsInput,
): Promise<AskDocumentsResponse> {
  const startedAt = Date.now();
  const cleanQuestion = sanitizeDocumentStructuralContent(input.query).trim();
  if (cleanQuestion.length < 2) {
    throw new RagGuardrailViolationError(
      "EMPTY_AFTER_STRUCTURAL_SANITIZATION",
      1.0,
    );
  }
  if (areRagGuardrailsEnabled()) {
    const check = evaluateInputGuardrails(cleanQuestion);
    if (!check.passed) {
      throw new RagGuardrailViolationError(
        check.reason ?? "PROMPT_INJECTION_DETECTED",
        check.score,
      );
    }
  }

  const isManagement = MANAGEMENT_ROLES.has(ctx.workspace.role);
  const userVendorId =
    ctx.user.vendorId ??
    (ctx.workspace.role === "vendor" ? ctx.user.id : undefined);

  const isQuantitative = QUANTITATIVE_QUERY_REGEX.test(cleanQuestion);
  const isPureScopedQuantitative =
    Boolean(input.documentId ?? input.sourceEntityId) &&
    isQuantitative &&
    !QUALITATIVE_OR_SPECIFIC_FILTER_REGEX.test(cleanQuestion);

  const canOpenReadonlyTx =
    typeof (ctx.db as unknown as { transaction?: unknown }).transaction ===
    "function";

  const runRead = async <T>(
    fn: (tx: NodePgDatabase<Record<string, unknown>>) => Promise<T>,
  ): Promise<T> => {
    if (canOpenReadonlyTx) {
      return runInWorkspaceRlsReadonly(
        ctx.db as unknown as Parameters<typeof runInWorkspaceRlsReadonly>[0],
        ctx.workspace.workspaceId,
        (tx) => fn(tx as unknown as NodePgDatabase<Record<string, unknown>>),
      );
    }
    return fn(ctx.db);
  };

  const queryTabularAggregation = async (
    tx: NodePgDatabase<Record<string, unknown>>,
  ): Promise<{
    summary: TabularMathSummary | null;
    primaryDoc: {
      id: string;
      title: string;
      documentType: RagDocumentType;
      documentNumber: string | null;
      metadata: Record<string, unknown>;
    } | null;
  }> => {
    try {
      const docWhere = and(
        eq(ragDocuments.workspaceId, ctx.workspace.workspaceId),
        input.documentType
          ? eq(ragDocuments.documentType, input.documentType)
          : undefined,
        input.documentId ? eq(ragDocuments.id, input.documentId) : undefined,
        input.sourceEntityId
          ? sql`(${ragDocuments.metadata}->>'containerId' = ${input.sourceEntityId} OR ${ragDocuments.sourceEntityId}::text = ${input.sourceEntityId})`
          : undefined,
        buildRagDocRoleSqlFilter(ctx.workspace.role),
        buildRagDocVendorSqlFilter(ctx.workspace.role, userVendorId),
      );

      const aggRows = await tx
        .select({
          docCount: sql<number>`COUNT(DISTINCT ${ragDocuments.id})::int`,
          itemCount: sql<number>`COUNT(${ragDocumentItems.id})::int`,
          sumQty: sql<string>`COALESCE(SUM(${ragDocumentItems.quantity}), 0)`,
          sumCartons: sql<number>`COALESCE(SUM(${ragDocumentItems.bultos}), 0)::int`,
          sumWeight: sql<string>`COALESCE(SUM(${ragDocumentItems.weightKg}), 0)`,
          sumVolume: sql<string>`COALESCE(SUM(${ragDocumentItems.volumeCbm}), 0)`,
          sumUsd: sql<string>`COALESCE(SUM(${ragDocumentItems.lineTotalUsd}), 0)`,
        })
        .from(ragDocumentItems)
        .innerJoin(
          ragDocuments,
          and(
            eq(ragDocumentItems.documentId, ragDocuments.id),
            eq(ragDocuments.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .where(
          and(
            eq(ragDocumentItems.workspaceId, ctx.workspace.workspaceId),
            docWhere,
          ),
        );

      const agg = aggRows[0];
      if (!agg || Number(agg.itemCount) <= 0) {
        return { summary: null, primaryDoc: null };
      }

      const topRows = await tx
        .select({
          docId: ragDocuments.id,
          docType: ragDocuments.documentType,
          docNum: ragDocuments.documentNumber,
          docMeta: ragDocuments.metadata,
          sku: ragDocumentItems.sku,
          description: ragDocumentItems.description,
          descriptionEs: ragDocumentItems.descriptionEs,
          quantity: ragDocumentItems.quantity,
          uom: ragDocumentItems.uom,
          lineTotalUsd: ragDocumentItems.lineTotalUsd,
          documentTitle: ragDocuments.title,
        })
        .from(ragDocumentItems)
        .innerJoin(
          ragDocuments,
          and(
            eq(ragDocumentItems.documentId, ragDocuments.id),
            eq(ragDocuments.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .where(
          and(
            eq(ragDocumentItems.workspaceId, ctx.workspace.workspaceId),
            docWhere,
          ),
        )
        .orderBy(desc(ragDocumentItems.quantity))
        .limit(8);

      const firstRow = topRows[0];
      return {
        summary: {
          matchedDocuments: Number(agg.docCount),
          matchedItems: Number(agg.itemCount),
          totalQuantity: roundMoney2(Number(agg.sumQty)),
          totalCartons: Number(agg.sumCartons),
          totalWeightKg: roundMoney2(Number(agg.sumWeight)),
          totalVolumeCbm: Number(Number(agg.sumVolume).toFixed(4)),
          totalUsd: isManagement ? roundMoney2(Number(agg.sumUsd)) : null,
          topItems: topRows.map((r) => ({
            sku: r.sku,
            description: r.descriptionEs ?? r.description,
            quantity: roundMoney2(Number(r.quantity)),
            uom: r.uom,
            lineTotalUsd:
              isManagement && r.lineTotalUsd !== null
                ? roundMoney2(Number(r.lineTotalUsd))
                : null,
            documentTitle: r.documentTitle,
          })),
        },
        primaryDoc: firstRow
          ? {
              id: firstRow.docId,
              title: firstRow.documentTitle,
              documentType: firstRow.docType,
              documentNumber: firstRow.docNum,
              metadata: (firstRow.docMeta ?? {}) as Record<string, unknown>,
            }
          : null,
      };
    } catch {
      return { summary: null, primaryDoc: null };
    }
  };

  // 0. Zero-API Deterministic SQL Fast-Path: when a scoped query asks purely for
  //    exact totals/quantities/weights/cartons/USD, answer straight from `rag_document_items`
  //    in <10ms with 0 embedding calls and 0 LLM calls.
  if (isPureScopedQuantitative) {
    const fastSql = await runRead((tx) => queryTabularAggregation(tx));
    if (fastSql.summary && fastSql.summary.matchedItems > 0) {
      const s = fastSql.summary;
      const usdClause =
        s.totalUsd !== null && s.totalUsd > 0
          ? `, valor total verificado $${s.totalUsd.toFixed(2)} USD`
          : "";
      const rawAns = `Cálculo SQL exacto sobre ${s.matchedItems} líneas (${s.matchedDocuments} documento${s.matchedDocuments === 1 ? "" : "s"}): ${s.totalQuantity} unidades totales, ${s.totalCartons} bultos/cajas, ${s.totalWeightKg} kg${usdClause}.`;
      const safeAns = scanOutputDLP(
        !isManagement ? redactConfidentialContent(rawAns) : rawAns,
      ).sanitized.trim();

      const fastCitations: RagDocumentCitation[] = fastSql.primaryDoc
        ? [
            {
              documentId: fastSql.primaryDoc.id,
              title: scanOutputDLP(fastSql.primaryDoc.title).sanitized,
              documentType: fastSql.primaryDoc.documentType,
              documentNumber: fastSql.primaryDoc.documentNumber,
              pageNumber: null,
              similarity: 1,
              snippet: safeAns.slice(0, 260),
              href: resolveCitationHref(
                fastSql.primaryDoc.id,
                fastSql.primaryDoc.documentType,
                fastSql.primaryDoc.metadata,
              ),
            },
          ]
        : [];

      return {
        question: cleanQuestion,
        answer: safeAns,
        mode: "hybrid_sql_rag",
        tabularSummary: s,
        citations: fastCitations,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  // 1. Compute safe PII-vaulted query embedding OUTSIDE any DB transaction (hits L1 workspace LRU)
  const { queryEmbedding } = await prepareSafeRagQueryEmbedding(
    cleanQuestion,
    ctx.workspace.workspaceId,
  );

  // 2. Short READ ONLY DB session: sequential SQL aggregation (if quantitative) + Hybrid RAG search
  const { ragSearchRes, tabularSummary } = await runRead(async (tx) => {
    const computedTabular =
      isQuantitative || input.documentId || input.sourceEntityId
        ? (await queryTabularAggregation(tx)).summary
        : null;

    const searchOut = await searchRagChunks(
      { ...ctx, db: tx },
      {
        query: cleanQuestion,
        documentType: input.documentType,
        limit: Math.max(input.topK * 3, 15),
        minScore: 0.2,
      },
      { precomputedEmbedding: queryEmbedding },
    );

    const scopedResults = searchOut.results.filter((r) => {
      if (input.documentId && r.documentId !== input.documentId) {
        return false;
      }
      if (input.sourceEntityId) {
        const docMeta = (r.metadata.documentMetadata ?? r.metadata) as Record<
          string,
          unknown
        >;
        const cId =
          r.metadata.containerId ??
          docMeta.containerId ??
          r.metadata.sourceEntityId ??
          docMeta.sourceEntityId;
        if (cId !== input.sourceEntityId) return false;
      }
      return true;
    });

    return {
      ragSearchRes: scopedResults,
      tabularSummary: computedTabular,
    };
  });

  // 3. Stage-2 Reranking OUTSIDE any DB transaction
  const reranked = await rerankRagCandidates({
    query: cleanQuestion,
    candidates: ragSearchRes,
    topK: input.topK,
    workspaceId: ctx.workspace.workspaceId,
    userId: ctx.user.id,
    poolDb: ctx.db,
  });

  const citations: RagDocumentCitation[] = reranked.map((chunk) => {
    const pageRaw = chunk.metadata.pageNumber ?? chunk.metadata.page_number;
    const pageNumber =
      typeof pageRaw === "number" && Number.isInteger(pageRaw) && pageRaw >= 1
        ? pageRaw
        : null;
    const snippetClean = scanOutputDLP(
      (!isManagement ? redactConfidentialContent(chunk.content) : chunk.content)
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 260),
    ).sanitized;

    return {
      documentId: chunk.documentId,
      chunkId: chunk.chunkId,
      title: chunk.title,
      documentType: chunk.documentType,
      documentNumber: chunk.documentNumber,
      pageNumber,
      similarity: chunk.similarity,
      snippet: snippetClean,
      href: resolveCitationHref(
        chunk.documentId,
        chunk.documentType,
        chunk.metadata,
      ),
    };
  });

  if (citations.length === 0 && !tabularSummary) {
    return {
      question: cleanQuestion,
      answer:
        "No se encontraron documentos indexados con evidencia suficiente para responder esa consulta en tu espacio de trabajo.",
      mode: "no_evidence",
      tabularSummary: null,
      citations: [],
      latencyMs: Date.now() - startedAt,
    };
  }

  // 4. Spotlighted Grounded Synthesis (LLM when configured; exact deterministic synthesis offline)
  let synthesizedAnswer = "";
  if (isGenerativeAiConfigured()) {
    try {
      const evidenceXml = [
        tabularSummary
          ? `<sql_verified_totals items="${tabularSummary.matchedItems}" documents="${tabularSummary.matchedDocuments}" quantity="${tabularSummary.totalQuantity}" cartons="${tabularSummary.totalCartons}" weight_kg="${tabularSummary.totalWeightKg}" volume_cbm="${tabularSummary.totalVolumeCbm}"${tabularSummary.totalUsd !== null ? ` total_usd="${tabularSummary.totalUsd}"` : ""} />`
          : "",
        ...reranked.map(
          (c, i) =>
            `<document_evidence index="${i + 1}" chunk_id="${c.chunkId}" title="${c.title.replace(/"/g, "'")}" doc_number="${c.documentNumber ?? "S/N"}">\n${c.content.slice(0, 900)}\n</document_evidence>`,
        ),
      ]
        .filter(Boolean)
        .join("\n\n");

      // Evidence placed FIRST so follow-up questions on the same document hit Gemini Implicit Context Cache
      const llmRes = await generateStructuredJson({
        workspaceId: ctx.workspace.workspaceId,
        userId: ctx.user.id,
        operationLabel: "rag_ask_documents",
        systemInstruction:
          'Eres el analista documental verificable de Cendaro ERP. Responde en español profesional usando ÚNICAMENTE los datos contenidos en `<sql_verified_totals>` y `<document_evidence>`. Si hay totales SQL en `<sql_verified_totals>`, usa esas cifras exactas sin recalcularlas. Cita entre corchetes el título o número de documento (ej. `[Packing List MSCU1234567]`). Si un dato no aparece en la evidencia, indícalo explícitamente sin inventar. Devuelve únicamente un objeto JSON válido con la forma {"answer":"...","cited_chunk_ids":["..."]}.',
        untrustedUserText: `Evidencia verificada:\n${evidenceXml}\n\nPregunta: ${cleanQuestion}`,
        zodSchema: GROUNDED_ANSWER_ZOD_SCHEMA,
        omitResponseSchema: true,
        maxOutputTokens: 900,
        poolDb: ctx.db as Parameters<
          typeof generateStructuredJson
        >[0]["poolDb"],
        timeoutMs: 12_000,
      });

      if (llmRes.data.answer) {
        synthesizedAnswer = llmRes.data.answer;
      }
    } catch {
      // Fall through to deterministic synthesis
    }
  }

  if (!synthesizedAnswer) {
    const parts: string[] = [];
    if (tabularSummary) {
      const usdClause =
        tabularSummary.totalUsd !== null && tabularSummary.totalUsd > 0
          ? `, valor total verificado $${tabularSummary.totalUsd.toFixed(2)} USD`
          : "";
      parts.push(
        `Cálculo SQL exacto sobre ${tabularSummary.matchedItems} líneas (${tabularSummary.matchedDocuments} documento${tabularSummary.matchedDocuments === 1 ? "" : "s"}): ${tabularSummary.totalQuantity} unidades totales, ${tabularSummary.totalCartons} bultos/cajas, ${tabularSummary.totalWeightKg} kg${usdClause}.`,
      );
    }
    const top = citations[0];
    if (top) {
      parts.push(
        `Fuente principal [${top.title}${top.documentNumber ? ` #${top.documentNumber}` : ""}]: ${top.snippet}`,
      );
    }
    synthesizedAnswer = parts.join(" ");
  }

  const roleSafeAnswer = !isManagement
    ? redactConfidentialContent(synthesizedAnswer)
    : synthesizedAnswer;
  const finalSafeAnswer = scanOutputDLP(roleSafeAnswer).sanitized.trim();

  return {
    question: cleanQuestion,
    answer: finalSafeAnswer,
    mode: tabularSummary ? "hybrid_sql_rag" : "hybrid_rag",
    tabularSummary,
    citations,
    latencyMs: Date.now() - startedAt,
  };
}
