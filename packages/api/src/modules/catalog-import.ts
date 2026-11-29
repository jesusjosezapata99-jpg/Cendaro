/**
 * Cendaro — Catalog Import Router
 *
 * Staged spreadsheet import pipeline for catalog products.
 * Upload → Validate → Category Map → Dry-Run → Commit
 *
 * PRD: FEATURE_PRD_CATALOG_IMPORT.md §10, §15, §17
 */
import { TRPCError } from "@trpc/server";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod/v4";

import {
  Brand,
  Category,
  CategoryAlias,
  ChannelAllocation,
  ImportSession,
  ImportSessionRow,
  Product,
  StockLedger,
  StockMovement,
  Warehouse,
} from "@cendaro/db/schema";

import type { createTRPCContext } from "../trpc";
import {
  convertImportAmountToUsd,
  resolveWorkspaceImportRates,
} from "../services/ai/import-currency";
import { syncWorkspaceProductEmbeddings } from "../services/rag/product-matcher";
import {
  createTRPCRouter,
  HEAVY_STATEMENT_TIMEOUT_MS,
  wsPermissionProcedure,
  wsReadPermissionProcedure,
} from "../trpc";
import { logAudit } from "./audit";
import { invalidateCatalogCache } from "./catalog";

// ── Zod Schemas (PRD §10) ────────────────────────

export const catalogImportRowSchema = z.object({
  rowNumber: z.int().min(1),
  sku: z.string().min(1).max(64),
  name: z.string().min(1).max(512),
  barcode: z.string().max(128).optional(),
  categoryRaw: z.string().max(256).optional(),
  brandRaw: z.string().max(256).optional(),
  cost: z.number().nonnegative().optional(),
  quantity: z.int().nonnegative().optional(),
  weight: z.number().nonnegative().optional(),
  volume: z.number().nonnegative().optional(),
  description: z.string().max(2000).optional(),
  notes: z.string().max(512).optional(),
});
export type CatalogImportRow = z.infer<typeof catalogImportRowSchema>;

export const catalogValidatedRowSchema = catalogImportRowSchema.extend({
  status: z.enum(["valid", "warning", "error"]),
  action: z.enum(["insert", "update", "skip"]).optional(),
  message: z.string().optional(),
  existingProductId: z.string().uuid().optional(),
  resolvedCategoryId: z.string().uuid().optional(),
  resolvedCategoryName: z.string().optional(),
  resolvedBrandId: z.string().uuid().optional(),
  resolvedBrandName: z.string().optional(),
  categoryMatchType: z
    .enum(["exact", "fuzzy", "alias", "unresolved", "none"])
    .optional(),
});
export type CatalogValidatedRow = z.infer<typeof catalogValidatedRowSchema>;

export const categoryMappingSchema = z.object({
  rawCategory: z.string(),
  resolvedCategoryId: z.string().uuid().nullable(),
  newCategoryName: z.string().min(1).max(256).optional(),
  matchType: z.enum(["exact", "fuzzy", "alias", "user_selected", "skipped"]),
  confidence: z.number().min(0).max(1).optional(),
});

export const catalogImportCreateSchema = z.object({
  filename: z.string().max(256),
  rows: z.array(catalogImportRowSchema).min(1).max(10000),
  idempotencyKey: z.string().uuid(),
  defaultWarehouseId: z.string().uuid().optional(),
  sourceCurrency: z.enum(["USD", "CNY", "EUR", "VES"]).default("USD"),
  exchangeRateOverride: z.number().positive().optional(),
});

export const catalogImportResultSchema = z.object({
  inserted: z.int().min(0),
  updated: z.int().min(0),
  skipped: z.int().min(0),
  failed: z.int().min(0),
  errors: z.array(
    z.object({
      rowNumber: z.int(),
      sku: z.string(),
      code: z.string(),
      message: z.string(),
    }),
  ),
  auditLogId: z.string().uuid().optional(),
});
export type CatalogImportResult = z.infer<typeof catalogImportResultSchema>;

// ── Internal types ───────────────────────────────

/** Shape of the JSONB `rawData` stored in import_session_row */
interface RawRowData {
  rowNumber?: number;
  sku?: string;
  name?: string;
  categoryRaw?: string;
  brandRaw?: string;
  cost?: number;
  quantity?: number;
  barcode?: string;
  weight?: number;
  volume?: number;
  description?: string;
  notes?: string;
}

// ── Helpers ──────────────────────────────────────

/** Generate a URL-safe slug from a string */
function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

type Db = ReturnType<typeof createTRPCContext>["db"];

/**
 * The warehouse that receives initial stock comes from the client: it must be
 * an active warehouse of this workspace (FKs only prove it exists somewhere).
 */
async function assertStockWarehouse(
  db: Db,
  workspaceId: string,
  warehouseId: string,
): Promise<void> {
  const [warehouse] = await db
    .select({ isActive: Warehouse.isActive })
    .from(Warehouse)
    .where(
      and(
        eq(Warehouse.id, warehouseId),
        eq(Warehouse.workspaceId, workspaceId),
      ),
    )
    .limit(1);

  if (!warehouse?.isActive) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "El almacén elegido para el stock inicial no está activo en este workspace",
    });
  }
}

type SessionRow = typeof ImportSessionRow.$inferSelect;
type RowOutcome = "inserted" | "updated" | "skipped" | "failed";

/**
 * Applies one staged row. Runs inside its own savepoint (see commit), so a
 * database error rolls back only this row.
 */
async function commitCatalogRow(
  db: Db,
  actor: { workspaceId: string; userId: string },
  row: SessionRow,
  defaultWarehouseId: string | undefined,
): Promise<RowOutcome> {
  const rawData = row.rawData as RawRowData;
  const sku = String(rawData.sku ?? "")
    .trim()
    .toUpperCase();
  const name = String(rawData.name ?? "").trim();

  if (row.action === "insert") {
    const costValue = rawData.cost ? String(rawData.cost) : undefined;
    const [newProduct] = await db
      .insert(Product)
      .values({
        workspaceId: actor.workspaceId,
        sku,
        name,
        barcode: rawData.barcode ? String(rawData.barcode).trim() : null,
        categoryId: row.resolvedCategoryId ?? null,
        brandId: row.resolvedBrandId ?? null,
        costAvg: costValue ?? "0",
        weight: rawData.weight ? Number(rawData.weight) : undefined,
        volume: rawData.volume ? Number(rawData.volume) : undefined,
        descriptionShort: rawData.description
          ? String(rawData.description).slice(0, 512)
          : undefined,
        status: "draft",
      })
      .returning({ id: Product.id });

    if (!newProduct) return "failed";

    // Create initial stock if quantity provided (PRD FR-35)
    const qty = Number(rawData.quantity ?? 0);
    if (qty > 0 && defaultWarehouseId) {
      await db.insert(StockLedger).values({
        workspaceId: actor.workspaceId,
        productId: newProduct.id,
        warehouseId: defaultWarehouseId,
        quantity: qty,
      });
      await db.insert(ChannelAllocation).values({
        workspaceId: actor.workspaceId,
        productId: newProduct.id,
        channel: "store",
        quantity: qty,
      });
      await db.insert(StockMovement).values({
        workspaceId: actor.workspaceId,
        productId: newProduct.id,
        movementType: "initial_stock",
        quantity: qty,
        toChannel: "store",
        warehouseId: defaultWarehouseId,
        referenceType: "catalog_import",
        createdBy: actor.userId,
      });
    }

    await db
      .update(ImportSessionRow)
      .set({ status: "committed", resolvedProductId: newProduct.id })
      .where(eq(ImportSessionRow.id, row.id));
    return "inserted";
  }

  if (row.action === "update" && row.resolvedProductId) {
    // UPDATE existing product (PRD FR-34: only non-null fields)
    const updates: Record<string, unknown> = {};
    if (name) updates.name = name;
    if (rawData.barcode) updates.barcode = String(rawData.barcode).trim();
    if (row.resolvedCategoryId) updates.categoryId = row.resolvedCategoryId;
    if (row.resolvedBrandId) updates.brandId = row.resolvedBrandId;
    if (rawData.cost) updates.costAvg = String(rawData.cost);
    if (rawData.weight) updates.weight = Number(rawData.weight);
    if (rawData.volume) updates.volume = Number(rawData.volume);

    if (Object.keys(updates).length > 0) {
      await db
        .update(Product)
        .set(updates)
        .where(
          and(
            eq(Product.id, row.resolvedProductId),
            eq(Product.workspaceId, actor.workspaceId),
          ),
        );
    }

    await db
      .update(ImportSessionRow)
      .set({ status: "committed" })
      .where(eq(ImportSessionRow.id, row.id));
    return "updated";
  }

  await db
    .update(ImportSessionRow)
    .set({ status: "skipped" })
    .where(eq(ImportSessionRow.id, row.id));
  return "skipped";
}

// ── Router ───────────────────────────────────────

export const catalogImportRouter = createTRPCRouter({
  /**
   * Create an import session and store parsed rows.
   *
   * RBAC: owner, admin, supervisor (PRD §4)
   */
  create: wsPermissionProcedure("catalog", "create")
    .input(catalogImportCreateSchema)
    .mutation(async ({ ctx, input }) => {
      // Idempotency first: a repeated submit must get its own session back,
      // not see it expired below as one of the caller's "stale" sessions.
      const [existingIdempotency] = await ctx.db
        .select({ id: ImportSession.id, status: ImportSession.status })
        .from(ImportSession)
        .where(
          and(
            eq(ImportSession.idempotencyKey, input.idempotencyKey),
            eq(ImportSession.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1);

      if (existingIdempotency) {
        return { sessionId: existingIdempotency.id };
      }

      if (input.defaultWarehouseId) {
        await assertStockWarehouse(
          ctx.db,
          ctx.workspace.workspaceId,
          input.defaultWarehouseId,
        );
      }

      // Auto-cancel any existing active sessions for this user.
      // This prevents stale sessions (from browser refresh / abandoned wizard)
      // from permanently blocking new imports.
      const staleSessions = await ctx.db
        .select({ id: ImportSession.id })
        .from(ImportSession)
        .where(
          and(
            eq(ImportSession.userId, ctx.user.id),
            eq(ImportSession.workspaceId, ctx.workspace.workspaceId),
            inArray(ImportSession.status, [
              "pending",
              "validating",
              "category_mapping",
              "dry_run",
            ]),
          ),
        );

      if (staleSessions.length > 0) {
        await ctx.db
          .update(ImportSession)
          .set({ status: "expired" })
          .where(
            inArray(
              ImportSession.id,
              staleSessions.map((s) => s.id),
            ),
          );
      }

      // Resolve multi-currency conversion to USD when supplier sheet is in CNY / VES / EUR
      const normalizedRows =
        input.sourceCurrency !== "USD"
          ? await (async () => {
              const rates = await resolveWorkspaceImportRates(
                ctx.db,
                ctx.workspace.workspaceId,
              );
              return input.rows.map((r) => {
                if (r.cost === undefined) return r;
                const conv = convertImportAmountToUsd(
                  r.cost,
                  input.sourceCurrency,
                  rates,
                  input.exchangeRateOverride,
                );
                return {
                  ...r,
                  cost: conv.amountUsd ?? r.cost,
                };
              });
            })()
          : input.rows;

      const sessionMeta: Record<string, unknown> = {};
      if (input.defaultWarehouseId) {
        sessionMeta.defaultWarehouseId = input.defaultWarehouseId;
      }
      if (input.sourceCurrency !== "USD") {
        sessionMeta.sourceCurrency = input.sourceCurrency;
        if (input.exchangeRateOverride) {
          sessionMeta.exchangeRateOverride = input.exchangeRateOverride;
        }
      }

      // Create session
      const [session] = await ctx.db
        .insert(ImportSession)
        .values({
          workspaceId: ctx.workspace.workspaceId,
          userId: ctx.user.id,
          type: "catalog",
          status: "pending",
          filename: input.filename,
          totalRows: normalizedRows.length,
          idempotencyKey: input.idempotencyKey,
          metadata: Object.keys(sessionMeta).length > 0 ? sessionMeta : null,
        })
        .returning({ id: ImportSession.id });

      if (!session) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "No se pudo crear la sesión de importación",
        });
      }

      // Insert rows in batches of 250
      const BATCH_SIZE = 250;
      for (let i = 0; i < normalizedRows.length; i += BATCH_SIZE) {
        const batch = normalizedRows.slice(i, i + BATCH_SIZE);
        await ctx.db.insert(ImportSessionRow).values(
          batch.map((row, batchIdx) => ({
            workspaceId: ctx.workspace.workspaceId,
            importSessionId: session.id,
            rowIndex: i + batchIdx,
            status: "pending" as const,
            rawData: row,
          })),
        );
      }

      return { sessionId: session.id };
    }),

  /**
   * Validate session rows: SKU lookup, category/brand resolution.
   *
   * RBAC: owner, admin, supervisor (PRD §4)
   */
  validate: wsPermissionProcedure("catalog", "create", {
    statementTimeoutMs: HEAVY_STATEMENT_TIMEOUT_MS,
  })
    .input(z.object({ sessionId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      // Load session
      const [session] = await ctx.db
        .select()
        .from(ImportSession)
        .where(
          and(
            eq(ImportSession.id, input.sessionId),
            eq(ImportSession.userId, ctx.user.id),
            eq(ImportSession.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1);

      if (!session) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Sesión de importación no encontrada",
        });
      }

      // Check expiration
      if (new Date() > session.expiresAt) {
        await ctx.db
          .update(ImportSession)
          .set({ status: "expired" })
          .where(eq(ImportSession.id, session.id));
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Sesión de importación expirada",
        });
      }

      // Update session status
      await ctx.db
        .update(ImportSession)
        .set({ status: "validating" })
        .where(eq(ImportSession.id, session.id));

      // Load all session rows
      const sessionRows = await ctx.db
        .select()
        .from(ImportSessionRow)
        .where(eq(ImportSessionRow.importSessionId, session.id));

      // Load all products for SKU matching (workspace scoped)
      const allProducts = await ctx.db
        .select({
          id: Product.id,
          sku: Product.sku,
          name: Product.name,
          barcode: Product.barcode,
        })
        .from(Product)
        .where(eq(Product.workspaceId, ctx.workspace.workspaceId));

      const productBySku = new Map<
        string,
        { id: string; name: string; barcode: string | null }
      >();
      for (const p of allProducts) {
        productBySku.set(p.sku.toUpperCase(), {
          id: p.id,
          name: p.name,
          barcode: p.barcode,
        });
      }

      // Load all brands for matching (workspace scoped)
      const allBrands = await ctx.db
        .select({ id: Brand.id, name: Brand.name, slug: Brand.slug })
        .from(Brand)
        .where(eq(Brand.workspaceId, ctx.workspace.workspaceId));

      const brandByName = new Map<string, { id: string; name: string }>();
      const brandBySlug = new Map<string, { id: string; name: string }>();
      for (const b of allBrands) {
        brandByName.set(b.name.toLowerCase(), { id: b.id, name: b.name });
        brandBySlug.set(b.slug.toLowerCase(), { id: b.id, name: b.name });
      }

      // Load all categories for matching (workspace scoped)
      const allCategories = await ctx.db
        .select({
          id: Category.id,
          name: Category.name,
          slug: Category.slug,
        })
        .from(Category)
        .where(eq(Category.workspaceId, ctx.workspace.workspaceId));

      const categoryByName = new Map<string, { id: string; name: string }>();
      const categoryBySlug = new Map<string, { id: string; name: string }>();
      for (const c of allCategories) {
        categoryByName.set(c.name.toLowerCase(), { id: c.id, name: c.name });
        categoryBySlug.set(c.slug.toLowerCase(), { id: c.id, name: c.name });
      }

      // Load existing aliases (workspace scoped)
      const existingAliases = await ctx.db
        .select({
          alias: CategoryAlias.alias,
          categoryId: CategoryAlias.categoryId,
        })
        .from(CategoryAlias)
        .where(eq(CategoryAlias.workspaceId, ctx.workspace.workspaceId));

      const aliasByCategoryStr = new Map<string, string>();
      for (const a of existingAliases) {
        aliasByCategoryStr.set(a.alias.toLowerCase(), a.categoryId);
      }

      // Collect distinct unresolved categories for fuzzy matching
      const unresolvedCategories: {
        rawCategory: string;
        suggestedNewName: string | null;
        suggestions: {
          id: string;
          name: string;
          score: number;
          reason?: string;
        }[];
      }[] = [];
      const unresolvedSet = new Set<string>();

      let validRows = 0;
      let errorRows = 0;

      const stagedUpdates: {
        id: string;
        status: "valid" | "warning" | "error";
        action: "insert" | "update" | "skip" | null;
        normalizedData: RawRowData;
        resolvedCategoryId: string | null;
        resolvedBrandId: string | null;
        resolvedProductId: string | null;
        errors: { code: string; message: string }[] | null;
      }[] = [];

      // Process each row in memory, then flush in 500-row SQL batches (eliminating 5,000 N+1 queries)
      for (const row of sessionRows) {
        const rawData = row.rawData as RawRowData;
        const sku = String(rawData.sku ?? "")
          .trim()
          .toUpperCase();
        const name = String(rawData.name ?? "").trim();
        const categoryRaw = rawData.categoryRaw
          ? String(rawData.categoryRaw).trim()
          : undefined;
        const brandRaw = rawData.brandRaw
          ? String(rawData.brandRaw).trim()
          : undefined;

        const rowErrors: { code: string; message: string }[] = [];
        let status: "valid" | "warning" | "error" = "valid";
        let action: "insert" | "update" | "skip" | null = null;
        let resolvedProductId: string | undefined;
        let resolvedCategoryId: string | undefined;
        let resolvedBrandId: string | undefined;

        // Validate required fields
        if (!sku) {
          rowErrors.push({
            code: "REQUIRED_FIELD",
            message: '"SKU" es obligatorio pero está vacío',
          });
          status = "error";
        }
        if (!name) {
          rowErrors.push({
            code: "REQUIRED_FIELD",
            message: '"Nombre" es obligatorio pero está vacío',
          });
          status = "error";
        }

        // SKU lookup → insert vs update
        if (sku) {
          const existing = productBySku.get(sku);
          if (existing) {
            action = "update";
            resolvedProductId = existing.id;
          } else {
            action = "insert";
          }
        }

        // Brand resolution
        if (brandRaw) {
          const brandMatch =
            brandByName.get(brandRaw.toLowerCase()) ??
            brandBySlug.get(slugify(brandRaw));
          if (brandMatch) {
            resolvedBrandId = brandMatch.id;
          } else if (status !== "error") {
            rowErrors.push({
              code: "BRAND_NOT_FOUND",
              message: `Marca "${brandRaw}" no encontrada — se omitirá`,
            });
            status = "warning";
          }
        }

        // Category resolution: exact → alias → mark for fuzzy
        if (categoryRaw) {
          const exactMatch =
            categoryByName.get(categoryRaw.toLowerCase()) ??
            categoryBySlug.get(slugify(categoryRaw));

          if (exactMatch) {
            resolvedCategoryId = exactMatch.id;
          } else {
            // Check alias table
            const aliasMatch = aliasByCategoryStr.get(
              categoryRaw.toLowerCase(),
            );
            if (aliasMatch) {
              resolvedCategoryId = aliasMatch;
            } else {
              // Mark for fuzzy matching
              if (!unresolvedSet.has(categoryRaw.toLowerCase())) {
                unresolvedSet.add(categoryRaw.toLowerCase());
                unresolvedCategories.push({
                  rawCategory: categoryRaw,
                  suggestedNewName: null,
                  suggestions: [],
                });
              }
              if (status === "valid") status = "warning";
              rowErrors.push({
                code: "CATEGORY_UNRESOLVED",
                message: `Categoría "${categoryRaw}" no encontrada — requiere mapeo manual`,
              });
            }
          }
        }

        const newStatus = status === "error" ? "error" : status;
        if (newStatus === "error") errorRows++;
        else validRows++;

        stagedUpdates.push({
          id: row.id,
          status: newStatus,
          action,
          normalizedData: rawData,
          resolvedCategoryId: resolvedCategoryId ?? null,
          resolvedBrandId: resolvedBrandId ?? null,
          resolvedProductId: resolvedProductId ?? null,
          errors: rowErrors.length > 0 ? rowErrors : null,
        });
      }

      if (stagedUpdates.length <= 50) {
        for (const u of stagedUpdates) {
          await ctx.db
            .update(ImportSessionRow)
            .set({
              status: u.status,
              action: u.action ?? undefined,
              normalizedData: u.normalizedData,
              resolvedCategoryId: u.resolvedCategoryId,
              resolvedBrandId: u.resolvedBrandId,
              resolvedProductId: u.resolvedProductId,
              errors: u.errors,
            })
            .where(eq(ImportSessionRow.id, u.id));
        }
      } else {
        const VALIDATE_BATCH = 500;
        for (let i = 0; i < stagedUpdates.length; i += VALIDATE_BATCH) {
          const slice = stagedUpdates.slice(i, i + VALIDATE_BATCH);
          const payloadJson = JSON.stringify(
            slice.map((u) => ({
              id: u.id,
              status: u.status,
              action: u.action,
              normalizedData: u.normalizedData,
              resolvedCategoryId: u.resolvedCategoryId,
              resolvedBrandId: u.resolvedBrandId,
              resolvedProductId: u.resolvedProductId,
              errors: u.errors,
            })),
          );
          await ctx.db.execute(sql`
            UPDATE public.import_session_row AS r
            SET status = (v.elem->>'status')::public.import_row_status,
                action = CASE
                  WHEN v.elem->>'action' IS NULL THEN NULL
                  ELSE (v.elem->>'action')::public.import_row_action
                END,
                normalized_data = v.elem->'normalizedData',
                resolved_category_id = NULLIF(v.elem->>'resolvedCategoryId', '')::uuid,
                resolved_brand_id = NULLIF(v.elem->>'resolvedBrandId', '')::uuid,
                resolved_product_id = NULLIF(v.elem->>'resolvedProductId', '')::uuid,
                errors = CASE
                  WHEN jsonb_typeof(v.elem->'errors') = 'null' THEN NULL
                  ELSE v.elem->'errors'
                END
            FROM jsonb_array_elements(${payloadJson}::jsonb) AS v(elem)
            WHERE r.id = (v.elem->>'id')::uuid
              AND r.workspace_id = ${ctx.workspace.workspaceId}::uuid
          `);
        }
      }

      // Build a map of product names per unresolved raw category (from this import batch)
      const productNamesByRawCategory = new Map<string, string[]>();
      for (const row of sessionRows) {
        const rawData = row.rawData as RawRowData;
        const categoryRaw = rawData.categoryRaw
          ? String(rawData.categoryRaw).trim()
          : undefined;
        const productName = String(rawData.name ?? "").trim();

        if (
          categoryRaw &&
          productName &&
          unresolvedSet.has(categoryRaw.toLowerCase())
        ) {
          const key = categoryRaw.toLowerCase();
          const existing = productNamesByRawCategory.get(key) ?? [];
          existing.push(productName);
          productNamesByRawCategory.set(key, existing);
        }
      }

      // Batch fuzzy match: single query for all unresolved categories
      if (unresolvedCategories.length > 0) {
        try {
          const unresolvedNames = unresolvedCategories.map(
            (u) => u.rawCategory,
          );

          // Batch query 1: category-name fuzzy match for all unresolved at once
          //
          // Each fuzzy query runs in its own SAVEPOINT (Drizzle nested
          // transaction): a failure rolls back only that savepoint, so the
          // surrounding workspaceProcedure transaction stays usable and the
          // session-status UPDATE below still commits. Without it, one failed
          // query aborted the whole transaction (25P02) and validate returned
          // 500 — which is how the camelCase column bug surfaced (2026-09-15).
          const batchResults = await ctx.db.transaction((sp) =>
            sp.execute<{
              input_name: string;
              id: string;
              name: string;
              score: number;
            }>(sql`
              SELECT
                t.input_name,
                c.id,
                c.name,
                similarity(LOWER(c.name), LOWER(t.input_name)) AS score
              FROM unnest(${sql`ARRAY[${sql.join(
                unresolvedNames.map((n) => sql`${n}`),
                sql`, `,
              )}]`}::text[]) AS t(input_name)
              INNER JOIN LATERAL (
                SELECT id, name
                FROM category c
                WHERE c.workspace_id = ${ctx.workspace.workspaceId}::uuid
                  AND similarity(LOWER(c.name), LOWER(t.input_name)) >= 0.2
                ORDER BY similarity(LOWER(c.name), LOWER(t.input_name)) DESC
                LIMIT 5
              ) c ON true
              ORDER BY t.input_name, score DESC
            `),
          );

          // Group results by input_name
          const resultsByCategory = new Map<
            string,
            { id: string; name: string; score: number }[]
          >();
          for (const r of batchResults.rows) {
            const key = String(r.input_name);
            const list = resultsByCategory.get(key) ?? [];
            list.push({
              id: r.id,
              name: r.name,
              score: Number(r.score),
            });
            resultsByCategory.set(key, list);
          }

          // Batch query 2: product-name-based scoring
          // Collect one representative product name per unresolved category
          const productSampleMap = new Map<string, string>();
          for (const unresolved of unresolvedCategories) {
            const samples =
              productNamesByRawCategory.get(
                unresolved.rawCategory.toLowerCase(),
              ) ?? [];
            if (samples[0]) {
              productSampleMap.set(unresolved.rawCategory, samples[0]);
            }
          }

          const sampleEntries = Array.from(productSampleMap.entries());
          const productMatchByCategory = new Map<
            string,
            {
              id: string;
              name: string;
              avg_score: number;
              match_count: number;
            }[]
          >();

          if (sampleEntries.length > 0) {
            const sampleNames = sampleEntries.map(([, name]) => name);
            const rawCategories = sampleEntries.map(([raw]) => raw);

            // Own SAVEPOINT for the same reason as batch query 1. The outer
            // SELECT reads the lateral alias `sub` (the previous `c.id, c.name`
            // referenced an alias that does not exist here → 42P01).
            const batchProductResults = await ctx.db.transaction((sp) =>
              sp.execute<{
                input_name: string;
                id: string;
                name: string;
                avg_score: number;
                match_count: number;
              }>(sql`
                SELECT
                  t.input_name,
                  sub.id,
                  sub.name,
                  AVG(similarity(LOWER(p.name), LOWER(t.sample))) AS avg_score,
                  COUNT(p.id)::int AS match_count
                FROM unnest(
                  ${sql`ARRAY[${sql.join(
                    rawCategories.map((n) => sql`${n}`),
                    sql`, `,
                  )}]`}::text[],
                  ${sql`ARRAY[${sql.join(
                    sampleNames.map((n) => sql`${n}`),
                    sql`, `,
                  )}]`}::text[]
                ) AS t(input_name, sample)
                INNER JOIN LATERAL (
                  SELECT c2.id, c2.name
                  FROM category c2
                  INNER JOIN product p ON p.category_id = c2.id AND p.workspace_id = ${ctx.workspace.workspaceId}::uuid
                  WHERE c2.workspace_id = ${ctx.workspace.workspaceId}::uuid
                    AND similarity(LOWER(p.name), LOWER(t.sample)) >= 0.15
                  GROUP BY c2.id, c2.name
                  HAVING AVG(similarity(LOWER(p.name), LOWER(t.sample))) >= 0.2
                ) sub ON true
                INNER JOIN product p ON p.category_id = sub.id AND p.workspace_id = ${ctx.workspace.workspaceId}::uuid
                WHERE p.workspace_id = ${ctx.workspace.workspaceId}::uuid
                  AND similarity(LOWER(p.name), LOWER(t.sample)) >= 0.15
                GROUP BY t.input_name, sub.id, sub.name
                HAVING AVG(similarity(LOWER(p.name), LOWER(t.sample))) >= 0.2
                ORDER BY avg_score DESC
              `),
            );

            for (const r of batchProductResults.rows) {
              const key = String(r.input_name);
              const list = productMatchByCategory.get(key) ?? [];
              list.push({
                id: r.id,
                name: r.name,
                avg_score: Number(r.avg_score),
                match_count: Number(r.match_count),
              });
              productMatchByCategory.set(key, list);
            }
          }

          // Merge results for each unresolved category
          for (const unresolved of unresolvedCategories) {
            const catResults =
              resultsByCategory.get(unresolved.rawCategory) ?? [];
            const prodResults =
              productMatchByCategory.get(unresolved.rawCategory) ?? [];

            const mergedMap = new Map<
              string,
              {
                id: string;
                name: string;
                catNameScore: number;
                productScore: number;
                matchCount: number;
              }
            >();

            for (const r of catResults) {
              mergedMap.set(r.id, {
                id: r.id,
                name: r.name,
                catNameScore: r.score,
                productScore: 0,
                matchCount: 0,
              });
            }

            for (const r of prodResults) {
              const existing = mergedMap.get(r.id);
              if (existing) {
                existing.productScore = r.avg_score;
                existing.matchCount = r.match_count;
              } else {
                mergedMap.set(r.id, {
                  id: r.id,
                  name: r.name,
                  catNameScore: 0,
                  productScore: r.avg_score,
                  matchCount: r.match_count,
                });
              }
            }

            const suggestions = Array.from(mergedMap.values())
              .map((m) => {
                const finalScore =
                  m.productScore > 0
                    ? 0.4 * m.catNameScore + 0.6 * m.productScore
                    : m.catNameScore;

                let reason: string;
                if (m.productScore > 0 && m.catNameScore > 0) {
                  reason = `Nombre similar + ${m.matchCount} producto(s) similares en esta categoría`;
                } else if (m.productScore > 0) {
                  reason = `${m.matchCount} producto(s) similares ya catalogados aquí`;
                } else {
                  reason = "Nombre de categoría similar";
                }

                return {
                  id: m.id,
                  name: m.name,
                  score: Math.round(finalScore * 100) / 100,
                  reason,
                };
              })
              .filter((s) => s.score >= 0.2)
              .sort((a, b) => b.score - a.score)
              .slice(0, 5);

            unresolved.suggestions = suggestions;
          }
        } catch (error) {
          // Suggestions are best-effort: log and continue without them. The
          // savepoints above keep the surrounding transaction usable, so the
          // session-status UPDATE below still commits.
          ctx.log.warn(
            "catalog-import: fuzzy category suggestions failed",
            { sessionId: session.id },
            error,
          );
          for (const unresolved of unresolvedCategories) {
            unresolved.suggestions = [];
          }
        }
      }

      // ── Smart name suggestion for new categories ───────────────
      // When no good match exists, suggest a clean category name
      // based on the raw category string + product name tokens.

      const STOPWORDS = new Set([
        "de",
        "del",
        "la",
        "las",
        "el",
        "los",
        "un",
        "una",
        "unos",
        "unas",
        "y",
        "o",
        "e",
        "en",
        "con",
        "para",
        "por",
        "sin",
        "a",
        "al",
        "que",
        "es",
        "se",
        "no",
        "si",
        "su",
        "sus",
        "este",
        "esta",
        "como",
        "mas",
        "pero",
        "muy",
        "ya",
        "todo",
        "cada",
        "x",
        "mm",
        "cm",
        "kg",
        "ml",
        "lt",
        "gr",
        "oz",
        "pcs",
        "und",
      ]);

      function capitalizeWords(str: string): string {
        return str
          .split(" ")
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
          .join(" ");
      }

      for (const unresolved of unresolvedCategories) {
        const bestScore = unresolved.suggestions[0]?.score ?? 0;

        if (bestScore >= 0.5) {
          // Good match exists — no need to suggest a new name
          unresolved.suggestedNewName = null;
          continue;
        }

        // Primary: clean up the rawCategory itself
        const cleanedRaw = capitalizeWords(
          unresolved.rawCategory.trim().replace(/\s+/g, " "),
        );

        // Secondary: extract dominant token from product names in this batch
        const productNames =
          productNamesByRawCategory.get(unresolved.rawCategory.toLowerCase()) ??
          [];

        if (productNames.length === 0) {
          unresolved.suggestedNewName = cleanedRaw;
          continue;
        }

        // Tokenize product names, count frequency
        const tokenFreq = new Map<string, number>();
        for (const pName of productNames) {
          const tokens = pName
            .toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .split(/[\s,.-]+/)
            .filter((t) => t.length >= 3 && !STOPWORDS.has(t));

          for (const token of tokens) {
            tokenFreq.set(token, (tokenFreq.get(token) ?? 0) + 1);
          }
        }

        // Use rawCategory as primary suggestion (it's what the user intended)
        unresolved.suggestedNewName = cleanedRaw;
      }

      // Update session with status
      const newSessionStatus =
        unresolvedCategories.length > 0 ? "category_mapping" : "dry_run";
      await ctx.db
        .update(ImportSession)
        .set({
          status: newSessionStatus,
          validRows,
          errorRows,
        })
        .where(eq(ImportSession.id, session.id));

      return {
        validRows,
        errorRows,
        unresolvedCategories,
      };
    }),

  /**
   * Apply user's category mapping decisions + save aliases.
   *
   * RBAC: owner, admin, supervisor (PRD §4)
   */
  resolveCategories: wsPermissionProcedure("catalog", "create")
    .input(
      z.object({
        sessionId: z.string().uuid(),
        mappings: z.array(categoryMappingSchema),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [session] = await ctx.db
        .select()
        .from(ImportSession)
        .where(
          and(
            eq(ImportSession.id, input.sessionId),
            eq(ImportSession.userId, ctx.user.id),
            eq(ImportSession.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1);

      if (!session) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Sesión de importación no encontrada",
        });
      }

      if (session.status !== "category_mapping") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "La sesión no está en estado de mapeo de categorías",
        });
      }

      // Load session rows once outside the mapping loop
      const sessionRows = await ctx.db
        .select({
          id: ImportSessionRow.id,
          rawData: ImportSessionRow.rawData,
        })
        .from(ImportSessionRow)
        .where(eq(ImportSessionRow.importSessionId, session.id));

      // Apply each mapping
      for (const mapping of input.mappings) {
        if (mapping.matchType === "skipped") {
          continue;
        }

        let categoryId = mapping.resolvedCategoryId;

        // Create new category if requested
        if (!categoryId && mapping.newCategoryName) {
          const newSlug = slugify(mapping.newCategoryName);
          const [newCat] = await ctx.db
            .insert(Category)
            .values({
              workspaceId: ctx.workspace.workspaceId,
              name: mapping.newCategoryName,
              slug: newSlug,
              depth: 0,
              sortOrder: 0,
            })
            .returning({ id: Category.id });

          if (newCat) {
            categoryId = newCat.id;
            await logAudit(ctx.db, ctx.user, {
              workspaceId: ctx.workspace.workspaceId,
              action: "category.create",
              entity: "category",
              entityId: newCat.id,
              newValue: {
                name: mapping.newCategoryName,
                source: "catalog_import",
              },
            });
          }
        }

        if (!categoryId) continue;

        // Batch update all session rows matching this raw category
        const matchingIds: string[] = [];
        for (const row of sessionRows) {
          const rawData = row.rawData as RawRowData;
          const categoryRaw = rawData.categoryRaw
            ? String(rawData.categoryRaw).trim()
            : undefined;

          if (
            categoryRaw?.toLowerCase() === mapping.rawCategory.toLowerCase()
          ) {
            matchingIds.push(row.id);
          }
        }

        if (matchingIds.length > 0) {
          await ctx.db
            .update(ImportSessionRow)
            .set({
              resolvedCategoryId: categoryId,
              errors: null,
            })
            .where(inArray(ImportSessionRow.id, matchingIds));
        }

        // Save alias for future auto-resolution (PRD FR-23, FR-40)
        try {
          await ctx.db
            .insert(CategoryAlias)
            .values({
              workspaceId: ctx.workspace.workspaceId,
              alias: mapping.rawCategory,
              categoryId: categoryId,
              createdBy: ctx.user.id,
            })
            .onConflictDoNothing();
        } catch {
          // Alias already exists — ignore
        }
      }

      invalidateCatalogCache(ctx.workspace.workspaceId);

      // Move to dry_run status
      await ctx.db
        .update(ImportSession)
        .set({ status: "dry_run" })
        .where(eq(ImportSession.id, session.id));

      return { resolved: input.mappings.length };
    }),

  /**
   * Compute what will happen on commit: inserts, updates, skips.
   *
   * RBAC: any authenticated user (PRD §4)
   */
  dryRun: wsReadPermissionProcedure("catalog", "create", {
    statementTimeoutMs: HEAVY_STATEMENT_TIMEOUT_MS,
  })
    .input(z.object({ sessionId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const [session] = await ctx.db
        .select()
        .from(ImportSession)
        .where(
          and(
            eq(ImportSession.id, input.sessionId),
            eq(ImportSession.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1);

      if (!session) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Sesión de importación no encontrada",
        });
      }

      // Count by action
      const [insertCount] = await ctx.db
        .select({ count: count() })
        .from(ImportSessionRow)
        .where(
          and(
            eq(ImportSessionRow.importSessionId, session.id),
            eq(ImportSessionRow.action, "insert"),
            inArray(ImportSessionRow.status, ["valid", "warning"]),
          ),
        );

      const [updateCount] = await ctx.db
        .select({ count: count() })
        .from(ImportSessionRow)
        .where(
          and(
            eq(ImportSessionRow.importSessionId, session.id),
            eq(ImportSessionRow.action, "update"),
            inArray(ImportSessionRow.status, ["valid", "warning"]),
          ),
        );

      const [skipCount] = await ctx.db
        .select({ count: count() })
        .from(ImportSessionRow)
        .where(
          and(
            eq(ImportSessionRow.importSessionId, session.id),
            eq(ImportSessionRow.status, "error"),
          ),
        );

      // Get rows for preview
      const rows = await ctx.db
        .select()
        .from(ImportSessionRow)
        .where(eq(ImportSessionRow.importSessionId, session.id))
        .orderBy(ImportSessionRow.rowIndex);

      return {
        inserts: insertCount?.count ?? 0,
        updates: updateCount?.count ?? 0,
        skips: skipCount?.count ?? 0,
        totalRows: session.totalRows,
        rows: rows.map((r) => ({
          rowIndex: r.rowIndex,
          status: r.status,
          action: r.action,
          rawData: r.rawData,
          normalizedData: r.normalizedData,
          resolvedCategoryId: r.resolvedCategoryId,
          resolvedBrandId: r.resolvedBrandId,
          resolvedProductId: r.resolvedProductId,
          errors: r.errors,
        })),
      };
    }),

  /**
   * Execute the import: INSERT/UPDATE products row by row.
   *
   * The session row is locked FOR UPDATE, so a double submit waits for the
   * first commit and then returns its stored result. Each row runs in its own
   * savepoint: a database error rolls back and reports only that row.
   *
   * RBAC: catalog.create (owner, admin, supervisor)
   */
  commit: wsPermissionProcedure("catalog", "create", {
    statementTimeoutMs: HEAVY_STATEMENT_TIMEOUT_MS,
  })
    .input(z.object({ sessionId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [session] = await ctx.db
        .select()
        .from(ImportSession)
        .where(
          and(
            eq(ImportSession.id, input.sessionId),
            eq(ImportSession.userId, ctx.user.id),
            eq(ImportSession.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1)
        .for("update");

      if (!session) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Sesión de importación no encontrada",
        });
      }

      // Check status
      if (session.status === "committed") {
        // Idempotency: return cached result
        return {
          inserted: session.inserted,
          updated: session.updated,
          skipped: session.skipped,
          failed: session.failed,
          errors: [] as {
            rowNumber: number;
            sku: string;
            code: string;
            message: string;
          }[],
        };
      }

      if (session.status !== "dry_run") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "La sesión debe estar en estado dry_run para confirmar la importación",
        });
      }

      // Check expiration
      if (new Date() > session.expiresAt) {
        await ctx.db
          .update(ImportSession)
          .set({ status: "expired" })
          .where(eq(ImportSession.id, session.id));
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Sesión de importación expirada",
        });
      }

      // Load valid/warning rows for commit
      const rowsToCommit = await ctx.db
        .select()
        .from(ImportSessionRow)
        .where(
          and(
            eq(ImportSessionRow.importSessionId, session.id),
            inArray(ImportSessionRow.status, ["valid", "warning"]),
          ),
        )
        .orderBy(ImportSessionRow.rowIndex);

      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      let failed = 0;
      const errors: {
        rowNumber: number;
        sku: string;
        code: string;
        message: string;
      }[] = [];

      const defaultWarehouseId = (
        session.metadata as Record<string, unknown> | null
      )?.defaultWarehouseId as string | undefined;
      if (defaultWarehouseId) {
        // Re-checked at commit: the warehouse may have been deactivated
        // since the session was created.
        await assertStockWarehouse(
          ctx.db,
          ctx.workspace.workspaceId,
          defaultWarehouseId,
        );
      }

      const actor = {
        workspaceId: ctx.workspace.workspaceId,
        userId: ctx.user.id,
      };

      // Commit in 250-row chunk savepoints (25x fewer round-trips on 5,000-row files);
      // if a chunk hits a row-level DB error, fall back to per-row savepoints for that chunk
      // so failing rows are isolated cleanly without aborting the surrounding transaction.
      const COMMIT_CHUNK_SIZE = 250;
      for (
        let start = 0;
        start < rowsToCommit.length;
        start += COMMIT_CHUNK_SIZE
      ) {
        const chunk = rowsToCommit.slice(start, start + COMMIT_CHUNK_SIZE);
        let chunkOutcomes: (RowOutcome | "error")[] | null;

        try {
          chunkOutcomes = await ctx.db.transaction(async (sp) => {
            const localOutcomes: RowOutcome[] = [];
            for (const row of chunk) {
              const out = await commitCatalogRow(
                sp as unknown as typeof ctx.db,
                actor,
                row,
                defaultWarehouseId,
              );
              localOutcomes.push(out);
            }
            return localOutcomes;
          });
        } catch {
          chunkOutcomes = null;
        }

        if (chunkOutcomes) {
          for (let j = 0; j < chunk.length; j++) {
            const row = chunk[j];
            const outcome = chunkOutcomes[j];
            if (!row || !outcome) continue;
            if (outcome === "inserted") inserted++;
            else if (outcome === "updated") updated++;
            else if (outcome === "skipped") skipped++;
            else {
              const rawData = row.rawData as RawRowData;
              const sku = String(rawData.sku ?? "")
                .trim()
                .toUpperCase();
              const name = String(rawData.name ?? "").trim();
              const rowNumber = Number(rawData.rowNumber ?? row.rowIndex + 2);
              failed++;
              errors.push({
                rowNumber,
                sku,
                code: "PRODUCT_CREATE_FAILED",
                message: `No se pudo crear el producto "${name}"`,
              });
              await ctx.db
                .update(ImportSessionRow)
                .set({ status: "failed" })
                .where(eq(ImportSessionRow.id, row.id));
            }
          }
          continue;
        }

        // Chunk rolled back due to a failing row — replay row-by-row with savepoint isolation
        for (const row of chunk) {
          const rawData = row.rawData as RawRowData;
          const sku = String(rawData.sku ?? "")
            .trim()
            .toUpperCase();
          const name = String(rawData.name ?? "").trim();
          const rowNumber = Number(rawData.rowNumber ?? row.rowIndex + 2);

          let outcome: RowOutcome | "error";
          try {
            outcome = await ctx.db.transaction((sp) =>
              commitCatalogRow(
                sp as unknown as typeof ctx.db,
                actor,
                row,
                defaultWarehouseId,
              ),
            );
          } catch (error) {
            ctx.log.warn(
              "catalog import row failed",
              { rowNumber, sku },
              error,
            );
            outcome = "error";
          }

          if (outcome === "inserted") {
            inserted++;
          } else if (outcome === "updated") {
            updated++;
          } else if (outcome === "skipped") {
            skipped++;
          } else {
            failed++;
            errors.push(
              outcome === "failed"
                ? {
                    rowNumber,
                    sku,
                    code: "PRODUCT_CREATE_FAILED",
                    message: `No se pudo crear el producto "${name}"`,
                  }
                : {
                    rowNumber,
                    sku,
                    code: "COMMIT_ERROR",
                    message: "Error al escribir en la base de datos",
                  },
            );
            await ctx.db
              .update(ImportSessionRow)
              .set({ status: "failed" })
              .where(eq(ImportSessionRow.id, row.id));
          }
        }
      }

      // Update session with results
      await ctx.db
        .update(ImportSession)
        .set({
          status: "committed",
          inserted,
          updated,
          skipped,
          failed,
          committedAt: new Date(),
        })
        .where(eq(ImportSession.id, session.id));

      invalidateCatalogCache(ctx.workspace.workspaceId);

      // Audit log
      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "catalog.bulk_import",
        entity: "catalog_import",
        entityId: session.id,
        newValue: {
          sessionId: session.id,
          filename: session.filename,
          idempotencyKey: session.idempotencyKey,
          inserted,
          updated,
          skipped,
          failed,
        },
      });

      if (inserted > 0 || updated > 0) {
        ctx.afterCommit.push(async (poolDb) => {
          await syncWorkspaceProductEmbeddings(
            poolDb,
            ctx.workspace.workspaceId,
            { maxBatchLimit: 300 },
          );
        });
      }

      return {
        inserted,
        updated,
        skipped,
        failed,
        errors,
      };
    }),

  /**
   * Get session details + row statuses.
   *
   * RBAC: any authenticated user (PRD §4)
   */
  getSession: wsReadPermissionProcedure("catalog", "create")
    .input(z.object({ sessionId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const [session] = await ctx.db
        .select()
        .from(ImportSession)
        .where(
          and(
            eq(ImportSession.id, input.sessionId),
            eq(ImportSession.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1);

      if (!session) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Sesión de importación no encontrada",
        });
      }

      // Check if session belongs to the user
      if (session.userId !== ctx.user.id) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "No tiene acceso a esta sesión de importación",
        });
      }

      // Lazy expiration check (PRD NFR-7) — read-only computation; do not issue
      // UPDATE inside a wsReadPermissionProcedure transaction (avoids 25006).
      if (
        session.status !== "committed" &&
        session.status !== "failed" &&
        new Date() > session.expiresAt
      ) {
        return { ...session, status: "expired" as const };
      }

      return session;
    }),
});
