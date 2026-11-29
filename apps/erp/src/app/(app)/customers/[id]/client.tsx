"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import type { StatusTone } from "@cendaro/ui/status-pill";
import type { ConsentChannel } from "@cendaro/validators";
import { Button } from "@cendaro/ui";
import { Icons } from "@cendaro/ui/icons";
import { StatusPill } from "@cendaro/ui/status-pill";
import { isFiscalInvoiceReady } from "@cendaro/validators";

import { EmptyState } from "~/components/empty-state";
import { Can } from "~/components/role-guard";
import { Skeleton } from "~/components/skeleton";
import { StatCard } from "~/components/stat-card";
import { useBcvRate } from "~/hooks/use-bcv-rate";
import { formatDualCurrency } from "~/lib/format-currency";
import { getStatus } from "~/lib/status";
import { useTRPC } from "~/trpc/client";

const CreateCustomerDialog = dynamic(
  () =>
    import("~/components/forms/create-customer").then((m) => ({
      default: m.CreateCustomerDialog,
    })),
  { ssr: false },
);

const CUSTOMER_TYPE_MAP: Record<string, { label: string; tone: StatusTone }> = {
  wholesale: { label: "Mayorista", tone: "info" },
  retail: { label: "Detal", tone: "neutral" },
  distributor: { label: "Distribuidor", tone: "warning" },
  vip: { label: "VIP", tone: "success" },
  marketplace: { label: "Marketplace", tone: "default" },
  vendor_client: { label: "Cliente Vendedor", tone: "orange" },
};

const CHANNEL_LABELS: Record<string, string> = {
  store: "Mostrador POS",
  vendors: "Vendedores",
  mercadolibre: "Mercado Libre",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
};

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Efectivo",
  mobile_payment: "Pago Móvil",
  pos_terminal: "Punto de Venta",
  transfer: "Transferencia",
  zelle: "Zelle",
};

type DossierTab = "overview" | "invoices" | "products" | "orders" | "fiscal";

export default function CustomerDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const trpc = useTRPC();
  const bcv = useBcvRate();

  const [activeTab, setActiveTab] = useState<DossierTab>("overview");
  const [editOpen, setEditOpen] = useState(false);
  const [newAddressLabel, setNewAddressLabel] = useState("Sucursal");
  const [newAddressLine, setNewAddressLine] = useState("");
  const [newAddressCity, setNewAddressCity] = useState("");

  const {
    data: customer,
    isLoading,
    refetch: refetchCustomer,
  } = useQuery(trpc.sales.customerById.queryOptions({ id }));

  const {
    data: dossier,
    isLoading: isLoadingDossier,
    refetch: refetchDossier,
  } = useQuery(trpc.sales.customer360ById.queryOptions({ id }));

  const addAddressMutation = useMutation(
    trpc.sales.addCustomerAddress.mutationOptions({
      onSuccess: () => {
        toast.success("Dirección de despacho agregada");
        setNewAddressLine("");
        setNewAddressCity("");
        void refetchCustomer();
        void refetchDossier();
      },
      onError: (err) => {
        toast.error(err.message || "Error al agregar dirección");
      },
    }),
  );

  const recordConsentMutation = useMutation(
    trpc.sales.recordCustomerConsent.mutationOptions({
      onSuccess: () => {
        toast.success(
          "Preferencia de consentimiento registrada en bitácora WORM",
        );
        void refetchDossier();
      },
      onError: (err) => {
        toast.error(err.message || "No se pudo actualizar consentimiento");
      },
    }),
  );

  const createQuoteMutation = useMutation(
    trpc.campaigns.createReplenishmentQuote.mutationOptions({
      onSuccess: (quote) => {
        toast.success(
          `Cotización de reposición ${quote?.quoteNumber ?? "generada"} lista`,
        );
        router.push("/quotes");
      },
      onError: (err) => {
        toast.error(err.message || "Error al generar cotización de reposición");
      },
    }),
  );

  const intel = dossier?.intelligence ?? null;

  const typeCfg = useMemo((): { label: string; tone: StatusTone } => {
    if (!customer) return { label: "Cliente", tone: "neutral" };
    return (
      CUSTOMER_TYPE_MAP[customer.customerType] ?? {
        label: customer.customerType,
        tone: "neutral",
      }
    );
  }, [customer]);

  const dualCredit = useMemo(() => {
    if (!customer) return { usd: "—", bs: "—" };
    return formatDualCurrency(Number(customer.creditLimit ?? 0), bcv.rate);
  }, [customer, bcv.rate]);

  const dualNetLtv = useMemo(
    () => formatDualCurrency(intel?.netLtvUsd ?? 0, bcv.rate),
    [intel?.netLtvUsd, bcv.rate],
  );
  const dualAov = useMemo(
    () => formatDualCurrency(intel?.aovUsd ?? 0, bcv.rate),
    [intel?.aovUsd, bcv.rate],
  );
  const dualArBalance = useMemo(
    () =>
      formatDualCurrency(
        dossier?.receivablesSummary?.currentBalanceUsd ?? 0,
        bcv.rate,
      ),
    [dossier?.receivablesSummary?.currentBalanceUsd, bcv.rate],
  );

  const phoneClean = customer?.phone?.replace(/[^0-9]/g, "") ?? "";

  if (isLoading) {
    return (
      <div className="space-y-6 py-4 lg:py-8">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-36 w-full" />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!customer) {
    return (
      <div className="py-4 lg:py-8">
        <EmptyState
          icon="PersonOff"
          title="Cliente no encontrado"
          description="El registro del cliente solicitado no existe o fue removido del sistema."
          action={
            <Button
              variant="outline"
              onClick={() => window.history.back()}
              className="gap-2"
            >
              <Icons.ArrowBack className="size-3.5" />
              Volver al Directorio
            </Button>
          }
        />
      </div>
    );
  }

  const initials = customer.name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const rfmStatus = intel ? getStatus("rfmTier", intel.rfmTier) : null;
  const creditGateStatus = intel
    ? getStatus("creditGate", intel.creditGate)
    : null;

  const toggleChannelConsent = (
    channel: ConsentChannel,
    currentVal: string,
  ) => {
    const nextStatus = currentVal === "opted_in" ? "opted_out" : "opted_in";
    recordConsentMutation.mutate({
      customerId: customer.id,
      channel,
      status: nextStatus,
      source: "crm_manual",
      legalBasis:
        nextStatus === "opted_in" ? "explicit_opt_in" : "user_revocation",
    });
  };

  return (
    <div className="space-y-6 py-4 lg:py-8">
      {/* Breadcrumb */}
      <div className="text-muted-foreground flex items-center gap-2 text-xs">
        <Link
          href="/customers"
          className="hover:text-foreground flex items-center gap-1 font-medium transition-colors"
        >
          <Icons.ArrowBack className="size-3.5" />
          Clientes
        </Link>
        <Icons.ChevronRight className="size-3" />
        <span className="text-foreground max-w-xs truncate font-medium">
          {customer.name}
        </span>
      </div>

      {/* Customer 360° Profile Header Card */}
      <div className="border-border bg-card border p-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-4">
            <div className="bg-primary/10 text-primary border-border flex size-14 shrink-0 items-center justify-center border font-mono text-lg font-medium">
              {initials}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-foreground text-2xl font-medium tracking-tight">
                  {customer.name}
                </h1>
                <StatusPill tone={typeCfg.tone}>{typeCfg.label}</StatusPill>
                {rfmStatus && (
                  <StatusPill tone={rfmStatus.tone}>
                    RFM: {rfmStatus.label}
                  </StatusPill>
                )}
                {creditGateStatus && (
                  <StatusPill tone={creditGateStatus.tone}>
                    {creditGateStatus.label}
                  </StatusPill>
                )}
              </div>
              <p className="text-muted-foreground mt-1 font-mono text-xs">
                {customer.identification
                  ? `RIF / Identificación: ${customer.identification}`
                  : "Sin RIF registrado"}
                {customer.legalName && ` · Razón Social: ${customer.legalName}`}
                {dossier?.customer.assignedVendorName &&
                  ` · Asesor: ${dossier.customer.assignedVendorName}`}
              </p>
              {intel && intel.tags.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {intel.tags.map((t) => (
                    <StatusPill
                      key={t.id}
                      tone={(t.tone || "neutral") as StatusTone}
                    >
                      #{t.name}
                    </StatusPill>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Direct Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <Can module="customers" action="update">
              <Button
                variant="outline"
                onClick={() => setEditOpen(true)}
                className="min-h-10 gap-2"
              >
                <Icons.Edit className="size-4" />
                Editar Ficha
              </Button>
            </Can>
            {customer.phone && (
              <>
                <a
                  href={`tel:${customer.phone}`}
                  className="border-border bg-card text-foreground hover:bg-accent inline-flex min-h-10 items-center gap-2 border px-3 py-1.5 text-xs font-medium transition-colors"
                >
                  <Icons.Phone className="size-4" />
                  Llamar ({customer.phone})
                </a>
                {phoneClean && (
                  <a
                    href={`https://wa.me/${phoneClean}`}
                    target="_blank"
                    rel="noreferrer"
                    className="border-status-success-fg/40 bg-status-success-bg text-status-success-fg hover:bg-status-success-bg/80 inline-flex min-h-10 items-center gap-2 border px-3 py-1.5 text-xs font-medium transition-colors"
                  >
                    <Icons.Chat className="size-4" />
                    Abrir Chat Directo
                  </a>
                )}
              </>
            )}
            {customer.email && (
              <a
                href={`mailto:${customer.email}`}
                className="border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground inline-flex min-h-10 items-center gap-2 border px-3 py-1.5 text-xs font-medium transition-colors"
                title="Enviar Correo"
              >
                <Icons.Mail className="size-4" />
              </a>
            )}
          </div>
        </div>

        {!isFiscalInvoiceReady(customer) && (
          <p
            role="status"
            className="bg-status-warning-bg text-status-warning-fg mt-5 flex items-start gap-2 px-3 py-2 text-xs"
          >
            <Icons.Warning className="mt-px size-4 shrink-0" />
            Datos fiscales incompletos: falta un RIF, cédula o pasaporte válido
            o el domicilio fiscal. No se le puede facturar hasta completarlos.
          </p>
        )}
      </div>

      <CreateCustomerDialog
        open={editOpen}
        customerId={customer.id}
        onCustomerUpdated={() => {
          void refetchCustomer();
          void refetchDossier();
        }}
        onClose={() => setEditOpen(false)}
      />

      {/* 4 Executive 360° KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Valor Neto Histórico (LTV)"
          value={dualNetLtv.usd}
          icon="TrendingUp"
          tone={intel && intel.netLtvUsd > 0 ? "success" : "default"}
          sub={
            intel
              ? `${dualNetLtv.bs} · NC descontadas: $${intel.creditNotesUsd.toFixed(2)}`
              : "Calculando historial..."
          }
        />
        <StatCard
          label="Pedidos y Facturas"
          value={
            intel
              ? `${intel.completedOrdersCount} ped. · ${intel.invoicedCount} fact.`
              : "0 ped."
          }
          icon="Receipt"
          tone="default"
          sub={`Ticket promedio: ${dualAov.usd}`}
        />
        <StatCard
          label="Recencia y Frecuencia"
          value={
            intel?.daysSinceLastOrder != null
              ? `Hace ${intel.daysSinceLastOrder} día(s)`
              : "Sin compras"
          }
          icon="CalendarToday"
          tone={
            intel &&
            intel.daysSinceLastOrder !== null &&
            intel.daysSinceLastOrder > 60
              ? "warning"
              : "default"
          }
          sub={
            intel
              ? `Ciclo medio: ${intel.avgInterpurchaseDays ? `${intel.avgInterpurchaseDays}d` : "—"} · Quintil ${intel.rfmRecency}-${intel.rfmFrequency}-${intel.rfmMonetary}`
              : "Cohorte comercial"
          }
        />
        <StatCard
          label={
            dossier?.receivablesSummary
              ? "Saldo CxC / Línea Crédito"
              : "Límite de Crédito"
          }
          value={
            dossier?.receivablesSummary
              ? dualArBalance.usd
              : Number(customer.creditLimit ?? 0) > 0
                ? dualCredit.usd
                : "Contado"
          }
          icon="AccountBalance"
          tone={
            dossier?.receivablesSummary &&
            dossier.receivablesSummary.overdueUsd > 0
              ? "warning"
              : Number(customer.creditLimit ?? 0) > 0
                ? "success"
                : "default"
          }
          sub={
            dossier?.receivablesSummary
              ? `Vencido: $${dossier.receivablesSummary.overdueUsd.toFixed(2)} · Cupo: ${dualCredit.usd}`
              : Number(customer.creditLimit ?? 0) > 0
                ? `Plazo: ${customer.creditDays ?? 0} días (${dualCredit.bs})`
                : "Ventas al contado / prepago"
          }
        />
      </div>

      {/* 5-Tab Navigation Bar */}
      <div className="border-border flex flex-wrap border-b">
        {(
          [
            {
              id: "overview",
              label: "Resumen 360° y Consentimiento",
              count: null,
            },
            {
              id: "invoices",
              label: "Facturas Emitidas",
              count: dossier?.invoices.length ?? 0,
            },
            {
              id: "products",
              label: "Productos y Recompra",
              count: dossier?.purchasedProducts.length ?? 0,
            },
            {
              id: "orders",
              label: "Pedidos y Pagos",
              count: dossier?.recentOrders.length ?? 0,
            },
            {
              id: "fiscal",
              label: "Ficha Fiscal y Sucursales",
              count: customer.addresses.length,
            },
          ] as const
        ).map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`border-b-2 px-4 py-2.5 text-xs font-medium transition-colors ${
                isActive
                  ? "border-primary text-foreground"
                  : "text-muted-foreground hover:text-foreground border-transparent"
              }`}
            >
              {tab.label}
              {tab.count !== null && (
                <span className="text-muted-foreground ml-1.5 font-mono text-[11px]">
                  ({tab.count})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW & CONSENT LEDGER */}
      {activeTab === "overview" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <section className="border-border bg-card space-y-4 border p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-muted-foreground text-xs font-medium tracking-widest uppercase">
                  Inteligencia Comercial Dual-RFM
                </h2>
                <span className="text-muted-foreground font-mono text-xs">
                  Cohorte:{" "}
                  {intel?.cohortClass === "b2b_wholesale"
                    ? "Mayorista B2B"
                    : "Detal B2C"}
                </span>
              </div>
              {isLoadingDossier && !intel ? (
                <Skeleton className="h-28 w-full" />
              ) : intel ? (
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="border-border bg-background border p-3.5">
                    <span className="text-muted-foreground block text-[10px] uppercase">
                      Facturación Bruta
                    </span>
                    <span className="text-foreground mt-1 block font-mono text-sm font-medium tabular-nums">
                      ${intel.grossOrdersUsd.toFixed(2)}
                    </span>
                  </div>
                  <div className="border-border bg-background border p-3.5">
                    <span className="text-muted-foreground block text-[10px] uppercase">
                      Primera Compra
                    </span>
                    <span className="text-foreground mt-1 block font-mono text-sm font-medium">
                      {intel.firstOrderAt
                        ? new Date(intel.firstOrderAt).toLocaleDateString(
                            "es-VE",
                          )
                        : "—"}
                    </span>
                  </div>
                  <div className="border-border bg-background border p-3.5">
                    <span className="text-muted-foreground block text-[10px] uppercase">
                      Última Compra
                    </span>
                    <span className="text-foreground mt-1 block font-mono text-sm font-medium">
                      {intel.lastOrderAt
                        ? new Date(intel.lastOrderAt).toLocaleDateString(
                            "es-VE",
                          )
                        : "—"}
                    </span>
                  </div>
                </div>
              ) : null}

              {(dossier?.customer.notes ?? "") !== "" && (
                <div className="border-border bg-secondary/20 border p-3.5 text-xs">
                  <span className="text-muted-foreground block text-[10px] font-medium tracking-wider uppercase">
                    Notas Comerciales Registradas
                  </span>
                  <p className="text-foreground mt-1">
                    {dossier?.customer.notes}
                  </p>
                </div>
              )}
            </section>

            {/* Campaign Participation History */}
            <section className="border-border bg-card space-y-3 border p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-muted-foreground text-xs font-medium tracking-widest uppercase">
                  Participación en Campañas Internas
                </h2>
                <Can module="campaigns" action="read">
                  <Link
                    href="/marketing"
                    className="text-primary text-xs font-medium hover:underline"
                  >
                    Ir a Marketing y CRM →
                  </Link>
                </Can>
              </div>
              {!dossier || dossier.campaignHistory.length === 0 ? (
                <p className="text-muted-foreground text-xs">
                  Este cliente aún no ha sido incluido en listas de seguimiento
                  o campañas comerciales.
                </p>
              ) : (
                <div className="divide-border border-border divide-y border text-xs">
                  {dossier.campaignHistory.map((ch) => {
                    const st = getStatus("campaignMember", ch.actionStatus);
                    return (
                      <div
                        key={ch.id}
                        className="flex items-center justify-between p-3"
                      >
                        <div>
                          <span className="text-foreground font-mono text-xs">
                            Campaña {ch.campaignId.slice(0, 8).toUpperCase()}
                          </span>
                          <span className="text-muted-foreground ml-2 text-[11px]">
                            Actualizado{" "}
                            {new Date(ch.updatedAt).toLocaleDateString("es-VE")}
                          </span>
                        </div>
                        <StatusPill tone={st.tone}>{st.label}</StatusPill>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Auditable Consent Panel + WORM Event Trail */}
          <div className="space-y-6 lg:col-span-5">
            <section className="border-border bg-card space-y-4 border p-6">
              <div>
                <h2 className="text-muted-foreground text-xs font-medium tracking-widest uppercase">
                  Privacidad y Consentimiento Comercial
                </h2>
                <p className="text-muted-foreground mt-1 text-xs">
                  Control por canal desacoplado de la tabla contable con
                  auditoría WORM inmutable.
                </p>
              </div>

              {intel && (
                <div className="divide-border border-border divide-y border text-xs">
                  {(
                    [
                      {
                        channel: "whatsapp" as const,
                        label: "Seguimiento Telefónico / Mensajería",
                        status: intel.whatsappConsent,
                      },
                      {
                        channel: "email" as const,
                        label: "Boletines y Listas por Correo",
                        status: intel.emailConsent,
                      },
                      {
                        channel: "ads_match" as const,
                        label: "Audiencia Cifrada SHA-256 (Ads Match)",
                        status: intel.adsMatchConsent,
                      },
                    ] as const
                  ).map((row) => {
                    const pill = getStatus("consentStatus", row.status);
                    return (
                      <div
                        key={row.channel}
                        className="flex items-center justify-between gap-2 p-3"
                      >
                        <div>
                          <p className="text-foreground font-medium">
                            {row.label}
                          </p>
                          <div className="mt-1">
                            <StatusPill tone={pill.tone}>
                              {pill.label}
                            </StatusPill>
                          </div>
                        </div>
                        {row.status !== "suppressed" && (
                          <Can module="customers" action="update">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={recordConsentMutation.isPending}
                              onClick={() =>
                                toggleChannelConsent(row.channel, row.status)
                              }
                              className="h-8 text-xs"
                            >
                              {row.status === "opted_in"
                                ? "Revocar"
                                : "Activar Opt-In"}
                            </Button>
                          </Can>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div>
                <h3 className="text-muted-foreground mb-2 text-[11px] font-medium tracking-wider uppercase">
                  Bitácora Inmutable de Consentimiento (
                  {dossier?.consentEvents.length ?? 0})
                </h3>
                {!dossier || dossier.consentEvents.length === 0 ? (
                  <p className="text-muted-foreground text-xs">
                    Sin eventos registrados en `customer_consent_event`.
                  </p>
                ) : (
                  <div className="divide-border border-border max-h-52 divide-y overflow-y-auto border text-[11px]">
                    {dossier.consentEvents.map((ev) => (
                      <div
                        key={ev.id}
                        className="flex items-center justify-between p-2.5"
                      >
                        <div>
                          <span className="text-foreground font-mono font-medium uppercase">
                            {ev.channel}
                          </span>
                          <span className="text-muted-foreground ml-1.5">
                            → {ev.newStatus} ({ev.source})
                          </span>
                        </div>
                        <span className="text-muted-foreground font-mono">
                          {new Date(ev.createdAt).toLocaleDateString("es-VE")}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: INVOICES */}
      {activeTab === "invoices" && (
        <section className="border-border bg-card border">
          <div className="border-border flex items-center justify-between border-b p-4">
            <div>
              <h2 className="text-foreground text-sm font-medium">
                Historial de Facturas Internas y Fiscales SENIAT
              </h2>
              <p className="text-muted-foreground text-xs">
                Generadas automáticamente al facturar pedidos B2B o cerrar
                tickets POS
              </p>
            </div>
          </div>
          {!dossier || dossier.invoices.length === 0 ? (
            <div className="p-8">
              <EmptyState
                icon="Receipt"
                title="Sin facturas emitidas"
                description="Las facturas aparecerán aquí automáticamente al cerrar una venta POS o marcar un pedido como facturado."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-border bg-secondary/40 text-muted-foreground border-b uppercase">
                  <tr>
                    <th className="px-4 py-3 font-medium">
                      N° Factura Interna
                    </th>
                    <th className="px-4 py-3 font-medium">SENIAT / Control</th>
                    <th className="px-4 py-3 font-medium">Fecha Emisión</th>
                    <th className="px-4 py-3 font-medium">Estado</th>
                    <th className="px-4 py-3 text-right font-medium">
                      Total USD / Bs
                    </th>
                    <th className="px-4 py-3 text-right font-medium">Pedido</th>
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {dossier.invoices.map((inv) => {
                    const dualInv = formatDualCurrency(
                      Number(inv.total),
                      bcv.rate,
                    );
                    return (
                      <tr key={inv.id} className="hover:bg-secondary/20">
                        <td className="text-foreground px-4 py-3 font-mono font-medium">
                          {inv.invoiceNumber}
                        </td>
                        <td className="text-muted-foreground px-4 py-3 font-mono">
                          {inv.fiscalNumber
                            ? `${inv.fiscalNumber} / ${inv.controlNumber ?? "—"}`
                            : "Control Interno"}
                        </td>
                        <td className="text-muted-foreground px-4 py-3 font-mono">
                          {inv.issuedAt
                            ? new Date(inv.issuedAt).toLocaleDateString("es-VE")
                            : "—"}
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill
                            tone={
                              inv.status === "issued"
                                ? "success"
                                : "destructive"
                            }
                          >
                            {inv.status === "issued" ? "Emitida" : "Anulada"}
                          </StatusPill>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          <span className="text-foreground block font-medium">
                            {dualInv.usd}
                          </span>
                          <span className="text-muted-foreground block text-[10px]">
                            {dualInv.bs}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {inv.orderId ? (
                            <Link
                              href={`/orders/${inv.orderId}`}
                              className="text-primary font-mono text-xs font-medium hover:underline"
                            >
                              Ver Pedido →
                            </Link>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: PURCHASED PRODUCTS & REPLENISHMENT */}
      {activeTab === "products" && (
        <section className="border-border bg-card border">
          <div className="border-border flex items-center justify-between border-b p-4">
            <div>
              <h2 className="text-foreground text-sm font-medium">
                Matriz de Productos Comprados y Velocidad de Recompra
              </h2>
              <p className="text-muted-foreground text-xs">
                Agrupación histórica por SKU con cálculo ponderado por unidades
                y stock disponible en tiempo real
              </p>
            </div>
          </div>
          {!dossier || dossier.purchasedProducts.length === 0 ? (
            <div className="p-8">
              <EmptyState
                icon="Category"
                title="Sin historial de productos"
                description="Cuando el cliente complete pedidos, cada SKU comprado y su ciclo estimado de agotamiento se mostrarán aquí."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-border bg-secondary/40 text-muted-foreground border-b uppercase">
                  <tr>
                    <th className="px-4 py-3 font-medium">SKU / Producto</th>
                    <th className="px-4 py-3 font-medium">Marca / Categoría</th>
                    <th className="px-4 py-3 text-right font-medium">
                      Unid. Compradas
                    </th>
                    <th className="px-4 py-3 text-right font-medium">
                      Facturado USD
                    </th>
                    <th className="px-4 py-3 text-right font-medium">
                      Stock Actual
                    </th>
                    <th className="px-4 py-3 font-medium">Ciclo Recompra</th>
                    <th className="px-4 py-3 text-right font-medium">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {dossier.purchasedProducts.map((prod) => (
                    <tr key={prod.productId} className="hover:bg-secondary/20">
                      <td className="px-4 py-3">
                        <p className="text-foreground font-medium">
                          {prod.name}
                        </p>
                        <p className="text-muted-foreground font-mono text-[11px]">
                          {prod.sku} · {prod.ordersCount} orden(es)
                        </p>
                      </td>
                      <td className="text-muted-foreground px-4 py-3">
                        {prod.brandName ?? "—"} / {prod.categoryName ?? "—"}
                      </td>
                      <td className="text-foreground px-4 py-3 text-right font-mono font-medium tabular-nums">
                        {prod.totalUnits}
                      </td>
                      <td className="text-foreground px-4 py-3 text-right font-mono font-medium tabular-nums">
                        ${prod.totalRevenueUsd.toFixed(2)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <StatusPill
                          tone={
                            prod.inStockUnits > 5
                              ? "success"
                              : prod.inStockUnits > 0
                                ? "warning"
                                : "destructive"
                          }
                        >
                          {prod.inStockUnits} un.
                        </StatusPill>
                      </td>
                      <td className="px-4 py-3">
                        {prod.replenishment ? (
                          <div className="space-y-0.5">
                            <StatusPill
                              tone={
                                prod.replenishment.isDueForReorder
                                  ? "warning"
                                  : "info"
                              }
                            >
                              {Math.round(prod.replenishment.depletionPct)}%
                              agotado
                            </StatusPill>
                            <p className="text-muted-foreground font-mono text-[10px]">
                              Ciclo ~{prod.replenishment.estimatedCycleDays}d
                            </p>
                          </div>
                        ) : (
                          <span className="text-muted-foreground text-[11px]">
                            1 compra registrada
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Can module="orders" action="create">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={
                              createQuoteMutation.isPending ||
                              prod.inStockUnits <= 0
                            }
                            onClick={() =>
                              createQuoteMutation.mutate({
                                customerId: customer.id,
                                items: [
                                  {
                                    productId: prod.productId,
                                    quantity: Math.max(
                                      1,
                                      Math.round(
                                        prod.totalUnits /
                                          Math.max(1, prod.ordersCount),
                                      ),
                                    ),
                                    unitPrice: Math.max(
                                      0.01,
                                      prod.lastUnitPriceUsd,
                                    ),
                                  },
                                ],
                              })
                            }
                            className="h-8 text-xs"
                          >
                            Cotizar Reposición
                          </Button>
                        </Can>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 4: ORDERS & PAYMENTS */}
      {activeTab === "orders" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="border-border bg-card border lg:col-span-7">
            <div className="border-border border-b p-4">
              <h2 className="text-foreground text-sm font-medium">
                Pedidos Comerciales y Ventas POS
              </h2>
            </div>
            {!dossier || dossier.recentOrders.length === 0 ? (
              <div className="text-muted-foreground p-6 text-center text-xs">
                No hay pedidos registrados para este cliente.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-border bg-secondary/40 text-muted-foreground border-b uppercase">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Orden</th>
                      <th className="px-4 py-2.5 font-medium">Canal</th>
                      <th className="px-4 py-2.5 font-medium">Estado</th>
                      <th className="px-4 py-2.5 text-right font-medium">
                        Total USD
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-border divide-y">
                    {dossier.recentOrders.map((ord) => {
                      const ordSt = getStatus("order", ord.status);
                      return (
                        <tr key={ord.id} className="hover:bg-secondary/20">
                          <td className="px-4 py-2.5">
                            <Link
                              href={`/orders/${ord.id}`}
                              className="text-primary font-mono font-medium hover:underline"
                            >
                              {ord.orderNumber}
                            </Link>
                            <p className="text-muted-foreground font-mono text-[10px]">
                              {new Date(ord.createdAt).toLocaleDateString(
                                "es-VE",
                              )}
                              {ord.campaignId ? " · Atribuido a Campaña" : ""}
                            </p>
                          </td>
                          <td className="text-muted-foreground px-4 py-2.5">
                            {CHANNEL_LABELS[ord.channel] ?? ord.channel}
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusPill tone={ordSt.tone}>
                              {ordSt.label}
                            </StatusPill>
                          </td>
                          <td className="text-foreground px-4 py-2.5 text-right font-mono font-medium tabular-nums">
                            ${Number(ord.total).toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="border-border bg-card border lg:col-span-5">
            <div className="border-border border-b p-4">
              <h2 className="text-foreground text-sm font-medium">
                Abonos y Pagos Recientes
              </h2>
            </div>
            {!dossier || dossier.recentPayments.length === 0 ? (
              <div className="text-muted-foreground p-6 text-center text-xs">
                Sin pagos registrados.
              </div>
            ) : (
              <div className="divide-border divide-y text-xs">
                {dossier.recentPayments.map((pay) => (
                  <div
                    key={pay.id}
                    className="flex items-center justify-between p-3.5"
                  >
                    <div>
                      <p className="text-foreground font-medium">
                        {PAYMENT_METHOD_LABELS[pay.method] ?? pay.method}
                      </p>
                      <p className="text-muted-foreground font-mono text-[10px]">
                        {new Date(pay.createdAt).toLocaleDateString("es-VE")}
                        {pay.reference ? ` · Ref ${pay.reference}` : ""}
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="text-foreground block font-mono font-medium tabular-nums">
                        ${Number(pay.amount).toFixed(2)}
                      </span>
                      <StatusPill
                        tone={pay.isValidated ? "success" : "warning"}
                      >
                        {pay.isValidated ? "Validado" : "Por Validar"}
                      </StatusPill>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 5: FISCAL DATA & SHIPPING ADDRESSES */}
      {activeTab === "fiscal" && (
        <div className="space-y-6">
          <section className="border-border bg-card border p-6">
            <h2 className="text-muted-foreground text-xs font-medium tracking-widest uppercase">
              Ficha Comercial & Fiscal SENIAT
            </h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                { label: "Nombre / Razón Social", value: customer.name },
                { label: "Nombre Legal", value: customer.legalName ?? "—" },
                {
                  label: "RIF / Cédula",
                  value: customer.identification ?? "—",
                },
                { label: "Teléfono Principal", value: customer.phone ?? "—" },
                {
                  label: "Teléfono Secundario",
                  value: dossier?.customer.phone2 ?? "—",
                },
                { label: "Correo Electrónico", value: customer.email ?? "—" },
                { label: "Dirección Fiscal", value: customer.address ?? "—" },
                {
                  label: "Línea de Crédito",
                  value:
                    Number(customer.creditLimit ?? 0) > 0
                      ? `${dualCredit.usd} (${dualCredit.bs})`
                      : "No asignada",
                },
                {
                  label: "Plazo de Pago",
                  value:
                    customer.creditDays != null && customer.creditDays > 0
                      ? `${customer.creditDays} días calendario`
                      : "Inmediato / Contado",
                },
                {
                  label: "Vendedor Asignado",
                  value:
                    dossier?.customer.assignedVendorName ??
                    (customer.assignedVendorId
                      ? `ID: ${customer.assignedVendorId.slice(0, 8)}…`
                      : "Venta directa de mostrador"),
                },
              ].map((d) => (
                <div
                  key={d.label}
                  className="border-border bg-card border p-3.5"
                >
                  <span className="text-muted-foreground block text-[11px] font-medium tracking-wider uppercase">
                    {d.label}
                  </span>
                  <span className="text-foreground mt-1 block font-mono text-sm font-medium tabular-nums">
                    {d.value}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="border-border bg-card border p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-muted-foreground text-xs font-medium tracking-widest uppercase">
                  Direcciones de Despacho & Sucursales (
                  {customer.addresses.length})
                </h2>
                <p className="text-muted-foreground mt-0.5 text-xs">
                  Puntos de entrega secundarios registrados para notas de
                  entrega y rutas de despacho
                </p>
              </div>
            </div>

            <Can module="customers" action="update">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newAddressLine.trim()) return;
                  addAddressMutation.mutate({
                    customerId: customer.id,
                    label: newAddressLabel.trim() || "Sucursal",
                    addressLine: newAddressLine.trim(),
                    city: newAddressCity.trim() || undefined,
                  });
                }}
                className="mt-4 grid gap-2 sm:grid-cols-4"
              >
                <input
                  type="text"
                  placeholder="Etiqueta (ej. Almacén Norte)"
                  value={newAddressLabel}
                  onChange={(e) => setNewAddressLabel(e.target.value)}
                  className="border-border bg-background text-foreground h-9 border px-3 text-xs outline-none"
                />
                <input
                  type="text"
                  placeholder="Dirección detallada de entrega..."
                  value={newAddressLine}
                  onChange={(e) => setNewAddressLine(e.target.value)}
                  className="border-border bg-background text-foreground h-9 border px-3 text-xs outline-none sm:col-span-2"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="Ciudad"
                    value={newAddressCity}
                    onChange={(e) => setNewAddressCity(e.target.value)}
                    className="border-border bg-background text-foreground h-9 w-full border px-3 text-xs outline-none"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={
                      addAddressMutation.isPending || !newAddressLine.trim()
                    }
                    className="h-9 shrink-0 text-xs"
                  >
                    Agregar
                  </Button>
                </div>
              </form>
            </Can>

            {customer.addresses.length > 0 && (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {customer.addresses.map((addr) => (
                  <div
                    key={addr.id}
                    className="border-border bg-background border p-3.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-foreground text-xs font-medium uppercase">
                        {addr.label}
                      </span>
                      {addr.city && (
                        <span className="text-muted-foreground font-mono text-[11px]">
                          {addr.city}
                        </span>
                      )}
                    </div>
                    <p className="text-muted-foreground mt-1 text-xs">
                      {addr.addressLine}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
