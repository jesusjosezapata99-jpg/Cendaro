"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import type { IconName } from "@cendaro/ui/icons";
import type { StatusTone } from "@cendaro/ui/status-pill";
import {
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cendaro/ui";
import { Icon, Icons } from "@cendaro/ui/icons";
import { StatusPill } from "@cendaro/ui/status-pill";
import { roundMoney2 } from "@cendaro/validators";

import { EmptyState } from "~/components/empty-state";
import { Can } from "~/components/role-guard";
import { Skeleton } from "~/components/skeleton";
import { StatCard } from "~/components/stat-card";
import { useBcvRate } from "~/hooks/use-bcv-rate";
import { getWorkspaceId } from "~/hooks/use-workspace";
import { formatDualCurrency } from "~/lib/format-currency";
import { getStatus } from "~/lib/status";
import { useTRPC } from "~/trpc/client";

// ── Types ──────────────────────────────────────────────
interface ParsedItem {
  original_name: string;
  name_es: string;
  initial_ai_name_es?: string;
  quantity: number;
  unit_cost: number | null;
  weight_kg: number | null;
  sku_hint: string | null;
  category_hint: string | null;
  confidence: number;
  suggested_product_id: string | null;
  suggested_product_name: string | null;
  match_confidence: number;
  match_type:
    "exact_sku" | "name_similarity" | "ai_only" | "no_match" | "manual";
  create_product?: boolean;
  ai_corrected?: boolean;
  image_url: string | null;
  image_description: string | null;
}

interface AIStats {
  matched: number;
  review: number;
  newItems: number;
  highConfidence: number;
  mediumConfidence: number;
  lowConfidence: number;
  imagesExtracted: number;
  imagesAnalyzed: number;
}

interface LearnedProfilePayload {
  headerFingerprint: string;
  sampleHeaders: string[];
  columnMapping: Record<string, number>;
  transformRules: Record<string, unknown>;
}

interface AIResponse {
  success: boolean;
  containerId: string;
  totalRows: number;
  totalChunks: number;
  failedChunks: number[];
  itemCount: number;
  items: ParsedItem[];
  stats: AIStats;
  promptSource: string;
  detectedCurrency?: "USD" | "CNY" | "EUR" | "VES";
  learnedProfile?: LearnedProfilePayload | null;
}

// ── Container Icons ─────────────────────────────────────
const CONTAINER_ICONS: Record<string, IconName> = {
  created: "Draft",
  in_transit: "DirectionsBoat",
  received: "MoveToInbox",
  closed: "CheckCircle",
};

const ACCEPTED_FORMATS = ".xlsx,.xls,.csv,.pdf,.jpg,.jpeg,.png,.webp";

function reconcileMultiDocumentItems(batches: ParsedItem[][]): {
  items: ParsedItem[];
  reconciledCosts: number;
} {
  if (batches.length <= 1) {
    return { items: batches[0] ?? [], reconciledCosts: 0 };
  }

  const merged: ParsedItem[] = [];
  const indexBySku = new Map<string, number>();
  let reconciledCosts = 0;

  for (let bIdx = 0; bIdx < batches.length; bIdx++) {
    const batch = batches[bIdx] ?? [];
    for (const incoming of batch) {
      const normSku = incoming.sku_hint
        ?.trim()
        .toUpperCase()
        .replace(/[\s-]+/g, "");

      // Cross-document enrichment (e.g. Packing List + Commercial Invoice sharing SKU)
      if (bIdx > 0 && normSku && indexBySku.has(normSku)) {
        const existingIdx = indexBySku.get(normSku);
        if (existingIdx !== undefined) {
          const existing = merged[existingIdx];
          if (
            existing &&
            (existing.unit_cost === null || incoming.unit_cost === null)
          ) {
            const incomingRounded =
              incoming.unit_cost !== null
                ? roundMoney2(incoming.unit_cost)
                : null;
            merged[existingIdx] = {
              ...existing,
              unit_cost: existing.unit_cost ?? incomingRounded,
              weight_kg: existing.weight_kg ?? incoming.weight_kg,
              category_hint: existing.category_hint ?? incoming.category_hint,
            };
            reconciledCosts++;
            continue;
          }
        }
      }

      if (normSku && !indexBySku.has(normSku)) {
        indexBySku.set(normSku, merged.length);
      }
      merged.push(incoming);
    }
  }

  return { items: merged, reconciledCosts };
}

export default function ContainerDetailPage() {
  const params = useParams();
  const id = params.id as string;
  const trpc = useTRPC();
  const qc = useQueryClient();
  const bcv = useBcvRate();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── State ────────────────────────────────────────────
  const [parsedItems, setParsedItems] = useState<ParsedItem[]>([]);
  const [aiStatus, setAiStatus] = useState<
    "idle" | "uploading" | "processing" | "done" | "error"
  >("idle");
  const [aiProgress, setAiProgress] = useState("");
  const [aiError, setAiError] = useState("");
  const [aiStats, setAiStats] = useState<AIStats | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [zoomImage, setZoomImage] = useState<string | null>(null);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>("");
  const [detectedCurrency, setDetectedCurrency] = useState<
    "USD" | "CNY" | "EUR" | "VES"
  >("USD");
  const [pendingProfiles, setPendingProfiles] = useState<
    { fileName: string; profile: LearnedProfilePayload }[]
  >([]);

  // ── Data Fetching ────────────────────────────────────
  const {
    data: container,
    isLoading,
    refetch,
  } = useQuery(trpc.container.byId.queryOptions({ id }));

  const { data: warehouses } = useQuery(
    trpc.inventory.listWarehouses.queryOptions(),
  );

  const receiveItemsMutation = useMutation(
    trpc.container.receiveItems.mutationOptions({
      onSuccess: (res) => {
        toast.success(
          `Recepción completada: ${res.totalUnitsReceived} unidades ingresadas a inventario`,
        );
        void refetch();
        void qc.invalidateQueries({ queryKey: [["container"]] });
        void qc.invalidateQueries({ queryKey: [["inventory"]] });
      },
      onError: (err) => {
        toast.error(`Error al recibir mercancía: ${err.message}`);
      },
    }),
  );

  const saveCorrectionMutation = useMutation(
    trpc.container.saveCorrection.mutationOptions(),
  );
  const saveTemplateMutation = useMutation(
    trpc.aiImport.saveTemplateProfile.mutationOptions(),
  );
  const confirmMutation = useMutation(
    trpc.container.confirmWithMatching.mutationOptions({
      onSuccess: () => {
        toast.success("Packing list importado correctamente");
        setParsedItems([]);
        setAiStatus("idle");
        setAiStats(null);
        void refetch();
        void qc.invalidateQueries({ queryKey: [["container"]] });
      },
      onError: (err) => {
        toast.error(`Error al confirmar importación: ${err.message}`);
      },
    }),
  );

  const statusMutation = useMutation(
    trpc.container.updateStatus.mutationOptions({
      onMutate: async (variables) => {
        await qc.cancelQueries({ queryKey: [["container"]] });
        const queryKey = trpc.container.byId.queryKey({ id });
        const previousContainer = qc.getQueryData(queryKey);
        if (previousContainer) {
          qc.setQueryData(queryKey, (old) =>
            old ? { ...old, status: variables.status } : old,
          );
        }
        const newStatus = getStatus("container", variables.status);
        toast.success(`Estado actualizado a ${newStatus.label}`);
        return { previousContainer, queryKey };
      },
      onError: (err, _variables, context) => {
        if (context?.queryKey && context.previousContainer) {
          qc.setQueryData(context.queryKey, context.previousContainer);
        }
        toast.error(`Error al actualizar estado: ${err.message}`);
      },
      onSettled: async () => {
        void refetch();
        await qc.invalidateQueries({ queryKey: [["container"]] });
      },
    }),
  );

  // ── Multi-File Upload Handler (Zero-Template + Multi-Document Reconciliation) ──
  const handleFiles = useCallback(
    async (fileList: File[]) => {
      if (fileList.length === 0) return;
      setAiStatus("uploading");
      setAiError("");
      setAiProgress(
        fileList.length > 1
          ? `Validando ${fileList.length} documentos del embarque...`
          : "Validando archivo...",
      );

      try {
        const perFileBatches: ParsedItem[][] = [];
        let totalRowsProcessed = 0;
        let totalImagesExtracted = 0;
        let totalImagesAnalyzed = 0;
        let lastPromptSource = "";
        const failedChunks: number[] = [];

        for (let fIdx = 0; fIdx < fileList.length; fIdx++) {
          const file = fileList[fIdx];
          if (!file) continue;
          const fileLabel =
            fileList.length > 1
              ? `[${fIdx + 1}/${fileList.length}: ${file.name}] `
              : "";

          if (file.size > 500 * 1024 * 1024) {
            throw new Error(
              `${file.name}: Archivo demasiado grande (máximo 500MB)`,
            );
          }

          const isTabular = /\.(xlsx|xls|csv)$/i.test(file.name);
          const isPdfOrImage = /\.(pdf|jpg|jpeg|png|webp)$/i.test(file.name);

          if (!isTabular && !isPdfOrImage) {
            throw new Error(
              `${file.name}: Formato no soportado. Use Excel (.xlsx/.xls), CSV (.csv), PDF o Imagen (.jpg/.png/.webp)`,
            );
          }

          setAiStatus("processing");

          if (isTabular) {
            setAiProgress(
              `${fileLabel}Leyendo hojas tabulares y celdas combinadas...`,
            );
            const { parseAndChunkExcelBySheet } =
              await import("~/lib/parse-file-browser");
            const { sheetChunks, totalRows, totalChunks } =
              await parseAndChunkExcelBySheet(file, 3500);

            if (totalRows === 0 || sheetChunks.length === 0) {
              throw new Error(
                `${file.name}: El archivo está vacío o no contiene datos válidos`,
              );
            }

            totalRowsProcessed += totalRows;
            const fileItems: ParsedItem[] = [];

            for (let i = 0; i < sheetChunks.length; i++) {
              const sheetSlice = sheetChunks[i];
              if (!sheetSlice) continue;
              setAiProgress(
                `${fileLabel}Procesando hoja "${sheetSlice.sheetName}" (${i + 1}/${totalChunks}, ${fileItems.length} ítems)...`,
              );

              const maxRetries = 3;
              let chunkSuccess = false;

              for (let attempt = 0; attempt < maxRetries; attempt++) {
                try {
                  const workspaceId = getWorkspaceId();
                  const response = await fetch("/api/ai/parse-packing-list", {
                    method: "POST",
                    headers: {
                      "Content-Type": "application/json",
                      ...(workspaceId ? { "x-workspace-id": workspaceId } : {}),
                    },
                    body: JSON.stringify({
                      rows: sheetSlice.rows,
                      containerId: id,
                      chunkIndex: i,
                      totalChunks,
                    }),
                  });

                  if (response.status === 429) {
                    const retryAfter = parseInt(
                      response.headers.get("retry-after") ?? "5",
                      10,
                    );
                    const waitSec = Math.max(retryAfter, 4) * (attempt + 1);
                    for (let sec = waitSec; sec > 0; sec--) {
                      setAiProgress(
                        `${fileLabel}Reintentando lote ${i + 1} en ${sec}s...`,
                      );
                      await new Promise((r) => setTimeout(r, 1000));
                    }
                    continue;
                  }

                  if (!response.ok) {
                    if (attempt < maxRetries - 1) {
                      await new Promise((r) =>
                        setTimeout(r, 2000 * (attempt + 1)),
                      );
                      continue;
                    }
                    failedChunks.push(i);
                    break;
                  }

                  const data = (await response.json()) as AIResponse;
                  fileItems.push(
                    ...data.items.map((it) => ({
                      ...it,
                      initial_ai_name_es: it.name_es,
                      create_product:
                        it.match_type === "no_match" ||
                        it.match_type === "ai_only",
                    })),
                  );
                  totalImagesExtracted += data.stats.imagesExtracted;
                  totalImagesAnalyzed += data.stats.imagesAnalyzed;
                  if (data.promptSource) lastPromptSource = data.promptSource;
                  if (
                    data.detectedCurrency &&
                    data.detectedCurrency !== "USD"
                  ) {
                    setDetectedCurrency(data.detectedCurrency);
                  }
                  if (data.learnedProfile) {
                    const lp = data.learnedProfile;
                    setPendingProfiles((prev) =>
                      prev.some(
                        (p) =>
                          p.profile.headerFingerprint === lp.headerFingerprint,
                      )
                        ? prev
                        : [...prev, { fileName: file.name, profile: lp }],
                    );
                  }
                  chunkSuccess = true;
                  break;
                } catch {
                  if (attempt < maxRetries - 1) {
                    await new Promise((r) =>
                      setTimeout(r, 2000 * (attempt + 1)),
                    );
                    continue;
                  }
                  failedChunks.push(i);
                }
              }

              if (!chunkSuccess && !failedChunks.includes(i)) {
                failedChunks.push(i);
              }
            }

            perFileBatches.push(fileItems);
          } else {
            if (file.size > 10 * 1024 * 1024) {
              throw new Error(
                `${file.name}: Archivo demasiado grande (${(file.size / 1024 / 1024).toFixed(1)}MB). Máximo directo: 10MB (o súbelo desde /documents hasta 50MB).`,
              );
            }

            setAiProgress(
              `${fileLabel}Extrayendo ítems multimodales de ${file.name}...`,
            );
            const formData = new FormData();
            formData.append("file", file);
            formData.append("containerId", id);

            const workspaceId = getWorkspaceId();
            const response = await fetch("/api/ai/parse-packing-list", {
              method: "POST",
              headers: workspaceId ? { "x-workspace-id": workspaceId } : {},
              body: formData,
            });

            if (!response.ok) {
              let errorMessage: string;
              const contentType = response.headers.get("content-type") ?? "";
              if (contentType.includes("application/json")) {
                const err = (await response.json()) as { error?: string };
                errorMessage =
                  err.error ?? `Error del servidor (${response.status})`;
              } else {
                const text = await response.text();
                errorMessage =
                  text.length > 200
                    ? `Error del servidor (${response.status}): ${text.slice(0, 200)}…`
                    : text || `Error del servidor (${response.status})`;
              }
              throw new Error(errorMessage);
            }

            const data = (await response.json()) as AIResponse;
            totalRowsProcessed += data.totalRows;
            totalImagesExtracted += data.stats.imagesExtracted;
            totalImagesAnalyzed += data.stats.imagesAnalyzed;
            if (data.promptSource) lastPromptSource = data.promptSource;
            if (data.detectedCurrency && data.detectedCurrency !== "USD") {
              setDetectedCurrency(data.detectedCurrency);
            }
            perFileBatches.push(
              data.items.map((it) => ({
                ...it,
                initial_ai_name_es: it.name_es,
                create_product:
                  it.match_type === "no_match" || it.match_type === "ai_only",
              })),
            );
          }
        }

        const { items: allItems, reconciledCosts } =
          reconcileMultiDocumentItems(perFileBatches);

        if (allItems.length === 0) {
          throw new Error(
            "No se detectaron ítems válidos en los archivos seleccionados.",
          );
        }

        const mergedStats: AIStats = {
          matched: allItems.filter(
            (i) =>
              i.match_type === "exact_sku" ||
              (i.match_type === "name_similarity" && i.match_confidence >= 80),
          ).length,
          review: allItems.filter(
            (i) =>
              i.match_type === "name_similarity" && i.match_confidence < 80,
          ).length,
          newItems: allItems.filter(
            (i) => i.match_type === "no_match" || i.match_type === "ai_only",
          ).length,
          highConfidence: allItems.filter((i) => i.confidence >= 90).length,
          mediumConfidence: allItems.filter(
            (i) => i.confidence >= 60 && i.confidence < 90,
          ).length,
          lowConfidence: allItems.filter((i) => i.confidence < 60).length,
          imagesExtracted: totalImagesExtracted,
          imagesAnalyzed: totalImagesAnalyzed,
        };

        setParsedItems(allItems);
        setAiStats(mergedStats);
        setAiStatus("done");
        setAiProgress(
          `${allItems.length} ítems extraídos de ${fileList.length} archivo(s) (${totalRowsProcessed.toLocaleString()} filas)` +
            (reconciledCosts > 0
              ? ` · ${reconciledCosts} costos FOB conciliados entre documentos`
              : "") +
            (failedChunks.length > 0
              ? ` · ${failedChunks.length} lotes con incidencia`
              : "") +
            (lastPromptSource ? ` · Motor: ${lastPromptSource}` : ""),
        );
      } catch (err) {
        setAiStatus("error");
        setAiError(err instanceof Error ? err.message : "Error desconocido");
        setAiProgress("");
      }
    },
    [id],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragActive(false);
      const files = Array.from(e.dataTransfer.files);
      if (files.length > 0) void handleFiles(files);
    },
    [handleFiles],
  );

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      if (files.length > 0) void handleFiles(files);
      e.target.value = "";
    },
    [handleFiles],
  );

  // ── Confirm Import (Persists HITL edits, few-shot corrections, & template fingerprints) ──
  const handleConfirm = useCallback(() => {
    // Persist up to 8 human translation/category corrections into few-shot memory
    const correctedRows = parsedItems
      .filter(
        (it) =>
          it.ai_corrected &&
          it.original_name &&
          it.name_es &&
          it.name_es !== it.initial_ai_name_es,
      )
      .slice(0, 8);
    for (const row of correctedRows) {
      saveCorrectionMutation.mutate({
        original: row.original_name,
        wrong: row.initial_ai_name_es,
        correct: row.name_es,
        category: row.category_hint ?? undefined,
      });
    }

    // Persist novel spreadsheet header fingerprints for 0-ms future uploads
    for (const entry of pendingProfiles) {
      saveTemplateMutation.mutate({
        targetDomain: "packing_list",
        profileName: entry.fileName.replace(/\.[^.]+$/, "").slice(0, 100),
        headerFingerprint: entry.profile.headerFingerprint,
        sampleHeaders: entry.profile.sampleHeaders,
        columnMapping: entry.profile.columnMapping,
        transformRules: entry.profile.transformRules,
      });
    }

    confirmMutation.mutate({
      containerId: id,
      sourceCurrency: "USD", // Already converted to USD during extraction
      items: parsedItems.map((item) => ({
        originalName: item.original_name,
        translatedName: item.name_es,
        quantity: Math.max(1, Math.trunc(item.quantity || 1)),
        unitCost: item.unit_cost,
        weightKg: item.weight_kg,
        skuHint: item.sku_hint?.trim() ? item.sku_hint.trim() : null,
        categoryHint: item.category_hint?.trim()
          ? item.category_hint.trim()
          : null,
        confidence:
          item.confidence <= 1
            ? Math.round(item.confidence * 100)
            : Math.round(item.confidence),
        suggestedProductId: item.suggested_product_id,
        matchType: item.match_type,
        createProduct: Boolean(
          item.create_product && !item.suggested_product_id,
        ),
        aiCorrected: Boolean(item.ai_corrected),
        imageUrl: item.image_url ?? undefined,
        imageDescription: item.image_description ?? undefined,
      })),
    });
  }, [
    confirmMutation,
    id,
    parsedItems,
    pendingProfiles,
    saveCorrectionMutation,
    saveTemplateMutation,
  ]);

  // ── Inline HITL Field Updaters ───────────────────────
  const updateItemField = useCallback(
    (index: number, patch: Partial<ParsedItem>) => {
      setParsedItems((prev) => {
        const next = [...prev];
        const item = next[index];
        if (item) {
          next[index] = { ...item, ...patch, ai_corrected: true };
        }
        return next;
      });
    },
    [],
  );

  const dualFob = useMemo(() => {
    if (!container) return { usd: "—", bs: "—" };
    return formatDualCurrency(Number(container.costFob ?? 0), bcv.rate);
  }, [container, bcv.rate]);

  // ── Loading ──────────────────────────────────────────
  if (isLoading) {
    return (
      <div className="space-y-6 py-4 lg:py-8">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="border-border h-32 w-full border" />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="border-border h-24 border" />
          ))}
        </div>
        <Skeleton className="border-border h-96 w-full border" />
      </div>
    );
  }

  if (!container) {
    return (
      <div className="py-4 lg:py-8">
        <EmptyState
          icon="Package2"
          title="Contenedor no encontrado"
          description="El registro de importación solicitado no existe o fue removido."
          action={
            <Button
              variant="outline"
              onClick={() => window.history.back()}
              className="gap-2"
            >
              <Icons.ArrowBack className="size-3.5" />
              Volver a Contenedores
            </Button>
          }
        />
      </div>
    );
  }

  const { label: statusLabel, tone: statusTone } = getStatus(
    "container",
    container.status,
  );
  const statusIcon = CONTAINER_ICONS[container.status] ?? "Draft";
  const canUpload =
    container.status === "created" || container.status === "in_transit";

  return (
    <div className="space-y-6 py-4 lg:py-8">
      {/* Breadcrumb */}
      <div className="text-muted-foreground flex items-center gap-2 text-xs">
        <Link
          href="/containers"
          className="hover:text-foreground flex items-center gap-1 font-medium transition-colors"
        >
          <Icons.ArrowBack className="size-3.5" />
          Contenedores
        </Link>
        <Icons.ChevronRight className="size-3" />
        <span className="text-foreground font-mono font-medium">
          #{container.containerNumber}
        </span>
      </div>

      {/* Executive Card Header */}
      <div className="border-border bg-card border p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="bg-primary/10 text-primary border-border flex size-12 shrink-0 items-center justify-center border">
              <Icon name={statusIcon} className="size-6" />
            </div>
            <div>
              <div className="flex items-center gap-3">
                <h1 className="text-foreground font-mono text-2xl font-medium tracking-tight">
                  {container.containerNumber}
                </h1>
                <StatusPill tone={statusTone}>{statusLabel}</StatusPill>
              </div>
              <p className="text-muted-foreground mt-0.5 text-xs">
                Importación registrada el{" "}
                {new Date(container.createdAt).toLocaleDateString("es-VE")}
              </p>
            </div>
          </div>

          {/* Status Transitions Workflow */}
          <Can module="containers" action="update">
            <div className="flex flex-wrap items-center gap-2">
              {container.status === "created" && (
                <Button
                  onClick={() =>
                    statusMutation.mutate({ id, status: "in_transit" })
                  }
                  disabled={statusMutation.isPending}
                  className="min-h-11 gap-2"
                >
                  <Icons.DirectionsBoat className="size-4" />
                  Marcar en Tránsito
                </Button>
              )}
              {container.status === "in_transit" && (
                <Button
                  onClick={() =>
                    statusMutation.mutate({ id, status: "received" })
                  }
                  disabled={statusMutation.isPending}
                  className="min-h-11 gap-2 bg-amber-600 text-white hover:bg-amber-500"
                >
                  <Icons.MoveToInbox className="size-4" />
                  Iniciar Recepción
                </Button>
              )}
              {container.status === "received" && (
                <Can module="containers" action="approve">
                  <Button
                    onClick={() =>
                      statusMutation.mutate({ id, status: "closed" })
                    }
                    disabled={statusMutation.isPending}
                    className="min-h-11 gap-2 bg-emerald-600 text-white hover:bg-emerald-500"
                  >
                    <Icons.CheckCircle className="size-4" />
                    Cerrar y Liquidar Carga
                  </Button>
                </Can>
              )}
            </div>
          </Can>
        </div>
      </div>

      {/* 4 KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Estado Operativo"
          value={statusLabel}
          icon={statusIcon}
          tone={
            statusTone === "success" ||
            statusTone === "warning" ||
            statusTone === "destructive"
              ? statusTone
              : statusTone === "info"
                ? "primary"
                : "default"
          }
          sub="Fase actual en la cadena de importación"
        />
        <StatCard
          label="Inversión FOB"
          value={dualFob.usd}
          icon="AttachMoney"
          tone="success"
          sub={`Oficial BCV: ${dualFob.bs}`}
        />
        <StatCard
          label="Fecha de Salida"
          value={
            container.departureDate
              ? new Date(container.departureDate).toLocaleDateString("es-VE")
              : "No definida"
          }
          icon="FlightTakeoff"
          tone="default"
          sub="Zarpe desde puerto de origen"
        />
        <StatCard
          label="Llegada Estimada"
          value={
            container.arrivalDate
              ? new Date(container.arrivalDate).toLocaleDateString("es-VE")
              : "No definida"
          }
          icon="FlightLand"
          tone="primary"
          sub="Arribo a aduana / puerto nacional"
        />
      </div>

      {/* ═══ AI Packing List Section ═══ */}
      <section className="border-border bg-card overflow-hidden border">
        <div className="border-border bg-muted/30 flex flex-col gap-2 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="bg-primary/10 text-primary border-border flex size-9 items-center justify-center border">
              <Icons.SmartToy className="size-5" />
            </div>
            <div>
              <h2 className="text-foreground text-sm font-medium tracking-widest uppercase">
                Packing List Inteligente
              </h2>
              <p className="text-muted-foreground text-xs">
                Extracción automática de productos y costeo asistido por IA
              </p>
            </div>
          </div>
          {container.packingListItemCount > 0 && (
            <StatusPill tone="success">
              {`${container.packingListItemCount} items registrados`}
            </StatusPill>
          )}
        </div>

        <div className="space-y-4 p-4 lg:p-6">
          {/* Upload Zone */}
          {canUpload && aiStatus !== "done" && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`border-border relative cursor-pointer border border-dashed p-8 text-center transition-all ${
                dragActive
                  ? "border-primary bg-primary/5"
                  : "hover:border-foreground/50 hover:bg-muted/40"
              } ${aiStatus === "processing" ? "pointer-events-none opacity-60" : ""}`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPTED_FORMATS}
                onChange={handleInputChange}
                className="hidden"
              />
              {aiStatus === "idle" && (
                <>
                  <div className="bg-primary/10 text-primary border-border mx-auto mb-3 flex size-12 items-center justify-center border">
                    <Icons.CloudUpload className="size-6" />
                  </div>
                  <p className="text-foreground text-sm font-medium">
                    Arrastra uno o varios archivos aquí (Packing List + Factura
                    Comercial) o haz clic para seleccionar
                  </p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    Sin plantilla obligatoria · Soporta lotes de Excel (.xlsx /
                    .xls), CSV y PDF con cruce semántico RAG
                  </p>
                </>
              )}
              {(aiStatus === "uploading" || aiStatus === "processing") && (
                <div className="flex flex-col items-center gap-3">
                  <div className="border-primary size-8 animate-spin rounded-full border-2 border-t-transparent" />
                  <p className="text-primary text-sm font-medium">
                    {aiProgress}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    Procesando estructuración con IA... por favor espera un
                    momento
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Error Message */}
          {aiStatus === "error" && (
            <div className="border-destructive/30 bg-destructive/10 flex items-start gap-3 border p-4">
              <Icons.Error className="text-destructive size-5" />
              <div className="flex-1">
                <p className="text-destructive text-sm font-medium">
                  Error al procesar el documento
                </p>
                <p className="text-muted-foreground mt-0.5 text-xs">
                  {aiError}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setAiStatus("idle");
                    setAiError("");
                  }}
                  className="mt-3 min-h-9 gap-1 text-xs"
                >
                  <Icons.RestartAlt className="size-3.5" />
                  Intentar de nuevo
                </Button>
              </div>
            </div>
          )}

          {/* Success Progress Message */}
          {aiStatus === "done" && aiProgress && (
            <div className="flex items-center gap-2.5 border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-emerald-600 dark:text-emerald-400">
              <Icons.CheckCircle className="size-4.5" />
              <p className="text-xs font-medium">{aiProgress}</p>
            </div>
          )}

          {/* Stats Bar */}
          {aiStats && parsedItems.length > 0 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
              {[
                {
                  label: "Coincidentes",
                  value: aiStats.matched,
                  tone: "text-emerald-600 dark:text-emerald-400",
                  icon: "check_circle",
                },
                {
                  label: "Por Revisar",
                  value: aiStats.review,
                  tone: "text-amber-600 dark:text-amber-400",
                  icon: "help",
                },
                {
                  label: "Nuevos Ítems",
                  value: aiStats.newItems,
                  tone: "text-primary",
                  icon: "add_circle",
                },
                {
                  label: "Alta Certeza",
                  value: aiStats.highConfidence,
                  tone: "text-emerald-600 dark:text-emerald-400",
                  icon: "verified",
                },
                {
                  label: "Media Certeza",
                  value: aiStats.mediumConfidence,
                  tone: "text-amber-600 dark:text-amber-400",
                  icon: "balance",
                },
                {
                  label: "Baja Certeza",
                  value: aiStats.lowConfidence,
                  tone: "text-destructive",
                  icon: "warning",
                },
                {
                  label: "Imágenes",
                  value: aiStats.imagesExtracted,
                  tone: "text-foreground",
                  icon: "photo_camera",
                },
                {
                  label: "Analizadas",
                  value: aiStats.imagesAnalyzed,
                  tone: "text-foreground",
                  icon: "analytics",
                },
              ].map((s) => (
                <div
                  key={s.label}
                  className="border-border bg-card border p-2.5 text-center"
                >
                  <p
                    className={`font-mono text-base font-medium tabular-nums ${s.tone}`}
                  >
                    {s.value}
                  </p>
                  <p className="text-muted-foreground mt-0.5 text-[10px] font-medium tracking-wider uppercase">
                    {s.label}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Parsed Items Table */}
          {parsedItems.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-muted-foreground text-xs font-medium tracking-widest uppercase">
                    Ítems Extraídos ({parsedItems.length})
                  </h3>
                  <p className="text-muted-foreground text-[11px]">
                    Verifica la traducción y los costos antes de consolidar el
                    inventario
                  </p>
                </div>
                <Button
                  onClick={handleConfirm}
                  disabled={confirmMutation.isPending}
                  className="bg-primary text-primary-foreground min-h-11 gap-2"
                >
                  {confirmMutation.isPending ? (
                    <div className="border-primary-foreground size-4 animate-spin rounded-full border-2 border-t-transparent" />
                  ) : (
                    <Icons.Database className="size-4" />
                  )}
                  Confirmar e Importar al Sistema
                </Button>
              </div>

              {detectedCurrency !== "USD" && (
                <div className="border-border bg-muted/40 flex items-center justify-between gap-3 border p-3 text-xs">
                  <div className="flex items-center gap-2">
                    <Icons.AttachMoney className="text-primary size-4" />
                    <span className="text-foreground font-medium">
                      Moneda original detectada: {detectedCurrency} — Los costos
                      unitarios fueron convertidos automáticamente a USD con la
                      tasa activa del workspace. Puedes ajustar cualquier costo
                      directamente en la tabla.
                    </span>
                  </div>
                </div>
              )}

              {/* Table */}
              <div className="border-border bg-card overflow-hidden border">
                <div className="max-h-120 overflow-y-auto">
                  <Table>
                    <TableHeader className="bg-muted/80 sticky top-0 z-10 backdrop-blur-sm">
                      <TableRow className="border-border">
                        <TableHead className="w-10 text-center">#</TableHead>
                        <TableHead className="w-12 text-center">Foto</TableHead>
                        <TableHead className="w-20 text-center">
                          Certeza
                        </TableHead>
                        <TableHead>Nombre Original</TableHead>
                        <TableHead>Traducción Comercial (Editable)</TableHead>
                        <TableHead className="w-24 text-right">
                          Cantidad
                        </TableHead>
                        <TableHead className="w-28 text-right">
                          Costo USD
                        </TableHead>
                        <TableHead className="w-32">SKU</TableHead>
                        <TableHead className="w-36">Categoría</TableHead>
                        <TableHead>Afinidad / Catálogo</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {parsedItems.map((item, i) => {
                        const confPct =
                          item.confidence <= 1
                            ? Math.round(item.confidence * 100)
                            : Math.round(item.confidence);
                        const confidenceTone: StatusTone =
                          confPct >= 80
                            ? "success"
                            : confPct >= 50
                              ? "warning"
                              : "destructive";

                        return (
                          <TableRow
                            key={i}
                            className="border-border hover:bg-accent/40"
                          >
                            <TableCell className="text-muted-foreground text-center font-mono text-xs tabular-nums">
                              {i + 1}
                            </TableCell>
                            <TableCell className="text-center">
                              {item.image_url ? (
                                <button
                                  type="button"
                                  onClick={() => setZoomImage(item.image_url)}
                                  className="group border-border hover:border-primary/40 relative inline-block size-9 overflow-hidden border transition-all"
                                  title={item.image_description ?? "Ver imagen"}
                                >
                                  <Image
                                    src={item.image_url}
                                    alt=""
                                    width={36}
                                    height={36}
                                    className="size-full object-cover"
                                    unoptimized
                                  />
                                </button>
                              ) : (
                                <span className="text-muted-foreground text-xs">
                                  —
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="text-center">
                              <StatusPill tone={confidenceTone}>
                                {`${confPct}%`}
                              </StatusPill>
                            </TableCell>
                            <TableCell
                              className="text-muted-foreground max-w-44 truncate text-xs"
                              title={item.original_name}
                            >
                              {item.original_name}
                            </TableCell>
                            <TableCell className="max-w-52">
                              {editingIndex === i ? (
                                <input
                                  type="text"
                                  value={item.name_es}
                                  onChange={(e) =>
                                    updateItemField(i, {
                                      name_es: e.target.value,
                                    })
                                  }
                                  onBlur={() => setEditingIndex(null)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter")
                                      setEditingIndex(null);
                                  }}
                                  autoFocus
                                  className="border-primary bg-background focus:ring-primary w-full border px-2 py-1 text-xs outline-none focus:ring-1"
                                />
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setEditingIndex(i)}
                                  className="text-foreground hover:text-primary w-full truncate text-left text-xs font-medium transition-colors"
                                  title="Haz clic para editar la traducción"
                                >
                                  {item.name_es}
                                </button>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <input
                                type="number"
                                min={1}
                                step={1}
                                value={item.quantity}
                                onChange={(e) =>
                                  updateItemField(i, {
                                    quantity: Math.max(
                                      1,
                                      Number.parseInt(
                                        e.target.value || "1",
                                        10,
                                      ) || 1,
                                    ),
                                  })
                                }
                                aria-label={`Cantidad ítem ${i + 1}`}
                                className="border-border bg-background text-foreground w-20 border px-1.5 py-1 text-right font-mono text-xs font-medium tabular-nums outline-none"
                              />
                            </TableCell>
                            <TableCell className="text-right">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={item.unit_cost ?? ""}
                                placeholder="0.00"
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  updateItemField(i, {
                                    unit_cost:
                                      raw === ""
                                        ? null
                                        : roundMoney2(
                                            Math.max(0, Number(raw) || 0),
                                          ),
                                  });
                                }}
                                aria-label={`Costo USD ítem ${i + 1}`}
                                className="border-border bg-background text-foreground w-24 border px-1.5 py-1 text-right font-mono text-xs font-medium tabular-nums outline-none"
                              />
                            </TableCell>
                            <TableCell className="font-mono text-xs">
                              <input
                                type="text"
                                value={item.sku_hint ?? ""}
                                placeholder="S/SKU"
                                onChange={(e) =>
                                  updateItemField(i, {
                                    sku_hint: e.target.value || null,
                                  })
                                }
                                aria-label={`SKU ítem ${i + 1}`}
                                className="border-border bg-background text-foreground w-28 border px-1.5 py-1 font-mono text-xs outline-none"
                              />
                            </TableCell>
                            <TableCell className="text-muted-foreground text-xs">
                              <input
                                type="text"
                                value={item.category_hint ?? ""}
                                placeholder="Categoría"
                                onChange={(e) =>
                                  updateItemField(i, {
                                    category_hint: e.target.value || null,
                                  })
                                }
                                aria-label={`Categoría ítem ${i + 1}`}
                                className="border-border bg-background text-foreground w-32 border px-1.5 py-1 text-xs outline-none"
                              />
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-col gap-1">
                                {item.match_type === "exact_sku" && (
                                  <StatusPill tone="success">
                                    SKU Exacto
                                  </StatusPill>
                                )}
                                {item.match_type === "name_similarity" && (
                                  <StatusPill tone="info">
                                    {`~${item.match_confidence}%`}
                                  </StatusPill>
                                )}
                                {(item.match_type === "no_match" ||
                                  item.match_type === "ai_only" ||
                                  item.match_type === "manual") && (
                                  <label className="text-muted-foreground flex cursor-pointer items-center gap-1.5 text-[11px]">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(item.create_product)}
                                      onChange={(e) =>
                                        updateItemField(i, {
                                          create_product: e.target.checked,
                                        })
                                      }
                                      className="accent-primary size-3.5"
                                    />
                                    <span>Crear en catálogo</span>
                                  </label>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </div>
            </div>
          )}

          {/* Image Zoom Modal */}
          {zoomImage && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
              onClick={() => setZoomImage(null)}
            >
              <div
                className="bg-card border-border relative max-h-[85vh] max-w-[90vw] overflow-hidden border"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => setZoomImage(null)}
                  className="bg-background/80 text-foreground hover:bg-background border-border absolute top-3 right-3 z-10 flex size-9 items-center justify-center border transition-all"
                  title="Cerrar vista previa"
                >
                  <Icons.Close className="size-4.5" />
                </button>
                <Image
                  src={zoomImage}
                  alt="Vista previa de producto"
                  width={800}
                  height={600}
                  className="max-h-[80vh] max-w-[85vw] object-contain"
                  unoptimized
                />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Saved Container Items & Reception Section */}
      {container.items.length > 0 && (
        <section className="border-border bg-card overflow-hidden border">
          <div className="border-border bg-muted/30 flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-foreground text-sm font-medium tracking-widest uppercase">
                Ítems Registrados en el Contenedor ({container.items.length})
              </h2>
              <p className="text-muted-foreground text-xs">
                Mercancía vinculada a la importación lista para recepción en
                almacén y actualización de costo promedio
              </p>
            </div>
            {container.status !== "closed" && (
              <Can module="containers" action="update">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={selectedWarehouseId || (warehouses?.[0]?.id ?? "")}
                    onChange={(e) => setSelectedWarehouseId(e.target.value)}
                    aria-label="Seleccionar almacén de recepción"
                    className="border-border bg-background text-foreground h-9 border px-3 text-xs font-medium outline-none"
                  >
                    {(warehouses ?? []).map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    disabled={
                      receiveItemsMutation.isPending ||
                      !(selectedWarehouseId || warehouses?.[0]?.id)
                    }
                    onClick={() => {
                      const targetWarehouseId =
                        selectedWarehouseId || warehouses?.[0]?.id;
                      if (!targetWarehouseId) {
                        toast.error(
                          "Seleccione un almacén de destino para recibir la mercancía",
                        );
                        return;
                      }
                      const receivableItems = container.items
                        .filter(
                          (item): item is typeof item & { productId: string } =>
                            Boolean(item.productId),
                        )
                        .map((item) => ({
                          containerItemId: item.id,
                          productId: item.productId,
                          quantityReceived:
                            item.quantityReceived && item.quantityReceived > 0
                              ? item.quantityReceived
                              : item.quantityExpected,
                          unitCost: item.unitCost
                            ? Number(item.unitCost)
                            : undefined,
                        }));

                      if (receivableItems.length === 0) {
                        toast.error(
                          "No hay ítems vinculados a productos del catálogo para ingresar a inventario",
                        );
                        return;
                      }

                      receiveItemsMutation.mutate({
                        containerId: id,
                        warehouseId: targetWarehouseId,
                        items: receivableItems,
                      });
                    }}
                    className="gap-1.5 text-xs"
                  >
                    <Icons.MoveToInbox className="size-3.5" />
                    {receiveItemsMutation.isPending
                      ? "Recibiendo..."
                      : "Recibir en Almacén"}
                  </Button>
                </div>
              </Can>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            <Table>
              <TableHeader className="bg-muted/80 sticky top-0 z-10">
                <TableRow className="border-border">
                  <TableHead>Producto (Original)</TableHead>
                  <TableHead>Traducción Comercial</TableHead>
                  <TableHead className="text-right">Cant. Esperada</TableHead>
                  <TableHead className="text-right">Cant. Recibida</TableHead>
                  <TableHead className="text-right">
                    Costo Unit. (USD)
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {container.items.map((item) => (
                  <TableRow key={item.id} className="border-border">
                    <TableCell className="text-muted-foreground max-w-52 truncate text-xs">
                      {item.originalName ?? "—"}
                    </TableCell>
                    <TableCell className="text-foreground max-w-52 truncate text-xs font-medium">
                      {item.translatedName ?? item.originalName ?? "—"}
                    </TableCell>
                    <TableCell className="text-foreground text-right font-mono text-xs tabular-nums">
                      {item.quantityExpected}
                    </TableCell>
                    <TableCell className="text-foreground text-right font-mono text-xs font-medium tabular-nums">
                      {item.quantityReceived ?? 0}
                    </TableCell>
                    <TableCell className="text-foreground text-right font-mono text-xs tabular-nums">
                      {item.unitCost
                        ? `$${Number(item.unitCost).toFixed(2)}`
                        : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}

      {/* Shipment & Customs RAG Documents */}
      <ContainerShipmentDocuments containerId={id} />

      {/* Container Details Section */}
      <section className="border-border bg-card border p-6">
        <h2 className="text-muted-foreground text-xs font-medium tracking-widest uppercase">
          Ficha Técnica del Contenedor
        </h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[
            { label: "Número de Contenedor", value: container.containerNumber },
            { label: "Estado Actual", value: statusLabel },
            {
              label: "Costo FOB Total",
              value: `${dualFob.usd} (${dualFob.bs})`,
            },
            {
              label: "Fecha de Salida",
              value: container.departureDate
                ? new Date(container.departureDate).toLocaleDateString("es-VE")
                : "No definida",
            },
            {
              label: "Fecha de Llegada",
              value: container.arrivalDate
                ? new Date(container.arrivalDate).toLocaleDateString("es-VE")
                : "No definida",
            },
            {
              label: "Notas de la Operación",
              value: container.notes ?? "Sin observaciones adicionales",
            },
          ].map((d) => (
            <div
              key={d.label}
              className="border-border bg-muted/20 border p-3.5"
            >
              <span className="text-muted-foreground block text-[11px] font-medium tracking-wider uppercase">
                {d.label}
              </span>
              <span className="text-foreground mt-1 block font-mono text-sm font-medium">
                {d.value}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function ContainerShipmentDocuments({ containerId }: { containerId: string }) {
  const trpc = useTRPC();
  const { data: docs = [] } = useQuery(
    trpc.rag.listDocuments.queryOptions({
      containerId,
      limit: 20,
    }),
  );

  return (
    <section className="border-border bg-card border p-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-muted-foreground text-xs font-medium tracking-widest uppercase">
            Expediente Documental IA (B/L, DUA/DVA, Facturas y Packing Lists)
          </h2>
          <p className="text-muted-foreground mt-0.5 text-xs">
            Documentos indexados en el motor híbrido vinculados a este embarque
          </p>
        </div>
        <Link
          href="/documents"
          className="border-border bg-background text-foreground hover:bg-accent inline-flex h-8 items-center gap-1.5 border px-3 text-xs font-medium transition-colors"
        >
          <Icons.Description className="size-3.5" />
          Abrir Centro de Documentos IA
        </Link>
      </div>

      {docs.length === 0 ? (
        <p className="text-muted-foreground mt-3 text-xs">
          Aún no hay documentos indexados asociados a este contenedor. Al
          confirmar un Packing List o subir un B/L / DUA en Documentos IA se
          vincularán aquí automáticamente.
        </p>
      ) : (
        <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
          {docs.map((doc) => {
            const st = getStatus("ragDocument", doc.status);
            return (
              <Link
                key={doc.id}
                href={`/documents?doc=${doc.id}`}
                className="border-border bg-background hover:bg-accent/40 flex items-center justify-between gap-3 border p-3 transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-foreground truncate text-xs font-medium">
                    {doc.title}
                  </p>
                  <p className="text-muted-foreground font-mono text-[11px]">
                    {doc.documentType}
                    {doc.documentNumber
                      ? ` · #${doc.documentNumber}`
                      : ""} · {doc.chunkCount} fragmentos
                  </p>
                </div>
                <StatusPill tone={st.tone}>{st.label}</StatusPill>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
