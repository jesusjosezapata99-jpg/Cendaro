/**
 * Cendaro — API Unit Tests: Router Structure
 *
 * Validates that all routers are properly structured and exported.
 */
import { describe, expect, it } from "vitest";

import { appRouter } from "../root";

describe("appRouter", () => {
  it("is defined and has the correct shape", () => {
    expect(appRouter).toBeDefined();
    expect(appRouter._def).toBeDefined();
    expect(appRouter._def.procedures).toBeDefined();
  });

  it("contains all expected sub-routers", () => {
    const procedures = appRouter._def.procedures;

    // Phase 1
    expect(procedures).toHaveProperty("users.me");
    expect(procedures).toHaveProperty("users.mfaStatus");
    expect(procedures).toHaveProperty("users.exportMyData");
    expect(procedures).toHaveProperty("users.anonymizeMyData");
    expect(procedures).toHaveProperty("audit.list");

    // Phase 2
    expect(procedures).toHaveProperty("catalog.listProducts");
    expect(procedures).toHaveProperty("catalog.createProduct");

    // Catalog Import
    expect(procedures).toHaveProperty("catalogImport.create");
    expect(procedures).toHaveProperty("catalogImport.validate");
    expect(procedures).toHaveProperty("catalogImport.resolveCategories");
    expect(procedures).toHaveProperty("catalogImport.dryRun");
    expect(procedures).toHaveProperty("catalogImport.commit");
    expect(procedures).toHaveProperty("catalogImport.getSession");

    // Phase 3
    expect(procedures).toHaveProperty("inventory.stockByProduct");
    expect(procedures).toHaveProperty("inventory.getWarehouseDetail");
    expect(procedures).toHaveProperty("inventory.warehouseStock");
    expect(procedures).toHaveProperty("inventory.updateStockQuantity");
    expect(procedures).toHaveProperty("inventory.listCountItems");
    expect(procedures).toHaveProperty("inventory.addCountItems");
    expect(procedures).toHaveProperty("inventory.submitCountItem");
    expect(procedures).toHaveProperty("inventory.finalizeCount");
    expect(procedures).toHaveProperty("container.list");

    // Inventory Import
    expect(procedures).toHaveProperty("inventoryImport.getWarehouseProducts");
    expect(procedures).toHaveProperty("inventoryImport.commit");

    // Phase 4
    expect(procedures).toHaveProperty("pricing.latestRates");

    // Phase 5
    expect(procedures).toHaveProperty("sales.listOrders");
    expect(procedures).toHaveProperty("sales.createOrder");
    expect(procedures).toHaveProperty("sales.createClosure");

    // Phase 6
    expect(procedures).toHaveProperty("vendor.myCommissions");
    expect(procedures).toHaveProperty("vendor.listAR");

    // Phase 7
    expect(procedures).toHaveProperty("integrations.listMlListings");
    expect(procedures).toHaveProperty("integrations.syncMlListing");

    // Phase 8
    expect(procedures).toHaveProperty("dashboard.salesSummary");
    expect(procedures).toHaveProperty("dashboard.listAlerts");
    expect(procedures).toHaveProperty("dashboard.dismissAlert");

    // Phase 9 — Approvals
    expect(procedures).toHaveProperty("approvals.list");

    // Sprint 2 — Quotes
    expect(procedures).toHaveProperty("quotes.list");

    // Payments
    expect(procedures).toHaveProperty("payments.list");

    // Receivables
    expect(procedures).toHaveProperty("receivables.list");

    // Reporting
    expect(procedures).toHaveProperty("reporting.salesSummary");
    expect(procedures).toHaveProperty("reporting.reconcileFinancialLedger");

    // Health
    expect(procedures).toHaveProperty("health.ping");

    // Workspace
    expect(procedures).toHaveProperty("workspace.list");

    // Search (T2.11 + Hybrid AI)
    expect(procedures).toHaveProperty("search.global");
    expect(procedures).toHaveProperty("search.semantic");
    expect(procedures).toHaveProperty("search.askAi");
    expect(procedures).toHaveProperty("search.copilotChat");

    // Credit Notes & Audit Chain (F10)
    expect(procedures).toHaveProperty("creditNotes.list");
    expect(procedures).toHaveProperty("creditNotes.create");
    expect(procedures).toHaveProperty("creditNotes.approve");
    expect(procedures).toHaveProperty("audit.verifyChainIntegrity");

    // SENIAT Fiscal, Multi-Branch, ML Vault & Container Search (F11)
    expect(procedures).toHaveProperty("fiscal.listDocuments");
    expect(procedures).toHaveProperty("fiscal.emitDocument");
    expect(procedures).toHaveProperty("fiscal.recordRetention");
    expect(procedures).toHaveProperty("fiscal.salesBookReport");
    expect(procedures).toHaveProperty("fiscal.listLegalEntities");
    expect(procedures).toHaveProperty("fiscal.listBranches");
    expect(procedures).toHaveProperty("integrations.listMlAccounts");
    expect(procedures).toHaveProperty("integrations.listIntegrationFailures");
    expect(procedures).toHaveProperty("container.search");

    // Zero-Template AI Import & Semantic RAG Matching
    expect(procedures).toHaveProperty("aiImport.listTemplateProfiles");
    expect(procedures).toHaveProperty("aiImport.inferTabularSchema");
    expect(procedures).toHaveProperty("aiImport.extractDocumentItems");
    expect(procedures).toHaveProperty("aiImport.matchCatalogItems");
    expect(procedures).toHaveProperty("aiImport.saveTemplateProfile");

    // Founder Platform Admin, Full Portability Export & Onboarding Progress
    expect(procedures).toHaveProperty("platformAdmin.accessStatus");
    expect(procedures).toHaveProperty("platformAdmin.overview");
    expect(procedures).toHaveProperty("platformAdmin.updateLead");
    expect(procedures).toHaveProperty("platformAdmin.activateWorkspacePlan");
    expect(procedures).toHaveProperty("workspace.exportFullCompanyData");
    expect(procedures).toHaveProperty("dashboard.onboardingProgress");

    // Universal IDP & Enterprise SOTA RAG + Customer 360 & Marketing Intelligence
    expect(procedures).toHaveProperty("rag.createUploadUrl");
    expect(procedures).toHaveProperty("rag.enqueueIngestionJob");
    expect(procedures).toHaveProperty("rag.listIngestionJobs");
    expect(procedures).toHaveProperty("rag.processQueuedJobs");
    expect(procedures).toHaveProperty("rag.getDocumentItems");
    expect(procedures).toHaveProperty("rag.askDocuments");
    expect(procedures).toHaveProperty("sales.customer360ById");
    expect(procedures).toHaveProperty("campaigns.overviewKpis");
    expect(procedures).toHaveProperty("campaigns.listReplenishmentRadar");
    expect(procedures).toHaveProperty("campaigns.matchBuyersForContainer");
    expect(procedures).toHaveProperty("campaigns.createCampaign");
    expect(procedures).toHaveProperty("campaigns.exportAudience");
  });

  it("has the correct number of top-level routers", () => {
    // 26 routers: users, audit, approvals, catalog, catalogImport, inventory, inventoryImport, container, aiImport, pricing, quotes, sales, creditNotes, fiscal, payments, receivables, reporting, vendor, integrations, dashboard, search, health, platformAdmin, workspace, rag, campaigns
    const topLevel = new Set<string>();
    for (const key of Object.keys(appRouter._def.procedures)) {
      const router = key.split(".")[0];
      if (router) topLevel.add(router);
    }
    expect(topLevel.size).toBe(26);
  });
});
