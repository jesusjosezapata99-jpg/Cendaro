/**
 * Cendaro — Stage-2 Hybrid Reranker for RAG Document Chunks
 *
 * Combines deterministic exact-code / lexical overlap scoring with optional
 * listwise `gemini-3.5-flash-lite` cross-reranking (`Top-35 -> Top-K`, 4s timeout)
 * over already-authorized, role-redacted candidate chunks.
 */

import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod/v4";

import {
  DEFAULT_GEMINI_FALLBACK_MODEL,
  generateStructuredJson,
  isGenerativeAiConfigured,
} from "../ai/gemini-structured";
import { sanitizeDocumentStructuralContent } from "./guardrails";

const RERANKER_ZOD_SCHEMA = z.object({
  ranked_ids: z.array(z.string().max(128)).max(40),
});

function foldTokens(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9-]+/)
    .filter((t) => t.length >= 2);
}

function analyzeCandidateOverlap(
  qTokens: readonly string[],
  candidate: {
    title: string;
    documentNumber?: string | null;
    content: string;
    similarity: number;
  },
): { detScore: number; codeHits: number } {
  if (qTokens.length === 0) {
    return { detScore: candidate.similarity, codeHits: 0 };
  }

  const haystack =
    `${candidate.documentNumber ?? ""} ${candidate.title} ${candidate.content}`
      .normalize("NFKC")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

  let matched = 0;
  let codeHits = 0;
  let codeBoost = 0;
  for (const tok of qTokens) {
    if (haystack.includes(tok)) {
      matched++;
      // Boost alphanumeric commercial identifiers (SKUs, container IDs, invoice/BL codes)
      if (/[0-9]/.test(tok) && tok.length >= 3) {
        codeHits++;
        codeBoost += 0.14;
      }
    }
  }

  const coverage = matched / qTokens.length;
  const detScore = Math.min(
    1,
    candidate.similarity * 0.65 + coverage * 0.25 + Math.min(0.25, codeBoost),
  );
  return { detScore, codeHits };
}

/**
 * Computes a fast deterministic hybrid relevance score combining vector/RRF
 * similarity with exact SKU/container/invoice token overlap so offline and
 * confidence-gated paths promote exact code & specification matches to rank #1.
 */
export function computeDeterministicRerankScore(
  query: string,
  candidate: {
    title: string;
    documentNumber?: string | null;
    content: string;
    similarity: number;
  },
): number {
  return analyzeCandidateOverlap(foldTokens(query), candidate).detScore;
}

export interface RerankConfidenceGateResult {
  bypassLlm: boolean;
  reason:
    | "tiny_pool"
    | "high_confidence_margin"
    | "exact_code_winner"
    | "clear_order_within_topk"
    | "ambiguous_needs_llm";
  topScore: number;
  margin: number;
}

/**
 * SOTA Adaptive Confidence Gate: evaluates whether Stage-1.5 RRF + lexical overlap
 * already produced an unambiguous winner so we skip the Stage-2 LLM call (0 API calls,
 * <0.2ms latency), reserving neural listwise reranking strictly for ambiguous queries.
 */
export function evaluateRerankConfidenceGate(
  scored: readonly { detScore: number; codeHits: number }[],
  topK: number,
): RerankConfidenceGateResult {
  const first = scored[0];
  const second = scored[1];
  if (!first || !second || scored.length <= 2) {
    return {
      bypassLlm: true,
      reason: "tiny_pool",
      topScore: first?.detScore ?? 0,
      margin: first ? first.detScore - (second?.detScore ?? 0) : 0,
    };
  }

  const margin = first.detScore - second.detScore;

  // 1. Consensus winner: strong combined dense + lexical score with clear gap over rank #2
  if (first.detScore >= 0.84 && margin >= 0.12) {
    return {
      bypassLlm: true,
      reason: "high_confidence_margin",
      topScore: first.detScore,
      margin,
    };
  }

  // 2. Unambiguous commercial code winner (SKU / Container / Invoice / B/L matched only in #1)
  if (
    first.codeHits > 0 &&
    second.codeHits === 0 &&
    first.detScore >= 0.72 &&
    margin >= 0.08
  ) {
    return {
      bypassLlm: true,
      reason: "exact_code_winner",
      topScore: first.detScore,
      margin,
    };
  }

  // 3. Small pool that already fits inside topK with clear separation at the head
  if (scored.length <= topK && margin >= 0.18) {
    return {
      bypassLlm: true,
      reason: "clear_order_within_topk",
      topScore: first.detScore,
      margin,
    };
  }

  return {
    bypassLlm: false,
    reason: "ambiguous_needs_llm",
    topScore: first.detScore,
    margin,
  };
}

export interface RerankCandidatesInput<
  T extends {
    chunkId: string;
    title: string;
    documentNumber?: string | null;
    content: string;
    similarity: number;
  },
> {
  query: string;
  candidates: readonly T[];
  topK: number;
  workspaceId: string;
  userId?: string;
  poolDb?: NodePgDatabase<Record<string, unknown>>;
  timeoutMs?: number;
  allowLlm?: boolean;
}

export async function rerankRagCandidates<
  T extends {
    chunkId: string;
    title: string;
    documentNumber?: string | null;
    content: string;
    similarity: number;
  },
>(params: RerankCandidatesInput<T>): Promise<T[]> {
  const pool = params.candidates.slice(0, 35);
  if (pool.length <= 1) {
    return pool.slice(0, params.topK);
  }

  const qTokens = foldTokens(params.query);

  // Stage-1.5 deterministic hybrid score
  const scored = pool
    .map((item, idx) => {
      const { detScore, codeHits } = analyzeCandidateOverlap(qTokens, item);
      return {
        item,
        idx,
        detScore,
        codeHits,
      };
    })
    .sort((a, b) => b.detScore - a.detScore || a.idx - b.idx);

  const gate = evaluateRerankConfidenceGate(scored, params.topK);
  const allowLlm = params.allowLlm ?? true;

  if (!allowLlm || !isGenerativeAiConfigured() || gate.bypassLlm) {
    return scored.slice(0, params.topK).map((s) => ({
      ...s.item,
      similarity: Number(Math.max(s.item.similarity, s.detScore).toFixed(4)),
    }));
  }

  try {
    const cleanQuery = sanitizeDocumentStructuralContent(params.query).slice(
      0,
      360,
    );
    // Cap ambiguous window sent to flash-lite at top 18 (50% fewer tokens; tail 19..35 kept as fallback)
    const llmWindow = scored.slice(0, 18);
    const payload = JSON.stringify({
      query: cleanQuery,
      passages: llmWindow.map((s) => ({
        id: s.item.chunkId,
        doc: s.item.documentNumber
          ? `${s.item.title} (${s.item.documentNumber})`
          : s.item.title,
        text: s.item.content.slice(0, 320),
      })),
    });

    const res = await generateStructuredJson({
      workspaceId: params.workspaceId,
      userId: params.userId,
      operationLabel: "rag_rerank_listwise",
      systemInstruction:
        'Eres un reranker de recuperación documental B2B. Ordena los `id` de `passages` de mayor a menor relevancia exacta para responder `query` (priorizando coincidencias exactas de SKU, contenedor, factura, medidas y cifras verificables). Devuelve únicamente un objeto JSON válido con la forma {"ranked_ids":["id_1","id_2"]}.',
      untrustedUserText: payload,
      zodSchema: RERANKER_ZOD_SCHEMA,
      omitResponseSchema: true,
      candidateModelsOverride: [DEFAULT_GEMINI_FALLBACK_MODEL],
      maxAttemptsPerModel: 1,
      maxOutputTokens: 320,
      poolDb: params.poolDb as Parameters<
        typeof generateStructuredJson
      >[0]["poolDb"],
      timeoutMs: params.timeoutMs ?? 3_500,
    });

    if (res.data.ranked_ids.length === 0) {
      return scored.slice(0, params.topK).map((s) => s.item);
    }

    const byId = new Map(scored.map((s) => [s.item.chunkId, s]));
    const seen = new Set<string>();
    const reranked: T[] = [];

    for (const id of res.data.ranked_ids) {
      const hit = byId.get(id);
      if (!hit || seen.has(id)) continue;
      seen.add(id);
      reranked.push(hit.item);
      if (reranked.length >= params.topK) break;
    }

    if (reranked.length < params.topK) {
      for (const s of scored) {
        if (seen.has(s.item.chunkId)) continue;
        reranked.push(s.item);
        if (reranked.length >= params.topK) break;
      }
    }

    return reranked;
  } catch {
    return scored.slice(0, params.topK).map((s) => s.item);
  }
}
