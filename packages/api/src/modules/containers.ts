/**
 * Cendaro — Container Router
 *
 * Container/import lifecycle management.
 * PRD §13: packing list upload, 4-state flow, admin-only release.
 */
import { TRPCError } from "@trpc/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod/v4";

import {
  AiPromptConfig,
  Brand,
  Category,
  ChannelAllocation,
  Container,
  ContainerDocument,
  ContainerItem,
  containerStatusEnum,
  Product,
  StockLedger,
  StockMovement,
  Supplier,
  Warehouse,
} from "@cendaro/db/schema";
import { can, roundMoney2 } from "@cendaro/validators";

import {
  convertImportAmountToUsd,
  resolveWorkspaceImportRates,
} from "../services/ai/import-currency";
import {
  chunkPackingList,
  persistPreparedIngest,
  prepareIngestPayload,
  syncWorkspaceProductEmbeddings,
} from "../services/rag";
import {
  assertAllInWorkspace,
  assertInWorkspace,
} from "../services/workspace-guard";
import {
  createTRPCRouter,
  runInWorkspaceRls,
  wsPermissionProcedure,
  wsReadPermissionProcedure,
} from "../trpc";
import { logAudit } from "./audit";

export const containerRouter = createTRPCRouter({
  list: wsReadPermissionProcedure("containers", "read").query(
    async ({ ctx }) => {
      return ctx.db
        .select()
        .from(Container)
        .where(eq(Container.workspaceId, ctx.workspace.workspaceId))
        .orderBy(desc(Container.createdAt));
    },
  ),

  byId: wsReadPermissionProcedure("containers", "read")
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const [container] = await ctx.db
        .select()
        .from(Container)
        .where(
          and(
            eq(Container.id, input.id),
            eq(Container.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1);

      if (!container) return null;

      const items = await ctx.db
        .select()
        .from(ContainerItem)
        .where(
          and(
            eq(ContainerItem.containerId, input.id),
            eq(ContainerItem.workspaceId, ctx.workspace.workspaceId),
          ),
        );
      const documents = await ctx.db
        .select()
        .from(ContainerDocument)
        .where(
          and(
            eq(ContainerDocument.containerId, input.id),
            eq(ContainerDocument.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .orderBy(desc(ContainerDocument.createdAt));

      return { ...container, items, documents };
    }),

  addDocument: wsPermissionProcedure("containers", "update")
    .input(
      z.object({
        containerId: z.string().uuid(),
        documentType: z.string().min(1).max(64),
        fileUrl: z.string().url().max(2048),
        fileName: z.string().max(256).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [container] = await ctx.db
        .select({ id: Container.id })
        .from(Container)
        .where(
          and(
            eq(Container.id, input.containerId),
            eq(Container.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1);

      if (!container) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Contenedor no encontrado en este workspace",
        });
      }

      const [doc] = await ctx.db
        .insert(ContainerDocument)
        .values({
          workspaceId: ctx.workspace.workspaceId,
          containerId: input.containerId,
          documentType: input.documentType,
          fileUrl: input.fileUrl,
          fileName: input.fileName,
          uploadedBy: ctx.user.id,
        })
        .returning();

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "container.document_add",
        entity: "container_document",
        entityId: doc?.id,
        newValue: {
          containerId: input.containerId,
          documentType: input.documentType,
        },
      });

      return doc;
    }),

  receiveItems: wsPermissionProcedure("containers", "update")
    .input(
      z.object({
        containerId: z.string().uuid(),
        warehouseId: z.string().uuid(),
        items: z
          .array(
            z.object({
              containerItemId: z.string().uuid(),
              productId: z.string().uuid(),
              quantityReceived: z.number().int().nonnegative(),
              unitCost: z.number().nonnegative().optional(),
            }),
          )
          .min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const workspaceId = ctx.workspace.workspaceId;

      const [container] = await ctx.db
        .select()
        .from(Container)
        .where(
          and(
            eq(Container.id, input.containerId),
            eq(Container.workspaceId, workspaceId),
          ),
        )
        .limit(1)
        .for("update");

      if (!container) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Contenedor no encontrado en este workspace",
        });
      }

      if (container.status === "received" || container.status === "closed") {
        throw new TRPCError({
          code: "CONFLICT",
          message: "Este contenedor ya fue recibido por completo o cerrado",
        });
      }

      const [warehouse] = await ctx.db
        .select({ id: Warehouse.id })
        .from(Warehouse)
        .where(
          and(
            eq(Warehouse.id, input.warehouseId),
            eq(Warehouse.workspaceId, workspaceId),
          ),
        )
        .limit(1);

      if (!warehouse) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Almacén de recepción no encontrado en este workspace",
        });
      }

      const existingItems = await ctx.db
        .select({
          id: ContainerItem.id,
          quantityExpected: ContainerItem.quantityExpected,
          quantityReceived: ContainerItem.quantityReceived,
        })
        .from(ContainerItem)
        .where(
          and(
            eq(ContainerItem.containerId, input.containerId),
            eq(ContainerItem.workspaceId, workspaceId),
          ),
        );
      const existingById = new Map(existingItems.map((i) => [i.id, i]));
      const canExceedExpected = can(
        ctx.workspace.role,
        "containers",
        "approve",
      );

      if (
        new Set(input.items.map((i) => i.containerItemId)).size !==
        input.items.length
      ) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Un ítem del contenedor aparece más de una vez en la recepción",
        });
      }

      let totalUnitsReceived = 0;

      for (const item of input.items) {
        // quantityReceived is the running total of the line, so repeating a
        // request adds nothing and later partial receipts add the difference.
        const existing = existingById.get(item.containerItemId);
        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "El ítem no pertenece a este contenedor",
          });
        }
        const delta = item.quantityReceived - (existing.quantityReceived ?? 0);
        if (delta < 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "La cantidad recibida no puede ser menor que la ya registrada",
          });
        }
        if (
          item.quantityReceived > existing.quantityExpected &&
          !canExceedExpected
        ) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message:
              "Recibir más de lo esperado requiere autorización de un administrador",
          });
        }
        await assertInWorkspace(
          ctx.db,
          Product,
          item.productId,
          workspaceId,
          "Producto",
        );

        await ctx.db
          .update(ContainerItem)
          .set({
            quantityReceived: item.quantityReceived,
            productId: item.productId,
            isMatched: true,
            ...(item.unitCost !== undefined ? { unitCost: item.unitCost } : {}),
          })
          .where(
            and(
              eq(ContainerItem.id, item.containerItemId),
              eq(ContainerItem.containerId, input.containerId),
              eq(ContainerItem.workspaceId, workspaceId),
            ),
          );

        if (delta === 0) continue;
        totalUnitsReceived += delta;

        // Weighted average cost (costAvg) update on Product
        if (item.unitCost !== undefined && item.unitCost > 0) {
          const [prod] = await ctx.db
            .select({ costAvg: Product.costAvg })
            .from(Product)
            .where(
              and(
                eq(Product.id, item.productId),
                eq(Product.workspaceId, workspaceId),
              ),
            )
            .limit(1);

          const [stockAgg] = await ctx.db
            .select({
              totalQty: sql<number>`coalesce(sum(${StockLedger.quantity}), 0)`,
            })
            .from(StockLedger)
            .where(
              and(
                eq(StockLedger.productId, item.productId),
                eq(StockLedger.workspaceId, workspaceId),
              ),
            );

          const currentQty = Math.max(0, Number(stockAgg?.totalQty ?? 0));
          const currentCost = Math.max(
            0,
            parseFloat(String(prod?.costAvg ?? "0")) || 0,
          );
          const weightedCost =
            currentQty > 0
              ? (currentQty * currentCost + delta * item.unitCost) /
                (currentQty + delta)
              : item.unitCost;

          await ctx.db
            .update(Product)
            .set({
              costAvg: weightedCost.toFixed(4),
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(Product.id, item.productId),
                eq(Product.workspaceId, workspaceId),
              ),
            );
        }

        // Upsert StockLedger
        await ctx.db
          .insert(StockLedger)
          .values({
            workspaceId,
            productId: item.productId,
            warehouseId: input.warehouseId,
            quantity: delta,
          })
          .onConflictDoUpdate({
            target: [
              StockLedger.workspaceId,
              StockLedger.productId,
              StockLedger.warehouseId,
            ],
            set: {
              quantity: sql`${StockLedger.quantity} + ${delta}`,
              updatedAt: new Date(),
            },
          });

        // Auto-allocate received merchandise to the store channel so it is
        // immediately available for POS counter sales (PROP-04).
        await ctx.db
          .insert(ChannelAllocation)
          .values({
            workspaceId,
            productId: item.productId,
            channel: "store",
            quantity: delta,
          })
          .onConflictDoUpdate({
            target: [
              ChannelAllocation.workspaceId,
              ChannelAllocation.productId,
              ChannelAllocation.channel,
            ],
            set: {
              quantity: sql`${ChannelAllocation.quantity} + ${delta}`,
              updatedAt: new Date(),
            },
          });

        // Insert Kardex StockMovement
        await ctx.db.insert(StockMovement).values({
          workspaceId,
          productId: item.productId,
          warehouseId: input.warehouseId,
          movementType: "container_receipt",
          quantity: delta,
          toChannel: "store",
          referenceId: input.containerId,
          referenceType: "container",
          notes: `Recepción contenedor #${container.containerNumber}`,
          createdBy: ctx.user.id,
        });
      }

      const receivedByItem = new Map(
        input.items.map((i) => [i.containerItemId, i.quantityReceived]),
      );
      const isComplete = existingItems.every(
        (i) =>
          (receivedByItem.get(i.id) ?? i.quantityReceived ?? 0) >=
          i.quantityExpected,
      );
      await ctx.db
        .update(Container)
        .set({ status: isComplete ? "received" : "in_transit" })
        .where(
          and(
            eq(Container.id, input.containerId),
            eq(Container.workspaceId, workspaceId),
          ),
        );

      await logAudit(ctx.db, ctx.user, {
        workspaceId,
        action: "container.receive_items",
        entity: "container",
        entityId: input.containerId,
        newValue: {
          warehouseId: input.warehouseId,
          itemsProcessed: input.items.length,
          totalUnitsReceived,
        },
      });

      return {
        success: true,
        itemsProcessed: input.items.length,
        totalUnitsReceived,
      };
    }),

  create: wsPermissionProcedure("containers", "create")
    .input(
      z.object({
        containerNumber: z.string().min(1).max(64),
        supplierId: z.string().uuid().optional(),
        departureDate: z.string().datetime().optional(),
        arrivalDate: z.string().datetime().optional(),
        costFob: z.number().nonnegative().optional(),
        notes: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await assertInWorkspace(
        ctx.db,
        Supplier,
        input.supplierId,
        ctx.workspace.workspaceId,
        "Proveedor",
      );
      const [container] = await ctx.db
        .insert(Container)
        .values({
          ...input,
          workspaceId: ctx.workspace.workspaceId,
          departureDate: input.departureDate
            ? new Date(input.departureDate)
            : null,
          arrivalDate: input.arrivalDate ? new Date(input.arrivalDate) : null,
          createdBy: ctx.user.id,
        })
        .returning();

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "container.create",
        entity: "container",
        entityId: container?.id,
        newValue: { containerNumber: input.containerNumber },
      });

      return container;
    }),

  updateStatus: wsPermissionProcedure("containers", "update")
    .input(
      z.object({
        id: z.string().uuid(),
        status: z.enum(containerStatusEnum.enumValues),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Closing releases the container: containers.approve (owner/admin).
      if (
        input.status === "closed" &&
        !can(ctx.workspace.role, "containers", "approve")
      ) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Solo administradores pueden cerrar o liberar contenedores",
        });
      }

      // Marking it received closes a shipment that arrived short; it needs at
      // least one recorded receipt, since only receipts add stock.
      if (input.status === "received") {
        const [received] = await ctx.db
          .select({
            units: sql<string>`COALESCE(SUM(${ContainerItem.quantityReceived}), 0)`,
          })
          .from(ContainerItem)
          .where(
            and(
              eq(ContainerItem.containerId, input.id),
              eq(ContainerItem.workspaceId, ctx.workspace.workspaceId),
            ),
          );
        if (Number(received?.units ?? 0) <= 0) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Registra la recepción de los artículos primero",
          });
        }
      }

      const setCols: Record<string, unknown> = { status: input.status };
      if (input.status === "closed") {
        setCols.closedBy = ctx.user.id;
        setCols.closedAt = new Date();
      }

      const [updated] = await ctx.db
        .update(Container)
        .set(setCols)
        .where(
          and(
            eq(Container.id, input.id),
            eq(Container.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .returning();

      if (!updated) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Contenedor no encontrado en este workspace",
        });
      }

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: `container.status_${input.status}`,
        entity: "container",
        entityId: input.id,
        newValue: { status: input.status },
      });

      return updated;
    }),

  addItems: wsPermissionProcedure("containers", "update")
    .input(
      z.object({
        containerId: z.string().uuid(),
        items: z.array(
          z.object({
            productId: z.string().uuid(),
            quantityExpected: z.number().int().positive(),
            unitCost: z.number().nonnegative().optional(),
            notes: z.string().optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [container] = await ctx.db
        .select({ id: Container.id })
        .from(Container)
        .where(
          and(
            eq(Container.id, input.containerId),
            eq(Container.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1);

      if (!container) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Contenedor no encontrado en este workspace",
        });
      }

      await assertAllInWorkspace(
        ctx.db,
        Product,
        input.items.map((item) => item.productId),
        ctx.workspace.workspaceId,
        "Producto",
      );

      if (input.items.length > 0) {
        await ctx.db.insert(ContainerItem).values(
          input.items.map((item) => ({
            workspaceId: ctx.workspace.workspaceId,
            containerId: input.containerId,
            ...item,
          })),
        );
      }

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "container.add_items",
        entity: "container_item",
        entityId: input.containerId,
        newValue: { count: input.items.length },
      });

      return { success: true };
    }),

  // ── AI Prompt Config ───────────────────────────────
  getAIPromptConfig: wsReadPermissionProcedure("containers", "read").query(
    async ({ ctx }) => {
      const [config] = await ctx.db
        .select()
        .from(AiPromptConfig)
        .where(
          and(
            eq(AiPromptConfig.workspaceId, ctx.workspace.workspaceId),
            eq(AiPromptConfig.active, true),
          ),
        )
        .limit(1);
      return config ?? null;
    },
  ),

  updateAIPromptConfig: wsPermissionProcedure("settings", "update")
    .input(
      z.object({
        configKey: z.string().min(1).max(64),
        systemPrompt: z.string().min(10).max(20_000),
        businessContext: z.string().max(20_000).nullable().optional(),
        categoryRules: z.string().max(20_000).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [existing] = await ctx.db
        .select()
        .from(AiPromptConfig)
        .where(
          and(
            eq(AiPromptConfig.workspaceId, ctx.workspace.workspaceId),
            eq(AiPromptConfig.configKey, input.configKey),
          ),
        )
        .limit(1);

      if (existing) {
        const [updated] = await ctx.db
          .update(AiPromptConfig)
          .set({
            systemPrompt: input.systemPrompt,
            businessContext: input.businessContext ?? null,
            categoryRules: input.categoryRules ?? null,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(AiPromptConfig.id, existing.id),
              eq(AiPromptConfig.workspaceId, ctx.workspace.workspaceId),
            ),
          )
          .returning();
        return updated;
      }

      const [created] = await ctx.db
        .insert(AiPromptConfig)
        .values({
          ...input,
          workspaceId: ctx.workspace.workspaceId,
        })
        .returning();

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "ai.update_prompt_config",
        entity: "ai_prompt_config",
        entityId: created?.id,
        newValue: { configKey: input.configKey },
      });

      return created;
    }),

  // ── Catalog Snapshot (for context injection) ──────
  getCatalogSnapshot: wsReadPermissionProcedure("containers", "read").query(
    async ({ ctx }) => {
      const categories = await ctx.db
        .select({ id: Category.id, name: Category.name, slug: Category.slug })
        .from(Category)
        .where(eq(Category.workspaceId, ctx.workspace.workspaceId))
        .limit(200);

      const brands = await ctx.db
        .select({ id: Brand.id, name: Brand.name })
        .from(Brand)
        .where(eq(Brand.workspaceId, ctx.workspace.workspaceId))
        .limit(100);

      const products = await ctx.db
        .select({
          id: Product.id,
          sku: Product.sku,
          name: Product.name,
          categoryId: Product.categoryId,
          brandId: Product.brandId,
        })
        .from(Product)
        .where(eq(Product.workspaceId, ctx.workspace.workspaceId))
        .orderBy(desc(Product.createdAt))
        .limit(100);

      return { categories, brands, products };
    },
  ),

  // ── Confirm with Matching (v2) ───────────────────
  confirmWithMatching: wsPermissionProcedure("containers", "update")
    .input(
      z.object({
        containerId: z.string().uuid(),
        sourceCurrency: z.enum(["USD", "CNY", "EUR", "VES"]).default("USD"),
        exchangeRateOverride: z.number().positive().optional(),
        items: z.array(
          z.object({
            originalName: z.string(),
            translatedName: z.string(),
            quantity: z.number().int().positive(),
            unitCost: z.number().nonnegative().nullable(),
            weightKg: z.number().nonnegative().nullable(),
            skuHint: z.string().nullable(),
            categoryHint: z.string().nullable(),
            confidence: z.number().min(0).max(100).nullable(),
            suggestedProductId: z.string().uuid().nullable(),
            matchType: z.enum([
              "exact_sku",
              "name_similarity",
              "ai_only",
              "no_match",
              "manual",
            ]),
            createProduct: z.boolean().default(false),
            aiCorrected: z.boolean().default(false),
            imageUrl: z.string().url().nullable().optional(),
            imageDescription: z.string().nullable().optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Verify container belongs to current workspace
      const [container] = await ctx.db
        .select({
          id: Container.id,
          containerNumber: Container.containerNumber,
        })
        .from(Container)
        .where(
          and(
            eq(Container.id, input.containerId),
            eq(Container.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1);

      if (!container) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Contenedor no encontrado en este workspace",
        });
      }

      const importRates =
        input.sourceCurrency !== "USD"
          ? await resolveWorkspaceImportRates(ctx.db, ctx.workspace.workspaceId)
          : null;

      let created = 0;
      let linked = 0;
      let unmatched = 0;

      // Phase 1: Resolve product IDs & convert foreign unitCost to USD via roundMoney2
      const resolvedItems: {
        productId: string | null;
        unitCostUsd: number | null;
        exchangeRateToUsd: number;
        item: (typeof input.items)[number];
      }[] = [];

      for (const item of input.items) {
        let productId = item.suggestedProductId;
        const conversion =
          importRates && item.unitCost !== null
            ? convertImportAmountToUsd(
                item.unitCost,
                input.sourceCurrency,
                importRates,
                input.exchangeRateOverride,
              )
            : null;
        const unitCostUsd = conversion
          ? conversion.amountUsd
          : item.unitCost !== null
            ? roundMoney2(item.unitCost)
            : null;
        const exchangeRateToUsd = conversion ? conversion.exchangeRateToUsd : 1;

        if (item.createProduct && !productId) {
          const [newProduct] = await ctx.db
            .insert(Product)
            .values({
              workspaceId: ctx.workspace.workspaceId,
              sku:
                item.skuHint ??
                `AI-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              name: item.translatedName,
              weight: item.weightKg,
              costAvg: unitCostUsd != null ? String(unitCostUsd) : "0",
              status: "draft",
            })
            .returning();
          productId = newProduct?.id ?? null;
          created++;
        }

        if (productId) linked++;
        else unmatched++;

        resolvedItems.push({
          productId,
          unitCostUsd,
          exchangeRateToUsd,
          item,
        });
      }

      // Phase 2: Batch insert ContainerItems (500 per batch)
      const batchSize = 500;
      for (let i = 0; i < resolvedItems.length; i += batchSize) {
        const batch = resolvedItems.slice(i, i + batchSize);
        await ctx.db.insert(ContainerItem).values(
          batch.map(({ productId, unitCostUsd, item }) => ({
            workspaceId: ctx.workspace.workspaceId,
            containerId: input.containerId,
            productId: productId,
            quantityExpected: item.quantity,
            unitCost: unitCostUsd,
            originalName: item.originalName,
            translatedName: item.translatedName,
            weightKg: item.weightKg,
            skuHint: item.skuHint,
            categoryHint: item.categoryHint,
            confidence: item.confidence ? item.confidence / 100 : null,
            suggestedProductId: item.suggestedProductId,
            isMatched: !!productId,
            aiCorrected: item.aiCorrected,
            imageUrl: item.imageUrl ?? null,
            imageDescription: item.imageDescription ?? null,
          })),
        );
      }

      // Update container metadata
      await ctx.db
        .update(Container)
        .set({
          packingListStatus: "completed",
          packingListProcessedAt: new Date(),
          packingListItemCount: input.items.length,
        })
        .where(
          and(
            eq(Container.id, input.containerId),
            eq(Container.workspaceId, ctx.workspace.workspaceId),
          ),
        );

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "container.confirm_packing_list_v2",
        entity: "container",
        entityId: input.containerId,
        newValue: { total: input.items.length, created, linked, unmatched },
      });

      const createdProductIds = resolvedItems.flatMap((r) =>
        r.item.createProduct && r.productId !== null ? [r.productId] : [],
      );
      const containerNum = container.containerNumber;

      ctx.afterCommit.push(async (poolDb) => {
        if (
          typeof (poolDb as unknown as { transaction?: unknown })
            .transaction !== "function"
        ) {
          return;
        }
        if (createdProductIds.length > 0) {
          await syncWorkspaceProductEmbeddings(
            poolDb,
            ctx.workspace.workspaceId,
            { productIds: createdProductIds, maxBatchLimit: 200 },
          );
        }
        try {
          const chunked = chunkPackingList({
            header: {
              containerNumber: containerNum,
              notes: `Contenedor ID: ${input.containerId}`,
            },
            items: input.items.map((item, idx) => ({
              sku: item.skuHint ?? `ITEM-${idx + 1}`,
              description: item.categoryHint
                ? `${item.translatedName} (${item.categoryHint})`
                : item.translatedName,
              translatedName: item.translatedName,
              chineseName:
                item.originalName !== item.translatedName
                  ? item.originalName
                  : undefined,
              quantity: item.quantity,
              unitCostFob: item.unitCost ?? undefined,
              weightKg: item.weightKg ?? undefined,
            })),
          });
          const ragInput = {
            documentType: "packing_list" as const,
            documentNumber: containerNum,
            title: `Packing List Contenedor ${containerNum}`,
            sourceModule: "containers",
            sourceEntityId: input.containerId,
            metadata: {
              ...chunked.metadata,
              containerId: input.containerId,
            },
            chunks: chunked.chunks,
            items: resolvedItems.map(
              ({ unitCostUsd, exchangeRateToUsd, item }, idx) => ({
                lineNumber: idx + 1,
                sku: item.skuHint,
                description: item.originalName,
                descriptionEs: item.translatedName,
                quantity: item.quantity,
                uom: "UND",
                unitPriceOriginal: item.unitCost,
                currency: input.sourceCurrency,
                exchangeRateToUsd,
                unitPriceUsd: unitCostUsd,
                lineTotalUsd:
                  unitCostUsd !== null
                    ? roundMoney2(unitCostUsd * item.quantity)
                    : null,
                weightKg: item.weightKg,
                confidence: item.confidence ? item.confidence / 100 : 0.85,
                mathVerified: true,
              }),
            ),
          };
          const prepared = await prepareIngestPayload(
            ragInput,
            ctx.workspace.workspaceId,
          );
          await runInWorkspaceRls(
            poolDb,
            ctx.workspace.workspaceId,
            (tx) =>
              persistPreparedIngest(
                tx as unknown as Parameters<typeof persistPreparedIngest>[0],
                {
                  workspace: { workspaceId: ctx.workspace.workspaceId },
                  user: { id: ctx.user.id },
                },
                ragInput,
                prepared,
              ),
            { statementTimeoutMs: 15_000 },
          );
        } catch {
          // Best-effort RAG indexing; never fail an already-committed container confirmation
        }
      });

      return {
        success: true,
        total: input.items.length,
        created,
        linked,
        unmatched,
      };
    }),

  // ── Save Correction (few-shot learning) ──────────
  saveCorrection: wsPermissionProcedure("containers", "update")
    .input(
      z.object({
        original: z.string(),
        wrong: z.string().optional(),
        correct: z.string(),
        category: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [config] = await ctx.db
        .select()
        .from(AiPromptConfig)
        .where(
          and(
            eq(AiPromptConfig.workspaceId, ctx.workspace.workspaceId),
            eq(AiPromptConfig.active, true),
          ),
        )
        .limit(1);

      if (!config) return { success: false, error: "No prompt config found" };

      const examples = Array.isArray(config.fewShotExamples)
        ? (config.fewShotExamples as Record<string, string>[])
        : [];

      // Add new correction, keep max 15
      examples.push({
        original: input.original,
        ...(input.wrong ? { wrong: input.wrong } : {}),
        correct: input.correct,
        ...(input.category ? { category: input.category } : {}),
      });

      const trimmed = examples.slice(-15);

      await ctx.db
        .update(AiPromptConfig)
        .set({
          fewShotExamples: sql`${JSON.stringify(trimmed)}::jsonb`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(AiPromptConfig.id, config.id),
            eq(AiPromptConfig.workspaceId, ctx.workspace.workspaceId),
          ),
        );

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "ai.save_correction",
        entity: "ai_prompt_config",
        entityId: config.id,
        newValue: { original: input.original, correct: input.correct },
      });

      return { success: true, totalExamples: trimmed.length };
    }),

  /** Get packing list items for a container (paginated for virtual scroll) */
  getPackingListItems: wsReadPermissionProcedure("containers", "read")
    .input(
      z.object({
        containerId: z.string().uuid(),
        limit: z.number().int().min(1).max(500).default(100),
        offset: z.number().int().min(0).default(0),
      }),
    )
    .query(async ({ ctx, input }) => {
      const items = await ctx.db
        .select()
        .from(ContainerItem)
        .where(
          and(
            eq(ContainerItem.containerId, input.containerId),
            eq(ContainerItem.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(input.limit)
        .offset(input.offset);

      return items;
    }),

  /**
   * Hybrid / Semantic Search across Containers, Packing List Items, and Documents (F11.4).
   * Answers natural-language and keyword queries on container numbers, SKUs,
   * translated/original item names, categories, and shipping documents.
   */
  search: wsReadPermissionProcedure("containers", "read", {
    deferRlsTransaction: true,
  })
    .input(
      z.object({
        query: z.string().min(1).max(256),
        limit: z.number().int().min(1).max(50).default(20),
      }),
    )
    .query(async ({ ctx, input }) => {
      const wsId = ctx.workspace.workspaceId;
      const isMgmt =
        ctx.workspace.role === "owner" ||
        ctx.workspace.role === "admin" ||
        ctx.workspace.role === "supervisor";
      const cleanQ = input.query.trim();
      const tokens = cleanQ
        .toLowerCase()
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2);
      const searchTerms = tokens.length > 0 ? tokens : [cleanQ.toLowerCase()];
      const escapedPatterns = searchTerms.map(
        (term) => `%${term.replace(/[%_\\]/g, "\\$&")}%`,
      );

      const scoreText = (fields: (string | null | undefined)[]): number => {
        const haystack = fields
          .filter((f): f is string => Boolean(f))
          .join(" ")
          .toLowerCase();
        if (!haystack) return 0;
        let score = 0;
        if (haystack.includes(cleanQ.toLowerCase())) {
          score += 5;
        }
        for (const token of tokens) {
          if (haystack.includes(token)) score += 2;
        }
        return score;
      };

      const canTx =
        typeof (ctx.db as unknown as { transaction?: unknown }).transaction ===
        "function";

      const runRead = async <T>(
        fn: (tx: typeof ctx.db) => Promise<T>,
      ): Promise<T> => {
        if (canTx) {
          const { runInWorkspaceRlsReadonly } = await import("../trpc");
          return runInWorkspaceRlsReadonly(ctx.db, wsId, (tx) => fn(tx));
        }
        return fn(ctx.db);
      };

      const { matchedContainers, matchedItems, matchedDocuments } =
        await runRead(async (tx) => {
          const containers = await tx
            .select()
            .from(Container)
            .where(eq(Container.workspaceId, wsId))
            .orderBy(desc(Container.createdAt))
            .limit(200);

          const containerById = new Map(containers.map((c) => [c.id, c]));

          const scoredContainers = containers
            .map((c) => ({
              container: isMgmt ? c : { ...c, costFob: null },
              score: scoreText([c.containerNumber, c.notes, c.status]),
            }))
            .filter((entry) => entry.score > 0)
            .sort((a, b) => b.score - a.score);

          const directContainerIds = scoredContainers.map(
            (entry) => entry.container.id,
          );

          const itemClauses = escapedPatterns.map(
            (pat) => sql`(
              lower(COALESCE(${ContainerItem.originalName}, '')) LIKE ${pat}
              OR lower(COALESCE(${ContainerItem.translatedName}, '')) LIKE ${pat}
              OR lower(COALESCE(${ContainerItem.skuHint}, '')) LIKE ${pat}
              OR lower(COALESCE(${ContainerItem.categoryHint}, '')) LIKE ${pat}
              OR lower(COALESCE(${ContainerItem.notes}, '')) LIKE ${pat}
            )`,
          );
          if (directContainerIds.length > 0) {
            itemClauses.push(
              sql`${ContainerItem.containerId} IN (${sql.join(
                directContainerIds.map((id) => sql`${id}`),
                sql`, `,
              )})`,
            );
          }

          const items = await tx
            .select()
            .from(ContainerItem)
            .where(
              and(
                eq(ContainerItem.workspaceId, wsId),
                sql`(${sql.join(itemClauses, sql` OR `)})`,
              ),
            )
            .limit(300);

          const docClauses = escapedPatterns.map(
            (pat) => sql`(
              lower(COALESCE(${ContainerDocument.fileName}, '')) LIKE ${pat}
              OR lower(${ContainerDocument.documentType}) LIKE ${pat}
            )`,
          );
          if (directContainerIds.length > 0) {
            docClauses.push(
              sql`${ContainerDocument.containerId} IN (${sql.join(
                directContainerIds.map((id) => sql`${id}`),
                sql`, `,
              )})`,
            );
          }

          const documents = await tx
            .select()
            .from(ContainerDocument)
            .where(
              and(
                eq(ContainerDocument.workspaceId, wsId),
                sql`(${sql.join(docClauses, sql` OR `)})`,
              ),
            )
            .orderBy(desc(ContainerDocument.createdAt))
            .limit(200);

          return {
            matchedContainers: scoredContainers
              .slice(0, input.limit)
              .map((entry) => entry.container),
            matchedItems: items
              .map((item) => {
                const parent = containerById.get(item.containerId);
                return {
                  item: isMgmt ? item : { ...item, unitCost: null },
                  containerNumber: parent?.containerNumber ?? "—",
                  containerStatus: parent?.status ?? "created",
                  score: scoreText([
                    item.originalName,
                    item.translatedName,
                    item.skuHint,
                    item.categoryHint,
                    item.notes,
                    parent?.containerNumber,
                  ]),
                };
              })
              .filter((entry) => entry.score > 0)
              .sort((a, b) => b.score - a.score)
              .slice(0, input.limit),
            matchedDocuments: documents
              .map((doc) => {
                const parent = containerById.get(doc.containerId);
                return {
                  document: doc,
                  containerNumber: parent?.containerNumber ?? "—",
                  score: scoreText([
                    doc.documentType,
                    doc.fileName,
                    parent?.containerNumber,
                  ]),
                };
              })
              .filter((entry) => entry.score > 0)
              .sort((a, b) => b.score - a.score)
              .slice(0, input.limit),
          };
        });

      // SQL-First Short-Circuit: skip external embedding/RAG calls when literal SQL
      // already found exact container numbers, strong item matches, or >= 3 items (0 API calls).
      const topItemScore = matchedItems[0]?.score ?? 0;
      const hasSufficientSqlHits =
        matchedContainers.length > 0 ||
        matchedItems.length >= 3 ||
        topItemScore >= 5;

      let ragHits: {
        chunkId: string;
        documentId: string;
        title: string;
        documentNumber: string | null;
        snippet: string;
        similarity: number;
      }[] = [];
      if (cleanQ.length >= 3 && !hasSufficientSqlHits) {
        try {
          const { prepareSafeRagQueryEmbedding, searchRagChunks } =
            await import("../services/rag");
          const { queryEmbedding } = await prepareSafeRagQueryEmbedding(
            cleanQ,
            wsId,
          );
          const ragRes = await runRead((tx) =>
            searchRagChunks(
              {
                db: tx,
                workspace: {
                  workspaceId: wsId,
                  role: ctx.workspace.role,
                },
                user: { id: ctx.user.id },
              },
              {
                query: cleanQ,
                documentType: "packing_list",
                limit: 8,
                minScore: 0.25,
              },
              { precomputedEmbedding: queryEmbedding, rerank: true },
            ),
          );
          ragHits = ragRes.results.map((r) => ({
            chunkId: r.chunkId,
            documentId: r.documentId,
            title: r.title,
            documentNumber: r.documentNumber,
            snippet: r.content.replace(/\s+/g, " ").trim().slice(0, 180),
            similarity: r.similarity,
          }));
        } catch {
          // Graceful fallback to SQL hits
        }
      }

      const totalFobMatched = isMgmt
        ? matchedContainers.reduce((sum, c) => sum + Number(c.costFob ?? 0), 0)
        : 0;

      return {
        query: input.query,
        matchedContainers,
        matchedItems,
        matchedDocuments,
        ragHits,
        summary: {
          containersFound: matchedContainers.length,
          itemsFound: matchedItems.length,
          documentsFound: matchedDocuments.length + ragHits.length,
          totalFobUsd: isMgmt ? roundMoney2(totalFobMatched) : 0,
        },
      };
    }),
});
