import type { StatusTone } from "@cendaro/ui/status-pill";

export type { StatusTone };

/**
 * Single source of truth for status → {label, tone} across the ERP
 * (PLAN-2026-09-DESIGN-SYSTEM §5.3, T1.9). Replaces the ~12 duplicated
 * status configuration maps that used to live inline in each page — labels are
 * preserved verbatim from those maps, only the tone assignment changed to
 * match Cendaro's 7-tone status vocabulary.
 */

interface StatusEntry {
  label: string;
  tone: StatusTone;
}

const ORDER_STATUS: Record<string, StatusEntry> = {
  draft: { label: "Borrador", tone: "neutral" },
  pending: { label: "Pendiente", tone: "warning" },
  pending_confirmation: { label: "Por Confirmar", tone: "warning" },
  confirmed: { label: "Confirmado", tone: "default" },
  prepared: { label: "Preparado", tone: "default" },
  dispatched: { label: "Despachado", tone: "info" },
  delivered: { label: "Entregado", tone: "success" },
  invoiced: { label: "Facturado", tone: "success" },
  cancelled: { label: "Anulado", tone: "destructive" },
  returned: { label: "Devuelto", tone: "orange" },
};

/** Delivery notes reuse the order enum's tones (§5.3: "mismo tono que
 * pedido") with their own labels (delivery-notes/client.tsx). */
const DELIVERY_NOTE_STATUS: Record<string, StatusEntry> = {
  draft: { label: "Borrador", tone: "neutral" },
  pending: { label: "Pendiente", tone: "warning" },
  pending_confirmation: { label: "Por Confirmar", tone: "warning" },
  confirmed: { label: "Por Preparar", tone: "default" },
  prepared: { label: "Listo p/ Despacho", tone: "default" },
  dispatched: { label: "En Tránsito", tone: "info" },
  delivered: { label: "Entregado", tone: "success" },
  invoiced: { label: "Completado", tone: "success" },
  cancelled: { label: "Anulado", tone: "destructive" },
  returned: { label: "Devuelto", tone: "orange" },
};

const QUOTE_STATUS: Record<string, StatusEntry> = {
  draft: { label: "Borrador", tone: "neutral" },
  sent: { label: "Enviada", tone: "info" },
  accepted: { label: "Aceptada", tone: "success" },
  rejected: { label: "Rechazada", tone: "destructive" },
  expired: { label: "Expirada", tone: "warning" },
  converted: { label: "Convertida", tone: "default" },
};

const AR_STATUS: Record<string, StatusEntry> = {
  pending: { label: "Pendiente", tone: "default" },
  partial: { label: "Abono Parcial", tone: "info" },
  paid: { label: "Pagada", tone: "success" },
  overdue: { label: "Vencida", tone: "warning" },
  written_off: { label: "Castigada", tone: "neutral" },
};

const PRODUCT_STATUS: Record<string, StatusEntry> = {
  active: { label: "Activo", tone: "success" },
  draft: { label: "Borrador", tone: "neutral" },
  discontinued: { label: "Descontinuado", tone: "neutral" },
  inactive: { label: "Inactivo", tone: "neutral" },
  inventory_locked: { label: "Inventario Bloqueado", tone: "warning" },
};

const STOCK_STATUS: Record<string, StatusEntry> = {
  in_stock: { label: "En Stock", tone: "success" },
  low_stock: { label: "Stock Bajo", tone: "warning" },
  out_of_stock: { label: "Sin Stock", tone: "destructive" },
};

const USER_STATUS: Record<string, StatusEntry> = {
  active: { label: "Activo", tone: "success" },
  inactive: { label: "Inactivo", tone: "neutral" },
  // users.list reports access to the current workspace (workspace_member):
  // only active and suspended members are listed.
  suspended: { label: "Suspendido", tone: "destructive" },
};

const CONTAINER_STATUS: Record<string, StatusEntry> = {
  created: { label: "Creado", tone: "neutral" },
  in_transit: { label: "En Tránsito", tone: "info" },
  received: { label: "Recibido", tone: "success" },
  closed: { label: "Cerrado", tone: "default" },
};

const CASH_CLOSURE_STATUS: Record<string, StatusEntry> = {
  open: { label: "Abierta", tone: "warning" },
  closed: { label: "Cerrada", tone: "default" },
  reviewed: { label: "Revisada", tone: "success" },
  discrepancy: { label: "Con Discrepancia", tone: "destructive" },
};

const INVENTORY_COUNT_STATUS: Record<string, StatusEntry> = {
  pending: { label: "Programado", tone: "warning" },
  in_progress: { label: "En Conteo", tone: "info" },
  completed: { label: "Por Aprobar", tone: "default" },
  approved: { label: "Aprobado", tone: "success" },
  rejected: { label: "Rechazado", tone: "destructive" },
};

const WAREHOUSE_TYPE: Record<string, StatusEntry> = {
  physical: { label: "Físico", tone: "default" },
  transit: { label: "En Tránsito", tone: "warning" },
  virtual: { label: "Virtual", tone: "neutral" },
};

const APPROVAL_STATUS: Record<string, StatusEntry> = {
  pending: { label: "Pendiente", tone: "warning" },
  approved: { label: "Aprobada", tone: "success" },
  rejected: { label: "Rechazada", tone: "destructive" },
  expired: { label: "Expirada", tone: "neutral" },
};

const CREDIT_NOTE_STATUS: Record<string, StatusEntry> = {
  draft: { label: "Borrador", tone: "neutral" },
  pending_approval: { label: "Por Aprobar", tone: "warning" },
  approved: { label: "Aprobada", tone: "info" },
  applied: { label: "Aplicada", tone: "success" },
  cancelled: { label: "Anulada", tone: "destructive" },
};

const RAG_DOCUMENT_STATUS: Record<string, StatusEntry> = {
  indexed: { label: "Indexado", tone: "success" },
  processing: { label: "Procesando", tone: "info" },
  pending: { label: "Pendiente", tone: "warning" },
  failed: { label: "Fallido", tone: "destructive" },
};

const INGESTION_JOB_STATUS: Record<string, StatusEntry> = {
  queued: { label: "En Cola", tone: "warning" },
  processing: { label: "Extrayendo IA", tone: "info" },
  completed: { label: "Completado", tone: "success" },
  failed: { label: "Reintentando", tone: "orange" },
  dead_letter: { label: "Error Permanente", tone: "destructive" },
};

const RFM_TIER_STATUS: Record<string, StatusEntry> = {
  champions: { label: "Campeón", tone: "success" },
  loyal: { label: "Leal", tone: "info" },
  potential_loyalist: { label: "Potencial Leal", tone: "default" },
  new_customer: { label: "Nuevo Cliente", tone: "info" },
  recent: { label: "Reciente", tone: "info" },
  promising: { label: "Prometedor", tone: "default" },
  at_risk: { label: "En Riesgo", tone: "warning" },
  cant_lose: { label: "No Perder", tone: "orange" },
  hibernating: { label: "Inactivo", tone: "neutral" },
  prospect: { label: "Prospecto", tone: "neutral" },
};

const CREDIT_GATE_STATUS: Record<string, StatusEntry> = {
  eligible_credit_vip: { label: "Crédito VIP Elegible", tone: "success" },
  cash_prepaid_only: { label: "Contado / Prepago", tone: "default" },
  blocked_overdue: { label: "Mora — Excluido Promo", tone: "destructive" },
};

const CONSENT_STATUS: Record<string, StatusEntry> = {
  opted_in: { label: "Opt-In Activo", tone: "success" },
  opted_out: { label: "Baja Solicitada", tone: "destructive" },
  transactional_only: { label: "Solo Transaccional", tone: "neutral" },
  suppressed: { label: "Suprimido", tone: "destructive" },
};

const CAMPAIGN_STATUS: Record<string, StatusEntry> = {
  draft: { label: "Borrador", tone: "neutral" },
  active: { label: "Activa", tone: "success" },
  paused: { label: "Pausada", tone: "warning" },
  completed: { label: "Completada", tone: "default" },
  archived: { label: "Archivada", tone: "neutral" },
};

const CAMPAIGN_MEMBER_STATUS: Record<string, StatusEntry> = {
  pending: { label: "Pendiente", tone: "warning" },
  contacted: { label: "Contactado", tone: "info" },
  quoted: { label: "Cotizado", tone: "default" },
  converted: { label: "Venta Cerrada", tone: "success" },
  skipped: { label: "Descartado", tone: "neutral" },
};

const DOMAINS = {
  order: ORDER_STATUS,
  deliveryNote: DELIVERY_NOTE_STATUS,
  quote: QUOTE_STATUS,
  accountsReceivable: AR_STATUS,
  product: PRODUCT_STATUS,
  stock: STOCK_STATUS,
  user: USER_STATUS,
  container: CONTAINER_STATUS,
  cashClosure: CASH_CLOSURE_STATUS,
  inventoryCount: INVENTORY_COUNT_STATUS,
  warehouseType: WAREHOUSE_TYPE,
  approval: APPROVAL_STATUS,
  creditNote: CREDIT_NOTE_STATUS,
  ragDocument: RAG_DOCUMENT_STATUS,
  ingestionJob: INGESTION_JOB_STATUS,
  rfmTier: RFM_TIER_STATUS,
  creditGate: CREDIT_GATE_STATUS,
  consentStatus: CONSENT_STATUS,
  campaignStatus: CAMPAIGN_STATUS,
  campaignMember: CAMPAIGN_MEMBER_STATUS,
} as const;

export type StatusDomain = keyof typeof DOMAINS;

/** Looks up {label, tone} for a status value within a domain. Unknown
 * values fall back to the raw value as the label and a neutral tone. */
export function getStatus(domain: StatusDomain, value: string): StatusEntry {
  return DOMAINS[domain][value] ?? { label: value, tone: "neutral" };
}
