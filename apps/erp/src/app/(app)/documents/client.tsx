"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import type {
  AllowedDocumentUploadMimeType,
  RagDocumentType,
} from "@cendaro/validators";
import {
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cendaro/ui";
import { Icons } from "@cendaro/ui/icons";
import { StatusPill } from "@cendaro/ui/status-pill";
import { RAG_DOCUMENT_TYPES } from "@cendaro/validators";

import { EmptyState } from "~/components/empty-state";
import { PageHeader } from "~/components/page-header";
import { Can } from "~/components/role-guard";
import { StatCard } from "~/components/stat-card";
import { parseAndChunkExcelBySheet } from "~/lib/parse-file-browser";
import { getStatus } from "~/lib/status";
import { useTRPC } from "~/trpc/client";

const DOC_TYPE_LABELS: Record<RagDocumentType, string> = {
  packing_list: "Packing List",
  commercial_invoice: "Factura Comercial",
  fiscal_invoice: "Factura Fiscal SENIAT",
  delivery_note: "Nota de Entrega / Guía",
  inventory_sheet: "Hoja de Inventario",
  catalog_sheet: "Catálogo de Proveedor",
  bill_of_lading: "Conocimiento de Embarque (B/L)",
  customs_declaration: "Declaración de Aduana (DUA/DVA)",
  purchase_invoice: "Factura de Compra",
  payment_proof: "Comprobante de Pago",
  contract: "Contrato Comercial",
  price_list: "Lista de Precios",
  general_document: "Documento General",
};

const ACCEPTED_FILES =
  ".pdf,.xlsx,.xls,.csv,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp";

function resolveUploadMime(file: File): AllowedDocumentUploadMimeType {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".xlsx")) {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (lower.endsWith(".xls")) return "application/vnd.ms-excel";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  return "application/pdf";
}

async function computeFileSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hashBuf = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export default function DocumentsHubClient() {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const searchParams = useSearchParams();
  const initialDocId = searchParams.get("doc");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [typeFilter, setTypeFilter] = useState<RagDocumentType | "all">("all");
  const [searchText, setSearchText] = useState("");
  const [selectedDocId, setSelectedDocId] = useState<string | null>(
    initialDocId,
  );
  const [inspectorTab, setInspectorTab] = useState<"items" | "chunks">("items");

  // Upload state
  const [uploadDocType, setUploadDocType] =
    useState<RagDocumentType>("packing_list");
  const [uploadCurrency, setUploadCurrency] = useState<
    "USD" | "CNY" | "VES" | "EUR"
  >("USD");
  const [uploadRateOverride, setUploadRateOverride] = useState("");
  const [uploadTitle, setUploadTitle] = useState("");
  const [isUploading, setIsUploading] = useState(false);

  // Grounded Q&A state
  const [questionInput, setQuestionInput] = useState("");
  const [submittedQuestion, setSubmittedQuestion] = useState("");
  const [scopeToSelected, setScopeToSelected] = useState(false);

  useEffect(() => {
    if (initialDocId) setSelectedDocId(initialDocId);
  }, [initialDocId]);

  const { data: documents = [], isLoading: loadingDocs } = useQuery(
    trpc.rag.listDocuments.queryOptions({
      documentType: typeFilter === "all" ? undefined : typeFilter,
      search: searchText.trim() || undefined,
      limit: 50,
    }),
  );

  const { data: jobs = [] } = useQuery(
    trpc.rag.listIngestionJobs.queryOptions({ limit: 15 }),
  );

  const activeDocId = selectedDocId ?? documents[0]?.id ?? null;

  const { data: docDetail, isLoading: loadingDetail } = useQuery({
    ...trpc.rag.getDocument.queryOptions({ id: activeDocId ?? "" }),
    enabled: Boolean(activeDocId),
  });

  const { data: docItems = [], isLoading: loadingItems } = useQuery({
    ...trpc.rag.getDocumentItems.queryOptions({
      documentId: activeDocId ?? "",
      limit: 500,
    }),
    enabled: Boolean(activeDocId),
  });

  const {
    data: qaResponse,
    isFetching: askingDocs,
    error: qaError,
  } = useQuery({
    ...trpc.rag.askDocuments.queryOptions({
      query: submittedQuestion,
      documentId: scopeToSelected && activeDocId ? activeDocId : undefined,
      documentType: typeFilter === "all" ? undefined : typeFilter,
      topK: 6,
    }),
    enabled: submittedQuestion.trim().length >= 2,
  });

  const createUploadUrlMutation = useMutation(
    trpc.rag.createUploadUrl.mutationOptions(),
  );
  const enqueueJobMutation = useMutation(
    trpc.rag.enqueueIngestionJob.mutationOptions(),
  );
  const processJobsMutation = useMutation(
    trpc.rag.processQueuedJobs.mutationOptions({
      onSuccess: (res) => {
        void qc.invalidateQueries({ queryKey: [["rag"]] });
        if (res.completed > 0) {
          toast.success(
            `${res.completed} documento${res.completed === 1 ? "" : "s"} indexado${res.completed === 1 ? "" : "s"} en el motor híbrido`,
          );
          if (res.documentIds[0]) {
            setSelectedDocId(res.documentIds[0]);
          }
        }
      },
      onError: (err) => {
        toast.error(err.message || "Error al procesar cola documental");
      },
    }),
  );

  const deleteDocMutation = useMutation(
    trpc.rag.deleteDocument.mutationOptions({
      onSuccess: () => {
        toast.success("Documento y bóveda criptográfica eliminados");
        setSelectedDocId(null);
        void qc.invalidateQueries({ queryKey: [["rag"]] });
      },
      onError: (err) => {
        toast.error(err.message || "No se pudo eliminar el documento");
      },
    }),
  );

  const totalChunksCount = useMemo(
    () => documents.reduce((acc, d) => acc + Number(d.chunkCount), 0),
    [documents],
  );
  const pendingJobsCount = useMemo(
    () =>
      jobs.filter((j) => j.status === "queued" || j.status === "processing")
        .length,
    [jobs],
  );
  const verifiedItemsRatio = useMemo(() => {
    if (docItems.length === 0) return "100%";
    const ok = docItems.filter((it) => it.mathVerified !== false).length;
    return `${Math.round((ok / docItems.length) * 100)}%`;
  }, [docItems]);

  async function handleFilesSelected(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setIsUploading(true);
    try {
      for (const file of Array.from(fileList)) {
        if (file.size > 50 * 1024 * 1024) {
          toast.error(`${file.name} supera el límite de 50 MB`);
          continue;
        }
        const mimeType = resolveUploadMime(file);
        const buf = await file.arrayBuffer();
        const sha256 = await computeFileSha256Hex(buf);

        const uploadInfo = await createUploadUrlMutation.mutateAsync({
          fileName: file.name,
          mimeType,
          fileSizeBytes: file.size,
        });

        let uploadedToStorage = false;
        if (uploadInfo.signedUrl) {
          try {
            const putRes = await fetch(uploadInfo.signedUrl, {
              method: "PUT",
              headers: { "Content-Type": mimeType },
              body: file,
            });
            uploadedToStorage = putRes.ok;
          } catch {
            uploadedToStorage = false;
          }
        }

        // Pre-parse Excel/CSV with merged-cell unrolling for instant zero-loss extraction
        const isSpreadsheet = /\.(xlsx|xls|csv)$/i.test(file.name);
        let extractedSheets:
          { sheetName: string; rows: string[][] }[] | undefined;
        if (isSpreadsheet) {
          try {
            const parsedExcel = await parseAndChunkExcelBySheet(file, 2000);
            const grouped = new Map<string, string[][]>();
            for (const sc of parsedExcel.sheetChunks) {
              const prev = grouped.get(sc.sheetName) ?? [];
              grouped.set(
                sc.sheetName,
                prev.length === 0 ? sc.rows : [...prev, ...sc.rows.slice(1)],
              );
            }
            extractedSheets = Array.from(grouped.entries())
              .slice(0, 15)
              .map(([sheetName, rows]) => ({
                sheetName: sheetName.slice(0, 120),
                rows: rows
                  .slice(0, 5000)
                  .map((r) =>
                    r.slice(0, 60).map((c) => String(c).slice(0, 900)),
                  ),
              }));
          } catch {
            extractedSheets = undefined;
          }
        }

        const inlineBase64 =
          !uploadedToStorage &&
          !extractedSheets &&
          file.size <= 10 * 1024 * 1024
            ? arrayBufferToBase64(buf)
            : undefined;

        const parsedOverride = uploadRateOverride.trim()
          ? Number(uploadRateOverride)
          : undefined;

        const job = await enqueueJobMutation.mutateAsync({
          storagePath: uploadInfo.storagePath,
          fileName: file.name,
          mimeType,
          fileSizeBytes: file.size,
          fileSha256: sha256,
          documentType: uploadDocType,
          title: uploadTitle.trim() || file.name,
          sourceModule: "documents_hub",
          currencyOverride: uploadCurrency,
          exchangeRateOverride:
            parsedOverride &&
            Number.isFinite(parsedOverride) &&
            parsedOverride > 0
              ? parsedOverride
              : undefined,
          extractedSheets,
          inlineBase64,
        });

        await qc.invalidateQueries({ queryKey: [["rag"]] });
        if (job?.id) {
          await processJobsMutation.mutateAsync({ maxJobs: 2 });
        }
      }
      setUploadTitle("");
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Error al cargar documento";
      toast.error(msg);
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleExportItemsXlsx() {
    if (docItems.length === 0) return;
    const { autoFitColumns, buildMultiSheetWorkbook, workbookToBuffer } =
      await import("~/lib/xlsx/workbook");
    const rows = docItems.map((it) => ({
      Linea: it.lineNumber,
      Pagina: it.pageNumber ?? "",
      SKU: it.sku ?? "",
      CodigoBarras: it.barcode ?? "",
      DescripcionOriginal: it.description,
      DescripcionES: it.descriptionEs ?? "",
      Cantidad: Number(it.quantity),
      Unidad: it.uom ?? "UND",
      Bultos: it.bultos ?? "",
      MonedaOrigen: it.currency,
      CostoUnitUSD: it.unitPriceUsd ?? "",
      SubtotalUSD: it.lineTotalUsd ?? "",
      PesoKg: it.weightKg ?? "",
      VolumenCBM: it.volumeCbm ?? "",
      ArancelHS: it.hsCode ?? "",
      MatematicaVerificada: it.mathVerified ? "SI" : "REVISAR",
    }));
    const wb = buildMultiSheetWorkbook([{ name: "ItemsExtraidos", rows }]);
    for (const sheet of Object.values(wb.Sheets)) {
      autoFitColumns(sheet, rows);
    }
    const bytes = workbookToBuffer(wb);
    const blob = new Blob([bytes as unknown as BlobPart], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `documento-items-${activeDocId?.slice(0, 8) ?? "export"}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6 py-4 lg:py-8">
      <PageHeader
        title="Centro de Documentos IA"
        description="Ingesta universal multimodal (PDF, Excel con celdas combinadas, CSV e imágenes hasta 50 MB), extracción relacional verificada y búsqueda híbrida con citas."
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Documentos Indexados"
          value={String(documents.length)}
          icon="Description"
          tone="primary"
          sub="13 tipologías comerciales y aduaneras"
        />
        <StatCard
          label="Fragmentos Híbridos"
          value={String(totalChunksCount)}
          icon="Database"
          tone="default"
          sub="pgvector halfvec + índice léxico FTS"
        />
        <StatCard
          label="Cola de Ingesta"
          value={String(pendingJobsCount)}
          icon="HourglassTop"
          tone={pendingJobsCount > 0 ? "warning" : "success"}
          sub={
            pendingJobsCount > 0
              ? "Trabajos en procesamiento asíncrono"
              : "Cola al día sin pendientes"
          }
        />
        <StatCard
          label="Auditoría Matemática"
          value={verifiedItemsRatio}
          icon="FactCheck"
          tone="success"
          sub="Cuadre determinista roundMoney2"
        />
      </div>

      {/* Universal Ingestion Dropzone */}
      <Can module="documents" action="create">
        <section className="border-border bg-card border p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label className="text-muted-foreground mb-1 block text-[11px] font-medium uppercase">
                  Tipo de Documento
                </label>
                <select
                  value={uploadDocType}
                  onChange={(e) =>
                    setUploadDocType(e.target.value as RagDocumentType)
                  }
                  className="border-border bg-background text-foreground h-9 w-full border px-2.5 text-xs outline-none"
                >
                  {RAG_DOCUMENT_TYPES.map((dt) => (
                    <option key={dt} value={dt}>
                      {DOC_TYPE_LABELS[dt]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-muted-foreground mb-1 block text-[11px] font-medium uppercase">
                  Moneda Origen
                </label>
                <select
                  value={uploadCurrency}
                  onChange={(e) =>
                    setUploadCurrency(
                      e.target.value as "USD" | "CNY" | "VES" | "EUR",
                    )
                  }
                  className="border-border bg-background text-foreground h-9 w-full border px-2.5 text-xs outline-none"
                >
                  <option value="USD">USD ($)</option>
                  <option value="CNY">CNY / RMB (¥ → USD)</option>
                  <option value="VES">VES / Bs (BCV → USD)</option>
                  <option value="EUR">EUR (€ → USD)</option>
                </select>
              </div>
              <div>
                <label className="text-muted-foreground mb-1 block text-[11px] font-medium uppercase">
                  Tasa Manual (Opcional)
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  value={uploadRateOverride}
                  onChange={(e) => setUploadRateOverride(e.target.value)}
                  placeholder="Usa tasa del workspace"
                  className="border-border bg-background text-foreground h-9 w-full border px-2.5 font-mono text-xs outline-none"
                />
              </div>
              <div>
                <label className="text-muted-foreground mb-1 block text-[11px] font-medium uppercase">
                  Título / Referencia
                </label>
                <input
                  type="text"
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="Ej. BL MEDU991122 / Inv. Abril"
                  className="border-border bg-background text-foreground h-9 w-full border px-2.5 text-xs outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPTED_FILES}
                onChange={(e) => void handleFilesSelected(e.target.files)}
                className="hidden"
              />
              <Button
                type="button"
                disabled={isUploading || processJobsMutation.isPending}
                onClick={() => fileInputRef.current?.click()}
                className="h-9 gap-2 text-xs"
              >
                <Icons.CloudUpload className="size-4" />
                {isUploading ? "Cargando e Indexando…" : "Subir Documento(s)"}
              </Button>
              {jobs.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={processJobsMutation.isPending}
                  onClick={() => processJobsMutation.mutate({ maxJobs: 3 })}
                  className="h-9 gap-1.5 text-xs"
                >
                  <Icons.Refresh className="size-3.5" />
                  Procesar Cola
                </Button>
              )}
            </div>
          </div>

          {jobs.length > 0 && (
            <div className="border-border mt-4 border-t pt-3">
              <p className="text-muted-foreground mb-2 text-[11px] font-medium tracking-wider uppercase">
                Trabajos Recientes de Ingesta ({jobs.length})
              </p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {jobs.slice(0, 6).map((job) => {
                  const st = getStatus("ingestionJob", job.status);
                  return (
                    <div
                      key={job.id}
                      className="border-border bg-background flex items-center justify-between gap-2 border px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="text-foreground truncate font-medium">
                          {job.fileName}
                        </p>
                        <p className="text-muted-foreground truncate font-mono text-[11px]">
                          {DOC_TYPE_LABELS[job.documentType]}
                          {job.errorMessage ? ` · ${job.errorMessage}` : ""}
                        </p>
                      </div>
                      <StatusPill tone={st.tone}>{st.label}</StatusPill>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </Can>

      {/* Grounded Document Q&A Copilot Panel */}
      <section className="border-border bg-card border p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="bg-primary/10 text-primary border-border flex size-8 items-center justify-center border">
              <Icons.ManageSearch className="size-4" />
            </div>
            <div>
              <h2 className="text-foreground text-xs font-medium tracking-wider uppercase">
                Analista Documental con Citas Verificables (SQL + RAG Híbrido)
              </h2>
              <p className="text-muted-foreground text-xs">
                Suma cantidades, cajas, pesos o consulta cláusulas, códigos BL,
                RIFs y SKU exactos sin alucinaciones numéricas.
              </p>
            </div>
          </div>
          <label className="text-muted-foreground flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={scopeToSelected}
              onChange={(e) => setScopeToSelected(e.target.checked)}
              disabled={!activeDocId}
              className="accent-primary size-3.5"
            />
            Limitar al documento seleccionado
          </label>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (questionInput.trim().length >= 2) {
              setSubmittedQuestion(questionInput.trim());
            }
          }}
          className="mt-3 flex flex-col gap-2 sm:flex-row"
        >
          <input
            type="text"
            value={questionInput}
            onChange={(e) => setQuestionInput(e.target.value)}
            placeholder="Ej. ¿Cuántas unidades y bultos totales hay registrados? ¿En qué packing list aparece el SKU FER-001?"
            className="border-border bg-background text-foreground h-10 flex-1 border px-3 text-xs outline-none"
          />
          <Button
            type="submit"
            disabled={askingDocs || questionInput.trim().length < 2}
            className="h-10 gap-2 text-xs"
          >
            <Icons.Search className="size-4" />
            {askingDocs ? "Consultando…" : "Preguntar a Documentos"}
          </Button>
        </form>

        {qaError && (
          <p className="bg-status-error-bg text-status-error-fg mt-3 px-3 py-2 text-xs">
            {qaError.message}
          </p>
        )}

        {qaResponse && (
          <div className="border-border bg-background mt-4 space-y-3 border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusPill
                tone={qaResponse.mode === "hybrid_sql_rag" ? "success" : "info"}
              >
                {qaResponse.mode === "hybrid_sql_rag"
                  ? "Cálculo SQL + Evidencia RAG"
                  : qaResponse.mode === "hybrid_rag"
                    ? "Evidencia Híbrida Rerankeada"
                    : "Sin Evidencia"}
              </StatusPill>
              <span className="text-muted-foreground font-mono text-[11px]">
                {qaResponse.latencyMs} ms · {qaResponse.citations.length} citas
              </span>
            </div>

            <p className="text-foreground text-sm leading-relaxed">
              {qaResponse.answer}
            </p>

            {qaResponse.tabularSummary && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="border-border bg-card border p-2.5">
                  <span className="text-muted-foreground block text-[10px] uppercase">
                    Líneas SQL
                  </span>
                  <span className="text-foreground font-mono text-sm font-medium tabular-nums">
                    {qaResponse.tabularSummary.matchedItems}
                  </span>
                </div>
                <div className="border-border bg-card border p-2.5">
                  <span className="text-muted-foreground block text-[10px] uppercase">
                    Unidades Totales
                  </span>
                  <span className="text-foreground font-mono text-sm font-medium tabular-nums">
                    {qaResponse.tabularSummary.totalQuantity}
                  </span>
                </div>
                <div className="border-border bg-card border p-2.5">
                  <span className="text-muted-foreground block text-[10px] uppercase">
                    Bultos / Cajas
                  </span>
                  <span className="text-foreground font-mono text-sm font-medium tabular-nums">
                    {qaResponse.tabularSummary.totalCartons}
                  </span>
                </div>
                <div className="border-border bg-card border p-2.5">
                  <span className="text-muted-foreground block text-[10px] uppercase">
                    Peso / Valor USD
                  </span>
                  <span className="text-foreground font-mono text-sm font-medium tabular-nums">
                    {qaResponse.tabularSummary.totalUsd !== null
                      ? `$${qaResponse.tabularSummary.totalUsd.toFixed(2)}`
                      : `${qaResponse.tabularSummary.totalWeightKg} kg`}
                  </span>
                </div>
              </div>
            )}

            {qaResponse.citations.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <span className="text-muted-foreground block text-[11px] font-medium uppercase">
                  Fuentes Citadas (clic para inspeccionar)
                </span>
                <div className="grid gap-2 sm:grid-cols-2">
                  {qaResponse.citations.map((cit, i) => (
                    <button
                      key={cit.chunkId ?? `${cit.documentId}-${i}`}
                      type="button"
                      onClick={() => setSelectedDocId(cit.documentId)}
                      className="border-border bg-card hover:bg-accent/50 border p-2.5 text-left transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-foreground truncate text-xs font-medium">
                          [{i + 1}] {cit.title}
                          {cit.documentNumber ? ` (${cit.documentNumber})` : ""}
                        </span>
                        <span className="text-muted-foreground shrink-0 font-mono text-[10px]">
                          {cit.pageNumber ? `Pág. ${cit.pageNumber} · ` : ""}
                          {Math.round(cit.similarity * 100)}%
                        </span>
                      </div>
                      <p className="text-muted-foreground mt-1 line-clamp-2 text-[11px]">
                        {cit.snippet}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Split-Pane Explorer + Inspector */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left List */}
        <section className="border-border bg-card border lg:col-span-5">
          <div className="border-border space-y-2 border-b p-4">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Filtrar por título, N° o archivo…"
                className="border-border bg-background text-foreground h-9 flex-1 border px-3 text-xs outline-none"
              />
              <select
                value={typeFilter}
                onChange={(e) =>
                  setTypeFilter(e.target.value as RagDocumentType | "all")
                }
                className="border-border bg-background text-foreground h-9 border px-2 text-xs outline-none"
              >
                <option value="all">Todos los tipos</option>
                {RAG_DOCUMENT_TYPES.map((dt) => (
                  <option key={dt} value={dt}>
                    {DOC_TYPE_LABELS[dt]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {loadingDocs ? (
            <div className="text-muted-foreground p-8 text-center text-xs">
              Cargando archivo documental…
            </div>
          ) : documents.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon="Description"
                title="Sin documentos indexados"
                description="Sube un packing list, factura comercial, B/L o inventario en Excel/PDF para indexarlo automáticamente."
              />
            </div>
          ) : (
            <div className="divide-border max-h-[620px] divide-y overflow-y-auto">
              {documents.map((doc) => {
                const isSelected = doc.id === activeDocId;
                const st = getStatus("ragDocument", doc.status);
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => setSelectedDocId(doc.id)}
                    className={`w-full p-3.5 text-left transition-colors ${
                      isSelected ? "bg-primary/5" : "hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-foreground truncate text-xs font-medium">
                          {doc.title}
                        </p>
                        <p className="text-muted-foreground mt-0.5 font-mono text-[11px]">
                          {DOC_TYPE_LABELS[doc.documentType]}
                          {doc.documentNumber
                            ? ` · #${doc.documentNumber}`
                            : ""}
                        </p>
                      </div>
                      <StatusPill tone={st.tone}>{st.label}</StatusPill>
                    </div>
                    <div className="text-muted-foreground mt-2 flex items-center justify-between font-mono text-[10px]">
                      <span>{doc.chunkCount} fragmentos</span>
                      <span>
                        {new Date(doc.createdAt).toLocaleDateString("es-VE")}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Inspector */}
        <section className="border-border bg-card border lg:col-span-7">
          {!activeDocId ? (
            <div className="p-8">
              <EmptyState
                icon="ManageSearch"
                title="Selecciona un documento"
                description="Haz clic en cualquier documento de la izquierda para inspeccionar su tabla relacional extraída y sus fragmentos semánticos."
              />
            </div>
          ) : (
            <div>
              <div className="border-border flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <h3 className="text-foreground truncate text-sm font-medium">
                    {docDetail?.document.title ?? "Inspección de Documento"}
                  </h3>
                  <p className="text-muted-foreground font-mono text-xs">
                    {docDetail?.document.documentType
                      ? DOC_TYPE_LABELS[docDetail.document.documentType]
                      : "—"}
                    {docDetail?.document.documentNumber
                      ? ` · N° ${docDetail.document.documentNumber}`
                      : ""}
                    {docDetail?.document.fileName
                      ? ` · ${docDetail.document.fileName}`
                      : ""}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {docItems.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleExportItemsXlsx()}
                      className="h-8 gap-1.5 text-xs"
                    >
                      <Icons.Download className="size-3.5" />
                      Excel ({docItems.length})
                    </Button>
                  )}
                  <Can module="containers" action="delete">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={deleteDocMutation.isPending}
                      onClick={() =>
                        deleteDocMutation.mutate({ id: activeDocId })
                      }
                      className="text-destructive h-8 gap-1 text-xs"
                    >
                      <Icons.Delete className="size-3.5" />
                      Eliminar
                    </Button>
                  </Can>
                </div>
              </div>

              {/* Tabs */}
              <div className="border-border flex border-b px-4">
                <button
                  type="button"
                  onClick={() => setInspectorTab("items")}
                  className={`border-b-2 px-3 py-2.5 text-xs font-medium transition-colors ${
                    inspectorTab === "items"
                      ? "border-primary text-foreground"
                      : "text-muted-foreground hover:text-foreground border-transparent"
                  }`}
                >
                  Tabla Relacional Extraída ({docItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorTab("chunks")}
                  className={`border-b-2 px-3 py-2.5 text-xs font-medium transition-colors ${
                    inspectorTab === "chunks"
                      ? "border-primary text-foreground"
                      : "text-muted-foreground hover:text-foreground border-transparent"
                  }`}
                >
                  Fragmentos RAG ({docDetail?.chunks.length ?? 0})
                </button>
              </div>

              {inspectorTab === "items" ? (
                loadingItems ? (
                  <div className="text-muted-foreground p-8 text-center text-xs">
                    Cargando renglones extraídos…
                  </div>
                ) : docItems.length === 0 ? (
                  <div className="text-muted-foreground p-8 text-center text-xs">
                    Este documento no contiene renglones tabulares estructurados
                    (revisa la pestaña de Fragmentos RAG para su contenido
                    narrativo).
                  </div>
                ) : (
                  <div className="max-h-[520px] overflow-auto">
                    <Table>
                      <TableHeader className="bg-muted/60 sticky top-0 z-10">
                        <TableRow className="border-border">
                          <TableHead className="w-12">#</TableHead>
                          <TableHead>SKU</TableHead>
                          <TableHead>Descripción</TableHead>
                          <TableHead className="text-right">Cant.</TableHead>
                          <TableHead className="text-right">
                            P.Unit USD
                          </TableHead>
                          <TableHead className="text-right">
                            Total USD
                          </TableHead>
                          <TableHead className="text-center">Cuadre</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {docItems.map((it) => (
                          <TableRow key={it.id} className="border-border">
                            <TableCell className="text-muted-foreground font-mono text-xs">
                              {it.lineNumber}
                            </TableCell>
                            <TableCell className="text-foreground font-mono text-xs">
                              {it.sku ?? "—"}
                            </TableCell>
                            <TableCell className="max-w-60 text-xs">
                              <p className="text-foreground truncate font-medium">
                                {it.descriptionEs ?? it.description}
                              </p>
                              {it.descriptionEs &&
                                it.descriptionEs !== it.description && (
                                  <p className="text-muted-foreground truncate text-[11px]">
                                    {it.description}
                                  </p>
                                )}
                            </TableCell>
                            <TableCell className="text-foreground text-right font-mono text-xs tabular-nums">
                              {Number(it.quantity)} {it.uom ?? ""}
                            </TableCell>
                            <TableCell className="text-foreground text-right font-mono text-xs tabular-nums">
                              {it.unitPriceUsd !== null
                                ? `$${Number(it.unitPriceUsd).toFixed(2)}`
                                : "—"}
                            </TableCell>
                            <TableCell className="text-foreground text-right font-mono text-xs tabular-nums">
                              {it.lineTotalUsd !== null
                                ? `$${Number(it.lineTotalUsd).toFixed(2)}`
                                : "—"}
                            </TableCell>
                            <TableCell className="text-center">
                              <StatusPill
                                tone={it.mathVerified ? "success" : "warning"}
                              >
                                {it.mathVerified ? "OK" : "Revisar"}
                              </StatusPill>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )
              ) : loadingDetail ? (
                <div className="text-muted-foreground p-8 text-center text-xs">
                  Desencriptando e hidratando fragmentos autorizados…
                </div>
              ) : (
                <div className="divide-border max-h-[520px] divide-y overflow-y-auto">
                  {(docDetail?.chunks ?? []).map((chunk) => (
                    <div key={chunk.id} className="space-y-1.5 p-4">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-muted-foreground font-mono uppercase">
                          Fragmento #{chunk.chunkIndex} · {chunk.chunkType}
                        </span>
                        <span className="text-muted-foreground font-mono">
                          {chunk.tokenCount ?? 0} tokens
                        </span>
                      </div>
                      <pre className="text-foreground bg-muted/30 border-border overflow-x-auto border p-3 font-mono text-xs whitespace-pre-wrap">
                        {chunk.content}
                      </pre>
                    </div>
                  ))}
                </div>
              )}

              {docDetail?.document.metadata &&
                typeof docDetail.document.metadata.containerId === "string" && (
                  <div className="border-border bg-muted/20 flex items-center justify-between border-t px-4 py-2.5 text-xs">
                    <span className="text-muted-foreground">
                      Vinculado a contenedor de importación
                    </span>
                    <Link
                      href={`/containers/${docDetail.document.metadata.containerId}`}
                      className="text-primary inline-flex items-center gap-1 font-medium hover:underline"
                    >
                      Abrir Contenedor
                      <Icons.OpenInNew className="size-3.5" />
                    </Link>
                  </div>
                )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
