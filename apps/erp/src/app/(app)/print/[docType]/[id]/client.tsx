"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";

import { Button } from "@cendaro/ui";
import { Icons } from "@cendaro/ui/icons";

import { EmptyState } from "~/components/empty-state";
import { Skeleton } from "~/components/skeleton";
import { useBcvRate } from "~/hooks/use-bcv-rate";
import { formatDualCurrency } from "~/lib/format-currency";
import { useTRPC } from "~/trpc/client";

type SupportedDocType = "order" | "delivery-note" | "quote" | "cash-closure";
type PaperFormat = "letter" | "pos80";

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Efectivo",
  transfer: "Transferencia",
  mobile_payment: "Pago Móvil",
  pos_terminal: "Punto de Venta",
  zelle: "Zelle / Divisas",
};

const CHANNEL_LABELS: Record<string, string> = {
  store: "Mostrador / Tienda",
  mercadolibre: "Mercado Libre",
  vendors: "Fuerza de Ventas",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
};

function isSupportedDocType(raw: string): raw is SupportedDocType {
  return (
    raw === "order" ||
    raw === "delivery-note" ||
    raw === "quote" ||
    raw === "cash-closure"
  );
}

function nonBlank(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export default function PrintDocumentClient() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const trpc = useTRPC();
  const bcv = useBcvRate();

  const rawDocType = String(params.docType ?? "");
  const id = String(params.id ?? "");
  const format: PaperFormat =
    searchParams.get("format") === "pos80" ? "pos80" : "letter";

  const validDocType = isSupportedDocType(rawDocType) ? rawDocType : null;
  const needsOrder =
    validDocType === "order" || validDocType === "delivery-note";

  const { data: workspace } = useQuery(trpc.workspace.current.queryOptions());

  const { data: order, isLoading: loadingOrder } = useQuery(
    trpc.sales.orderById.queryOptions(
      { id },
      { enabled: needsOrder && Boolean(id) },
    ),
  );

  const { data: internalInvoices } = useQuery(
    trpc.sales.listInternalInvoices.queryOptions(
      { orderId: id, limit: 1 },
      { enabled: validDocType === "order" && Boolean(id) },
    ),
  );

  const { data: deliveryNotes } = useQuery(
    trpc.sales.listDeliveryNotes.queryOptions(
      { orderId: id, limit: 1 },
      { enabled: validDocType === "delivery-note" && Boolean(id) },
    ),
  );

  const { data: quote, isLoading: loadingQuote } = useQuery(
    trpc.quotes.byId.queryOptions(
      { id },
      { enabled: validDocType === "quote" && Boolean(id) },
    ),
  );

  const { data: quoteCustomer } = useQuery(
    trpc.sales.customerById.queryOptions(
      { id: quote?.customerId ?? "" },
      { enabled: validDocType === "quote" && Boolean(quote?.customerId) },
    ),
  );

  const { data: closures, isLoading: loadingClosures } = useQuery(
    trpc.sales.listClosures.queryOptions(undefined, {
      enabled: validDocType === "cash-closure",
    }),
  );

  if (!validDocType) {
    return (
      <div className="py-8">
        <EmptyState
          icon="SearchOff"
          title="Tipo de documento inválido"
          description="Selecciona un comprobante válido para imprimir."
          action={
            <Button variant="outline" asChild>
              <Link href="/dashboard">Ir al panel</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const isLoading =
    (needsOrder && loadingOrder) ||
    (validDocType === "quote" && loadingQuote) ||
    (validDocType === "cash-closure" && loadingClosures);

  if (isLoading) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 py-8">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="border-border h-96 w-full border" />
      </div>
    );
  }

  const closure =
    validDocType === "cash-closure"
      ? (closures ?? []).find((c) => c.id === id)
      : null;

  if (
    (needsOrder && !order) ||
    (validDocType === "quote" && !quote) ||
    (validDocType === "cash-closure" && !closure)
  ) {
    return (
      <div className="py-8">
        <EmptyState
          icon="SearchOff"
          title="Documento no encontrado"
          description="No se encontró el registro solicitado en este espacio de trabajo."
          action={
            <Button variant="outline" onClick={() => router.back()}>
              Volver
            </Button>
          }
        />
      </div>
    );
  }

  const companyName =
    nonBlank(workspace?.profile?.legalName) ??
    nonBlank(workspace?.name) ??
    "Cendaro ERP";
  const tradeName = workspace?.name ?? companyName;
  const companyRif = workspace?.profile?.taxId ?? "";
  const companyPhone = workspace?.profile?.phone ?? "";
  const companyAddress = [
    workspace?.profile?.addressLine,
    workspace?.profile?.city,
    workspace?.profile?.state,
  ]
    .filter(Boolean)
    .join(", ");

  const switchFormatHref = (nextFormat: PaperFormat) =>
    `/print/${validDocType}/${id}?format=${nextFormat}`;

  return (
    <div className="py-4 lg:py-8 print:p-0">
      {/* Screen-Only Action Bar */}
      <div className="border-border bg-card mx-auto mb-6 flex max-w-3xl flex-wrap items-center justify-between gap-3 border p-3.5 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => router.back()}
            className="h-9 text-xs font-medium"
          >
            <Icons.ArrowBack className="mr-1.5 size-3.5" />
            Volver
          </Button>

          {validDocType === "order" ? (
            <div className="flex items-center gap-1">
              <Button
                variant={format === "letter" ? "default" : "outline"}
                size="sm"
                asChild
                className="h-9 text-xs font-medium"
              >
                <Link href={switchFormatHref("letter")}>Formato Carta</Link>
              </Button>
              <Button
                variant={format === "pos80" ? "default" : "outline"}
                size="sm"
                asChild
                className="h-9 text-xs font-medium"
              >
                <Link href={switchFormatHref("pos80")}>Ticket POS 80mm</Link>
              </Button>
            </div>
          ) : null}
        </div>

        <Button
          type="button"
          onClick={() => window.print()}
          className="h-9 text-xs font-medium"
        >
          <Icons.ReceiptLong className="mr-1.5 size-4" />
          Imprimir / Guardar PDF
        </Button>
      </div>

      {/* 1. POS 80mm Thermal Ticket View */}
      {validDocType === "order" && format === "pos80" && order ? (
        <article className="border-border bg-background text-foreground mx-auto w-[302px] border p-4 font-mono text-[11px] leading-snug print:w-[78mm] print:border-0 print:p-1">
          <header className="border-border border-b border-dashed pb-2.5 text-center">
            <p className="text-xs font-medium uppercase">{companyName}</p>
            {companyRif ? <p>RIF: {companyRif}</p> : null}
            {companyPhone ? <p>Tel: {companyPhone}</p> : null}
            {companyAddress ? (
              <p className="text-[10px]">{companyAddress}</p>
            ) : null}
          </header>

          <div className="border-border space-y-0.5 border-b border-dashed py-2">
            <p>
              RECIBO:{" "}
              {internalInvoices?.[0]?.invoiceNumber ??
                `ORD-${order.orderNumber}`}
            </p>
            <p>ORDEN: {order.orderNumber}</p>
            <p>
              FECHA:{" "}
              {new Date(order.createdAt).toLocaleString("es-VE", {
                day: "2-digit",
                month: "2-digit",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
            <p>CLIENTE: {order.customer?.name ?? "Consumidor Final"}</p>
            {order.customer?.identification ? (
              <p>RIF/CI: {order.customer.identification}</p>
            ) : null}
          </div>

          <div className="border-border space-y-1.5 border-b border-dashed py-2">
            <div className="flex justify-between font-medium">
              <span>DESCRIPCIÓN</span>
              <span>TOTAL</span>
            </div>
            {order.items.map((item) => (
              <div key={item.id}>
                <p className="truncate">{item.productName ?? "Producto"}</p>
                <div className="flex justify-between text-[10px]">
                  <span>
                    {item.quantity} x ${Number(item.unitPrice).toFixed(2)}
                  </span>
                  <span>${Number(item.lineTotal).toFixed(2)}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="border-border space-y-1 border-b border-dashed py-2">
            <div className="flex justify-between">
              <span>SUBTOTAL USD:</span>
              <span>${Number(order.subtotal).toFixed(2)}</span>
            </div>
            {Number(order.discount ?? 0) > 0 ? (
              <div className="flex justify-between">
                <span>DESCUENTO USD:</span>
                <span>-${Number(order.discount).toFixed(2)}</span>
              </div>
            ) : null}
            <div className="flex justify-between text-xs font-medium">
              <span>TOTAL USD:</span>
              <span>${Number(order.total).toFixed(2)}</span>
            </div>
            {bcv.rate > 0 ? (
              <>
                <div className="flex justify-between text-xs font-medium">
                  <span>TOTAL BS:</span>
                  <span>
                    {formatDualCurrency(Number(order.total), bcv.rate).bs}
                  </span>
                </div>
                <div className="flex justify-between text-[10px]">
                  <span>TASA BCV:</span>
                  <span>Bs. {bcv.rate.toFixed(2)}</span>
                </div>
              </>
            ) : null}
          </div>

          {order.payments.length > 0 ? (
            <div className="border-border space-y-0.5 border-b border-dashed py-2 text-[10px]">
              <p className="font-medium">PAGOS REGISTRADOS:</p>
              {order.payments.map((pay) => (
                <div key={pay.id} className="flex justify-between">
                  <span>
                    {PAYMENT_METHOD_LABELS[pay.method] ?? pay.method}
                    {pay.reference ? ` (${pay.reference})` : ""}
                  </span>
                  <span>${Number(pay.amount).toFixed(2)}</span>
                </div>
              ))}
            </div>
          ) : null}

          <footer className="pt-2.5 text-center text-[10px]">
            <p>Comprobante administrativo interno</p>
            <p>Gracias por su compra · {tradeName}</p>
          </footer>
        </article>
      ) : null}

      {/* 2. Letter Format: Order / Internal Invoice */}
      {validDocType === "order" && format === "letter" && order ? (
        <article className="border-border bg-background text-foreground mx-auto max-w-3xl space-y-6 border p-8 text-xs print:max-w-none print:border-0 print:p-4">
          <header className="border-border flex flex-wrap items-start justify-between gap-4 border-b pb-5">
            <div className="space-y-1">
              <p className="text-base font-medium uppercase">{companyName}</p>
              {companyRif ? (
                <p className="font-mono">RIF: {companyRif}</p>
              ) : null}
              {companyAddress ? (
                <p className="text-muted-foreground max-w-sm">
                  {companyAddress}
                </p>
              ) : null}
              {companyPhone ? (
                <p className="text-muted-foreground">Tel: {companyPhone}</p>
              ) : null}
            </div>

            <div className="text-right">
              <p className="text-muted-foreground font-mono text-[10px] tracking-widest uppercase">
                COMPROBANTE DE VENTA / PROFORMA
              </p>
              <p className="mt-1 font-mono text-lg font-medium">
                {internalInvoices?.[0]?.invoiceNumber ??
                  `FAC-${order.orderNumber}`}
              </p>
              <p className="font-mono text-[11px]">
                Orden: {order.orderNumber}
              </p>
              <p className="text-muted-foreground mt-0.5 font-mono text-[11px]">
                Fecha:{" "}
                {new Date(order.createdAt).toLocaleDateString("es-VE", {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                })}
              </p>
            </div>
          </header>

          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="border-border space-y-1 border p-3.5">
              <p className="text-muted-foreground font-mono text-[10px] tracking-widest uppercase">
                CLIENTE / RECEPTOR
              </p>
              <p className="text-sm font-medium">
                {nonBlank(order.customer?.legalName) ??
                  nonBlank(order.customer?.name) ??
                  "Consumidor Final"}
              </p>
              {order.customer?.identification ? (
                <p className="font-mono">
                  RIF / C.I.: {order.customer.identification}
                </p>
              ) : null}
              {order.customer?.address ? (
                <p className="text-muted-foreground">
                  Dirección: {order.customer.address}
                </p>
              ) : null}
              {order.customer?.phone ? (
                <p className="text-muted-foreground">
                  Teléfono: {order.customer.phone}
                </p>
              ) : null}
            </div>

            <div className="border-border space-y-1 border p-3.5">
              <p className="text-muted-foreground font-mono text-[10px] tracking-widest uppercase">
                CONDICIONES OPERATIVAS
              </p>
              <p>Canal: {CHANNEL_LABELS[order.channel] ?? order.channel}</p>
              {bcv.rate > 0 ? (
                <p className="font-mono">
                  Tasa Referencial BCV: Bs. {bcv.rate.toFixed(2)} / USD
                </p>
              ) : null}
              <p className="font-mono">
                Pagado: ${Number(order.totalPaid).toFixed(2)} / $
                {Number(order.total).toFixed(2)}
              </p>
            </div>
          </section>

          <table className="border-border w-full border-collapse border text-xs">
            <thead>
              <tr className="border-border bg-muted/40 border-b text-left">
                <th className="p-2.5 font-mono font-medium">SKU</th>
                <th className="p-2.5 font-medium">Descripción</th>
                <th className="p-2.5 text-right font-mono font-medium">
                  Cant.
                </th>
                <th className="p-2.5 text-right font-mono font-medium">
                  Precio USD
                </th>
                <th className="p-2.5 text-right font-mono font-medium">
                  Total USD
                </th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {order.items.map((item) => (
                <tr key={item.id}>
                  <td className="p-2.5 font-mono">{item.sku ?? "—"}</td>
                  <td className="p-2.5">{item.productName ?? "Producto"}</td>
                  <td className="p-2.5 text-right font-mono tabular-nums">
                    {item.quantity}
                  </td>
                  <td className="p-2.5 text-right font-mono tabular-nums">
                    ${Number(item.unitPrice).toFixed(2)}
                  </td>
                  <td className="p-2.5 text-right font-mono font-medium tabular-nums">
                    ${Number(item.lineTotal).toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="flex flex-col justify-between gap-4 sm:flex-row">
            <div className="flex-1 space-y-2">
              {order.payments.length > 0 ? (
                <div className="border-border space-y-1 border p-3">
                  <p className="text-muted-foreground font-mono text-[10px] uppercase">
                    DESGLOSE DE PAGOS
                  </p>
                  {order.payments.map((pay) => (
                    <div
                      key={pay.id}
                      className="flex justify-between font-mono"
                    >
                      <span>
                        {PAYMENT_METHOD_LABELS[pay.method] ?? pay.method}
                        {pay.reference ? ` · Ref: ${pay.reference}` : ""}
                      </span>
                      <span>${Number(pay.amount).toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              ) : null}
              {order.notes ? (
                <p className="text-muted-foreground">Notas: {order.notes}</p>
              ) : null}
            </div>

            <div className="border-border w-full space-y-1.5 border p-4 sm:w-72">
              <div className="flex justify-between font-mono">
                <span className="text-muted-foreground">Subtotal USD</span>
                <span>${Number(order.subtotal).toFixed(2)}</span>
              </div>
              {Number(order.discount ?? 0) > 0 ? (
                <div className="flex justify-between font-mono">
                  <span className="text-muted-foreground">Descuento USD</span>
                  <span>-${Number(order.discount).toFixed(2)}</span>
                </div>
              ) : null}
              <div className="border-border flex justify-between border-t pt-2 font-mono text-sm font-medium">
                <span>Total USD</span>
                <span>${Number(order.total).toFixed(2)}</span>
              </div>
              {bcv.rate > 0 ? (
                <div className="flex justify-between font-mono text-xs">
                  <span className="text-muted-foreground">Equivalente Bs.</span>
                  <span>
                    {formatDualCurrency(Number(order.total), bcv.rate).bs}
                  </span>
                </div>
              ) : null}
            </div>
          </div>

          <footer className="border-border text-muted-foreground border-t pt-4 text-center text-[11px]">
            Documento administrativo interno sin valor de crédito fiscal ·
            Generado en {tradeName}
          </footer>
        </article>
      ) : null}

      {/* 3. Letter Format: Delivery Note / Dispatch Guide */}
      {validDocType === "delivery-note" && order ? (
        <article className="border-border bg-background text-foreground mx-auto max-w-3xl space-y-6 border p-8 text-xs print:max-w-none print:border-0 print:p-4">
          <header className="border-border flex flex-wrap items-start justify-between gap-4 border-b pb-5">
            <div className="space-y-1">
              <p className="text-base font-medium uppercase">{companyName}</p>
              {companyRif ? (
                <p className="font-mono">RIF: {companyRif}</p>
              ) : null}
              {companyAddress ? (
                <p className="text-muted-foreground max-w-sm">
                  {companyAddress}
                </p>
              ) : null}
            </div>

            <div className="text-right">
              <p className="text-muted-foreground font-mono text-[10px] tracking-widest uppercase">
                NOTA DE ENTREGA / GUÍA DE DESPACHO
              </p>
              <p className="mt-1 font-mono text-lg font-medium">
                {deliveryNotes?.[0]?.noteNumber ?? `NE-${order.orderNumber}`}
              </p>
              <p className="font-mono text-[11px]">
                Orden asociada: {order.orderNumber}
              </p>
              <p className="text-muted-foreground font-mono text-[11px]">
                Emisión:{" "}
                {new Date(
                  deliveryNotes?.[0]?.createdAt ?? order.createdAt,
                ).toLocaleDateString("es-VE")}
              </p>
            </div>
          </header>

          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="border-border space-y-1 border p-3.5">
              <p className="text-muted-foreground font-mono text-[10px] tracking-widest uppercase">
                DESTINATARIO / CONSIGNATARIO
              </p>
              <p className="text-sm font-medium">
                {deliveryNotes?.[0]?.recipientName ??
                  order.customer?.name ??
                  "Cliente Mostrador"}
              </p>
              {(deliveryNotes?.[0]?.recipientIdDoc ??
              order.customer?.identification) ? (
                <p className="font-mono">
                  RIF / C.I.:{" "}
                  {deliveryNotes?.[0]?.recipientIdDoc ??
                    order.customer?.identification}
                </p>
              ) : null}
              <p className="text-muted-foreground">
                Dirección de entrega:{" "}
                {deliveryNotes?.[0]?.deliveryAddress ??
                  order.customer?.address ??
                  "Retiro en almacén"}
              </p>
            </div>

            <div className="border-border space-y-1 border p-3.5">
              <p className="text-muted-foreground font-mono text-[10px] tracking-widest uppercase">
                RESUMEN DE BULTOS
              </p>
              <p>Renglones: {order.items.length}</p>
              <p className="font-mono font-medium">
                Total unidades físicas:{" "}
                {order.items.reduce((acc, i) => acc + i.quantity, 0)} pzas.
              </p>
              <p className="text-muted-foreground">
                Traslado de mercancía amparado por orden comercial.
              </p>
            </div>
          </section>

          <table className="border-border w-full border-collapse border text-xs">
            <thead>
              <tr className="border-border bg-muted/40 border-b text-left">
                <th className="p-2.5 font-mono font-medium">#</th>
                <th className="p-2.5 font-mono font-medium">SKU</th>
                <th className="p-2.5 font-medium">Descripción de Mercancía</th>
                <th className="p-2.5 text-right font-mono font-medium">
                  Cant. Despachada
                </th>
                <th className="p-2.5 text-center font-mono font-medium">
                  Verif.
                </th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {order.items.map((item, idx) => (
                <tr key={item.id}>
                  <td className="p-2.5 font-mono">{idx + 1}</td>
                  <td className="p-2.5 font-mono">{item.sku ?? "—"}</td>
                  <td className="p-2.5">{item.productName ?? "Producto"}</td>
                  <td className="p-2.5 text-right font-mono font-medium tabular-nums">
                    {item.quantity}
                  </td>
                  <td className="p-2.5 text-center font-mono">[ &nbsp; ]</td>
                </tr>
              ))}
            </tbody>
          </table>

          <section className="grid grid-cols-3 gap-4 pt-6">
            <div className="border-border flex h-28 flex-col justify-between border p-3">
              <span className="text-muted-foreground font-mono text-[10px] uppercase">
                1. DESPACHADO ALMACÉN
              </span>
              <div className="border-border border-t pt-1.5 text-[11px]">
                Nombre y Firma
              </div>
            </div>
            <div className="border-border flex h-28 flex-col justify-between border p-3">
              <span className="text-muted-foreground font-mono text-[10px] uppercase">
                2. TRANSPORTE / CHOFER
              </span>
              <div className="border-border border-t pt-1.5 text-[11px]">
                Placa / C.I. / Firma
              </div>
            </div>
            <div className="border-border flex h-28 flex-col justify-between border p-3">
              <span className="text-muted-foreground font-mono text-[10px] uppercase">
                3. RECIBIDO CONFORME
              </span>
              <div className="border-border border-t pt-1.5 text-[11px]">
                Firma, C.I., Fecha y Sello
              </div>
            </div>
          </section>
        </article>
      ) : null}

      {/* 4. Letter Format: Commercial Quote */}
      {validDocType === "quote" && quote ? (
        <article className="border-border bg-background text-foreground mx-auto max-w-3xl space-y-6 border p-8 text-xs print:max-w-none print:border-0 print:p-4">
          <header className="border-border flex flex-wrap items-start justify-between gap-4 border-b pb-5">
            <div className="space-y-1">
              <p className="text-base font-medium uppercase">{companyName}</p>
              {companyRif ? (
                <p className="font-mono">RIF: {companyRif}</p>
              ) : null}
              {companyAddress ? (
                <p className="text-muted-foreground max-w-sm">
                  {companyAddress}
                </p>
              ) : null}
            </div>

            <div className="text-right">
              <p className="text-muted-foreground font-mono text-[10px] tracking-widest uppercase">
                COTIZACIÓN / PRESUPUESTO COMERCIAL
              </p>
              <p className="mt-1 font-mono text-lg font-medium">
                {quote.quoteNumber}
              </p>
              <p className="text-muted-foreground font-mono text-[11px]">
                Fecha: {new Date(quote.createdAt).toLocaleDateString("es-VE")}
              </p>
              {quote.validUntil ? (
                <p className="font-mono text-[11px]">
                  Válida hasta:{" "}
                  {new Date(quote.validUntil).toLocaleDateString("es-VE")}
                </p>
              ) : null}
            </div>
          </header>

          <section className="border-border space-y-1 border p-3.5">
            <p className="text-muted-foreground font-mono text-[10px] tracking-widest uppercase">
              ATENCIÓN A / CLIENTE
            </p>
            <p className="text-sm font-medium">
              {nonBlank(quoteCustomer?.legalName) ??
                nonBlank(quoteCustomer?.name) ??
                "Cliente Comercial"}
            </p>
            {quoteCustomer?.identification ? (
              <p className="font-mono">
                RIF / C.I.: {quoteCustomer.identification}
              </p>
            ) : null}
          </section>

          <table className="border-border w-full border-collapse border text-xs">
            <thead>
              <tr className="border-border bg-muted/40 border-b text-left">
                <th className="p-2.5 font-mono font-medium">SKU</th>
                <th className="p-2.5 font-medium">Producto</th>
                <th className="p-2.5 text-right font-mono font-medium">
                  Cant.
                </th>
                <th className="p-2.5 text-right font-mono font-medium">
                  Precio USD
                </th>
                <th className="p-2.5 text-right font-mono font-medium">
                  Total USD
                </th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {quote.items.map((item) => (
                <tr key={item.id}>
                  <td className="p-2.5 font-mono">{item.sku ?? "—"}</td>
                  <td className="p-2.5">{item.productName ?? "Producto"}</td>
                  <td className="p-2.5 text-right font-mono tabular-nums">
                    {item.quantity}
                  </td>
                  <td className="p-2.5 text-right font-mono tabular-nums">
                    ${Number(item.unitPrice).toFixed(2)}
                  </td>
                  <td className="p-2.5 text-right font-mono font-medium tabular-nums">
                    ${Number(item.lineTotal).toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="flex flex-col justify-between gap-4 sm:flex-row">
            <div className="text-muted-foreground flex-1 space-y-1">
              {quote.notes ? <p>Observaciones: {quote.notes}</p> : null}
              <p>
                Precios sujetos a disponibilidad de inventario al momento de la
                confirmación del pedido.
              </p>
            </div>

            <div className="border-border w-full space-y-1.5 border p-4 sm:w-72">
              <div className="flex justify-between font-mono">
                <span className="text-muted-foreground">Subtotal USD</span>
                <span>${Number(quote.subtotal).toFixed(2)}</span>
              </div>
              {Number(quote.discount ?? 0) > 0 ? (
                <div className="flex justify-between font-mono">
                  <span className="text-muted-foreground">Descuento USD</span>
                  <span>-${Number(quote.discount).toFixed(2)}</span>
                </div>
              ) : null}
              <div className="border-border flex justify-between border-t pt-2 font-mono text-sm font-medium">
                <span>Total Cotizado USD</span>
                <span>${Number(quote.total).toFixed(2)}</span>
              </div>
              {bcv.rate > 0 ? (
                <div className="flex justify-between font-mono text-xs">
                  <span className="text-muted-foreground">Ref. Bs. (BCV)</span>
                  <span>
                    {formatDualCurrency(Number(quote.total), bcv.rate).bs}
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        </article>
      ) : null}

      {/* 5. Letter Format: Daily Cash Closure Report */}
      {validDocType === "cash-closure" && closure ? (
        <article className="border-border bg-background text-foreground mx-auto max-w-3xl space-y-6 border p-8 text-xs print:max-w-none print:border-0 print:p-4">
          <header className="border-border flex flex-wrap items-start justify-between gap-4 border-b pb-5">
            <div className="space-y-1">
              <p className="text-base font-medium uppercase">{companyName}</p>
              {companyRif ? (
                <p className="font-mono">RIF: {companyRif}</p>
              ) : null}
            </div>

            <div className="text-right">
              <p className="text-muted-foreground font-mono text-[10px] tracking-widest uppercase">
                ACTA DE ARQUEO Y CIERRE DE CAJA
              </p>
              <p className="mt-1 font-mono text-base font-medium">
                Fecha:{" "}
                {new Date(closure.closureDate).toLocaleDateString("es-VE", {
                  timeZone: "America/Caracas",
                })}
              </p>
              <p className="text-muted-foreground font-mono text-[11px]">
                Estado: {closure.status.toUpperCase()}
              </p>
            </div>
          </header>

          <table className="border-border w-full border-collapse border text-xs">
            <thead>
              <tr className="border-border bg-muted/40 border-b text-left">
                <th className="p-3 font-medium">Concepto de Conciliación</th>
                <th className="p-3 text-right font-mono font-medium">
                  Monto USD
                </th>
                {bcv.rate > 0 ? (
                  <th className="p-3 text-right font-mono font-medium">
                    Referencia Bs. (BCV)
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-border divide-y font-mono">
              <tr>
                <td className="p-3 font-sans">Ventas Totales del Turno</td>
                <td className="p-3 text-right">
                  ${Number(closure.totalSales ?? 0).toFixed(2)}
                </td>
                {bcv.rate > 0 ? (
                  <td className="p-3 text-right">
                    {
                      formatDualCurrency(
                        Number(closure.totalSales ?? 0),
                        bcv.rate,
                      ).bs
                    }
                  </td>
                ) : null}
              </tr>
              <tr>
                <td className="p-3 font-sans">Recaudación en Efectivo</td>
                <td className="p-3 text-right">
                  ${Number(closure.totalCash ?? 0).toFixed(2)}
                </td>
                {bcv.rate > 0 ? (
                  <td className="p-3 text-right">
                    {
                      formatDualCurrency(
                        Number(closure.totalCash ?? 0),
                        bcv.rate,
                      ).bs
                    }
                  </td>
                ) : null}
              </tr>
              <tr>
                <td className="p-3 font-sans">
                  Recaudación Medios Digitales (Pago Móvil / POS / Transf. /
                  Zelle)
                </td>
                <td className="p-3 text-right">
                  ${Number(closure.totalDigital ?? 0).toFixed(2)}
                </td>
                {bcv.rate > 0 ? (
                  <td className="p-3 text-right">
                    {
                      formatDualCurrency(
                        Number(closure.totalDigital ?? 0),
                        bcv.rate,
                      ).bs
                    }
                  </td>
                ) : null}
              </tr>
              <tr>
                <td className="p-3 font-sans">Total Esperado en Sistema</td>
                <td className="p-3 text-right">
                  ${Number(closure.expectedTotal ?? 0).toFixed(2)}
                </td>
                {bcv.rate > 0 ? (
                  <td className="p-3 text-right">
                    {
                      formatDualCurrency(
                        Number(closure.expectedTotal ?? 0),
                        bcv.rate,
                      ).bs
                    }
                  </td>
                ) : null}
              </tr>
              <tr>
                <td className="p-3 font-sans font-medium">
                  Total Arqueado / Declarado
                </td>
                <td className="p-3 text-right font-medium">
                  ${Number(closure.actualTotal ?? 0).toFixed(2)}
                </td>
                {bcv.rate > 0 ? (
                  <td className="p-3 text-right font-medium">
                    {
                      formatDualCurrency(
                        Number(closure.actualTotal ?? 0),
                        bcv.rate,
                      ).bs
                    }
                  </td>
                ) : null}
              </tr>
              <tr>
                <td className="p-3 font-sans font-medium">
                  Diferencia / Discrepancia
                </td>
                <td className="p-3 text-right font-medium">
                  {Number(closure.discrepancy ?? 0) >= 0 ? "+" : ""}$
                  {Number(closure.discrepancy ?? 0).toFixed(2)}
                </td>
                {bcv.rate > 0 ? (
                  <td className="p-3 text-right">
                    {
                      formatDualCurrency(
                        Math.abs(Number(closure.discrepancy ?? 0)),
                        bcv.rate,
                      ).bs
                    }
                  </td>
                ) : null}
              </tr>
            </tbody>
          </table>

          {closure.notes ? (
            <div className="border-border border p-3">
              <span className="text-muted-foreground block font-mono text-[10px] uppercase">
                OBSERVACIONES DEL TURNO
              </span>
              <p className="mt-1">{closure.notes}</p>
            </div>
          ) : null}

          <section className="grid grid-cols-2 gap-6 pt-8">
            <div className="border-border flex h-28 flex-col justify-between border p-3">
              <span className="text-muted-foreground font-mono text-[10px] uppercase">
                CAJERO / RESPONSABLE DE TURNO
              </span>
              <div className="border-border border-t pt-1.5 text-[11px]">
                Nombre, C.I. y Firma
              </div>
            </div>
            <div className="border-border flex h-28 flex-col justify-between border p-3">
              <span className="text-muted-foreground font-mono text-[10px] uppercase">
                SUPERVISIÓN / AUDITORÍA ADMINISTRATIVA
              </span>
              <div className="border-border border-t pt-1.5 text-[11px]">
                Conformidad, Fecha y Sello
              </div>
            </div>
          </section>
        </article>
      ) : null}
    </div>
  );
}
