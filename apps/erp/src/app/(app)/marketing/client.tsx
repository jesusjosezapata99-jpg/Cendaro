"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import type { StatusTone } from "@cendaro/ui/status-pill";
import type {
  CampaignMemberActionStatus,
  CampaignObjective,
  ConsentChannel,
  CustomerCohortClass,
  MarketingSegmentFilter,
  RfmTier,
} from "@cendaro/validators";
import { Button } from "@cendaro/ui";
import { Icons } from "@cendaro/ui/icons";
import { StatusPill } from "@cendaro/ui/status-pill";
import {
  CAMPAIGN_MEMBER_ACTION_STATUSES,
  CAMPAIGN_OBJECTIVES,
  RFM_TIERS,
} from "@cendaro/validators";

import { EmptyState } from "~/components/empty-state";
import { Can } from "~/components/role-guard";
import { Skeleton } from "~/components/skeleton";
import { StatCard } from "~/components/stat-card";
import { useBcvRate } from "~/hooks/use-bcv-rate";
import { formatDualCurrency } from "~/lib/format-currency";
import { getStatus } from "~/lib/status";
import {
  autoFitColumns,
  jsonToCsv,
  jsonToWorkbook,
  workbookToBuffer,
} from "~/lib/xlsx/workbook";
import { useTRPC } from "~/trpc/client";

type MarketingTab = "segments" | "replenishment" | "containers" | "campaigns";

const OBJECTIVE_LABELS: Record<CampaignObjective, string> = {
  replenishment: "Reposición Programada",
  win_back: "Recuperación Clientes en Riesgo",
  container_arrival: "Arribo de Contenedor",
  vip_upsell: "Fidelización VIP / Mayoristas",
  cross_sell: "Venta Cruzada de Catálogo",
  general_commercial: "Gestión Comercial General",
};

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function MarketingHubClient() {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const router = useRouter();
  const bcv = useBcvRate();

  const [activeTab, setActiveTab] = useState<MarketingTab>("segments");

  // Segment builder state
  const [search, setSearch] = useState("");
  const [cohortClass, setCohortClass] = useState<CustomerCohortClass | "all">(
    "all",
  );
  const [selectedTiers, setSelectedTiers] = useState<RfmTier[]>([]);
  const [requiredConsent, setRequiredConsent] = useState<
    ConsentChannel | "all"
  >("all");
  const [selectedTagId, setSelectedTagId] = useState<string>("all");
  const [excludeBlockedOverdue, setExcludeBlockedOverdue] = useState(true);

  // Saved segment & tag creation inputs
  const [newSegmentName, setNewSegmentName] = useState("");
  const [newTagName, setNewTagName] = useState("");

  // Replenishment state
  const [includeOutOfStock, setIncludeOutOfStock] = useState(false);

  // Container activation state
  const [selectedContainerId, setSelectedContainerId] = useState<string>("");

  // Campaign creation & selection state
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(
    null,
  );
  const [showNewCampaignForm, setShowNewCampaignForm] = useState(false);
  const [campaignName, setCampaignName] = useState("");
  const [campaignObjective, setCampaignObjective] =
    useState<CampaignObjective>("general_commercial");
  const [campaignNotes, setCampaignNotes] = useState("");

  const activeFilter = useMemo((): MarketingSegmentFilter => {
    return {
      ...(search.trim() ? { search: search.trim() } : {}),
      ...(cohortClass !== "all" ? { cohortClass } : {}),
      ...(selectedTiers.length > 0 ? { rfmTiers: selectedTiers } : {}),
      ...(requiredConsent !== "all"
        ? { requiredConsentChannel: requiredConsent }
        : {}),
      ...(selectedTagId !== "all" ? { tagIds: [selectedTagId] } : {}),
      excludeBlockedOverdue,
    };
  }, [
    search,
    cohortClass,
    selectedTiers,
    requiredConsent,
    selectedTagId,
    excludeBlockedOverdue,
  ]);

  // Queries
  const { data: kpis, isLoading: isLoadingKpis } = useQuery(
    trpc.campaigns.overviewKpis.queryOptions(),
  );

  const { data: profiles, isLoading: isLoadingProfiles } = useQuery(
    trpc.campaigns.listCustomerProfiles.queryOptions({
      filter: activeFilter,
      limit: 150,
    }),
  );

  const { data: segments } = useQuery(
    trpc.campaigns.listSegments.queryOptions(),
  );

  const { data: tags } = useQuery(trpc.campaigns.listTags.queryOptions());

  const { data: radarRows, isLoading: isLoadingRadar } = useQuery({
    ...trpc.campaigns.listReplenishmentRadar.queryOptions({
      limit: 80,
      includeOutOfStock,
    }),
    enabled: activeTab === "replenishment",
  });

  const { data: activeContainers } = useQuery({
    ...trpc.campaigns.listActiveContainers.queryOptions(),
    enabled: activeTab === "containers",
  });

  const effectiveContainerId = selectedContainerId
    ? selectedContainerId
    : (activeContainers?.[0]?.id ?? "");

  const { data: containerMatch, isLoading: isLoadingContainerMatch } = useQuery(
    {
      ...trpc.campaigns.matchBuyersForContainer.queryOptions({
        containerId: effectiveContainerId,
        limit: 60,
      }),
      enabled: activeTab === "containers" && Boolean(effectiveContainerId),
    },
  );

  const { data: campaigns, isLoading: isLoadingCampaigns } = useQuery(
    trpc.campaigns.listCampaigns.queryOptions(),
  );

  const effectiveCampaignId = selectedCampaignId ?? campaigns?.[0]?.id ?? null;

  const { data: campaignDetail, isLoading: isLoadingCampaignDetail } = useQuery(
    {
      ...trpc.campaigns.campaignById.queryOptions({
        id: effectiveCampaignId ?? "",
      }),
      enabled: activeTab === "campaigns" && Boolean(effectiveCampaignId),
    },
  );

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: [["campaigns"]] });
  };

  // Mutations
  const refreshSnapshotMutation = useMutation(
    trpc.campaigns.refreshIntelligenceSnapshot.mutationOptions({
      onSuccess: (res) => {
        toast.success(`Snapshot RFM actualizado (${res.updated} clientes)`);
        invalidateAll();
      },
      onError: (err) => {
        toast.error(err.message || "Error al recalcular snapshot");
      },
    }),
  );

  const saveSegmentMutation = useMutation(
    trpc.campaigns.saveSegment.mutationOptions({
      onSuccess: (seg) => {
        toast.success(
          `Segmento "${seg?.name ?? newSegmentName}" guardado (${seg?.cachedMemberCount ?? 0} clientes)`,
        );
        setNewSegmentName("");
        invalidateAll();
      },
      onError: (err) => {
        toast.error(err.message || "Error al guardar segmento");
      },
    }),
  );

  const deleteSegmentMutation = useMutation(
    trpc.campaigns.deleteSegment.mutationOptions({
      onSuccess: () => {
        toast.success("Segmento eliminado");
        invalidateAll();
      },
      onError: (err) => {
        toast.error(err.message || "Error al eliminar segmento");
      },
    }),
  );

  const createTagMutation = useMutation(
    trpc.campaigns.createTag.mutationOptions({
      onSuccess: (tag) => {
        toast.success(`Etiqueta #${tag?.name ?? newTagName} creada`);
        setNewTagName("");
        invalidateAll();
      },
      onError: (err) => {
        toast.error(err.message || "Error al crear etiqueta");
      },
    }),
  );

  const toggleTagMutation = useMutation(
    trpc.campaigns.toggleCustomerTag.mutationOptions({
      onSuccess: (res) => {
        toast.success(
          res.assigned ? "Etiqueta asignada al cliente" : "Etiqueta removida",
        );
        invalidateAll();
      },
      onError: (err) => {
        toast.error(err.message || "No se pudo actualizar la etiqueta");
      },
    }),
  );

  const createCampaignMutation = useMutation(
    trpc.campaigns.createCampaign.mutationOptions({
      onSuccess: (created) => {
        toast.success(
          `Campaña ${created.code} creada con ${created.memberCount} cliente(s)`,
        );
        setCampaignName("");
        setCampaignNotes("");
        setShowNewCampaignForm(false);
        setSelectedCampaignId(created.id);
        setActiveTab("campaigns");
        invalidateAll();
      },
      onError: (err) => {
        toast.error(err.message || "Error al crear campaña");
      },
    }),
  );

  const updateMemberMutation = useMutation(
    trpc.campaigns.updateMemberStatus.mutationOptions({
      onSuccess: () => {
        toast.success("Estado de gestión actualizado");
        invalidateAll();
      },
      onError: (err) => {
        toast.error(err.message || "Error al actualizar miembro");
      },
    }),
  );

  const createQuoteMutation = useMutation(
    trpc.campaigns.createReplenishmentQuote.mutationOptions({
      onSuccess: (quote) => {
        toast.success(
          `Cotización ${quote?.quoteNumber ?? "generada"} lista para revisión`,
        );
        invalidateAll();
        router.push("/quotes");
      },
      onError: (err) => {
        toast.error(err.message || "Error al crear cotización");
      },
    }),
  );

  const exportAudienceMutation = useMutation(
    trpc.campaigns.exportAudience.mutationOptions({
      onSuccess: (data) => {
        const stamp = new Date().toISOString().slice(0, 10);
        if (data.mode === "hashed_ads_audience") {
          if (data.hashedRows.length === 0) {
            toast.warning(
              "No hay clientes con consentimiento activo (Opt-In Ads/Email) en este filtro",
            );
            return;
          }
          const csv = jsonToCsv(data.hashedRows, { includeBom: false });
          downloadBlob(
            new Blob([csv], { type: "text/csv;charset=utf-8;" }),
            `cendaro-audiencia-sha256-${stamp}.csv`,
          );
          toast.success(
            `Audiencia SHA-256 exportada (${data.count} registros sin PII en texto claro)`,
          );
          return;
        }

        if (data.internalRows.length === 0) {
          toast.warning(
            "No hay clientes elegibles para exportar en este filtro",
          );
          return;
        }
        const wb = jsonToWorkbook(data.internalRows, "Seguimiento Comercial");
        const ws = wb.Sheets["Seguimiento Comercial"];
        if (ws) autoFitColumns(ws, data.internalRows);
        const buf = workbookToBuffer(wb);
        downloadBlob(
          new Blob([buf as unknown as BlobPart], {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          }),
          `cendaro-lista-comercial-${stamp}.xlsx`,
        );
        toast.success(
          `Hoja comercial .xlsx descargada (${data.count} clientes)`,
        );
      },
      onError: (err) => {
        toast.error(err.message || "Error al exportar audiencia");
      },
    }),
  );

  const dualTotalLtv = useMemo(
    () => formatDualCurrency(kpis?.totalNetLtvUsd ?? 0, bcv.rate),
    [kpis?.totalNetLtvUsd, bcv.rate],
  );
  const dualAttributedRev = useMemo(
    () => formatDualCurrency(kpis?.attributedRevenueUsd ?? 0, bcv.rate),
    [kpis?.attributedRevenueUsd, bcv.rate],
  );

  const toggleTier = (tier: RfmTier) => {
    setSelectedTiers((prev) =>
      prev.includes(tier) ? prev.filter((t) => t !== tier) : [...prev, tier],
    );
  };

  const applySavedSegment = (rawFilter: unknown) => {
    const f = (rawFilter ?? {}) as Partial<MarketingSegmentFilter>;
    setSearch(f.search ?? "");
    setCohortClass(f.cohortClass ?? "all");
    setSelectedTiers(f.rfmTiers ?? []);
    setRequiredConsent(f.requiredConsentChannel ?? "all");
    setSelectedTagId(f.tagIds?.[0] ?? "all");
    setExcludeBlockedOverdue(f.excludeBlockedOverdue ?? true);
  };

  return (
    <div className="space-y-6 py-4 lg:py-8">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-foreground text-2xl font-medium tracking-tight">
            Marketing e Inteligencia Comercial 360°
          </h1>
          <p className="text-muted-foreground mt-1 max-w-3xl text-xs">
            Segmentación Dual-RFM sobre facturación real neta, radar de
            reposición con validación de stock, activación de compradores por
            contenedor, campañas internas con ROI atribuido y exportación
            cifrada SHA-256.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Can module="campaigns" action="update">
            <Button
              variant="outline"
              size="sm"
              disabled={refreshSnapshotMutation.isPending}
              onClick={() => refreshSnapshotMutation.mutate()}
              className="min-h-9 gap-1.5 text-xs"
            >
              <Icons.Refresh className="size-3.5" />
              Recalcular RFM
            </Button>
          </Can>
          <Can module="campaigns" action="export">
            <Button
              variant="outline"
              size="sm"
              disabled={exportAudienceMutation.isPending}
              onClick={() =>
                exportAudienceMutation.mutate({
                  mode: "internal_sales_list",
                  segmentFilter: activeFilter,
                })
              }
              className="min-h-9 gap-1.5 text-xs"
            >
              <Icons.Download className="size-3.5" />
              Exportar .XLSX
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={exportAudienceMutation.isPending}
              onClick={() =>
                exportAudienceMutation.mutate({
                  mode: "hashed_ads_audience",
                  segmentFilter: activeFilter,
                })
              }
              className="min-h-9 gap-1.5 text-xs"
            >
              <Icons.Policy className="size-3.5" />
              SHA-256 Ads .CSV
            </Button>
          </Can>
          <Can module="campaigns" action="create">
            <Button
              size="sm"
              onClick={() => {
                setActiveTab("campaigns");
                setShowNewCampaignForm(true);
              }}
              className="min-h-9 gap-1.5 text-xs font-medium"
            >
              <Icons.Add className="size-3.5" />
              Nueva Campaña
            </Button>
          </Can>
        </div>
      </div>

      {/* 4 Executive KPIs */}
      {isLoadingKpis ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="LTV Neto de Cartera"
            value={dualTotalLtv.usd}
            icon="TrendingUp"
            tone="success"
            sub={`${kpis?.activeBuyersCount ?? 0} compradores activos de ${kpis?.totalCustomers ?? 0}`}
          />
          <StatCard
            label="Clientes Campeones (RFM)"
            value={String(kpis?.championsCount ?? 0)}
            icon="Verified"
            tone="default"
            sub={`Consentimiento Opt-In activo: ${kpis?.optedInCount ?? 0}`}
          />
          <StatCard
            label="En Riesgo / No Perder"
            value={String(kpis?.atRiskCount ?? 0)}
            icon="Warning"
            tone={(kpis?.atRiskCount ?? 0) > 0 ? "warning" : "default"}
            sub="Prioridad de reactivación comercial"
          />
          <StatCard
            label="ROI Atribuido a Campañas"
            value={dualAttributedRev.usd}
            icon="Analytics"
            tone={(kpis?.attributedRevenueUsd ?? 0) > 0 ? "success" : "default"}
            sub={`${kpis?.attributedOrdersCount ?? 0} pedido(s) · ${kpis?.activeCampaignsCount ?? 0} campaña(s) activas`}
          />
        </div>
      )}

      {/* 4-Tab Bar */}
      <div className="border-border flex flex-wrap border-b">
        {(
          [
            {
              id: "segments",
              label: "Matriz Dual-RFM y Segmentos",
              count: profiles?.length ?? 0,
            },
            {
              id: "replenishment",
              label: "Radar de Reposición Inteligente",
              count: radarRows ? radarRows.length : null,
            },
            {
              id: "containers",
              label: "Activación por Contenedores",
              count: activeContainers ? activeContainers.length : null,
            },
            {
              id: "campaigns",
              label: "Campañas Internas y ROI",
              count: campaigns?.length ?? 0,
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

      {/* TAB 1: DUAL-RFM MATRIX & DECLARATIVE SEGMENTS */}
      {activeTab === "segments" && (
        <div className="space-y-5">
          {/* Filter & Segment Builder Card */}
          <div className="border-border bg-card space-y-4 border p-5">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-4">
                <label className="text-muted-foreground mb-1 block text-[11px] font-medium uppercase">
                  Buscar Cliente / RIF / Correo
                </label>
                <div className="relative">
                  <Icons.Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-4" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Nombre, J-12345678-9, teléfono..."
                    className="border-border bg-background text-foreground h-9 w-full border pr-3 pl-8 text-xs outline-none"
                  />
                </div>
              </div>

              <div className="md:col-span-3">
                <label className="text-muted-foreground mb-1 block text-[11px] font-medium uppercase">
                  Cohorte de Distribución
                </label>
                <select
                  value={cohortClass}
                  onChange={(e) =>
                    setCohortClass(
                      e.target.value as CustomerCohortClass | "all",
                    )
                  }
                  className="border-border bg-background text-foreground h-9 w-full border px-2.5 text-xs outline-none"
                >
                  <option value="all">Todas las cohortes (B2B + B2C)</option>
                  <option value="b2b_wholesale">
                    Mayoristas / Distribuidores (B2B)
                  </option>
                  <option value="b2c_retail">Detal / Mostrador (B2C)</option>
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="text-muted-foreground mb-1 block text-[11px] font-medium uppercase">
                  Filtro de Consentimiento
                </label>
                <select
                  value={requiredConsent}
                  onChange={(e) =>
                    setRequiredConsent(e.target.value as ConsentChannel | "all")
                  }
                  className="border-border bg-background text-foreground h-9 w-full border px-2.5 text-xs outline-none"
                >
                  <option value="all">
                    Cualquier estado de consentimiento
                  </option>
                  <option value="whatsapp">
                    Opt-In Seguimiento / Teléfono
                  </option>
                  <option value="email">Opt-In Correo Comercial</option>
                  <option value="ads_match">Opt-In Ads SHA-256</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="text-muted-foreground mb-1 block text-[11px] font-medium uppercase">
                  Etiqueta CRM
                </label>
                <select
                  value={selectedTagId}
                  onChange={(e) => setSelectedTagId(e.target.value)}
                  className="border-border bg-background text-foreground h-9 w-full border px-2.5 text-xs outline-none"
                >
                  <option value="all">Todas</option>
                  {(tags ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      #{t.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* RFM Tier Toggle Chips */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-muted-foreground mr-1 text-[11px] font-medium uppercase">
                  Segmento RFM:
                </span>
                {RFM_TIERS.map((tier) => {
                  const st = getStatus("rfmTier", tier);
                  const active = selectedTiers.includes(tier);
                  return (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => toggleTier(tier)}
                      className={`border px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-background text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {st.label}
                    </button>
                  );
                })}
                {selectedTiers.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedTiers([])}
                    className="text-muted-foreground hover:text-foreground px-2 py-1 text-xs underline"
                  >
                    Limpiar
                  </button>
                )}
              </div>

              <label className="text-muted-foreground flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={excludeBlockedOverdue}
                  onChange={(e) => setExcludeBlockedOverdue(e.target.checked)}
                  className="size-3.5"
                />
                <span>Ocultar clientes con mora vencida</span>
              </label>
            </div>

            {/* Saved Segments & Quick Actions */}
            <div className="border-border/60 flex flex-wrap items-center justify-between gap-3 border-t pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-muted-foreground text-[11px] font-medium uppercase">
                  Segmentos Guardados:
                </span>
                {(segments ?? []).length === 0 ? (
                  <span className="text-muted-foreground text-xs">
                    Ninguno guardado aún
                  </span>
                ) : (
                  (segments ?? []).map((seg) => (
                    <div
                      key={seg.id}
                      className="border-border bg-secondary/40 inline-flex items-center border text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => applySavedSegment(seg.filterDefinition)}
                        className="text-foreground hover:text-primary px-2.5 py-1 font-medium"
                      >
                        {seg.name}{" "}
                        <span className="text-muted-foreground font-mono text-[10px]">
                          ({seg.cachedMemberCount})
                        </span>
                      </button>
                      <Can module="campaigns" action="delete">
                        <button
                          type="button"
                          onClick={() =>
                            deleteSegmentMutation.mutate({ id: seg.id })
                          }
                          className="text-muted-foreground hover:text-destructive border-border border-l px-1.5 py-1"
                          title="Eliminar segmento"
                        >
                          <Icons.Close className="size-3" />
                        </button>
                      </Can>
                    </div>
                  ))
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Can module="campaigns" action="create">
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={newTagName}
                      onChange={(e) => setNewTagName(e.target.value)}
                      placeholder="Nueva etiqueta..."
                      className="border-border bg-background text-foreground h-8 w-32 border px-2 text-xs outline-none"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        !newTagName.trim() || createTagMutation.isPending
                      }
                      onClick={() =>
                        createTagMutation.mutate({
                          name: newTagName.trim(),
                          tone: "info",
                        })
                      }
                      className="h-8 text-xs"
                    >
                      + Tag
                    </Button>
                  </div>

                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={newSegmentName}
                      onChange={(e) => setNewSegmentName(e.target.value)}
                      placeholder="Nombre del segmento..."
                      className="border-border bg-background text-foreground h-8 w-40 border px-2 text-xs outline-none"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        !newSegmentName.trim() || saveSegmentMutation.isPending
                      }
                      onClick={() =>
                        saveSegmentMutation.mutate({
                          name: newSegmentName.trim(),
                          filterDefinition: activeFilter,
                        })
                      }
                      className="h-8 text-xs"
                    >
                      Guardar Filtro
                    </Button>
                  </div>

                  <Button
                    size="sm"
                    disabled={
                      createCampaignMutation.isPending ||
                      (profiles?.length ?? 0) === 0
                    }
                    onClick={() =>
                      createCampaignMutation.mutate({
                        name:
                          newSegmentName.trim() ||
                          `Campaña Segmentada (${new Date().toLocaleDateString("es-VE")})`,
                        objective: "general_commercial",
                        adHocFilter: activeFilter,
                      })
                    }
                    className="h-8 text-xs"
                  >
                    Activar Campaña ({profiles?.length ?? 0})
                  </Button>
                </Can>
              </div>
            </div>
          </div>

          {/* Customer Intelligence Table */}
          <div className="border-border bg-card border">
            {isLoadingProfiles ? (
              <div className="space-y-2 p-6">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full" />
                ))}
              </div>
            ) : !profiles || profiles.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  icon="Groups"
                  title="Sin clientes en este segmento"
                  description="Ajusta los filtros de cohorte, RFM o consentimiento para explorar la cartera."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-border bg-secondary/40 text-muted-foreground border-b uppercase">
                    <tr>
                      <th className="px-4 py-3 font-medium">
                        Cliente / Cohorte
                      </th>
                      <th className="px-4 py-3 font-medium">Nivel RFM</th>
                      <th className="px-4 py-3 text-right font-medium">
                        LTV Neto USD
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        Compras / AOV
                      </th>
                      <th className="px-4 py-3 font-medium">Recencia</th>
                      <th className="px-4 py-3 font-medium">
                        Política Crédito
                      </th>
                      <th className="px-4 py-3 font-medium">Etiquetas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-border divide-y">
                    {profiles.map((p) => {
                      const rfmSt = getStatus("rfmTier", p.rfmTier);
                      const gateSt = getStatus("creditGate", p.creditGate);
                      return (
                        <tr
                          key={p.customerId}
                          className="hover:bg-secondary/20"
                        >
                          <td className="px-4 py-3">
                            <Can
                              module="customers"
                              action="read"
                              fallback={
                                <span className="text-foreground font-medium">
                                  {p.name}
                                </span>
                              }
                            >
                              <Link
                                href={`/customers/${p.customerId}`}
                                className="text-primary font-medium hover:underline"
                              >
                                {p.name}
                              </Link>
                            </Can>
                            <p className="text-muted-foreground font-mono text-[10px]">
                              {p.cohortClass === "b2b_wholesale"
                                ? "B2B Mayorista"
                                : "B2C Detal"}
                              {p.city ? ` · ${p.city}` : ""}
                              {p.whatsappConsent === "opted_in"
                                ? " · Opt-In Tel"
                                : ""}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <StatusPill tone={rfmSt.tone}>
                              {rfmSt.label}
                            </StatusPill>
                            <span className="text-muted-foreground ml-1.5 font-mono text-[10px]">
                              {p.rfmRecency}-{p.rfmFrequency}-{p.rfmMonetary}
                            </span>
                          </td>
                          <td className="text-foreground px-4 py-3 text-right font-mono font-medium tabular-nums">
                            ${p.netLtvUsd.toFixed(2)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            <span className="text-foreground font-medium">
                              {p.completedOrdersCount}
                            </span>
                            <span className="text-muted-foreground block text-[10px]">
                              AOV ${p.aovUsd.toFixed(2)}
                            </span>
                          </td>
                          <td className="text-muted-foreground px-4 py-3 font-mono">
                            {p.daysSinceLastOrder !== null
                              ? `${p.daysSinceLastOrder}d`
                              : "—"}
                          </td>
                          <td className="px-4 py-3">
                            <StatusPill tone={gateSt.tone}>
                              {gateSt.label}
                            </StatusPill>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1">
                              {p.tags.map((t) => (
                                <StatusPill
                                  key={t.id}
                                  tone={(t.tone || "info") as StatusTone}
                                >
                                  #{t.name}
                                </StatusPill>
                              ))}
                              {tags && tags.length > 0 && (
                                <Can module="campaigns" action="update">
                                  <select
                                    value=""
                                    onChange={(e) => {
                                      if (!e.target.value) return;
                                      toggleTagMutation.mutate({
                                        customerId: p.customerId,
                                        tagId: e.target.value,
                                      });
                                    }}
                                    className="border-border bg-background text-muted-foreground h-6 border px-1 text-[10px]"
                                  >
                                    <option value="">+Tag</option>
                                    {tags.map((tg) => (
                                      <option key={tg.id} value={tg.id}>
                                        {tg.name}
                                      </option>
                                    ))}
                                  </select>
                                </Can>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: STOCK-AWARE REPLENISHMENT RADAR */}
      {activeTab === "replenishment" && (
        <div className="space-y-4">
          <div className="border-border bg-card flex flex-wrap items-center justify-between gap-3 border p-4">
            <div>
              <h2 className="text-foreground text-sm font-medium">
                Radar Predictivo de Recompra Ponderado por Unidades
              </h2>
              <p className="text-muted-foreground text-xs">
                Detecta clientes recurrentes cuyo inventario estimado del último
                pedido alcanzó &gt;=80% de agotamiento y verifica existencia en
                almacén.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-muted-foreground flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={includeOutOfStock}
                  onChange={(e) => setIncludeOutOfStock(e.target.checked)}
                  className="size-3.5"
                />
                <span>Mostrar también SKUs agotados</span>
              </label>
              <Can module="campaigns" action="create">
                <Button
                  size="sm"
                  disabled={
                    createCampaignMutation.isPending ||
                    !radarRows ||
                    radarRows.length === 0
                  }
                  onClick={() => {
                    const uniqueCustomers = [
                      ...new Set((radarRows ?? []).map((r) => r.customerId)),
                    ];
                    createCampaignMutation.mutate({
                      name: `Reposición Activa (${new Date().toLocaleDateString("es-VE")})`,
                      objective: "replenishment",
                      explicitCustomerIds: uniqueCustomers,
                    });
                  }}
                  className="h-8 text-xs"
                >
                  Crear Campaña de Reposición
                </Button>
              </Can>
            </div>
          </div>

          <div className="border-border bg-card border">
            {isLoadingRadar ? (
              <div className="space-y-2 p-6">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full" />
                ))}
              </div>
            ) : !radarRows || radarRows.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  icon="Schedule"
                  title="Sin alertas de reposición pendientes hoy"
                  description="Aparecerán oportunidades automáticamente cuando un cliente acumule al menos 2 compras de un mismo SKU en stock y supere el 80% de su ciclo estimado."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-border bg-secondary/40 text-muted-foreground border-b uppercase">
                    <tr>
                      <th className="px-4 py-3 font-medium">Cliente</th>
                      <th className="px-4 py-3 font-medium">SKU / Producto</th>
                      <th className="px-4 py-3 font-medium">
                        Agotamiento Estimado
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        Stock Disponible
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        Sugerido
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        Acción
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-border divide-y">
                    {radarRows.map((op) => {
                      const rfmSt = getStatus("rfmTier", op.rfmTier);
                      return (
                        <tr
                          key={`${op.customerId}:${op.productId}`}
                          className="hover:bg-secondary/20"
                        >
                          <td className="px-4 py-3">
                            <p className="text-foreground font-medium">
                              {op.customerName}
                            </p>
                            <div className="mt-0.5 flex items-center gap-1.5">
                              <StatusPill tone={rfmSt.tone}>
                                {rfmSt.label}
                              </StatusPill>
                              {op.customerPhone && (
                                <span className="text-muted-foreground font-mono text-[10px]">
                                  {op.customerPhone}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <p className="text-foreground font-medium">
                              {op.productName}
                            </p>
                            <p className="text-muted-foreground font-mono text-[10px]">
                              {op.sku} · {op.purchaseCount} compras previas
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <StatusPill
                              tone={
                                op.metrics.depletionPct >= 100
                                  ? "orange"
                                  : "warning"
                              }
                            >
                              {Math.round(op.metrics.depletionPct)}% consumido
                            </StatusPill>
                            <p className="text-muted-foreground mt-0.5 font-mono text-[10px]">
                              Ciclo ~{op.metrics.estimatedCycleDays}d · hace{" "}
                              {Math.round(op.metrics.daysSinceLastPurchase)}d
                            </p>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            <StatusPill
                              tone={
                                op.stockStatus === "ready_in_stock"
                                  ? "success"
                                  : op.stockStatus === "low_stock"
                                    ? "warning"
                                    : "destructive"
                              }
                            >
                              {op.inStockUnits} un.
                            </StatusPill>
                          </td>
                          <td className="text-foreground px-4 py-3 text-right font-mono tabular-nums">
                            {op.recommendedQuantity} x $
                            {op.suggestedUnitPriceUsd.toFixed(2)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Can
                              module="orders"
                              action="create"
                              fallback={
                                <span className="text-muted-foreground text-[11px]">
                                  Vía Campaña
                                </span>
                              }
                            >
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  createQuoteMutation.isPending ||
                                  op.inStockUnits <= 0
                                }
                                onClick={() =>
                                  createQuoteMutation.mutate({
                                    customerId: op.customerId,
                                    items: [
                                      {
                                        productId: op.productId,
                                        quantity: op.recommendedQuantity,
                                        unitPrice: op.suggestedUnitPriceUsd,
                                      },
                                    ],
                                  })
                                }
                                className="h-8 text-xs"
                              >
                                Generar Cotización
                              </Button>
                            </Can>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: CONTAINER-ARRIVAL BUYER ACTIVATION */}
      {activeTab === "containers" && (
        <div className="space-y-4">
          <div className="border-border bg-card flex flex-col gap-3 border p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
              <span className="text-muted-foreground text-xs font-medium uppercase">
                Contenedor en Arribo / Recepción:
              </span>
              <select
                value={effectiveContainerId}
                onChange={(e) => setSelectedContainerId(e.target.value)}
                className="border-border bg-background text-foreground h-9 max-w-md border px-3 font-mono text-xs outline-none"
              >
                {!activeContainers || activeContainers.length === 0 ? (
                  <option value="">Sin contenedores activos</option>
                ) : (
                  activeContainers.map((c) => {
                    const st = getStatus("container", c.status);
                    return (
                      <option key={c.id} value={c.id}>
                        {c.containerNumber} — {st.label} (
                        {c.packingListItemCount} ítems)
                      </option>
                    );
                  })
                )}
              </select>
            </div>

            {containerMatch && containerMatch.buyers.length > 0 && (
              <Can module="campaigns" action="create">
                <Button
                  size="sm"
                  disabled={createCampaignMutation.isPending}
                  onClick={() =>
                    createCampaignMutation.mutate({
                      name: `Arribo Contenedor ${containerMatch.container.containerNumber}`,
                      objective: "container_arrival",
                      targetContainerId: containerMatch.container.id,
                    })
                  }
                  className="h-9 gap-1.5 text-xs"
                >
                  <Icons.DirectionsBoat className="size-4" />
                  Crear Campaña de Arribo ({containerMatch.buyers.length})
                </Button>
              </Can>
            )}
          </div>

          <div className="border-border bg-card border">
            {isLoadingContainerMatch ? (
              <div className="space-y-2 p-6">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : !containerMatch || containerMatch.buyers.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  icon="DirectionsBoat"
                  title="Sin compradores históricos emparejados"
                  description="Selecciona un contenedor con SKUs vinculados al catálogo para listar a los clientes que ya compran esos productos o categorías."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-border bg-secondary/40 text-muted-foreground border-b uppercase">
                    <tr>
                      <th className="px-4 py-3 font-medium">Comprador</th>
                      <th className="px-4 py-3 font-medium">Nivel RFM</th>
                      <th className="px-4 py-3 text-right font-medium">
                        SKUs Exactos
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        Categorías Afines
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        Afinidad
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        LTV Neto USD
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-border divide-y">
                    {containerMatch.buyers.map((b) => {
                      const rfmSt = getStatus("rfmTier", b.rfmTier);
                      return (
                        <tr
                          key={b.customerId}
                          className="hover:bg-secondary/20"
                        >
                          <td className="px-4 py-3">
                            <p className="text-foreground font-medium">
                              {b.name}
                            </p>
                            <p className="text-muted-foreground font-mono text-[10px]">
                              {b.phone ?? b.email ?? b.customerType}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <StatusPill tone={rfmSt.tone}>
                              {rfmSt.label}
                            </StatusPill>
                          </td>
                          <td className="text-foreground px-4 py-3 text-right font-mono font-medium tabular-nums">
                            {b.exactProductMatches}
                          </td>
                          <td className="text-muted-foreground px-4 py-3 text-right font-mono tabular-nums">
                            {b.categoryMatches}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <StatusPill tone="info">
                              {b.affinityScore} pts
                            </StatusPill>
                          </td>
                          <td className="text-foreground px-4 py-3 text-right font-mono font-medium tabular-nums">
                            ${b.netLtvUsd.toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: INTERNAL CAMPAIGNS, CALL LISTS & CLOSED-LOOP ROI */}
      {activeTab === "campaigns" && (
        <div className="space-y-5">
          {showNewCampaignForm && (
            <Can module="campaigns" action="create">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!campaignName.trim()) return;
                  createCampaignMutation.mutate({
                    name: campaignName.trim(),
                    objective: campaignObjective,
                    adHocFilter: activeFilter,
                    notes: campaignNotes.trim() || undefined,
                  });
                }}
                className="border-border bg-card space-y-4 border p-5"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-foreground text-sm font-medium">
                    Nueva Campaña Interna con Atribución de Ingresos
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowNewCampaignForm(false)}
                    className="text-muted-foreground hover:text-foreground text-xs"
                  >
                    Cerrar
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="text-muted-foreground mb-1 block text-[11px] uppercase">
                      Nombre de la Campaña
                    </label>
                    <input
                      type="text"
                      required
                      value={campaignName}
                      onChange={(e) => setCampaignName(e.target.value)}
                      placeholder="Ej. Preventa Mayoristas Q4"
                      className="border-border bg-background text-foreground h-9 w-full border px-3 text-xs outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-muted-foreground mb-1 block text-[11px] uppercase">
                      Objetivo Comercial
                    </label>
                    <select
                      value={campaignObjective}
                      onChange={(e) =>
                        setCampaignObjective(
                          e.target.value as CampaignObjective,
                        )
                      }
                      className="border-border bg-background text-foreground h-9 w-full border px-2.5 text-xs outline-none"
                    >
                      {CAMPAIGN_OBJECTIVES.map((obj) => (
                        <option key={obj} value={obj}>
                          {OBJECTIVE_LABELS[obj]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-muted-foreground mb-1 block text-[11px] uppercase">
                      Notas / Guion de Venta
                    </label>
                    <input
                      type="text"
                      value={campaignNotes}
                      onChange={(e) => setCampaignNotes(e.target.value)}
                      placeholder="Condiciones comerciales sugeridas..."
                      className="border-border bg-background text-foreground h-9 w-full border px-3 text-xs outline-none"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-muted-foreground text-xs">
                    Se poblará con los{" "}
                    <strong className="text-foreground font-medium">
                      {profiles?.length ?? 0}
                    </strong>{" "}
                    clientes del filtro activo (excluyendo mora vencida).
                  </span>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={
                      createCampaignMutation.isPending || !campaignName.trim()
                    }
                    className="h-9 text-xs"
                  >
                    Crear Campaña y Lista de Gestión
                  </Button>
                </div>
              </form>
            </Can>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Campaigns List */}
            <div className="border-border bg-card border lg:col-span-5">
              <div className="border-border border-b p-4">
                <h2 className="text-foreground text-sm font-medium">
                  Campañas Registradas ({campaigns?.length ?? 0})
                </h2>
              </div>
              {isLoadingCampaigns ? (
                <div className="space-y-2 p-4">
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-16 w-full" />
                </div>
              ) : !campaigns || campaigns.length === 0 ? (
                <div className="p-8">
                  <EmptyState
                    icon="Assignment"
                    title="Sin campañas creadas"
                    description="Crea una campaña desde un segmento RFM, el radar de reposición o un contenedor en arribo."
                  />
                </div>
              ) : (
                <div className="divide-border max-h-135 divide-y overflow-y-auto">
                  {campaigns.map((c) => {
                    const isSelected = c.id === effectiveCampaignId;
                    const st = getStatus("campaignStatus", c.status);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedCampaignId(c.id)}
                        className={`w-full p-4 text-left transition-colors ${
                          isSelected
                            ? "bg-primary/8 border-primary border-l-2"
                            : "hover:bg-secondary/30"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground font-mono text-[11px]">
                            {c.code}
                          </span>
                          <StatusPill tone={st.tone}>{st.label}</StatusPill>
                        </div>
                        <p className="text-foreground mt-1 text-sm font-medium">
                          {c.name}
                        </p>
                        <p className="text-muted-foreground mt-0.5 text-xs">
                          {(OBJECTIVE_LABELS as Record<string, string>)[
                            c.objective
                          ] ?? c.objective}
                        </p>
                        <div className="mt-2.5 flex items-center justify-between font-mono text-xs">
                          <span className="text-muted-foreground">
                            {c.memberCount} miembros
                          </span>
                          <span className="text-foreground font-medium tabular-nums">
                            {c.attributedOrdersCount} ped. · $
                            {Number(c.attributedRevenueUsd).toFixed(2)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Selected Campaign Call List & Export */}
            <div className="border-border bg-card border lg:col-span-7">
              {isLoadingCampaignDetail ? (
                <div className="space-y-3 p-6">
                  <Skeleton className="h-10 w-1/2" />
                  <Skeleton className="h-48 w-full" />
                </div>
              ) : !campaignDetail ? (
                <div className="text-muted-foreground p-8 text-center text-xs">
                  Selecciona una campaña a la izquierda para gestionar su lista
                  de seguimiento y exportar audiencias.
                </div>
              ) : (
                <div>
                  <div className="border-border flex flex-wrap items-start justify-between gap-3 border-b p-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-primary font-mono text-xs font-medium">
                          {campaignDetail.campaign.code}
                        </span>
                        <h3 className="text-foreground text-sm font-medium">
                          {campaignDetail.campaign.name}
                        </h3>
                      </div>
                      <p className="text-muted-foreground mt-0.5 font-mono text-[11px]">
                        Ingresos cerrados atribuidos: $
                        {Number(
                          campaignDetail.campaign.attributedRevenueUsd,
                        ).toFixed(2)}{" "}
                        ({campaignDetail.campaign.attributedOrdersCount}{" "}
                        pedidos)
                      </p>
                    </div>
                    <Can module="campaigns" action="export">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={exportAudienceMutation.isPending}
                          onClick={() =>
                            exportAudienceMutation.mutate({
                              mode: "internal_sales_list",
                              campaignId: campaignDetail.campaign.id,
                            })
                          }
                          className="h-8 text-xs"
                        >
                          Hoja Llamadas .XLSX
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={exportAudienceMutation.isPending}
                          onClick={() =>
                            exportAudienceMutation.mutate({
                              mode: "hashed_ads_audience",
                              campaignId: campaignDetail.campaign.id,
                            })
                          }
                          className="h-8 text-xs"
                        >
                          Google/Meta SHA-256
                        </Button>
                      </div>
                    </Can>
                  </div>

                  {campaignDetail.members.length === 0 ? (
                    <div className="text-muted-foreground p-6 text-center text-xs">
                      Esta campaña no tiene miembros asignados.
                    </div>
                  ) : (
                    <div className="max-h-120 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-border bg-secondary/40 text-muted-foreground border-b uppercase">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Cliente</th>
                            <th className="px-4 py-2.5 font-medium">
                              Contacto
                            </th>
                            <th className="px-4 py-2.5 font-medium">Estado</th>
                            <th className="px-4 py-2.5 text-right font-medium">
                              Gestión
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-border divide-y">
                          {campaignDetail.members.map((m) => {
                            const memSt = getStatus(
                              "campaignMember",
                              m.actionStatus,
                            );
                            return (
                              <tr key={m.id} className="hover:bg-secondary/20">
                                <td className="px-4 py-2.5">
                                  <p className="text-foreground font-medium">
                                    {m.customerName}
                                  </p>
                                  <span className="text-muted-foreground font-mono text-[10px]">
                                    {m.customerType}
                                  </span>
                                </td>
                                <td className="text-muted-foreground px-4 py-2.5 font-mono text-[11px]">
                                  {m.customerPhone ?? m.customerEmail ?? "—"}
                                </td>
                                <td className="px-4 py-2.5">
                                  <StatusPill tone={memSt.tone}>
                                    {memSt.label}
                                  </StatusPill>
                                </td>
                                <td className="px-4 py-2.5 text-right">
                                  <Can
                                    module="campaigns"
                                    action="update"
                                    fallback={
                                      <span className="text-muted-foreground text-[11px]">
                                        Solo lectura
                                      </span>
                                    }
                                  >
                                    <select
                                      value={m.actionStatus}
                                      disabled={updateMemberMutation.isPending}
                                      onChange={(e) =>
                                        updateMemberMutation.mutate({
                                          memberId: m.id,
                                          actionStatus: e.target
                                            .value as CampaignMemberActionStatus,
                                        })
                                      }
                                      className="border-border bg-background text-foreground h-7 border px-2 text-xs outline-none"
                                    >
                                      {CAMPAIGN_MEMBER_ACTION_STATUSES.map(
                                        (stKey) => (
                                          <option key={stKey} value={stKey}>
                                            {
                                              getStatus("campaignMember", stKey)
                                                .label
                                            }
                                          </option>
                                        ),
                                      )}
                                    </select>
                                  </Can>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
