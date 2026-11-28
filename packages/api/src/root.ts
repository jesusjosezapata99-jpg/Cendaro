import { aiImportRouter } from "./modules/ai-import";
import { approvalsRouter } from "./modules/approvals";
import { auditRouter } from "./modules/audit-router";
import { campaignsRouter } from "./modules/campaigns";
import { catalogRouter } from "./modules/catalog";
import { catalogImportRouter } from "./modules/catalog-import";
import { containerRouter } from "./modules/containers";
import { creditNotesRouter } from "./modules/credit-notes";
import { dashboardRouter } from "./modules/dashboard";
import { fiscalRouter } from "./modules/fiscal";
import { healthRouter } from "./modules/health/router";
import { integrationsRouter } from "./modules/integrations";
import { inventoryRouter } from "./modules/inventory";
import { inventoryImportRouter } from "./modules/inventory-import";
import { paymentsRouter } from "./modules/payments";
import { platformAdminRouter } from "./modules/platform-admin";
import { pricingRouter } from "./modules/pricing";
import { quotesRouter } from "./modules/quotes";
import { receivablesRouter } from "./modules/receivables";
import { reportingRouter } from "./modules/reporting";
import { salesRouter } from "./modules/sales";
import { searchRouter } from "./modules/search";
import { usersRouter } from "./modules/users";
import { vendorRouter } from "./modules/vendors";
import { workspaceRouter } from "./modules/workspace";
import { ragRouter } from "./routers/rag";
import { createTRPCRouter } from "./trpc";

export const appRouter = createTRPCRouter({
  users: usersRouter,
  audit: auditRouter,
  approvals: approvalsRouter,
  campaigns: campaignsRouter,
  catalog: catalogRouter,
  catalogImport: catalogImportRouter,
  aiImport: aiImportRouter,
  inventory: inventoryRouter,
  inventoryImport: inventoryImportRouter,
  container: containerRouter,
  creditNotes: creditNotesRouter,
  fiscal: fiscalRouter,
  pricing: pricingRouter,
  quotes: quotesRouter,
  sales: salesRouter,
  payments: paymentsRouter,
  receivables: receivablesRouter,
  reporting: reportingRouter,
  vendor: vendorRouter,
  integrations: integrationsRouter,
  dashboard: dashboardRouter,
  search: searchRouter,
  rag: ragRouter,
  health: healthRouter,
  platformAdmin: platformAdminRouter,
  workspace: workspaceRouter,
});

export type AppRouter = typeof appRouter;
