/**
 * Cendaro — In-ERP Marketing Intelligence, Dual-RFM, Replenishment & Campaigns Router
 *
 * Strictly native ERP workflows (zero external Email / WhatsApp API dispatch):
 *   • Dual-Distribution RFM (`b2b_wholesale` vs `b2c_retail`) & exact Net LTV
 *   • Stock-Aware Unit-Weighted Replenishment Radar + 1-click Quote generation
 *   • Container-Arrival Buyer Matching (0% FOB / cost exposure)
 *   • Auditable Consent Ledger (`customer_marketing_profile` + WORM `customer_consent_event`)
 *   • Internal Sales Campaigns with closed-loop `SalesOrder.campaignId` USD ROI attribution
 *   • Clean `.xlsx`/`.csv` Sales Call Sheets & Google/Meta SHA-256 Hashed Audience export
 */

import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod/v4";

import {
  Container,
  Customer,
  CustomerTag,
  CustomerTagAssignment,
  MarketingCampaign,
  MarketingCampaignMember,
  MarketingSegment,
  Product,
  Quote,
  QuoteItem,
} from "@cendaro/db/schema";
import {
  addMoney,
  campaignMemberActionStatusSchema,
  createMarketingCampaignInputSchema,
  exportAudienceInputSchema,
  lineTotal,
  marketingSegmentFilterSchema,
  orderTotals,
  recordCustomerConsentInputSchema,
  roundMoney2,
  saveMarketingSegmentInputSchema,
} from "@cendaro/validators";

import {
  applyCustomerMarketingConsent,
  applySegmentFilterToProfiles,
  buildExportAudienceRows,
  computeWorkspaceReplenishmentRadar,
  evaluateWorkspaceCustomerProfiles,
  matchBuyersForContainerArrival,
  refreshWorkspaceCustomerSnapshots,
} from "../services/crm/customer-intelligence";
import {
  createTRPCRouter,
  wsPermissionProcedure,
  wsReadPermissionProcedure,
} from "../trpc";
import { logAudit } from "./audit";
import { vendorScopeId } from "./vendor-scope";

function slugifyTag(raw: string): string {
  const normalized = raw
    .slice(0, 256)
    .normalize("NFKC")
    .normalize("NFD")
    .toLowerCase();
  let out = "";
  let pendingHyphen = false;

  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    if (code >= 0x0300 && code <= 0x036f) {
      continue;
    }
    const isAlphaNum =
      (code >= 0x30 && code <= 0x39) || (code >= 0x61 && code <= 0x7a);
    if (isAlphaNum) {
      if (pendingHyphen && out.length > 0) {
        if (out.length + 1 >= 64) break;
        out += "-";
      }
      pendingHyphen = false;
      out += String.fromCharCode(code);
      if (out.length >= 64) break;
    } else if (out.length > 0) {
      pendingHyphen = true;
    }
  }

  return out;
}

export const campaignsRouter = createTRPCRouter({
  overviewKpis: wsReadPermissionProcedure("campaigns", "read").query(
    async ({ ctx }) => {
      const wsId = ctx.workspace.workspaceId;
      const vendorId = vendorScopeId(ctx);
      const profiles = await evaluateWorkspaceCustomerProfiles(ctx.db, {
        workspaceId: wsId,
        vendorId,
      });

      const activeBuyers = profiles.filter((p) => p.completedOrdersCount > 0);
      const totalNetLtvUsd = addMoney(...activeBuyers.map((p) => p.netLtvUsd));
      const championsCount = profiles.filter(
        (p) => p.rfmTier === "champions",
      ).length;
      const atRiskCount = profiles.filter(
        (p) => p.rfmTier === "at_risk" || p.rfmTier === "cant_lose",
      ).length;
      const optedInCount = profiles.filter(
        (p) =>
          !p.isSuppressed &&
          (p.emailConsent === "opted_in" ||
            p.whatsappConsent === "opted_in" ||
            p.adsMatchConsent === "opted_in"),
      ).length;

      const campaigns = await ctx.db
        .select({
          status: MarketingCampaign.status,
          attributedOrdersCount: MarketingCampaign.attributedOrdersCount,
          attributedRevenueUsd: MarketingCampaign.attributedRevenueUsd,
        })
        .from(MarketingCampaign)
        .where(eq(MarketingCampaign.workspaceId, wsId));

      const attributedRevenueUsd = addMoney(
        ...campaigns.map((c) => Number(c.attributedRevenueUsd)),
      );
      const attributedOrdersCount = campaigns.reduce(
        (sum, c) => sum + Number(c.attributedOrdersCount),
        0,
      );

      return {
        totalCustomers: profiles.length,
        activeBuyersCount: activeBuyers.length,
        totalNetLtvUsd,
        championsCount,
        atRiskCount,
        optedInCount,
        activeCampaignsCount: campaigns.filter((c) => c.status === "active")
          .length,
        attributedOrdersCount,
        attributedRevenueUsd: roundMoney2(attributedRevenueUsd),
      };
    },
  ),

  refreshIntelligenceSnapshot: wsPermissionProcedure(
    "campaigns",
    "update",
  ).mutation(async ({ ctx }) => {
    const res = await refreshWorkspaceCustomerSnapshots(
      ctx.db,
      ctx.workspace.workspaceId,
    );
    await logAudit(ctx.db, ctx.user, {
      workspaceId: ctx.workspace.workspaceId,
      action: "campaigns.refresh_snapshot",
      entity: "customer_intelligence_snapshot",
      newValue: { updated: res.updated },
    });
    return res;
  }),

  listCustomerProfiles: wsReadPermissionProcedure("campaigns", "read")
    .input(
      z
        .object({
          filter: marketingSegmentFilterSchema.optional(),
          limit: z.number().int().min(1).max(250).default(100),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const profiles = await evaluateWorkspaceCustomerProfiles(ctx.db, {
        workspaceId: ctx.workspace.workspaceId,
        vendorId: vendorScopeId(ctx),
      });
      const filtered = applySegmentFilterToProfiles(profiles, input?.filter);
      return filtered
        .sort((a, b) => b.netLtvUsd - a.netLtvUsd)
        .slice(0, input?.limit ?? 100);
    }),

  listReplenishmentRadar: wsReadPermissionProcedure("campaigns", "read")
    .input(
      z
        .object({
          limit: z.number().int().min(1).max(150).default(60),
          includeOutOfStock: z.boolean().default(false),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return computeWorkspaceReplenishmentRadar(ctx.db, {
        workspaceId: ctx.workspace.workspaceId,
        vendorId: vendorScopeId(ctx),
        limit: input?.limit ?? 60,
        includeOutOfStock: input?.includeOutOfStock ?? false,
      });
    }),

  listActiveContainers: wsReadPermissionProcedure("campaigns", "read").query(
    async ({ ctx }) => {
      // Strictly omits `costFob` so `marketing` role sees zero confidential purchase costs
      return ctx.db
        .select({
          id: Container.id,
          containerNumber: Container.containerNumber,
          status: Container.status,
          arrivalDate: Container.arrivalDate,
          packingListItemCount: Container.packingListItemCount,
        })
        .from(Container)
        .where(
          and(
            eq(Container.workspaceId, ctx.workspace.workspaceId),
            inArray(Container.status, ["in_transit", "received", "created"]),
          ),
        )
        .orderBy(desc(Container.createdAt))
        .limit(30);
    },
  ),

  matchBuyersForContainer: wsReadPermissionProcedure("campaigns", "read")
    .input(
      z.object({
        containerId: z.string().uuid(),
        limit: z.number().int().min(1).max(150).default(50),
      }),
    )
    .query(async ({ ctx, input }) => {
      const res = await matchBuyersForContainerArrival(ctx.db, {
        workspaceId: ctx.workspace.workspaceId,
        containerId: input.containerId,
        vendorId: vendorScopeId(ctx),
        limit: input.limit,
      });
      if (!res) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Contenedor no encontrado",
        });
      }
      return res;
    }),

  listSegments: wsReadPermissionProcedure("campaigns", "read").query(
    async ({ ctx }) => {
      return ctx.db
        .select()
        .from(MarketingSegment)
        .where(eq(MarketingSegment.workspaceId, ctx.workspace.workspaceId))
        .orderBy(desc(MarketingSegment.updatedAt));
    },
  ),

  saveSegment: wsPermissionProcedure("campaigns", "create")
    .input(saveMarketingSegmentInputSchema)
    .mutation(async ({ ctx, input }) => {
      const wsId = ctx.workspace.workspaceId;
      const profiles = await evaluateWorkspaceCustomerProfiles(ctx.db, {
        workspaceId: wsId,
      });
      const matching = applySegmentFilterToProfiles(
        profiles,
        input.filterDefinition,
      );

      if (input.id) {
        const [updated] = await ctx.db
          .update(MarketingSegment)
          .set({
            name: input.name,
            description: input.description ?? null,
            filterDefinition: input.filterDefinition,
            cachedMemberCount: matching.length,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(MarketingSegment.id, input.id),
              eq(MarketingSegment.workspaceId, wsId),
            ),
          )
          .returning();
        return updated;
      }

      const [created] = await ctx.db
        .insert(MarketingSegment)
        .values({
          workspaceId: wsId,
          name: input.name,
          description: input.description ?? null,
          filterDefinition: input.filterDefinition,
          cachedMemberCount: matching.length,
          createdBy: ctx.user.id,
        })
        .returning();

      await logAudit(ctx.db, ctx.user, {
        workspaceId: wsId,
        action: "marketing_segment.create",
        entity: "marketing_segment",
        entityId: created?.id,
        newValue: { name: input.name, cachedMemberCount: matching.length },
      });

      return created;
    }),

  deleteSegment: wsPermissionProcedure("campaigns", "delete")
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .delete(MarketingSegment)
        .where(
          and(
            eq(MarketingSegment.id, input.id),
            eq(MarketingSegment.workspaceId, ctx.workspace.workspaceId),
          ),
        );
      return { deletedId: input.id };
    }),

  listTags: wsReadPermissionProcedure("campaigns", "read").query(
    async ({ ctx }) => {
      return ctx.db
        .select()
        .from(CustomerTag)
        .where(eq(CustomerTag.workspaceId, ctx.workspace.workspaceId))
        .orderBy(asc(CustomerTag.name));
    },
  ),

  createTag: wsPermissionProcedure("campaigns", "create")
    .input(
      z.object({
        name: z.string().trim().min(2).max(64),
        tone: z
          .enum(["neutral", "info", "success", "warning", "destructive"])
          .default("info"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const slug = slugifyTag(input.name);
      if (!slug) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Nombre de etiqueta inválido",
        });
      }
      const [tag] = await ctx.db
        .insert(CustomerTag)
        .values({
          workspaceId: ctx.workspace.workspaceId,
          name: input.name,
          slug,
          tone: input.tone,
          createdBy: ctx.user.id,
        })
        .onConflictDoUpdate({
          target: [CustomerTag.workspaceId, CustomerTag.slug],
          set: { name: input.name, tone: input.tone },
        })
        .returning();
      return tag;
    }),

  toggleCustomerTag: wsPermissionProcedure("campaigns", "update")
    .input(
      z.object({
        customerId: z.string().uuid(),
        tagId: z.string().uuid(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const wsId = ctx.workspace.workspaceId;
      const [existing] = await ctx.db
        .select({ id: CustomerTagAssignment.id })
        .from(CustomerTagAssignment)
        .where(
          and(
            eq(CustomerTagAssignment.workspaceId, wsId),
            eq(CustomerTagAssignment.customerId, input.customerId),
            eq(CustomerTagAssignment.tagId, input.tagId),
          ),
        )
        .limit(1);

      if (existing) {
        await ctx.db
          .delete(CustomerTagAssignment)
          .where(
            and(
              eq(CustomerTagAssignment.id, existing.id),
              eq(CustomerTagAssignment.workspaceId, wsId),
            ),
          );
        return { assigned: false };
      }

      await ctx.db.insert(CustomerTagAssignment).values({
        workspaceId: wsId,
        customerId: input.customerId,
        tagId: input.tagId,
        assignedBy: ctx.user.id,
      });
      return { assigned: true };
    }),

  recordCustomerConsent: wsPermissionProcedure("campaigns", "update")
    .input(recordCustomerConsentInputSchema)
    .mutation(async ({ ctx, input }) => {
      const wsId = ctx.workspace.workspaceId;
      const [cust] = await ctx.db
        .select({ id: Customer.id })
        .from(Customer)
        .where(
          and(
            eq(Customer.id, input.customerId),
            eq(Customer.workspaceId, wsId),
          ),
        )
        .limit(1);
      if (!cust) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Cliente no encontrado",
        });
      }

      const optedIn = input.status === "opted_in";
      await applyCustomerMarketingConsent(ctx.db, {
        workspaceId: wsId,
        customerId: input.customerId,
        actorId: ctx.user.id,
        consent: {
          ...(input.channel === "email" ? { emailConsent: optedIn } : {}),
          ...(input.channel === "whatsapp" ? { whatsappConsent: optedIn } : {}),
          ...(input.channel === "ads_match"
            ? { adsMatchConsent: optedIn }
            : {}),
          consentSource: input.source,
        },
      });
      return { ok: true };
    }),

  listCampaigns: wsReadPermissionProcedure("campaigns", "read").query(
    async ({ ctx }) => {
      return ctx.db
        .select()
        .from(MarketingCampaign)
        .where(eq(MarketingCampaign.workspaceId, ctx.workspace.workspaceId))
        .orderBy(desc(MarketingCampaign.createdAt))
        .limit(60);
    },
  ),

  campaignById: wsReadPermissionProcedure("campaigns", "read")
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const wsId = ctx.workspace.workspaceId;
      const [campaign] = await ctx.db
        .select()
        .from(MarketingCampaign)
        .where(
          and(
            eq(MarketingCampaign.id, input.id),
            eq(MarketingCampaign.workspaceId, wsId),
          ),
        )
        .limit(1);
      if (!campaign) return null;

      const members = await ctx.db
        .select({
          id: MarketingCampaignMember.id,
          customerId: MarketingCampaignMember.customerId,
          customerName: Customer.name,
          customerPhone: Customer.phone,
          customerEmail: Customer.email,
          customerType: Customer.customerType,
          actionStatus: MarketingCampaignMember.actionStatus,
          assignedVendorId: MarketingCampaignMember.assignedVendorId,
          recommendedProductIds: MarketingCampaignMember.recommendedProductIds,
          convertedQuoteId: MarketingCampaignMember.convertedQuoteId,
          convertedOrderId: MarketingCampaignMember.convertedOrderId,
          notes: MarketingCampaignMember.notes,
          updatedAt: MarketingCampaignMember.updatedAt,
        })
        .from(MarketingCampaignMember)
        .innerJoin(
          Customer,
          and(
            eq(MarketingCampaignMember.customerId, Customer.id),
            eq(Customer.workspaceId, wsId),
          ),
        )
        .where(
          and(
            eq(MarketingCampaignMember.campaignId, campaign.id),
            eq(MarketingCampaignMember.workspaceId, wsId),
          ),
        )
        .orderBy(asc(Customer.name));

      return { campaign, members };
    }),

  createCampaign: wsPermissionProcedure("campaigns", "create")
    .input(createMarketingCampaignInputSchema)
    .mutation(async ({ ctx, input }) => {
      const wsId = ctx.workspace.workspaceId;
      let resolvedFilter: z.infer<typeof marketingSegmentFilterSchema> =
        input.adHocFilter ?? { excludeBlockedOverdue: true };

      if (input.segmentId) {
        const [seg] = await ctx.db
          .select()
          .from(MarketingSegment)
          .where(
            and(
              eq(MarketingSegment.id, input.segmentId),
              eq(MarketingSegment.workspaceId, wsId),
            ),
          )
          .limit(1);
        if (seg?.filterDefinition) {
          const parsed = marketingSegmentFilterSchema.safeParse(
            seg.filterDefinition,
          );
          if (parsed.success) resolvedFilter = parsed.data;
        }
      }

      const profiles = await evaluateWorkspaceCustomerProfiles(ctx.db, {
        workspaceId: wsId,
      });

      let targetMembers: {
        customerId: string;
        assignedVendorId: string | null;
        recommendedProductIds: string[];
      }[];

      if (input.explicitCustomerIds && input.explicitCustomerIds.length > 0) {
        const set = new Set(input.explicitCustomerIds);
        targetMembers = profiles
          .filter(
            (p) => set.has(p.customerId) && p.creditGate !== "blocked_overdue",
          )
          .map((p) => ({
            customerId: p.customerId,
            assignedVendorId: p.assignedVendorId,
            recommendedProductIds: p.topProductIds.slice(0, 5),
          }));
      } else if (input.targetContainerId) {
        const containerMatches = await matchBuyersForContainerArrival(ctx.db, {
          workspaceId: wsId,
          containerId: input.targetContainerId,
          limit: 500,
        });
        const profMap = new Map(profiles.map((p) => [p.customerId, p]));
        targetMembers = (containerMatches?.buyers ?? []).map((b) => ({
          customerId: b.customerId,
          assignedVendorId: profMap.get(b.customerId)?.assignedVendorId ?? null,
          recommendedProductIds: b.recommendedProductIds,
        }));
      } else {
        targetMembers = applySegmentFilterToProfiles(
          profiles,
          resolvedFilter,
        ).map((p) => ({
          customerId: p.customerId,
          assignedVendorId: p.assignedVendorId,
          recommendedProductIds: p.topProductIds.slice(0, 5),
        }));
      }

      const trimmedCode = input.code?.trim();
      const code = (
        trimmedCode && trimmedCode.length > 0
          ? trimmedCode
          : `CMP-${Date.now().toString(36).toUpperCase().slice(-6)}`
      ).toUpperCase();

      const [campaign] = await ctx.db
        .insert(MarketingCampaign)
        .values({
          workspaceId: wsId,
          code,
          name: input.name,
          objective: input.objective,
          segmentId: input.segmentId ?? null,
          targetContainerId: input.targetContainerId ?? null,
          filterSnapshot: resolvedFilter,
          status: "active",
          memberCount: targetMembers.length,
          notes: input.notes ?? null,
          createdBy: ctx.user.id,
        })
        .returning();

      if (!campaign) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "No se pudo crear la campaña comercial",
        });
      }

      if (targetMembers.length > 0) {
        const BATCH = 400;
        for (let i = 0; i < targetMembers.length; i += BATCH) {
          const slice = targetMembers.slice(i, i + BATCH);
          await ctx.db.insert(MarketingCampaignMember).values(
            slice.map((m) => ({
              workspaceId: wsId,
              campaignId: campaign.id,
              customerId: m.customerId,
              assignedVendorId: m.assignedVendorId,
              recommendedProductIds: m.recommendedProductIds,
              actionStatus: "pending",
            })),
          );
        }
      }

      await logAudit(ctx.db, ctx.user, {
        workspaceId: wsId,
        action: "marketing_campaign.create",
        entity: "marketing_campaign",
        entityId: campaign.id,
        newValue: {
          code,
          name: input.name,
          objective: input.objective,
          memberCount: targetMembers.length,
        },
      });

      return campaign;
    }),

  updateMemberStatus: wsPermissionProcedure("campaigns", "update")
    .input(
      z.object({
        memberId: z.string().uuid(),
        actionStatus: campaignMemberActionStatusSchema,
        notes: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [updated] = await ctx.db
        .update(MarketingCampaignMember)
        .set({
          actionStatus: input.actionStatus,
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(MarketingCampaignMember.id, input.memberId),
            eq(MarketingCampaignMember.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .returning();
      return updated;
    }),

  createReplenishmentQuote: wsPermissionProcedure("orders", "create")
    .input(
      z.object({
        customerId: z.string().uuid(),
        campaignId: z.string().uuid().optional(),
        items: z
          .array(
            z.object({
              productId: z.string().uuid(),
              quantity: z.number().int().positive(),
              unitPrice: z.number().positive(),
            }),
          )
          .min(1)
          .max(50),
        notes: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const wsId = ctx.workspace.workspaceId;
      const productIds = input.items.map((i) => i.productId);
      const validProducts = await ctx.db
        .select({ id: Product.id })
        .from(Product)
        .where(
          and(eq(Product.workspaceId, wsId), inArray(Product.id, productIds)),
        );
      if (validProducts.length !== productIds.length) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Uno o más productos no pertenecen al espacio de trabajo",
        });
      }

      const normalizedItems = input.items.map((i) => ({
        ...i,
        discount: 0,
      }));
      const { subtotal, discount, total } = orderTotals(normalizedItems);

      const [quote] = await ctx.db
        .insert(Quote)
        .values({
          workspaceId: wsId,
          quoteNumber: "",
          customerId: input.customerId,
          channel: "store",
          subtotal,
          discount,
          total,
          campaignId: input.campaignId ?? null,
          notes: input.notes ?? "Cotización de reposición inteligente",
          createdBy: ctx.user.id,
        })
        .returning();

      if (quote) {
        await ctx.db.insert(QuoteItem).values(
          normalizedItems.map((item) => ({
            workspaceId: wsId,
            quoteId: quote.id,
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            discount: 0,
            lineTotal: lineTotal(item),
          })),
        );

        if (input.campaignId) {
          await ctx.db
            .update(MarketingCampaignMember)
            .set({
              actionStatus: "quoted",
              convertedQuoteId: quote.id,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(MarketingCampaignMember.workspaceId, wsId),
                eq(MarketingCampaignMember.campaignId, input.campaignId),
                eq(MarketingCampaignMember.customerId, input.customerId),
              ),
            );
        }
      }

      await logAudit(ctx.db, ctx.user, {
        workspaceId: wsId,
        action: "quote.create_replenishment",
        entity: "quote",
        entityId: quote?.id,
        newValue: {
          customerId: input.customerId,
          campaignId: input.campaignId ?? null,
          total,
        },
      });

      return quote;
    }),

  exportAudience: wsPermissionProcedure("campaigns", "export")
    .input(exportAudienceInputSchema)
    .mutation(async ({ ctx, input }) => {
      const wsId = ctx.workspace.workspaceId;
      const result = await buildExportAudienceRows(ctx.db, {
        workspaceId: wsId,
        input,
        vendorId: vendorScopeId(ctx),
      });

      await logAudit(ctx.db, ctx.user, {
        workspaceId: wsId,
        action: "campaigns.export_audience",
        entity: "marketing_campaign",
        entityId: input.campaignId ?? undefined,
        newValue: {
          mode: input.mode,
          exportedCount: result.count,
        },
      });

      return result;
    }),
});
