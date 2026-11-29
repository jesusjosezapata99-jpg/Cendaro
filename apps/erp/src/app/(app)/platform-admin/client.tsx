"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import type { StatusTone } from "@cendaro/ui/status-pill";
import type { LeadStatus } from "@cendaro/validators";
import { Button, Input } from "@cendaro/ui";
import { Icons } from "@cendaro/ui/icons";
import { StatusPill } from "@cendaro/ui/status-pill";

import { PageHeader } from "~/components/page-header";
import { Skeleton } from "~/components/skeleton";
import { StatCard } from "~/components/stat-card";
import { useTRPC } from "~/trpc/client";

type TabId = "leads" | "workspaces" | "outbox";

const LEAD_STATUS_META: Record<
  LeadStatus,
  { label: string; tone: StatusTone }
> = {
  new: { label: "Nuevo", tone: "info" },
  contacted: { label: "Contactado", tone: "warning" },
  qualified: { label: "Calificado", tone: "default" },
  converted: { label: "Convertido", tone: "success" },
  archived: { label: "Archivado", tone: "neutral" },
};

const INTENT_LABELS: Record<string, string> = {
  diagnosis: "Diagnóstico 30m",
  plan_starter: "Plan Starter",
  plan_pro: "Plan Pro",
  plan_enterprise: "Plan Empresa",
  workspace_upgrade: "Upgrade desde App",
  general: "Consulta General",
};

const OUTBOX_STATUS_META: Record<string, { label: string; tone: StatusTone }> =
  {
    queued_no_provider: { label: "Registrado (Sin SMTP/Resend)", tone: "info" },
    sent: { label: "Enviado (Resend)", tone: "success" },
    failed: { label: "Error de envío", tone: "destructive" },
  };

function buildWhatsAppHref(
  phone: string | null,
  companyName: string,
): string | null {
  if (!phone) return null;
  let digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("0") && digits.length === 11) {
    digits = `58${digits.slice(1)}`;
  }
  if (digits.length < 10) return null;
  const text = encodeURIComponent(
    `Hola, te escribimos del equipo comercial de Cendaro ERP respecto a tu solicitud para ${companyName}.`,
  );
  return `https://wa.me/${digits}?text=${text}`;
}

export default function PlatformAdminClient() {
  const trpc = useTRPC();
  const qc = useQueryClient();

  const [tab, setTab] = useState<TabId>("leads");
  const [leadStatusFilter, setLeadStatusFilter] = useState<LeadStatus | "all">(
    "all",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [editingLeadId, setEditingLeadId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState("");

  const { data: access, isLoading: loadingAccess } = useQuery(
    trpc.platformAdmin.accessStatus.queryOptions(),
  );

  const overviewOptions = trpc.platformAdmin.overview.queryOptions(
    leadStatusFilter === "all" ? undefined : { leadStatus: leadStatusFilter },
    {
      enabled: Boolean(access?.isSuperAdmin),
    },
  );

  const {
    data: overview,
    isLoading: loadingOverview,
    refetch,
  } = useQuery(overviewOptions);

  const updateLeadMutation = useMutation(
    trpc.platformAdmin.updateLead.mutationOptions({
      onSuccess: () => {
        toast.success("Prospecto actualizado");
        setEditingLeadId(null);
        void qc.invalidateQueries({ queryKey: [["platformAdmin"]] });
      },
      onError: (err) => {
        toast.error(err.message || "Error al actualizar prospecto");
      },
    }),
  );

  const activatePlanMutation = useMutation(
    trpc.platformAdmin.activateWorkspacePlan.mutationOptions({
      onSuccess: (res) => {
        toast.success(
          `Plan ${res.plan.toUpperCase()} activado correctamente (${res.maxUsers === -1 ? "usuarios ilimitados" : `${res.maxUsers} usuarios`})`,
        );
        void qc.invalidateQueries({ queryKey: [["platformAdmin"]] });
        void qc.invalidateQueries({ queryKey: [["workspace"]] });
      },
      onError: (err) => {
        toast.error(err.message || "No se pudo cambiar el plan del workspace");
      },
    }),
  );

  const filteredLeads = useMemo(() => {
    const rows = overview?.leads ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (lead) =>
        lead.companyName.toLowerCase().includes(q) ||
        lead.fullName.toLowerCase().includes(q) ||
        lead.email.toLowerCase().includes(q) ||
        (lead.rif ?? "").toLowerCase().includes(q),
    );
  }, [overview?.leads, searchQuery]);

  const filteredWorkspaces = useMemo(() => {
    const rows = overview?.workspaces ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (ws) =>
        ws.name.toLowerCase().includes(q) ||
        ws.slug.toLowerCase().includes(q) ||
        (ws.ownerEmail ?? "").toLowerCase().includes(q),
    );
  }, [overview?.workspaces, searchQuery]);

  if (loadingAccess) {
    return (
      <div className="space-y-6 py-4 lg:py-8">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="border-border h-44 w-full border" />
      </div>
    );
  }

  if (!access?.isSuperAdmin) {
    return (
      <div className="space-y-6 py-4 lg:py-8">
        <PageHeader
          title="Consola de Plataforma Cendaro"
          description="Panel exclusivo para administración comercial y activación de planes"
        />
        <div className="border-border bg-card max-w-2xl space-y-4 border p-6">
          <div className="flex items-center gap-2.5">
            <Icons.Lock className="text-foreground size-5 shrink-0" />
            <h2 className="text-foreground text-base font-medium">
              Acceso restringido a operadores autorizados
            </h2>
          </div>
          <p className="text-muted-foreground text-xs leading-relaxed">
            {access?.configured
              ? "Tu correo actual no está incluido en la lista de operadores autorizados (SUPER_ADMIN_EMAILS)."
              : "La variable de entorno SUPER_ADMIN_EMAILS aún no está configurada en el servidor. Agrégala en Vercel / .env.local con tu correo electrónico para habilitar esta consola."}
          </p>
          <div className="pt-1">
            <Button variant="outline" asChild className="h-9 text-xs">
              <Link href="/settings">Volver a Configuración</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const totalLeads =
    (overview?.leadCounts.new ?? 0) +
    (overview?.leadCounts.contacted ?? 0) +
    (overview?.leadCounts.qualified ?? 0) +
    (overview?.leadCounts.converted ?? 0) +
    (overview?.leadCounts.archived ?? 0);

  const totalWorkspaces =
    (overview?.planCounts.starter ?? 0) +
    (overview?.planCounts.pro ?? 0) +
    (overview?.planCounts.enterprise ?? 0);

  return (
    <div className="space-y-6 py-4 lg:py-8">
      <PageHeader
        title="Consola Comercial & Plataforma"
        description="Control central de prospectos B2B, activación manual de planes (Starter / Pro / Empresa) y bandeja transaccional"
        actions={
          <div className="flex items-center gap-2">
            <StatusPill
              tone={overview?.emailProviderLive ? "success" : "warning"}
            >
              {overview?.emailProviderLive
                ? "Resend Activo"
                : "Modo Outbox DB (Sin proveedor SMTP)"}
            </StatusPill>
            <Button
              variant="outline"
              onClick={() => void refetch()}
              className="h-9 text-xs font-medium"
            >
              <Icons.Refresh className="mr-1.5 size-3.5" />
              Actualizar
            </Button>
          </div>
        }
      />

      {/* KPI Summary */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Prospectos Nuevos"
          value={loadingOverview ? "—" : (overview?.leadCounts.new ?? 0)}
          icon="Mail"
          tone="primary"
          sub={`${totalLeads} prospectos totales`}
        />
        <StatCard
          label="Empresas Activas"
          value={loadingOverview ? "—" : totalWorkspaces}
          icon="Business"
          tone="default"
          sub={`Starter: ${overview?.planCounts.starter ?? 0} · Pro: ${overview?.planCounts.pro ?? 0} · Empresa: ${overview?.planCounts.enterprise ?? 0}`}
        />
        <StatCard
          label="Leads Convertidos"
          value={loadingOverview ? "—" : (overview?.leadCounts.converted ?? 0)}
          icon="Verified"
          tone="success"
          sub={`Calificados: ${overview?.leadCounts.qualified ?? 0}`}
        />
        <StatCard
          label="Bandeja de Correo"
          value={
            loadingOverview
              ? "—"
              : (overview?.outboxCounts.sent ?? 0) +
                (overview?.outboxCounts.queued_no_provider ?? 0)
          }
          icon="Chat"
          tone={
            (overview?.outboxCounts.failed ?? 0) > 0 ? "destructive" : "default"
          }
          sub={`Enviados: ${overview?.outboxCounts.sent ?? 0} · En cola DB: ${overview?.outboxCounts.queued_no_provider ?? 0} · Fallidos: ${overview?.outboxCounts.failed ?? 0}`}
        />
      </div>

      {/* Tabs & Search Bar */}
      <div className="border-border bg-card flex flex-col gap-3 border p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant={tab === "leads" ? "default" : "outline"}
            size="sm"
            onClick={() => setTab("leads")}
            className="h-8 text-xs font-medium"
          >
            Prospectos ({totalLeads})
          </Button>
          <Button
            type="button"
            variant={tab === "workspaces" ? "default" : "outline"}
            size="sm"
            onClick={() => setTab("workspaces")}
            className="h-8 text-xs font-medium"
          >
            Empresas / Planes ({totalWorkspaces})
          </Button>
          <Button
            type="button"
            variant={tab === "outbox" ? "default" : "outline"}
            size="sm"
            onClick={() => setTab("outbox")}
            className="h-8 text-xs font-medium"
          >
            Bandeja Email ({overview?.outbox.length ?? 0})
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tab === "leads" ? (
            <select
              aria-label="Filtrar estado de prospecto"
              value={leadStatusFilter}
              onChange={(e) =>
                setLeadStatusFilter(e.target.value as LeadStatus | "all")
              }
              className="border-border bg-background text-foreground h-8 border px-2.5 text-xs"
            >
              <option value="all">Todos los estados</option>
              <option value="new">Nuevos</option>
              <option value="contacted">Contactados</option>
              <option value="qualified">Calificados</option>
              <option value="converted">Convertidos</option>
              <option value="archived">Archivados</option>
            </select>
          ) : null}

          {tab !== "outbox" ? (
            <div className="relative w-full sm:w-64">
              <Icons.Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar empresa, RIF o correo…"
                className="h-8 pl-8 text-xs"
              />
            </div>
          ) : null}
        </div>
      </div>

      {/* Tab 1: Commercial Leads */}
      {tab === "leads" && (
        <div className="space-y-3">
          {loadingOverview ? (
            <Skeleton className="border-border h-48 w-full border" />
          ) : filteredLeads.length === 0 ? (
            <div className="border-border bg-card border p-8 text-center text-xs">
              <p className="text-foreground font-medium">
                No hay solicitudes comerciales en esta vista
              </p>
              <p className="text-muted-foreground mt-1">
                Los formularios enviados desde /contacto y las solicitudes de
                ampliación de plan en /settings aparecerán aquí en tiempo real.
              </p>
            </div>
          ) : (
            filteredLeads.map((lead) => {
              const statusMeta = LEAD_STATUS_META[lead.status];
              const waHref = buildWhatsAppHref(lead.phone, lead.companyName);
              const isEditing = editingLeadId === lead.id;

              return (
                <div
                  key={lead.id}
                  className="border-border bg-card space-y-3 border p-5"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-foreground text-sm font-medium">
                          {lead.companyName}
                        </h3>
                        {lead.rif ? (
                          <span className="border-border bg-background text-muted-foreground border px-1.5 py-0.5 font-mono text-[11px]">
                            {lead.rif}
                          </span>
                        ) : null}
                        <StatusPill tone={statusMeta.tone}>
                          {statusMeta.label}
                        </StatusPill>
                        <StatusPill tone="default">
                          {INTENT_LABELS[lead.intent] ?? lead.intent}
                        </StatusPill>
                      </div>
                      <p className="text-muted-foreground text-xs">
                        Contacto:{" "}
                        <span className="text-foreground font-medium">
                          {lead.fullName}
                        </span>{" "}
                        · {lead.email}
                        {lead.phone ? ` · ${lead.phone}` : ""}
                      </p>
                      <p className="text-muted-foreground font-mono text-[11px]">
                        Recibido:{" "}
                        {new Date(lead.createdAt).toLocaleString("es-VE")}
                        {lead.teamSize ? ` · Equipo: ${lead.teamSize}` : ""}
                        {lead.approxSkus ? ` · SKUs: ${lead.approxSkus}` : ""}
                        {lead.currentTools
                          ? ` · Sistema actual: ${lead.currentTools}`
                          : ""}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {waHref ? (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="border-border bg-background hover:bg-muted/40 text-foreground inline-flex h-8 items-center gap-1.5 border px-2.5 text-xs font-medium transition-colors"
                        >
                          <Icons.Chat className="size-3.5" />
                          WhatsApp
                        </a>
                      ) : null}

                      <select
                        aria-label="Cambiar estado del prospecto"
                        value={lead.status}
                        disabled={updateLeadMutation.isPending}
                        onChange={(e) =>
                          updateLeadMutation.mutate({
                            leadId: lead.id,
                            status: e.target.value as LeadStatus,
                          })
                        }
                        className="border-border bg-background text-foreground h-8 border px-2 text-xs"
                      >
                        <option value="new">Nuevo</option>
                        <option value="contacted">Contactado</option>
                        <option value="qualified">Calificado</option>
                        <option value="converted">Convertido</option>
                        <option value="archived">Archivado</option>
                      </select>

                      {lead.workspaceId ? (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={activatePlanMutation.isPending}
                            onClick={() => {
                              if (!lead.workspaceId) return;
                              activatePlanMutation.mutate({
                                workspaceId: lead.workspaceId,
                                plan: "pro",
                                linkedLeadId: lead.id,
                              });
                            }}
                            className="h-8 text-xs font-medium"
                          >
                            Activar Pro
                          </Button>
                          <Button
                            size="sm"
                            disabled={activatePlanMutation.isPending}
                            onClick={() => {
                              if (!lead.workspaceId) return;
                              activatePlanMutation.mutate({
                                workspaceId: lead.workspaceId,
                                plan: "enterprise",
                                linkedLeadId: lead.id,
                              });
                            }}
                            className="h-8 text-xs font-medium"
                          >
                            Activar Empresa
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {lead.message ? (
                    <div className="border-border bg-background border p-3 text-xs leading-relaxed">
                      <span className="text-muted-foreground block text-[10px] font-medium tracking-wider uppercase">
                        Mensaje del cliente
                      </span>
                      <p className="text-foreground mt-1 whitespace-pre-wrap">
                        {lead.message}
                      </p>
                    </div>
                  ) : null}

                  {/* Founder CRM Notes */}
                  <div className="border-border flex flex-col gap-2 border-t pt-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                    {isEditing ? (
                      <div className="flex w-full flex-col gap-2 sm:flex-row">
                        <Input
                          value={notesDraft}
                          onChange={(e) => setNotesDraft(e.target.value)}
                          placeholder="Notas internas de seguimiento comercial, acuerdo de pago o migración…"
                          className="h-8 flex-1 text-xs"
                        />
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            disabled={updateLeadMutation.isPending}
                            onClick={() =>
                              updateLeadMutation.mutate({
                                leadId: lead.id,
                                status: lead.status,
                                ownerNotes: notesDraft,
                              })
                            }
                            className="h-8 text-xs"
                          >
                            Guardar nota
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setEditingLeadId(null)}
                            className="h-8 text-xs"
                          >
                            Cancelar
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="text-muted-foreground">
                          {lead.ownerNotes ? (
                            <>
                              <span className="text-foreground font-medium">
                                Nota interna:
                              </span>{" "}
                              {lead.ownerNotes}
                            </>
                          ) : (
                            "Sin notas internas registradas."
                          )}
                        </p>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditingLeadId(lead.id);
                            setNotesDraft(lead.ownerNotes ?? "");
                          }}
                          className="h-7 text-xs"
                        >
                          <Icons.Edit className="mr-1 size-3" />
                          {lead.ownerNotes ? "Editar nota" : "Agregar nota"}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Tab 2: Workspaces & 1-Click Plan Switcher */}
      {tab === "workspaces" && (
        <div className="border-border bg-card divide-border divide-y border">
          {loadingOverview ? (
            <div className="p-6">
              <Skeleton className="h-32 w-full" />
            </div>
          ) : filteredWorkspaces.length === 0 ? (
            <div className="p-8 text-center text-xs">
              <p className="text-muted-foreground">
                No se encontraron empresas con ese criterio.
              </p>
            </div>
          ) : (
            filteredWorkspaces.map((ws) => (
              <div
                key={ws.id}
                className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-foreground text-sm font-medium">
                      {ws.name}
                    </span>
                    <span className="text-muted-foreground font-mono text-[11px]">
                      /{ws.slug}
                    </span>
                    <StatusPill
                      tone={
                        ws.plan === "enterprise"
                          ? "success"
                          : ws.plan === "pro"
                            ? "info"
                            : "default"
                      }
                    >
                      {ws.plan.toUpperCase()}
                    </StatusPill>
                  </div>
                  <p className="text-muted-foreground text-xs">
                    Propietario: {ws.ownerName ?? "—"} (
                    {ws.ownerEmail ?? "sin correo"}) · Miembros activos:{" "}
                    <span className="text-foreground font-mono">
                      {ws.activeMembers} /{" "}
                      {ws.maxUsers === -1 || ws.maxUsers === null
                        ? "∞"
                        : ws.maxUsers}
                    </span>{" "}
                    · Productos:{" "}
                    <span className="text-foreground font-mono">
                      {ws.productCount}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(["starter", "pro", "enterprise"] as const).map(
                    (targetPlan) => {
                      const isCurrent = ws.plan === targetPlan;
                      return (
                        <Button
                          key={targetPlan}
                          size="sm"
                          variant={isCurrent ? "default" : "outline"}
                          disabled={isCurrent || activatePlanMutation.isPending}
                          onClick={() =>
                            activatePlanMutation.mutate({
                              workspaceId: ws.id,
                              plan: targetPlan,
                            })
                          }
                          className="h-8 text-xs font-medium uppercase"
                        >
                          {targetPlan === "enterprise" ? "Empresa" : targetPlan}
                        </Button>
                      );
                    },
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 3: Transactional Email Outbox */}
      {tab === "outbox" && (
        <div className="border-border bg-card divide-border divide-y border">
          {loadingOverview ? (
            <div className="p-6">
              <Skeleton className="h-32 w-full" />
            </div>
          ) : (overview?.outbox ?? []).length === 0 ? (
            <div className="p-8 text-center text-xs">
              <p className="text-muted-foreground">
                Aún no hay eventos registrados en la bandeja de salida.
              </p>
            </div>
          ) : (
            (overview?.outbox ?? []).map((mail) => {
              const st = OUTBOX_STATUS_META[mail.status] ?? {
                label: mail.status,
                tone: "neutral" as StatusTone,
              };
              return (
                <div
                  key={mail.id}
                  className="flex flex-col gap-2 p-4 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-foreground font-medium">
                        {mail.subject}
                      </span>
                      <StatusPill tone={st.tone}>{st.label}</StatusPill>
                    </div>
                    <p className="text-muted-foreground font-mono text-[11px]">
                      Para: {mail.recipientEmail} · Categoría: {mail.category} ·{" "}
                      {new Date(mail.createdAt).toLocaleString("es-VE")}
                    </p>
                    {mail.lastError ? (
                      <p className="text-destructive text-[11px]">
                        Detalle: {mail.lastError}
                      </p>
                    ) : null}
                  </div>
                  {mail.providerMessageId ? (
                    <span className="text-muted-foreground font-mono text-[11px]">
                      ID: {mail.providerMessageId}
                    </span>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
