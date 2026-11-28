/**
 * Cendaro — Anthropic-Style Situational Contextualizer for Unstructured RAG Chunks
 *
 * Prepends a concise 1–2 sentence situational context header to unstructured document
 * chunks (`section` / `general`) BEFORE generating embeddings and FTS tsvectors so
 * ambiguous clauses, terms, or payment instructions retain full document provenance.
 *
 * Security invariants:
 *   • Runs strictly AFTER `tokenizeAndVaultContent` so 0% cleartext PII/FOB touches Gemini.
 *   • Skips structured `document_summary` and `row_group` chunks (which already carry
 *     deterministic `[DOCUMENTO: ...]` headers).
 *   • Graceful offline no-op when Gemini is not configured or rate-limited.
 */

import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod/v4";

import type { RagDocumentType } from "@cendaro/validators";

import {
  DEFAULT_GEMINI_FALLBACK_MODEL,
  generateStructuredJson,
  isGenerativeAiConfigured,
} from "../ai/gemini-structured";
import { sanitizeDocumentStructuralContent, scanOutputDLP } from "./guardrails";

const CONTEXTUALIZER_ZOD_SCHEMA = z.object({
  contexts: z
    .array(
      z.object({
        index: z.number().int().min(0).max(50),
        prefix: z.string().max(260),
      }),
    )
    .max(50),
});

export interface ContextualizeChunksInput {
  workspaceId: string;
  userId?: string;
  documentTitle: string;
  documentType: RagDocumentType;
  documentSummary: string;
  chunks: {
    index: number;
    chunkType: string;
    sanitizedContent: string;
  }[];
  poolDb?: NodePgDatabase<Record<string, unknown>>;
}

export async function enrichChunksWithSituationalContext(
  params: ContextualizeChunksInput,
): Promise<Map<number, string>> {
  const enrichedByIndex = new Map<number, string>();
  if (!isGenerativeAiConfigured()) {
    return enrichedByIndex;
  }

  // Only enrich multi-section narrative/unstructured chunks lacking `[DOCUMENTO:` prefixes (max 20 per doc)
  const candidates = params.chunks
    .filter(
      (c) =>
        c.chunkType !== "document_summary" &&
        c.chunkType !== "row_group" &&
        !c.sanitizedContent.startsWith("[DOCUMENTO:") &&
        c.sanitizedContent.trim().length >= 40,
    )
    .slice(0, 20);

  // Skip single-chunk short notes where a deterministic document header is already sufficient (0 API calls)
  if (candidates.length === 0) {
    return enrichedByIndex;
  }
  if (candidates.length === 1) {
    const single = candidates[0];
    if (single && single.sanitizedContent.length <= 600) {
      const detHeader = sanitizeDocumentStructuralContent(
        `${params.documentType}: ${params.documentTitle.slice(0, 140)}`,
      ).trim();
      enrichedByIndex.set(
        single.index,
        `[Contexto: ${detHeader}]\n${single.sanitizedContent}`,
      );
      return enrichedByIndex;
    }
  }

  try {
    // Static document context placed FIRST to maximize prefix locality, followed by chunk excerpts
    const promptBody = JSON.stringify({
      document: {
        title: params.documentTitle.slice(0, 180),
        type: params.documentType,
        summary: params.documentSummary.slice(0, 800),
      },
      chunks: candidates.map((c) => ({
        index: c.index,
        excerpt: c.sanitizedContent.slice(0, 550),
      })),
    });

    const res = await generateStructuredJson({
      workspaceId: params.workspaceId,
      userId: params.userId,
      operationLabel: "rag_contextualize_chunks",
      systemInstruction:
        'Eres un indexador documental empresarial en español. Para cada fragmento (`chunks`), redacta un `prefix` situacional breve (máximo 1 oración, <= 180 caracteres) que ubique el fragmento dentro del documento (`document.type`, `document.title` y tema de la sección) sin inventar cifras ni alterar tokens `<PII_...>` o `<CONF_...>`. Devuelve únicamente JSON válido con la forma {"contexts":[{"index":0,"prefix":"..."}]}.',
      untrustedUserText: promptBody,
      zodSchema: CONTEXTUALIZER_ZOD_SCHEMA,
      omitResponseSchema: true,
      candidateModelsOverride: [DEFAULT_GEMINI_FALLBACK_MODEL],
      maxAttemptsPerModel: 1,
      maxOutputTokens: 900,
      poolDb: params.poolDb as Parameters<
        typeof generateStructuredJson
      >[0]["poolDb"],
      timeoutMs: 7_000,
    });

    for (const item of res.data.contexts) {
      const target = candidates.find((c) => c.index === item.index);
      if (!target) continue;
      const cleanPrefix = scanOutputDLP(
        sanitizeDocumentStructuralContent(item.prefix),
      ).sanitized.trim();
      if (cleanPrefix.length >= 10) {
        enrichedByIndex.set(
          target.index,
          `[Contexto: ${cleanPrefix}]\n${target.sanitizedContent}`,
        );
      }
    }
  } catch {
    // Graceful fallback: return un-enriched map so ingestion never stalls
  }

  return enrichedByIndex;
}
