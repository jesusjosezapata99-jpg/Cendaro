/**
 * Cendaro — RAG tRPC Router
 *
 * Provides endpoints for commercial document search, ingestion, and retrieval.
 * All procedures are declared using authorization builders (`wsPermissionProcedure`,
 * `wsReadPermissionProcedure`) to enforce role-based access control and record `meta.authz`.
 */

import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod/v4";

import {
  ragDocumentChunks,
  ragDocumentItems,
  ragDocuments,
} from "@cendaro/db/schema";
import {
  isOwnedStorageUrl,
  ragAskDocumentsInputSchema,
  ragCreateUploadUrlInputSchema,
  ragDocumentTypeSchema,
  ragEnqueueIngestionJobInputSchema,
  ragIngestInputSchema,
  ragSearchInputSchema,
} from "@cendaro/validators";

import {
  answerWorkspaceDocumentsQuestion,
  buildRagDocRoleSqlFilter,
  buildRagDocVendorSqlFilter,
  createWorkspaceDocumentUploadUrl,
  enqueueDocumentIngestionJob,
  FINANCIAL_CONTENT_REGEX,
  isRoleAllowed,
  isVendorAllowed,
  listWorkspaceIngestionJobs,
  logRagAuditEvent,
  MANAGEMENT_ROLES,
  persistPreparedIngest,
  prepareIngestPayload,
  prepareSafeRagQueryEmbedding,
  processIngestionJobBatch,
  RagGuardrailViolationError,
  redactConfidentialContent,
  rehydrateChunksBatch,
  rehydrateMetadataBatch,
  sanitizeDocumentStructuralContent,
  sanitizeMetadata,
  scanOutputDLP,
  searchRagChunks,
  sha256Hex,
} from "../services/rag";
import {
  assertMfaCompliance,
  createTRPCRouter,
  runInWorkspaceRls,
  runInWorkspaceRlsReadonly,
  wsPermissionProcedure,
  wsReadPermissionProcedure,
} from "../trpc";

export const ragRouter = createTRPCRouter({
  /**
   * Semantic vector similarity search across commercial document chunks.
   * Gated by orders:read permission; applies RLS and role-based field redactions.
   * Uses `deferRlsTransaction: true` so PII-vaulted embedding generation runs with
   * 0 held Supavisor (:6543) connections before opening the short READ ONLY RLS tx.
   */
  search: wsReadPermissionProcedure("orders", "read", {
    deferRlsTransaction: true,
  })
    .input(ragSearchInputSchema)
    .query(async ({ ctx, input }) => {
      const startedAt = Date.now();
      try {
        const { queryEmbedding } = await prepareSafeRagQueryEmbedding(
          input.query,
          ctx.workspace.workspaceId,
        );
        const canOpenReadonlyTx =
          typeof (ctx.db as unknown as { transaction?: unknown })
            .transaction === "function";
        const res = canOpenReadonlyTx
          ? await runInWorkspaceRlsReadonly(
              ctx.db,
              ctx.workspace.workspaceId,
              (tx) =>
                searchRagChunks({ ...ctx, db: tx }, input, {
                  precomputedEmbedding: queryEmbedding,
                }),
            )
          : await searchRagChunks(ctx, input, {
              precomputedEmbedding: queryEmbedding,
            });
        const latencyMs = Date.now() - startedAt;
        const retrievedChunkIds = res.results.map((r) => r.chunkId);
        const outputHash = sha256Hex(retrievedChunkIds.join(","));

        ctx.afterCommit.push(async (poolDb) => {
          const canPersist =
            typeof (poolDb as unknown as { transaction?: unknown })
              .transaction === "function" &&
            typeof (poolDb as unknown as { insert?: unknown }).insert ===
              "function";
          if (canPersist) {
            await runInWorkspaceRls(poolDb, ctx.workspace.workspaceId, (tx) =>
              logRagAuditEvent(
                tx as unknown as Parameters<typeof logRagAuditEvent>[0],
                {
                  workspaceId: ctx.workspace.workspaceId,
                  userId: ctx.user.id,
                  operationType: "search",
                  queryText: input.query,
                  retrievedChunkIds,
                  outputHash,
                  latencyMs,
                  metadata: {
                    role: ctx.workspace.role,
                    documentType: input.documentType ?? null,
                    matchCount: res.totalMatches,
                  },
                },
              ),
            );
          } else {
            await logRagAuditEvent(undefined, {
              workspaceId: ctx.workspace.workspaceId,
              userId: ctx.user.id,
              operationType: "search",
              queryText: input.query,
              retrievedChunkIds,
              outputHash,
              latencyMs,
              metadata: {
                role: ctx.workspace.role,
                documentType: input.documentType ?? null,
                matchCount: res.totalMatches,
              },
            });
          }
        });

        return res;
      } catch (err) {
        if (err instanceof RagGuardrailViolationError) {
          const latencyMs = Date.now() - startedAt;
          ctx.afterCommit.push(async (poolDb) => {
            const canPersist =
              typeof (poolDb as unknown as { transaction?: unknown })
                .transaction === "function" &&
              typeof (poolDb as unknown as { insert?: unknown }).insert ===
                "function";
            if (canPersist) {
              await runInWorkspaceRls(poolDb, ctx.workspace.workspaceId, (tx) =>
                logRagAuditEvent(
                  tx as unknown as Parameters<typeof logRagAuditEvent>[0],
                  {
                    workspaceId: ctx.workspace.workspaceId,
                    userId: ctx.user.id,
                    operationType: "guardrail_violation",
                    queryText: input.query,
                    latencyMs,
                    metadata: {
                      role: ctx.workspace.role,
                      reason: err.reason,
                      score: err.score,
                    },
                  },
                ),
              );
            } else {
              await logRagAuditEvent(undefined, {
                workspaceId: ctx.workspace.workspaceId,
                userId: ctx.user.id,
                operationType: "guardrail_violation",
                queryText: input.query,
                latencyMs,
                metadata: {
                  role: ctx.workspace.role,
                  reason: err.reason,
                  score: err.score,
                },
              });
            }
          });

          throw new TRPCError({
            code: "BAD_REQUEST",
            message: err.message,
          });
        }
        throw err;
      }
    }),

  /**
   * Ingest a commercial document (packing list, commercial/fiscal invoice).
   * Gated by containers:update permission + MFA compliance for privileged roles.
   * Built on `wsReadPermissionProcedure` (same pattern as `pricing.syncRates`)
   * so slow external embedding calls finish BEFORE opening the short
   * `runInWorkspaceRls` write transaction on Supavisor (:6543).
   */
  ingestDocument: wsReadPermissionProcedure("containers", "update")
    .input(ragIngestInputSchema)
    .mutation(async ({ ctx, input }) => {
      assertMfaCompliance(ctx.user);
      if (
        input.fileUrl &&
        !isOwnedStorageUrl(input.fileUrl, ctx.workspace.workspaceId)
      ) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "fileUrl no pertenece al almacenamiento de este workspace (V-12)",
        });
      }
      const prepared = await prepareIngestPayload(
        input,
        ctx.workspace.workspaceId,
      );
      return runInWorkspaceRls(
        ctx.db,
        ctx.workspace.workspaceId,
        (tx) =>
          persistPreparedIngest(
            tx as unknown as Parameters<typeof persistPreparedIngest>[0],
            ctx,
            input,
            prepared,
          ),
        { statementTimeoutMs: 15_000 },
      );
    }),

  /**
   * Retrieves full details and chunks of a single commercial document.
   * Gated by orders:read permission.
   */
  getDocument: wsReadPermissionProcedure("orders", "read")
    .input(
      z.object({
        id: z.string().uuid("ID de documento inválido"),
      }),
    )
    .query(async ({ ctx, input }) => {
      const startedAt = Date.now();
      const [doc] = await ctx.db
        .select()
        .from(ragDocuments)
        .where(
          and(
            eq(ragDocuments.id, input.id),
            eq(ragDocuments.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1);

      if (!doc) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Documento RAG no encontrado",
        });
      }

      const docMeta = (doc.metadata ?? {}) as Record<string, unknown>;
      const userVendorId =
        (ctx.user as { id: string; vendorId?: string }).vendorId ??
        (ctx.workspace.role === "vendor" ? ctx.user.id : undefined);

      // Check role-based document access clearance
      if (!isRoleAllowed(ctx.workspace.role, {}, docMeta)) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "No autorizado para acceder a este documento",
        });
      }

      // Check vendor isolation
      if (
        !isVendorAllowed(
          ctx.workspace.role,
          userVendorId,
          undefined,
          {},
          docMeta,
        )
      ) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message:
            "Acceso denegado: no autorizado para ver documentos de este proveedor",
        });
      }

      const chunks = await ctx.db
        .select({
          id: ragDocumentChunks.id,
          chunkIndex: ragDocumentChunks.chunkIndex,
          chunkType: ragDocumentChunks.chunkType,
          content: ragDocumentChunks.content,
          tokenCount: ragDocumentChunks.tokenCount,
          metadata: ragDocumentChunks.metadata,
          createdAt: ragDocumentChunks.createdAt,
        })
        .from(ragDocumentChunks)
        .where(
          and(
            eq(ragDocumentChunks.documentId, input.id),
            eq(ragDocumentChunks.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .orderBy(asc(ragDocumentChunks.chunkIndex));

      // Server-side confidential classification & role-gated redaction (V-10, F-02, F-05)
      const isManagement = MANAGEMENT_ROLES.has(ctx.workspace.role);
      const isConfidential =
        doc.documentType === "commercial_invoice" ||
        doc.documentType === "fiscal_invoice" ||
        docMeta.confidentialCosts === true ||
        (
          docMeta.queryRestrictions as
            { confidentialCosts?: boolean } | undefined
        )?.confidentialCosts === true ||
        (docMeta.totals as { totalAmount?: number } | undefined)
          ?.totalAmount !== undefined;

      const visibleChunks = chunks.filter((chunk) => {
        const chunkMeta = (chunk.metadata ?? {}) as Record<string, unknown>;
        return (
          isRoleAllowed(ctx.workspace.role, chunkMeta, docMeta) &&
          isVendorAllowed(
            ctx.workspace.role,
            userVendorId,
            undefined,
            chunkMeta,
            docMeta,
          )
        );
      });

      const rehydratedContents = await rehydrateChunksBatch(
        visibleChunks.map((chunk) => ({
          documentId: doc.id,
          content: chunk.content,
        })),
        ctx.workspace.workspaceId,
        ctx.workspace.role,
        ctx.db,
      );

      const rehydratedMetas = await rehydrateMetadataBatch(
        [
          { documentId: doc.id, metadata: docMeta },
          ...visibleChunks.map((chunk) => ({
            documentId: doc.id,
            metadata: (chunk.metadata ?? {}) as Record<string, unknown>,
          })),
        ],
        ctx.workspace.workspaceId,
        ctx.workspace.role,
        ctx.db,
      );

      const [rehydratedTitle] = await rehydrateChunksBatch(
        [{ documentId: doc.id, content: doc.title || "" }],
        ctx.workspace.workspaceId,
        ctx.workspace.role,
        ctx.db,
      );

      const [rehydratedDocNum] = doc.documentNumber
        ? await rehydrateChunksBatch(
            [{ documentId: doc.id, content: doc.documentNumber }],
            ctx.workspace.workspaceId,
            ctx.workspace.role,
            ctx.db,
          )
        : [null];

      const rehydratedDocMeta = rehydratedMetas[0] ?? docMeta;

      const sanitizedChunks = visibleChunks.map((chunk, idx) => {
        const chunkMeta = (chunk.metadata ?? {}) as Record<string, unknown>;
        const rehydratedChunkMeta = rehydratedMetas[idx + 1] ?? chunkMeta;
        const rehydratedContent = rehydratedContents[idx] ?? chunk.content;
        const hasFobInChunk = FINANCIAL_CONTENT_REGEX.test(rehydratedContent);
        const chunkIsConfidential =
          isConfidential ||
          chunkMeta.confidentialCosts === true ||
          hasFobInChunk;
        if (!isManagement) {
          const textOut = chunkIsConfidential
            ? redactConfidentialContent(rehydratedContent)
            : rehydratedContent;
          return {
            ...chunk,
            content: scanOutputDLP(textOut).sanitized,
            metadata: sanitizeMetadata(rehydratedChunkMeta),
          };
        }
        return {
          ...chunk,
          content: scanOutputDLP(rehydratedContent).sanitized,
          metadata: rehydratedChunkMeta,
        };
      });

      const rawCleanDocTitle = sanitizeDocumentStructuralContent(
        rehydratedTitle ?? doc.title,
      ).trim();
      const titleForCaller =
        !isManagement && isConfidential
          ? redactConfidentialContent(rawCleanDocTitle)
          : rawCleanDocTitle;

      const cleanDoc = {
        ...doc,
        documentNumber:
          doc.documentNumber !== null && rehydratedDocNum !== null
            ? scanOutputDLP(rehydratedDocNum).sanitized.trim() || null
            : doc.documentNumber,
        title:
          scanOutputDLP(titleForCaller).sanitized || "Documento sin título",
        metadata: rehydratedDocMeta,
      };

      const finalDoc = !isManagement
        ? {
            ...cleanDoc,
            metadata: sanitizeMetadata(rehydratedDocMeta),
          }
        : cleanDoc;

      const latencyMs = Date.now() - startedAt;
      const retrievedChunkIds = sanitizedChunks.map((c) => c.id);
      const outputHash = sha256Hex(`${doc.id}:${retrievedChunkIds.join(",")}`);

      ctx.afterCommit.push(async (poolDb) => {
        const canPersist =
          typeof (poolDb as unknown as { transaction?: unknown })
            .transaction === "function" &&
          typeof (poolDb as unknown as { insert?: unknown }).insert ===
            "function";
        if (canPersist) {
          await runInWorkspaceRls(poolDb, ctx.workspace.workspaceId, (tx) =>
            logRagAuditEvent(
              tx as unknown as Parameters<typeof logRagAuditEvent>[0],
              {
                workspaceId: ctx.workspace.workspaceId,
                userId: ctx.user.id,
                operationType: "search",
                retrievedChunkIds,
                outputHash,
                latencyMs,
                metadata: {
                  action: "getDocument",
                  documentId: doc.id,
                  documentType: doc.documentType,
                  role: ctx.workspace.role,
                  chunkCount: sanitizedChunks.length,
                },
              },
            ),
          );
        } else {
          await logRagAuditEvent(undefined, {
            workspaceId: ctx.workspace.workspaceId,
            userId: ctx.user.id,
            operationType: "search",
            retrievedChunkIds,
            outputHash,
            latencyMs,
            metadata: {
              action: "getDocument",
              documentId: doc.id,
              documentType: doc.documentType,
              role: ctx.workspace.role,
              chunkCount: sanitizedChunks.length,
            },
          });
        }
      });

      return {
        document: finalDoc,
        chunks: sanitizedChunks,
      };
    }),

  /**
   * Lists commercial documents in the active workspace.
   * Gated by orders:read permission; pushes SQL RBAC + vendor filters before LIMIT.
   */
  listDocuments: wsReadPermissionProcedure("orders", "read")
    .input(
      z.object({
        documentType: ragDocumentTypeSchema.optional(),
        containerId: z.string().uuid().optional(),
        search: z.string().trim().max(120).optional(),
        limit: z.number().int().min(1).max(100).default(20),
      }),
    )
    .query(async ({ ctx, input }) => {
      const isManagement = MANAGEMENT_ROLES.has(ctx.workspace.role);
      const userVendorId =
        (ctx.user as { id: string; vendorId?: string }).vendorId ??
        (ctx.workspace.role === "vendor" ? ctx.user.id : undefined);

      const escapedSearch =
        input.search && input.search.length > 0
          ? `%${input.search.replace(/[%_\\]/g, "\\$&").toLowerCase()}%`
          : null;

      const docs = await ctx.db
        .select()
        .from(ragDocuments)
        .where(
          and(
            eq(ragDocuments.workspaceId, ctx.workspace.workspaceId),
            input.documentType
              ? eq(ragDocuments.documentType, input.documentType)
              : undefined,
            input.containerId
              ? sql`(${ragDocuments.metadata}->>'containerId' = ${input.containerId} OR ${ragDocuments.sourceEntityId}::text = ${input.containerId})`
              : undefined,
            escapedSearch
              ? sql`(lower(${ragDocuments.title}) LIKE ${escapedSearch} OR lower(COALESCE(${ragDocuments.documentNumber}, '')) LIKE ${escapedSearch} OR lower(COALESCE(${ragDocuments.fileName}, '')) LIKE ${escapedSearch})`
              : undefined,
            buildRagDocRoleSqlFilter(ctx.workspace.role),
            buildRagDocVendorSqlFilter(ctx.workspace.role, userVendorId),
          ),
        )
        .orderBy(desc(ragDocuments.createdAt))
        .limit(Math.max(input.limit * 3, 50));

      const authorizedDocs: (typeof docs)[number][] = [];
      for (const doc of docs) {
        const docMeta = (doc.metadata ?? {}) as Record<string, unknown>;
        if (!isRoleAllowed(ctx.workspace.role, {}, docMeta)) {
          continue;
        }
        if (
          !isVendorAllowed(
            ctx.workspace.role,
            userVendorId,
            undefined,
            {},
            docMeta,
          )
        ) {
          continue;
        }
        authorizedDocs.push(doc);
        if (authorizedDocs.length >= input.limit) {
          break;
        }
      }

      const rehydratedDocMetas = await rehydrateMetadataBatch(
        authorizedDocs.map((doc) => ({
          documentId: doc.id,
          metadata: (doc.metadata ?? {}) as Record<string, unknown>,
        })),
        ctx.workspace.workspaceId,
        ctx.workspace.role,
        ctx.db,
      );

      const rehydratedDocTitles = await rehydrateChunksBatch(
        authorizedDocs.map((doc) => ({
          documentId: doc.id,
          content: doc.title || "",
        })),
        ctx.workspace.workspaceId,
        ctx.workspace.role,
        ctx.db,
      );

      const rehydratedDocNumbers = await rehydrateChunksBatch(
        authorizedDocs.map((doc) => ({
          documentId: doc.id,
          content: doc.documentNumber ?? "",
        })),
        ctx.workspace.workspaceId,
        ctx.workspace.role,
        ctx.db,
      );

      return authorizedDocs.map((doc, idx) => {
        const docMeta = (doc.metadata ?? {}) as Record<string, unknown>;
        const rehydratedMeta = rehydratedDocMetas[idx] ?? docMeta;
        const rehydratedNum = rehydratedDocNumbers[idx] ?? "";
        const rawDocTitle = sanitizeDocumentStructuralContent(
          rehydratedDocTitles[idx] ?? doc.title,
        ).trim();
        const docIsConfidential =
          doc.documentType === "commercial_invoice" ||
          doc.documentType === "fiscal_invoice" ||
          docMeta.confidentialCosts === true ||
          FINANCIAL_CONTENT_REGEX.test(rawDocTitle);
        const safeTitle =
          scanOutputDLP(
            !isManagement && docIsConfidential
              ? redactConfidentialContent(rawDocTitle)
              : rawDocTitle,
          ).sanitized || "Documento sin título";
        const safeDocNumber =
          doc.documentNumber !== null
            ? scanOutputDLP(rehydratedNum).sanitized.trim() || null
            : null;
        return !isManagement
          ? {
              ...doc,
              documentNumber: safeDocNumber,
              title: safeTitle,
              metadata: sanitizeMetadata(rehydratedMeta),
            }
          : {
              ...doc,
              documentNumber: safeDocNumber,
              title: safeTitle,
              metadata: rehydratedMeta,
            };
      });
    }),

  /**
   * Generates a private Supabase Storage signed upload URL (`workspace-documents`)
   * scoped to `workspaceId/...` for files up to 50 MB.
   */
  createUploadUrl: wsPermissionProcedure("documents", "create")
    .input(ragCreateUploadUrlInputSchema)
    .mutation(async ({ ctx, input }) => {
      return createWorkspaceDocumentUploadUrl({
        workspaceId: ctx.workspace.workspaceId,
        fileName: input.fileName,
        mimeType: input.mimeType,
        fileSizeBytes: input.fileSizeBytes,
      });
    }),

  /**
   * Enqueues a document in the durable PostgreSQL `document_ingestion_job` queue.
   */
  enqueueIngestionJob: wsPermissionProcedure("documents", "create")
    .input(ragEnqueueIngestionJobInputSchema)
    .mutation(async ({ ctx, input }) => {
      return enqueueDocumentIngestionJob(
        ctx.db,
        ctx.workspace.workspaceId,
        ctx.user.id,
        input,
      );
    }),

  /**
   * Lists recent document ingestion jobs for the workspace.
   */
  listIngestionJobs: wsReadPermissionProcedure("documents", "read")
    .input(
      z
        .object({
          limit: z.number().int().min(1).max(100).default(25),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return listWorkspaceIngestionJobs(
        ctx.db,
        ctx.workspace.workspaceId,
        input?.limit ?? 25,
      );
    }),

  /**
   * Claims (`FOR UPDATE SKIP LOCKED`) and processes queued ingestion jobs
   * without holding Supavisor DB connections during VLM/embedding calls.
   */
  processQueuedJobs: wsReadPermissionProcedure("documents", "create")
    .input(
      z
        .object({
          maxJobs: z.number().int().min(1).max(5).default(2),
        })
        .optional(),
    )
    .mutation(async ({ ctx, input }) => {
      return processIngestionJobBatch(ctx.db, ctx.workspace.workspaceId, {
        maxJobs: input?.maxJobs ?? 2,
      });
    }),

  /**
   * Retrieves structured relational line items (`rag_document_items`) for a document,
   * enforcing RBAC, vendor scoping, and confidential FOB/cost redaction.
   */
  getDocumentItems: wsReadPermissionProcedure("documents", "read")
    .input(
      z.object({
        documentId: z.string().uuid(),
        limit: z.number().int().min(1).max(2000).default(500),
      }),
    )
    .query(async ({ ctx, input }) => {
      const [doc] = await ctx.db
        .select()
        .from(ragDocuments)
        .where(
          and(
            eq(ragDocuments.id, input.documentId),
            eq(ragDocuments.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1);

      if (!doc) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Documento no encontrado",
        });
      }

      const docMeta = (doc.metadata ?? {}) as Record<string, unknown>;
      const userVendorId =
        (ctx.user as { id: string; vendorId?: string }).vendorId ??
        (ctx.workspace.role === "vendor" ? ctx.user.id : undefined);

      if (
        !isRoleAllowed(ctx.workspace.role, {}, docMeta) ||
        !isVendorAllowed(
          ctx.workspace.role,
          userVendorId,
          undefined,
          {},
          docMeta,
        )
      ) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "No autorizado para inspeccionar ítems de este documento",
        });
      }

      const isManagement = MANAGEMENT_ROLES.has(ctx.workspace.role);
      const items = await ctx.db
        .select()
        .from(ragDocumentItems)
        .where(
          and(
            eq(ragDocumentItems.documentId, doc.id),
            eq(ragDocumentItems.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .orderBy(asc(ragDocumentItems.lineNumber))
        .limit(input.limit);

      return items.map((item) =>
        isManagement
          ? item
          : {
              ...item,
              unitPriceOriginal: null,
              unitPriceUsd: null,
              lineTotalUsd: null,
            },
      );
    }),

  /**
   * Dual-Path Grounded Document Q&A: deterministic SQL math over `rag_document_items`
   * + Hybrid RRF (`pgvector` + `search_tsv`) + Stage-2 Reranker + clickable citations.
   */
  askDocuments: wsReadPermissionProcedure("orders", "read", {
    deferRlsTransaction: true,
  })
    .input(ragAskDocumentsInputSchema)
    .query(async ({ ctx, input }) => {
      try {
        const res = await answerWorkspaceDocumentsQuestion(ctx, input);
        ctx.afterCommit.push(async (poolDb) => {
          const canPersist =
            typeof (poolDb as unknown as { transaction?: unknown })
              .transaction === "function";
          const entry = {
            workspaceId: ctx.workspace.workspaceId,
            userId: ctx.user.id,
            operationType: "search" as const,
            queryText: input.query,
            retrievedChunkIds: res.citations
              .map((c) => c.chunkId)
              .filter((id): id is string => Boolean(id)),
            outputHash: sha256Hex(res.answer),
            latencyMs: res.latencyMs,
            metadata: {
              action: "askDocuments",
              mode: res.mode,
              citationCount: res.citations.length,
              role: ctx.workspace.role,
            },
          };
          if (canPersist) {
            await runInWorkspaceRls(poolDb, ctx.workspace.workspaceId, (tx) =>
              logRagAuditEvent(
                tx as unknown as Parameters<typeof logRagAuditEvent>[0],
                entry,
              ),
            );
          } else {
            await logRagAuditEvent(undefined, entry);
          }
        });
        return res;
      } catch (err) {
        if (err instanceof RagGuardrailViolationError) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: err.message,
          });
        }
        throw err;
      }
    }),

  /**
   * GDPR Art. 17 Crypto-Shredding & Erasure: deletes a workspace RAG document,
   * cascading its chunks (`rag_document_chunks`) and encrypted vault tokens
   * (`rag_pii_vault`) via composite `(document_id, workspace_id)` foreign keys,
   * and records an immutable WORM entry in `rag_audit_log`.
   */
  deleteDocument: wsPermissionProcedure("containers", "delete")
    .input(
      z.object({
        id: z.string().uuid("ID de documento inválido"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertMfaCompliance(ctx.user);

      const [deleted] = await ctx.db
        .delete(ragDocuments)
        .where(
          and(
            eq(ragDocuments.id, input.id),
            eq(ragDocuments.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .returning({
          id: ragDocuments.id,
          documentType: ragDocuments.documentType,
          documentNumber: ragDocuments.documentNumber,
        });

      if (!deleted) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Documento RAG no encontrado en este workspace",
        });
      }

      await logRagAuditEvent(ctx.db, {
        workspaceId: ctx.workspace.workspaceId,
        userId: ctx.user.id,
        operationType: "delete",
        outputHash: sha256Hex(`deleted:${deleted.id}`),
        metadata: {
          documentId: deleted.id,
          documentType: deleted.documentType,
          documentNumber: deleted.documentNumber,
        },
      });

      return { deletedId: deleted.id };
    }),
});
