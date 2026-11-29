"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button, Input } from "@cendaro/ui";
import { Icons } from "@cendaro/ui/icons";

import { Dialog } from "~/components/dialog";

interface InviteEmployeeLinkDialogProps {
  open: boolean;
  onClose: () => void;
  isOwner: boolean;
}

type InviteRole = "admin" | "supervisor" | "employee" | "vendor" | "marketing";

export function InviteEmployeeLinkDialog({
  open,
  onClose,
  isOwner,
}: InviteEmployeeLinkDialogProps) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InviteRole>("employee");
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [generated, setGenerated] = useState<{
    inviteUrl: string;
    whatsappShareUrl: string;
    expiresAt: string;
    roleLabel: string;
    emailDeliveryStatus: string;
  } | null>(null);

  const handleResetAndClose = () => {
    setEmail("");
    setRole("employee");
    setPhone("");
    setError("");
    setGenerated(null);
    onClose();
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const res = await fetch("/api/auth/invite-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          role,
          ...(phone.trim() ? { phone: phone.trim() } : {}),
        }),
      });

      const data = (await res.json()) as {
        inviteUrl?: string;
        whatsappShareUrl?: string;
        expiresAt?: string;
        roleLabel?: string;
        emailDeliveryStatus?: string;
        error?: string;
      };

      if (!res.ok || !data.inviteUrl || !data.whatsappShareUrl) {
        setError(data.error ?? "No se pudo generar el enlace de invitación");
        return;
      }

      setGenerated({
        inviteUrl: data.inviteUrl,
        whatsappShareUrl: data.whatsappShareUrl,
        expiresAt: data.expiresAt ?? "",
        roleLabel: data.roleLabel ?? role,
        emailDeliveryStatus: data.emailDeliveryStatus ?? "queued_no_provider",
      });
      toast.success("Enlace firmado de invitación generado (válido 7 días)");
    } catch {
      setError("Error de red al generar la invitación.");
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!generated?.inviteUrl) return;
    try {
      await navigator.clipboard.writeText(generated.inviteUrl);
      toast.success("Enlace copiado al portapapeles");
    } catch {
      toast.error("No se pudo copiar automáticamente");
    }
  };

  return (
    <Dialog
      open={open}
      onClose={handleResetAndClose}
      title="Invitar Integrante por Enlace o WhatsApp"
      description="Genera un enlace firmado criptográficamente (válido por 7 días) para que un nuevo empleado cree su contraseña y entre directo a esta empresa."
    >
      {generated ? (
        <div className="space-y-4">
          <div className="border-border bg-background space-y-2 border p-3.5 text-xs">
            <div className="flex items-center gap-2">
              <Icons.CheckCircle className="text-foreground size-4 shrink-0" />
              <span className="text-foreground font-medium">
                Invitación lista para {email} ({generated.roleLabel})
              </span>
            </div>
            <p className="text-muted-foreground leading-relaxed">
              {generated.emailDeliveryStatus === "sent"
                ? "También enviamos la invitación automáticamente por correo electrónico."
                : "Comparte este enlace directamente por WhatsApp o cópialo para enviarlo a tu colaborador."}
            </p>
            <div className="border-border bg-card border p-2.5 font-mono text-[11px] break-all">
              {generated.inviteUrl}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleCopy()}
              className="h-9 text-xs font-medium"
            >
              <Icons.Copy className="mr-1.5 size-3.5" />
              Copiar enlace
            </Button>
            <a
              href={generated.whatsappShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-9 items-center gap-1.5 px-3 text-xs font-medium transition-colors"
            >
              <Icons.Chat className="size-3.5" />
              Enviar por WhatsApp
            </a>
            <Button
              type="button"
              variant="outline"
              onClick={handleResetAndClose}
              className="h-9 text-xs"
            >
              Cerrar
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void handleGenerate(e)} className="space-y-4">
          {error ? (
            <div className="border-destructive/30 bg-destructive/10 text-destructive flex items-center gap-2 border p-3 text-xs">
              <Icons.Error className="size-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          <div>
            <label
              htmlFor="invite-email"
              className="text-foreground mb-1.5 block text-xs font-medium"
            >
              Correo electrónico del integrante *
            </label>
            <Input
              id="invite-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="empleado@tuempresa.com"
              className="h-9 text-xs"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="invite-role"
                className="text-foreground mb-1.5 block text-xs font-medium"
              >
                Rol asignado *
              </label>
              <select
                id="invite-role"
                value={role}
                onChange={(e) => setRole(e.target.value as InviteRole)}
                className="border-border bg-background text-foreground h-9 w-full border px-2.5 text-xs"
              >
                <option value="employee">Empleado (Caja / Pedidos)</option>
                <option value="supervisor">Supervisor Operativo</option>
                <option value="vendor">Vendedor Nacional</option>
                <option value="marketing">Marketing & Catálogo</option>
                {isOwner ? (
                  <option value="admin">Administrador General</option>
                ) : null}
              </select>
            </div>

            <div>
              <label
                htmlFor="invite-phone"
                className="text-foreground mb-1.5 block text-xs font-medium"
              >
                WhatsApp (opcional)
              </label>
              <Input
                id="invite-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0414-1234567"
                className="h-9 text-xs"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleResetAndClose}
              className="h-9 text-xs"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={loading}
              className="h-9 text-xs font-medium"
            >
              {loading ? "Generando enlace…" : "Generar enlace de invitación"}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
