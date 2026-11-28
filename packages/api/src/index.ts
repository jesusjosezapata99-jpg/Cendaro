// Re-export a ready-to-use caller factory bound to the appRouter
import { appRouter } from "./root";
import { createCallerFactory } from "./trpc";

export type { AppRouter } from "./root";
export { appRouter } from "./root";
export {
  createTRPCContext,
  createCallerFactory,
  HEAVY_STATEMENT_TIMEOUT_MS,
  INTERACTIVE_STATEMENT_TIMEOUT_MS,
  isValidUuid,
  mapClaimsToUser,
  runInWorkspaceRls,
  runInWorkspaceRlsReadonly,
} from "./trpc";
export type { AuthAssuranceLevel, AuthenticatedUser } from "./trpc";
export { MfaRequiredError } from "./trpc";
export {
  MFA_ENFORCED_ROLES,
  MFA_ENFORCEMENT_DATE,
  mfaComplianceFor,
} from "./services/mfa-enforcement";
export type { MfaCompliance } from "./services/mfa-enforcement";
export {
  buildAuditIntegrityMetadata,
  verifyAuditRecordIntegrity,
} from "./modules/audit";

// Exchange rates (internal plan F4.1): server-side
// upstream fetch for the public rate routes and the scheduled sync.
export { getUsdCnyRate, getVesRates } from "./services/exchange-rate-sources";
export type { UpstreamRate, VesRates } from "./services/exchange-rate-sources";
export { runScheduledRateSync } from "./modules/rate-sync";
export { checkSchemaVersion } from "./services/schema-version";
export type {
  HeldRate,
  RateSyncResult,
  ScheduledRateSyncSummary,
} from "./modules/rate-sync";
export type { SyncRatesResult } from "./modules/pricing";
export {
  getRateLimitStore,
  MemoryRateLimitStore,
  PostgresRateLimitStore,
  setRateLimitStore,
  withFallback,
} from "./services/rate-limit";
export type {
  RateLimitResult,
  RateLimitRule,
  RateLimitStore,
} from "./services/rate-limit";
export { logger } from "./logger";
export type { ILogger, LogContext } from "./logger";

// Dashboard overview (PLAN-2026-09-DESIGN-SYSTEM §T3.1)
export type { DashboardOverview, DashboardPeriod } from "./modules/dashboard";

// Inventory Import types (PRD §10, §23)
export type {
  ImportMode,
  ImportResult,
  InitializeCommitInput,
  InitializeResult,
  InitializeRow,
  InventoryImportCommit,
  InventoryImportRow,
  ValidatedRow,
} from "./modules/inventory-import";

export {
  buildSpotlightBoundaryInstruction,
  createSpotlightedDelimiter,
  evaluateInputGuardrails,
  RagGuardrailViolationError,
  sanitizeDocumentStructuralContent,
  scanOutputDLP,
  spotlightUntrustedContent,
} from "./services/rag/guardrails";
export type {
  GuardrailDecision,
  OutputDlpResult,
  SpotlightDelimiter,
} from "./services/rag/guardrails";
export {
  analyzeProductImagesWithGemini,
  compileTabularRowsDeterministically,
  convertImportAmountToUsd,
  extractItemsFromDocumentWithGemini,
  generateStructuredJson,
  inferTabularSchema,
  isGenerativeAiConfigured,
  lookupSavedTemplateProfile,
  resolveCurrencyConversionFactor,
  resolveWorkspaceImportRates,
  translateAndCategorizeImportItems,
} from "./services/ai";
export type {
  ExtractDocumentItemsParams,
  ExtractDocumentItemsResult,
  VisionImageAnalysisItem,
  WorkspaceImportExchangeRates,
} from "./services/ai";
export {
  createWorkspaceDocumentUploadUrl,
  downloadWorkspaceDocumentBuffer,
  enqueueDocumentIngestionJob,
  listWorkspaceIngestionJobs,
  processIngestionJobBatch,
  WORKSPACE_DOCUMENTS_BUCKET,
} from "./services/rag/storage-and-queue";
export {
  matchImportedItemsToCatalog,
  syncWorkspaceProductEmbeddings,
} from "./services/rag/product-matcher";
export type { MatchableImportCandidate } from "./services/rag/product-matcher";
export {
  buildLeadOwnerNotificationEmail,
  buildLeadProspectAckEmail,
  buildSupabaseAuthEmail,
  dispatchTransactionalEmail,
  escapeHtml,
  isTransactionalEmailConfigured,
} from "./services/email/mailer";
export type {
  DispatchEmailParams,
  DispatchEmailResult,
  EmailDeliveryMode,
  EmailProviderConfig,
  SupabaseEmailActionType,
} from "./services/email/mailer";
export {
  verifyStandardWebhookSignature,
  WEBHOOK_TOLERANCE_SECONDS,
} from "./services/email/standard-webhook";
export type {
  StandardWebhookHeaders,
  WebhookVerificationResult,
} from "./services/email/standard-webhook";
export {
  buildWorkspaceSlugBase,
  hashClientIpForLead,
  provisionInitialStarterWorkspace,
  recordCommercialLead,
  resolveOrProvisionCallbackWorkspace,
  savePendingOnboardingMetadata,
} from "./services/onboarding";
export type {
  ProvisionStarterWorkspaceParams,
  ProvisionStarterWorkspaceResult,
  RecordCommercialLeadParams,
  RecordCommercialLeadResult,
} from "./services/onboarding";
export {
  isFounderSuperAdmin,
  parseSuperAdminEmails,
} from "./modules/platform-admin";
export {
  acceptSignedWorkspaceInviteInDb,
  createSignedWorkspaceInviteToken,
  DEFAULT_INVITE_TTL_SECONDS,
  INVITE_ALLOWED_ROLES,
  verifySignedWorkspaceInviteToken,
} from "./services/invite-token";
export type {
  CreatedInviteToken,
  CreateInviteTokenInput,
  InviteAllowedRole,
  RedeemWorkspaceInviteParams,
  RedeemWorkspaceInviteResult,
  VerifyInviteTokenResult,
  WorkspaceInviteClaims,
} from "./services/invite-token";

export const createCaller = createCallerFactory(appRouter);
