import { describe, expect, it } from "vitest";

import {
  isHelperWorksheetName,
  RAG_DOCUMENT_TYPES,
  unrollMergedSheetRows,
} from "@cendaro/validators";

import {
  convertImportAmountToUsd,
  DEFAULT_IMPORT_EXCHANGE_RATES,
} from "../../src/services/ai/import-currency";
import {
  chunkRawCommercialDocument,
  clearEmbeddingCache,
  evaluateRerankConfidenceGate,
  generateDeterministicEmbedding,
  generateEmbeddings,
  getEmbeddingCacheStats,
  isRoleAllowed,
  isVendorAllowed,
  prepareSafeRagQueryEmbedding,
  redactConfidentialContent,
  rerankRagCandidates,
} from "../../src/services/rag";

function cosineSim(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return dot;
}

function lexicalOverlapRank(
  query: string,
  corpus: readonly { chunkId: string; title: string; content: string }[],
): Map<string, number> {
  const qTokens = query
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9\u4e00-\u9fff-]+/)
    .filter((t) => t.length >= 2);

  const scored = corpus
    .map((doc) => {
      const hay = `${doc.title} ${doc.content}`
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
      let hits = 0;
      for (const tok of qTokens) {
        if (hay.includes(tok)) hits++;
      }
      return { chunkId: doc.chunkId, hits };
    })
    .filter((s) => s.hits > 0)
    .sort((a, b) => b.hits - a.hits);

  const ranks = new Map<string, number>();
  scored.forEach((s, idx) => ranks.set(s.chunkId, idx + 1));
  return ranks;
}

describe("Enterprise SOTA RAG & Universal IDP Quantitative Benchmark (F9)", () => {
  it("achieves Recall@5 >= 0.92 and MRR@10 >= 0.85 across trilingual (ES/EN/ZH) SKU, BL, RIF, customs & contract queries via Hybrid RRF + Stage-2 Reranker", async () => {
    const corpus = [
      {
        chunkId: "chk-pl-01",
        documentNumber: "PL-2026-881",
        title: "Packing List Contenedor TCLU7748192 Yiwu",
        content:
          "Contenedor TCLU7748192 | BL MEDU991044 | SKU-BRK-8820 Pastillas de freno cerámicas delanteras 刹车片 | 480 cajas | 9,600 unidades | Puerto La Guaira",
      },
      {
        chunkId: "chk-pl-02",
        documentNumber: "PL-2026-882",
        title: "Packing List Contenedor MSKU5512098 Ningbo",
        content:
          "Contenedor MSKU5512098 | SKU-FLT-3090 Filtro de aceite sintético 机油滤清器 | 300 bultos | Peso bruto 4,250 kg | Puerto Cabello",
      },
      {
        chunkId: "chk-inv-03",
        documentNumber: "FAC-009412",
        title: "Factura Fiscal SENIAT FAC-009412 Distribuidora Carabobo",
        content:
          "Factura Fiscal FAC-009412 | Control 00-884120 | Comprador: Distribuidora Carabobo C.A. RIF J-31499021-8 | Total USD 14,850.00 | Condición 30 días",
      },
      {
        chunkId: "chk-bl-04",
        documentNumber: "BL-COSU63918820",
        title: "Bill of Lading COSU63918820 Buque COSCO Shipping",
        content:
          "Conocimiento de Embarque B/L COSU63918820 | Vessel: COSCO HARMONY V.114W | Port of Loading: Shenzhen | Port of Discharge: Puerto Cabello | 2x40HQ",
      },
      {
        chunkId: "chk-dua-05",
        documentNumber: "DUA-2026-44109",
        title: "Declaración Única de Aduanas DUA-2026-44109 SENIAT",
        content:
          "Declaración Aduanera DUA-2026-44109 | Código Arancelario HS 8708.30.90 | Régimen Importación Ordinaria | Aduana Principal Marítima La Guaira | Agente Aduanal Global",
      },
      {
        chunkId: "chk-dn-06",
        documentNumber: "NE-004511",
        title: "Nota de Entrega NE-004511 Almacén Boleíta",
        content:
          "Nota de Entrega NE-004511 | Despacho ruta Gran Caracas | Recibido por Inversiones Chacao RIF J-40229911-3 | 120 baterías AGM SKU-BAT-70AH",
      },
      {
        chunkId: "chk-inv-sheet-07",
        documentNumber: "INV-FIS-2026-11",
        title: "Hoja de Inventario Físico Galpón Valencia Noviembre",
        content:
          "Conteo físico Galpón Valencia | SKU-PMP-4410 Bomba de agua aluminio Toyota Hilux | Existencia auditada: 342 unidades | Estante B-14",
      },
      {
        chunkId: "chk-cat-08",
        documentNumber: "CAT-LED-2026",
        title: "Catálogo Proveedor Guangzhou Iluminación Automotriz",
        content:
          "Catálogo Técnico LED | Modelo SKU-LED-H4-PRO Bombillo H4 120W 24000LM IP68 Canbus 汽车大灯 | Garantía de fábrica 24 meses",
      },
      {
        chunkId: "chk-price-09",
        documentNumber: "LP-MAYOR-Q4",
        title: "Lista de Precios Mayoristas Q4 2026",
        content:
          "Lista oficial mayorista Q4 | Descuento por volumen 8% en compras mayores a 100 unidades de amortiguadores SKU-SHK-9001 | Vigencia diciembre 2026",
      },
      {
        chunkId: "chk-contract-10",
        documentNumber: "CTR-EXCLUSIVIDAD-2026",
        title: "Contrato de Distribución Exclusiva Región Oriental",
        content:
          "Contrato CTR-EXCLUSIVIDAD-2026 | Cláusula Séptima: meta trimestral mínima de USD 45,000 en estados Anzoátegui, Monagas y Sucre | Penalidad por mora 2%",
      },
      {
        chunkId: "chk-pay-11",
        documentNumber: "ZELLE-99481022",
        title: "Comprobante de Pago Internacional Zelle #99481022",
        content:
          "Soporte de pago confirmado | Referencia Zelle 99481022 | Monto USD 6,420.00 | Ordenante Comercializadora Maracaibo RIF J-29881100-5",
      },
      {
        chunkId: "chk-pur-12",
        documentNumber: "PI-SHANGHAI-773",
        title: "Proforma / Factura de Compra PI-SHANGHAI-773",
        content:
          "Purchase Invoice PI-SHANGHAI-773 | Alternadores 24V carga pesada SKU-ALT-24VHD | Incoterm CIF La Guaira | Embarque parcial permitido",
      },
    ];

    const indexedCorpus = corpus.map((c) => ({
      ...c,
      embedding: generateDeterministicEmbedding(
        `${c.documentNumber} ${c.title} ${c.content}`,
      ),
    }));

    const benchmarkQueries: { query: string; expectedChunkId: string }[] = [
      {
        query: "SKU-BRK-8820 pastillas de freno contenedor TCLU7748192",
        expectedChunkId: "chk-pl-01",
      },
      {
        query: "刹车片 BL MEDU991044 cajas",
        expectedChunkId: "chk-pl-01",
      },
      {
        query: "机油滤清器 SKU-FLT-3090 Ningbo",
        expectedChunkId: "chk-pl-02",
      },
      {
        query: "RIF J-31499021-8 control 00-884120 Distribuidora Carabobo",
        expectedChunkId: "chk-inv-03",
      },
      {
        query: "Bill of Lading COSU63918820 buque COSCO HARMONY Shenzhen",
        expectedChunkId: "chk-bl-04",
      },
      {
        query:
          "código arancelario HS 8708.30.90 declaración aduana DUA-2026-44109",
        expectedChunkId: "chk-dua-05",
      },
      {
        query: "nota de entrega NE-004511 baterías AGM SKU-BAT-70AH",
        expectedChunkId: "chk-dn-06",
      },
      {
        query:
          "existencia bomba de agua SKU-PMP-4410 Galpón Valencia estante B-14",
        expectedChunkId: "chk-inv-sheet-07",
      },
      {
        query: "bombillo SKU-LED-H4-PRO 24000LM IP68 garantía",
        expectedChunkId: "chk-cat-08",
      },
      {
        query:
          "descuento volumen amortiguadores SKU-SHK-9001 lista mayorista Q4",
        expectedChunkId: "chk-price-09",
      },
      {
        query: "cláusula séptima meta trimestral distribución región oriental",
        expectedChunkId: "chk-contract-10",
      },
      {
        query: "referencia Zelle 99481022 Comercializadora Maracaibo",
        expectedChunkId: "chk-pay-11",
      },
      {
        query: "PI-SHANGHAI-773 alternadores 24V SKU-ALT-24VHD",
        expectedChunkId: "chk-pur-12",
      },
    ];

    const RRF_K = 60;
    let hitsAt5 = 0;
    let reciprocalRankSum = 0;

    for (const q of benchmarkQueries) {
      const qEmb = generateDeterministicEmbedding(q.query);
      const denseSorted = [...indexedCorpus]
        .map((doc) => ({
          ...doc,
          denseSim: cosineSim(qEmb, doc.embedding),
        }))
        .sort((a, b) => b.denseSim - a.denseSim);

      const lexRanks = lexicalOverlapRank(q.query, corpus);

      const rrfCandidates = denseSorted
        .map((doc, idx) => {
          const denseRank = idx + 1;
          const lexRank = lexRanks.get(doc.chunkId);
          const rrfScore =
            1 / (RRF_K + denseRank) + (lexRank ? 1 / (RRF_K + lexRank) : 0);
          return {
            chunkId: doc.chunkId,
            title: doc.title,
            documentNumber: doc.documentNumber,
            content: doc.content,
            similarity: Math.min(1, doc.denseSim * 0.6 + rrfScore * 20),
          };
        })
        .sort((a, b) => b.similarity - a.similarity);

      const reranked = await rerankRagCandidates({
        query: q.query,
        candidates: rrfCandidates,
        topK: 10,
        workspaceId: "00000000-0000-4000-8000-000000000001",
        allowLlm: false,
      });

      const foundIdx = reranked.findIndex(
        (r) => r.chunkId === q.expectedChunkId,
      );
      if (foundIdx >= 0 && foundIdx < 5) {
        hitsAt5++;
      }
      if (foundIdx >= 0 && foundIdx < 10) {
        reciprocalRankSum += 1 / (foundIdx + 1);
      }
    }

    const recallAt5 = hitsAt5 / benchmarkQueries.length;
    const mrrAt10 = reciprocalRankSum / benchmarkQueries.length;

    expect(recallAt5).toBeGreaterThanOrEqual(0.92);
    expect(mrrAt10).toBeGreaterThanOrEqual(0.85);
  });

  it("unrolls horizontal banners, vertical 2-row composite Excel headers, and skips instruction/legend sheets", () => {
    expect(isHelperWorksheetName("Instrucciones")).toBe(true);
    expect(isHelperWorksheetName("填写说明")).toBe(true);
    expect(isHelperWorksheetName("Packing List 40HQ")).toBe(false);

    const rawGrid = [
      ["SISTEMA DE FRENOS CERÁMICOS", "", "", ""],
      ["SKU", "Descripción", "Precio", ""],
      ["", "", "USD", "CNY"],
      ["BRK-01", "Pastilla Delantera", "12.50", "88.00"],
    ];

    const merges = [
      // Banner A1:D1
      { s: { r: 0, c: 0 }, e: { r: 0, c: 3 } },
      // Vertical header A2:A3 ("SKU")
      { s: { r: 1, c: 0 }, e: { r: 2, c: 0 } },
      // Vertical header B2:B3 ("Descripción")
      { s: { r: 1, c: 1 }, e: { r: 2, c: 1 } },
      // Horizontal group header C2:D2 ("Precio")
      { s: { r: 1, c: 2 }, e: { r: 1, c: 3 } },
    ];

    const unrolled = unrollMergedSheetRows(rawGrid, merges);
    // Composite header row combines parent + unit sub-header cleanly
    const headerRow = unrolled.find(
      (r) => r[0] === "SKU" && r[2] === "Precio USD",
    );
    expect(headerRow).toBeDefined();
    expect(headerRow?.[1]).toBe("Descripción");
    expect(headerRow?.[3]).toBe("Precio CNY");
  });

  it("converts CNY, VES, and EUR supplier prices to exact roundMoney2 USD amounts", () => {
    const cnyToUsd = convertImportAmountToUsd(
      72.5,
      "CNY",
      DEFAULT_IMPORT_EXCHANGE_RATES,
      7.25,
    );
    expect(cnyToUsd.amountUsd).toBe(10);

    const vesToUsd = convertImportAmountToUsd(
      455,
      "VES",
      DEFAULT_IMPORT_EXCHANGE_RATES,
      45.5,
    );
    expect(vesToUsd.amountUsd).toBe(10);

    const eurToUsd = convertImportAmountToUsd(
      100,
      "EUR",
      DEFAULT_IMPORT_EXCHANGE_RATES,
      1.08,
    );
    expect(eurToUsd.amountUsd).toBe(108);
  });

  it("supports all 13 RAG_DOCUMENT_TYPES and splits oversized contiguous tabular blocks at clean line boundaries", () => {
    expect(RAG_DOCUMENT_TYPES).toHaveLength(13);

    const tableRows = Array.from(
      { length: 90 },
      (_, idx) =>
        `| SKU-ITEM-${String(idx + 1).padStart(4, "0")} | Repuesto Automotriz Línea Pesada Serie ${idx + 1} | ${idx + 5} | $14.50 |`,
    ).join("\n");
    const rawDoc = `Hoja de Inventario Auditado RIF J-30998877-1\n| SKU | Descripción | Cantidad | Precio |\n| --- | --- | --- | --- |\n${tableRows}`;

    const chunked = chunkRawCommercialDocument(rawDoc, {
      documentType: "inventory_sheet",
      documentNumber: "INV-90-ROWS",
      maxChunkSizeChars: 1100,
    });

    expect(chunked.chunks.length).toBeGreaterThanOrEqual(4);
    for (const c of chunked.chunks) {
      expect(c.content.length).toBeLessThanOrEqual(1400);
      expect(c.tokenCount).toBeGreaterThan(0);
    }
  });

  it("enforces 0% FOB/CIF cost leakage and strict vendor isolation for non-management roles", () => {
    const rawChunk =
      "SKU-9910 Amortiguador Gas | Cant: 200 | P.Unit FOB: $18.40 | Costo Total FOB: $3,680.00 | Margen Bruto: 42%";
    const redacted = redactConfidentialContent(rawChunk);

    expect(redacted).not.toContain("18.40");
    expect(redacted).not.toContain("3,680.00");
    expect(redacted).not.toContain("42%");

    const mgmtOnlyMeta = {
      accessRules: { allowedRoles: ["owner", "admin", "supervisor"] },
    };
    expect(isRoleAllowed("employee", {}, mgmtOnlyMeta)).toBe(false);
    expect(isRoleAllowed("marketing", {}, mgmtOnlyMeta)).toBe(false);
    expect(isRoleAllowed("vendor", {}, mgmtOnlyMeta)).toBe(false);
    expect(isRoleAllowed("supervisor", {}, mgmtOnlyMeta)).toBe(true);

    // Cross-vendor isolation: vendor-A cannot read vendor-B or unassigned internal docs
    const vendorBMeta = {
      accessRules: { allowedRoles: ["owner", "admin", "vendor"] },
      queryRestrictions: { vendorId: "vendor-b-uuid" },
    };
    expect(
      isVendorAllowed("vendor", "vendor-a-uuid", undefined, {}, vendorBMeta),
    ).toBe(false);
    expect(
      isVendorAllowed("vendor", "vendor-b-uuid", undefined, {}, vendorBMeta),
    ).toBe(true);
  });

  it("coalesces concurrent queries via Single-Flight, caches per workspaceId (MED-01), and deduplicates repeated batch items", async () => {
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevOpenAi = process.env.OPENAI_API_KEY;
    const prevProvider = process.env.RAG_EMBEDDING_PROVIDER;
    const origFetch = globalThis.fetch;

    const WS_A = "00000000-0000-4000-8000-0000000000a1";
    const WS_B = "00000000-0000-4000-8000-0000000000b2";

    try {
      clearEmbeddingCache();
      delete process.env.OPENAI_API_KEY;
      process.env.GEMINI_API_KEY = "AQ.UnitTestSyntheticEfficiencyKey00001";
      process.env.RAG_EMBEDDING_PROVIDER = "gemini";

      const networkBatches: number[] = [];
      globalThis.fetch = async (
        _input: string | URL | Request,
        init?: RequestInit,
      ) => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        const rawBody = typeof init?.body === "string" ? init.body : "{}";
        const parsed = JSON.parse(rawBody) as {
          requests?: { content?: { parts?: { text?: string }[] } }[];
        };
        const reqs = parsed.requests ?? [];
        networkBatches.push(reqs.length);

        return new Response(
          JSON.stringify({
            embeddings: reqs.map((_, rIdx) => ({
              values: Array.from({ length: 1536 }, (__, dim) =>
                dim === rIdx % 16 ? 0.9 : 0.001,
              ),
            })),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      // 1. Fire 6 concurrent identical queries (with varying accents/casing/spaces) in WS_A -> 1 single HTTP call!
      const concurrentResults = await Promise.all([
        prepareSafeRagQueryEmbedding("  Pastillas Freno Cerámica  ", WS_A),
        prepareSafeRagQueryEmbedding("pastillas freno ceramica", WS_A),
        prepareSafeRagQueryEmbedding("PASTILLAS FRENO CERÁMICA", WS_A),
        prepareSafeRagQueryEmbedding("pastillas   freno   ceramica", WS_A),
        prepareSafeRagQueryEmbedding("Pastillas freno cerámica", WS_A),
        prepareSafeRagQueryEmbedding("pastillas freno ceramica ", WS_A),
      ]);
      expect(concurrentResults).toHaveLength(6);
      expect(networkBatches).toEqual([1]);
      expect(getEmbeddingCacheStats().coalescedHits).toBe(5);

      // 2. Subsequent query in WS_A hits L1 LRU cache -> 0 new HTTP calls
      await prepareSafeRagQueryEmbedding("pastillas freno ceramica", WS_A);
      expect(networkBatches).toEqual([1]);
      expect(getEmbeddingCacheStats().hits).toBeGreaterThanOrEqual(1);

      // 3. Same query in WS_B is strictly isolated (MED-01) -> triggers its own HTTP call
      await prepareSafeRagQueryEmbedding("pastillas freno ceramica", WS_B);
      expect(networkBatches).toEqual([1, 1]);

      // 4. Intra-batch deduplication: 30 carton rows repeating only 4 distinct SKUs -> sends ONLY 4 items over wire
      const repeatedCartons = Array.from(
        { length: 30 },
        (_, idx) => `SKU: LED-0${(idx % 4) + 1} | Bombillo Automotriz`,
      );
      const batchVectors = await generateEmbeddings(repeatedCartons, {
        taskType: "RETRIEVAL_QUERY",
        cacheScope: WS_A,
      });
      expect(batchVectors).toHaveLength(30);
      expect(networkBatches).toEqual([1, 1, 4]);
      expect(batchVectors[0]).toEqual(batchVectors[4]);
      expect(batchVectors[1]).toEqual(batchVectors[5]);
    } finally {
      clearEmbeddingCache();
      globalThis.fetch = origFetch;
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevOpenAi === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevOpenAi;
      if (prevProvider === undefined) delete process.env.RAG_EMBEDDING_PROVIDER;
      else process.env.RAG_EMBEDDING_PROVIDER = prevProvider;
    }
  });

  it("bypasses LLM reranking on high-confidence/exact-code matches and uses flash-lite + static cacheable prefix when ambiguous", async () => {
    const prevGemini = process.env.GEMINI_API_KEY;
    const origFetch = globalThis.fetch;

    try {
      process.env.GEMINI_API_KEY = "AQ.UnitTestSyntheticRerankKey000001";

      const llmCalls: {
        url: string;
        hasResponseSchema: boolean;
        systemText: string;
      }[] = [];

      globalThis.fetch = (
        input: string | URL | Request,
        init?: RequestInit,
      ) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        const rawBody = typeof init?.body === "string" ? init.body : "{}";
        const body = JSON.parse(rawBody) as {
          systemInstruction?: { parts?: { text?: string }[] };
          generationConfig?: { responseSchema?: unknown };
        };
        llmCalls.push({
          url,
          hasResponseSchema: Boolean(body.generationConfig?.responseSchema),
          systemText: body.systemInstruction?.parts?.[0]?.text ?? "",
        });

        return Promise.resolve(
          new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          ranked_ids: ["amb-2", "amb-1", "amb-3"],
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      };

      // 1. Exact SKU match triggers Confidence Gate -> 0 LLM calls!
      const clearCandidates = [
        {
          chunkId: "exact-1",
          title: "Packing List TCLU7748192",
          documentNumber: "PL-881",
          content: "SKU-BRK-8820 Pastillas de freno cerámicas 480 cajas",
          similarity: 0.86,
        },
        {
          chunkId: "other-2",
          title: "Catálogo General",
          documentNumber: "CAT-02",
          content: "Repuestos varios de suspensión automotriz",
          similarity: 0.51,
        },
        {
          chunkId: "other-3",
          title: "Nota Interna",
          documentNumber: "NT-03",
          content: "Horarios de almacén principal",
          similarity: 0.42,
        },
      ];

      const gatedOut = await rerankRagCandidates({
        query: "SKU-BRK-8820 pastillas contenedor",
        candidates: clearCandidates,
        topK: 3,
        workspaceId: "00000000-0000-4000-8000-000000000001",
        allowLlm: true,
      });
      expect(gatedOut[0]?.chunkId).toBe("exact-1");
      expect(llmCalls).toHaveLength(0);

      // Direct unit check on gate reason
      const gateCheck = evaluateRerankConfidenceGate(
        [
          { detScore: 0.89, codeHits: 1 },
          { detScore: 0.52, codeHits: 0 },
          { detScore: 0.45, codeHits: 0 },
        ],
        5,
      );
      expect(gateCheck.bypassLlm).toBe(true);

      // 2. Genuinely ambiguous conceptual query -> invokes ONLY `gemini-3.5-flash-lite` without `responseSchema`
      //    and starts `systemInstruction` with the static cacheable prompt prefix at index 0!
      const ambiguousCandidates = [
        {
          chunkId: "amb-1",
          title: "Contrato Distribución Norte",
          content: "Condiciones generales de despacho y cobertura regional",
          similarity: 0.61,
        },
        {
          chunkId: "amb-2",
          title: "Contrato Distribución Sur",
          content: "Cláusula de devoluciones y reposición por defecto técnico",
          similarity: 0.6,
        },
        {
          chunkId: "amb-3",
          title: "Anexo Comercial 2026",
          content: "Política de reclamos de garantía para distribuidores",
          similarity: 0.59,
        },
      ];

      const llmOut = await rerankRagCandidates({
        query: "política aplicable cuando un distribuidor reporta falla",
        candidates: ambiguousCandidates,
        topK: 3,
        workspaceId: "00000000-0000-4000-8000-000000000001",
        allowLlm: true,
      });
      expect(llmOut[0]?.chunkId).toBe("amb-2");
      expect(llmCalls).toHaveLength(1);
      expect(llmCalls[0]?.url).toContain("gemini-3.5-flash-lite");
      expect(llmCalls[0]?.hasResponseSchema).toBe(false);
      expect(
        llmCalls[0]?.systemText.startsWith(
          "Eres un reranker de recuperación documental B2B.",
        ),
      ).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
    }
  });
});
