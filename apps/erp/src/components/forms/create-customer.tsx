"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { FiscalIdType } from "@cendaro/validators";
import {
  createCustomerSchema,
  CUSTOMER_TYPES,
  FISCAL_ID_TYPE_LABELS,
  FISCAL_ID_TYPES,
  fiscalIdTypeOf,
  normalizeFiscalId,
  updateCustomerSchema,
} from "@cendaro/validators";

import { Field, Input, Select } from "~/components/dialog";
import { Can } from "~/components/role-guard";
import {
  SheetBody,
  SheetFooter,
  SheetFormActions,
  SheetModal,
} from "~/components/sheet-modal";
import { useTRPC } from "~/trpc/client";

export interface CreatedCustomerResult {
  id: string;
  name: string;
  legalName?: string | null;
  identification?: string | null;
  address?: string | null;
  phone?: string | null;
  phone2?: string | null;
  email?: string | null;
  customerType?: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** Edit this customer instead of registering a new one. */
  customerId?: string | null;
  onCustomerCreated?: (customer: CreatedCustomerResult) => void;
  onCustomerUpdated?: (customer: CreatedCustomerResult) => void;
}

type CustomerType = (typeof CUSTOMER_TYPES)[number];
type PreferredChannel = "whatsapp" | "email" | "phone" | "in_person";

const CUSTOMER_TYPE_LABELS: Record<CustomerType, string> = {
  retail: "Detal",
  wholesale: "Mayor",
  distributor: "Distribuidor",
  vip: "VIP",
  marketplace: "Marketplace",
  vendor_client: "Cliente Vendedor",
};

const PREFERRED_CHANNEL_LABELS: Record<PreferredChannel, string> = {
  whatsapp: "WhatsApp Comercial",
  email: "Correo Electrónico",
  phone: "Llamada Telefónica",
  in_person: "Visita / Mostrador",
};

const ID_PLACEHOLDERS: Record<FiscalIdType, string> = {
  rif: "J-12345678-9",
  cedula: "V-12345678",
  pasaporte: "AB1234567",
};

interface FormState {
  name: string;
  legalName: string;
  idType: FiscalIdType;
  identification: string;
  customerType: CustomerType;
  phone: string;
  phone2: string;
  email: string;
  address: string;
  assignedVendorId: string;
  notes: string;
  creditLimit: string;
  creditDays: string;
  emailConsent: boolean;
  whatsappConsent: boolean;
  adsMatchConsent: boolean;
  preferredChannel: PreferredChannel;
}

const EMPTY_FORM: FormState = {
  name: "",
  legalName: "",
  idType: "rif",
  identification: "",
  customerType: "retail",
  phone: "",
  phone2: "",
  email: "",
  address: "",
  assignedVendorId: "",
  notes: "",
  creditLimit: "",
  creditDays: "",
  emailConsent: false,
  whatsappConsent: false,
  adsMatchConsent: false,
  preferredChannel: "whatsapp",
};

type FieldErrors = Partial<Record<keyof FormState, string>>;

interface StoredCustomer {
  id: string;
  name: string;
  legalName: string | null;
  identification: string | null;
  address: string | null;
  customerType: string;
  phone: string | null;
  phone2?: string | null;
  email: string | null;
  assignedVendorId?: string | null;
  notes?: string | null;
  creditLimit: number | null;
  creditDays: number | null;
}

function isCustomerType(value: string): value is CustomerType {
  return (CUSTOMER_TYPES as readonly string[]).includes(value);
}

function isPreferredChannel(value: string): value is PreferredChannel {
  return (
    value === "whatsapp" ||
    value === "email" ||
    value === "phone" ||
    value === "in_person"
  );
}

/** Form values for a stored customer; an invalid document starts blank. */
function formFromCustomer(customer: StoredCustomer): FormState {
  const idType = fiscalIdTypeOf(customer.identification);
  const credit = (value: number | null) =>
    value && value > 0 ? String(value) : "";
  return {
    name: customer.name,
    legalName: customer.legalName ?? "",
    idType: idType ?? "rif",
    identification: idType ? (customer.identification ?? "") : "",
    customerType: isCustomerType(customer.customerType)
      ? customer.customerType
      : "retail",
    phone: customer.phone ?? "",
    phone2: customer.phone2 ?? "",
    email: customer.email ?? "",
    address: customer.address ?? "",
    assignedVendorId: customer.assignedVendorId ?? "",
    notes: customer.notes ?? "",
    creditLimit: credit(customer.creditLimit),
    creditDays: credit(customer.creditDays),
    emailConsent: false,
    whatsappConsent: false,
    adsMatchConsent: false,
    preferredChannel: "whatsapp",
  };
}

function toResult(data: StoredCustomer): CreatedCustomerResult {
  return {
    id: data.id,
    name: data.name,
    legalName: data.legalName,
    identification: data.identification,
    address: data.address,
    phone: data.phone,
    phone2: data.phone2 ?? null,
    email: data.email,
    customerType: data.customerType,
  };
}

function VendorAssignSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (vendorId: string) => void;
}) {
  const trpc = useTRPC();
  const { data: members } = useQuery(trpc.users.list.queryOptions());
  const activeMembers = (members ?? []).filter((m) => m.status === "active");

  return (
    <Field
      label="Asesor / Vendedor Asignado"
      hint="Opcional: vincula la cartera comercial a un miembro del equipo"
    >
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Sin vendedor asignado (Mostrador / General)</option>
        {activeMembers.map((m) => (
          <option key={m.id} value={m.id}>
            {m.fullName || m.email} ({m.role})
          </option>
        ))}
      </Select>
    </Field>
  );
}

/**
 * Create or edit a customer — captures the buyer data SENIAT requires on an
 * invoice (Providencias SNAT/2011/00071 and SNAT/2024/000102), secondary
 * contact/commercial preferences, vendor assignment, and auditable marketing
 * opt-in preferences.
 */
export function CreateCustomerDialog({
  open,
  onClose,
  customerId,
  onCustomerCreated,
  onCustomerUpdated,
}: Props) {
  const trpc = useTRPC();
  const isEdit = Boolean(customerId);

  const { data: stored, isLoading } = useQuery({
    ...trpc.sales.customerById.queryOptions({ id: customerId ?? "" }),
    enabled: open && isEdit,
  });

  const { data: dossier } = useQuery({
    ...trpc.sales.customer360ById.queryOptions({ id: customerId ?? "" }),
    enabled: open && isEdit,
  });

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      title={isEdit ? "Editar Cliente" : "Nuevo Cliente"}
      description="Ficha fiscal SENIAT, datos comerciales 360° y preferencias auditables de contacto."
    >
      {isEdit && !stored ? (
        <SheetBody>
          <p className="text-muted-foreground text-sm">
            {isLoading ? "Cargando cliente…" : "Cliente no encontrado."}
          </p>
        </SheetBody>
      ) : (
        <CustomerForm
          key={isEdit ? (stored?.id ?? "edit") : "new"}
          stored={isEdit ? (stored ?? null) : null}
          storedConsent={
            isEdit && dossier?.intelligence
              ? {
                  emailConsent:
                    dossier.intelligence.emailConsent === "opted_in",
                  whatsappConsent:
                    dossier.intelligence.whatsappConsent === "opted_in",
                  adsMatchConsent:
                    dossier.intelligence.adsMatchConsent === "opted_in",
                  preferredChannel: isPreferredChannel(
                    dossier.intelligence.preferredChannel,
                  )
                    ? dossier.intelligence.preferredChannel
                    : "whatsapp",
                }
              : null
          }
          onClose={onClose}
          onCustomerCreated={onCustomerCreated}
          onCustomerUpdated={onCustomerUpdated}
        />
      )}
    </SheetModal>
  );
}

interface CustomerFormProps {
  stored: StoredCustomer | null;
  storedConsent: {
    emailConsent: boolean;
    whatsappConsent: boolean;
    adsMatchConsent: boolean;
    preferredChannel: PreferredChannel;
  } | null;
  onClose: () => void;
  onCustomerCreated?: (customer: CreatedCustomerResult) => void;
  onCustomerUpdated?: (customer: CreatedCustomerResult) => void;
}

function CustomerForm({
  stored,
  storedConsent,
  onClose,
  onCustomerCreated,
  onCustomerUpdated,
}: CustomerFormProps) {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const [form, setForm] = useState<FormState>(() =>
    stored ? formFromCustomer(stored) : EMPTY_FORM,
  );
  const [consentTouched, setConsentTouched] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});

  useEffect(() => {
    if (storedConsent && !consentTouched) {
      setForm((prev) => ({
        ...prev,
        emailConsent: storedConsent.emailConsent,
        whatsappConsent: storedConsent.whatsappConsent,
        adsMatchConsent: storedConsent.adsMatchConsent,
        preferredChannel: storedConsent.preferredChannel,
      }));
    }
  }, [storedConsent, consentTouched]);

  const finish = () => {
    void qc.invalidateQueries({ queryKey: [["sales"]] });
    void qc.invalidateQueries({ queryKey: [["campaigns"]] });
    if (!stored) setForm(EMPTY_FORM);
    setConsentTouched(false);
    setErrors({});
    onClose();
  };

  const create = useMutation(
    trpc.sales.createCustomer.mutationOptions({
      onSuccess: (data) => {
        if (data) onCustomerCreated?.(toResult(data));
        finish();
      },
    }),
  );
  const update = useMutation(
    trpc.sales.updateCustomer.mutationOptions({
      onSuccess: (data) => {
        if (data) onCustomerUpdated?.(toResult(data));
        finish();
      },
    }),
  );
  const mutationError = create.error ?? update.error;

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const setConsent = <
    K extends
      | "emailConsent"
      | "whatsappConsent"
      | "adsMatchConsent"
      | "preferredChannel",
  >(
    key: K,
    value: FormState[K],
  ) => {
    setConsentTouched(true);
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const idPreview = form.identification.trim()
    ? normalizeFiscalId(form.idType, form.identification)
    : null;
  const invalidStoredId =
    stored?.identification && fiscalIdTypeOf(stored.identification) === null
      ? stored.identification
      : null;

  const showErrors = (issues: { path: PropertyKey[]; message: string }[]) => {
    const next: FieldErrors = {};
    for (const issue of issues) {
      const key = issue.path[0] as keyof FormState | undefined;
      if (key && !next[key]) next[key] = issue.message;
    }
    setErrors(next);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const fields = {
      name: form.name,
      idType: form.idType,
      identification: form.identification,
      address: form.address,
      customerType: form.customerType,
    };

    const hasAnyNewConsent =
      form.emailConsent ||
      form.whatsappConsent ||
      form.adsMatchConsent ||
      consentTouched;

    const consentPayload = hasAnyNewConsent
      ? {
          emailConsent: form.emailConsent,
          whatsappConsent: form.whatsappConsent,
          adsMatchConsent: form.adsMatchConsent,
          preferredChannel: form.preferredChannel,
          consentSource: "crm_manual" as const,
        }
      : undefined;

    if (stored) {
      const parsed = updateCustomerSchema.safeParse({
        ...fields,
        id: stored.id,
        legalName: form.legalName,
        phone: form.phone,
        phone2: form.phone2,
        email: form.email,
        notes: form.notes,
        ...(form.assignedVendorId !== (stored.assignedVendorId ?? "")
          ? { assignedVendorId: form.assignedVendorId || null }
          : {}),
        creditLimit: form.creditLimit ? parseFloat(form.creditLimit) : 0,
        creditDays: form.creditDays ? parseInt(form.creditDays, 10) : 0,
        ...(consentTouched ? { marketingConsent: consentPayload } : {}),
      });
      if (!parsed.success) {
        showErrors(parsed.error.issues);
        return;
      }
      update.mutate(parsed.data);
      return;
    }

    const parsed = createCustomerSchema.safeParse({
      ...fields,
      legalName: form.legalName || undefined,
      phone: form.phone || undefined,
      phone2: form.phone2 || undefined,
      email: form.email || undefined,
      notes: form.notes || undefined,
      assignedVendorId: form.assignedVendorId || undefined,
      creditLimit: form.creditLimit ? parseFloat(form.creditLimit) : undefined,
      creditDays: form.creditDays ? parseInt(form.creditDays, 10) : undefined,
      ...(consentPayload ? { marketingConsent: consentPayload } : {}),
    });
    if (!parsed.success) {
      showErrors(parsed.error.issues);
      return;
    }
    create.mutate(parsed.data);
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="flex h-full flex-col">
      <SheetBody>
        {invalidStoredId && (
          <p
            role="status"
            className="bg-status-warning-bg text-status-warning-fg px-3 py-2 text-xs"
          >
            El documento registrado ({invalidStoredId}) no es un RIF, cédula o
            pasaporte válido. Ingresa el documento real del cliente.
          </p>
        )}

        <Field
          label="Nombre y apellido / Razón social"
          required
          error={errors.name}
        >
          <Input
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder="Inversiones Miranda C.A."
            autoComplete="off"
          />
        </Field>

        <div className="grid grid-cols-2 gap-4">
          <Field label="Tipo de documento" required>
            <Select
              value={form.idType}
              onChange={(e) => set("idType", e.target.value as FiscalIdType)}
            >
              {FISCAL_ID_TYPES.map((type) => (
                <option key={type} value={type}>
                  {FISCAL_ID_TYPE_LABELS[type]}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Número de documento"
            required
            error={errors.identification}
            hint={
              idPreview?.ok
                ? `Se registrará como ${idPreview.value}`
                : form.idType === "rif"
                  ? "Incluye el dígito verificador"
                  : "Persona natural sin RIF"
            }
          >
            <Input
              value={form.identification}
              onChange={(e) => set("identification", e.target.value)}
              onBlur={() => {
                if (idPreview && !idPreview.ok) {
                  setErrors((prev) => ({
                    ...prev,
                    identification: idPreview.message,
                  }));
                }
              }}
              placeholder={ID_PLACEHOLDERS[form.idType]}
              autoComplete="off"
            />
          </Field>
        </div>

        <Field
          label="Domicilio fiscal"
          required
          error={errors.address}
          hint="Dirección completa tal como debe aparecer en la factura"
        >
          <Input
            value={form.address}
            onChange={(e) => set("address", e.target.value)}
            placeholder="Av. Urdaneta, Edif. Centro, Piso 2, Caracas, Distrito Capital"
            autoComplete="off"
          />
        </Field>

        <div className="grid grid-cols-2 gap-4">
          <Field label="Nombre legal" error={errors.legalName}>
            <Input
              value={form.legalName}
              onChange={(e) => set("legalName", e.target.value)}
              placeholder="Si difiere del nombre comercial"
            />
          </Field>
          <Field label="Tipo de Cliente">
            <Select
              value={form.customerType}
              onChange={(e) =>
                set("customerType", e.target.value as CustomerType)
              }
            >
              {CUSTOMER_TYPES.map((type) => (
                <option key={type} value={type}>
                  {CUSTOMER_TYPE_LABELS[type]}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <Field label="Teléfono Principal" error={errors.phone}>
            <Input
              value={form.phone}
              onChange={(e) => set("phone", e.target.value)}
              placeholder="+58 412 1234567"
            />
          </Field>
          <Field label="Teléfono Secundario / Alterno" error={errors.phone2}>
            <Input
              value={form.phone2}
              onChange={(e) => set("phone2", e.target.value)}
              placeholder="+58 414 9876543"
            />
          </Field>
        </div>

        <Field label="Correo Electrónico" error={errors.email}>
          <Input
            type="email"
            value={form.email}
            onChange={(e) => set("email", e.target.value)}
            placeholder="compras@empresa.com"
          />
        </Field>

        <Can module="users" action="read">
          <VendorAssignSelect
            value={form.assignedVendorId}
            onChange={(vid) => set("assignedVendorId", vid)}
          />
        </Can>

        <Field
          label="Notas Comerciales y Preferencias"
          hint="Horarios de recepción, marcas frecuentes, acuerdos comerciales"
          error={errors.notes}
        >
          <textarea
            rows={2}
            value={form.notes}
            onChange={(e) => set("notes", e.target.value)}
            placeholder="Ej. Recibe despacho lunes y jueves antes de las 3pm; prefiere repuestos japoneses."
            className="border-border bg-background text-foreground focus:border-primary w-full border px-3 py-2 text-xs focus:outline-none"
          />
        </Field>

        <Can module="customers" action="approve">
          <div className="grid grid-cols-2 gap-4">
            <Field
              label="Límite de Crédito ($)"
              hint="Dejar vacío = sin crédito"
              error={errors.creditLimit}
            >
              <Input
                type="number"
                step="0.01"
                min="0"
                value={form.creditLimit}
                onChange={(e) => set("creditLimit", e.target.value)}
                placeholder="5000"
              />
            </Field>
            <Field
              label="Días de Crédito"
              hint="Plazo en días"
              error={errors.creditDays}
            >
              <Input
                type="number"
                min="0"
                value={form.creditDays}
                onChange={(e) => set("creditDays", e.target.value)}
                placeholder="30"
              />
            </Field>
          </div>
        </Can>

        <div className="border-border bg-secondary/20 space-y-3 border p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-foreground text-xs font-medium tracking-wider uppercase">
              Consentimiento Comercial Auditable
            </span>
            <span className="text-muted-foreground font-mono text-[10px]">
              WORM Ledger
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 text-xs">
            <label className="text-foreground flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={form.whatsappConsent}
                onChange={(e) =>
                  setConsent("whatsappConsent", e.target.checked)
                }
                className="size-3.5"
              />
              <span>
                Opt-In seguimiento comercial y alertas por teléfono/mensajería
              </span>
            </label>
            <label className="text-foreground flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={form.emailConsent}
                onChange={(e) => setConsent("emailConsent", e.target.checked)}
                className="size-3.5"
              />
              <span>
                Opt-In boletines de catálogo y listas de precios por correo
              </span>
            </label>
            <label className="text-foreground flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={form.adsMatchConsent}
                onChange={(e) =>
                  setConsent("adsMatchConsent", e.target.checked)
                }
                className="size-3.5"
              />
              <span>
                Autoriza audiencias cifradas SHA-256 (Google Ads / Meta Custom
                Match)
              </span>
            </label>
          </div>
          <Field label="Canal Preferido de Contacto Comercial">
            <Select
              value={form.preferredChannel}
              onChange={(e) =>
                setConsent(
                  "preferredChannel",
                  e.target.value as PreferredChannel,
                )
              }
            >
              {(
                Object.keys(PREFERRED_CHANNEL_LABELS) as PreferredChannel[]
              ).map((ch) => (
                <option key={ch} value={ch}>
                  {PREFERRED_CHANNEL_LABELS[ch]}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {mutationError && (
          <div className="border-destructive/30 bg-destructive/10 text-destructive border p-3 text-sm">
            {mutationError.message}
          </div>
        )}
      </SheetBody>

      <SheetFooter>
        <SheetFormActions
          onCancel={onClose}
          submitting={create.isPending || update.isPending}
          submitLabel={stored ? "Guardar Cambios" : "Crear Cliente"}
        />
      </SheetFooter>
    </form>
  );
}

export const CreateCustomerSheet = CreateCustomerDialog;
