"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button, Input } from "@cendaro/ui";
import { Icons } from "@cendaro/ui/icons";
import { STARTER_QUOTA } from "@cendaro/validators";

import { useWorkspace } from "~/hooks/use-workspace";
import { useTRPC } from "~/trpc/client";

export function FirstWorkspaceOnboarding() {
  const router = useRouter();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { switchWorkspace } = useWorkspace();

  const [companyName, setCompanyName] = useState("");
  const [rif, setRif] = useState("");
  const [phone, setPhone] = useState("");
  const [warehouseName, setWarehouseName] = useState("Almacén Principal");
  const [formError, setFormError] = useState("");

  const { data: invitations, refetch: refetchInvitations } = useQuery(
    trpc.workspace.invitations.queryOptions(),
  );

  const acceptInviteMutation = useMutation(
    trpc.workspace.acceptInvite.mutationOptions({
      onSuccess: async (_res, vars) => {
        toast.success("Invitación aceptada. Entrando al espacio de trabajo…");
        switchWorkspace(vars.workspaceId);
        await queryClient.invalidateQueries({ queryKey: [["workspace"]] });
        router.push("/dashboard");
        router.refresh();
      },
      onError: (err) => {
        toast.error(err.message || "No se pudo aceptar la invitación");
      },
    }),
  );

  const declineInviteMutation = useMutation(
    trpc.workspace.declineInvite.mutationOptions({
      onSuccess: () => {
        toast.success("Invitación descartada");
        void refetchInvitations();
      },
      onError: (err) => {
        toast.error(err.message || "No se pudo rechazar la invitación");
      },
    }),
  );

  const bootstrapMutation = useMutation(
    trpc.workspace.bootstrapFirstWorkspace.mutationOptions({
      onSuccess: async (result) => {
        toast.success(`Empresa "${result.workspaceName}" activada`);
        switchWorkspace(result.workspaceId);
        await queryClient.invalidateQueries({ queryKey: [["workspace"]] });
        router.push("/dashboard");
        router.refresh();
      },
      onError: (err) => {
        setFormError(
          err.message || "No pudimos crear tu empresa. Revisa los datos.",
        );
      },
    }),
  );

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError("");
    if (companyName.trim().length < 2) {
      setFormError("Ingresa el nombre comercial de tu empresa o tienda.");
      return;
    }

    bootstrapMutation.mutate({
      companyName: companyName.trim(),
      ...(rif.trim() ? { rif: rif.trim() } : {}),
      ...(phone.trim() ? { phone: phone.trim() } : {}),
      ...(warehouseName.trim() ? { warehouseName: warehouseName.trim() } : {}),
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 py-8 md:py-12">
      {invitations && invitations.length > 0 ? (
        <section className="border-border bg-card border p-6">
          <div className="flex items-center gap-2">
            <Icons.Mail className="text-foreground size-4" />
            <h2 className="text-foreground text-sm font-medium">
              Tienes invitaciones pendientes ({invitations.length})
            </h2>
          </div>
          <p className="text-muted-foreground mt-1 text-xs">
            Puedes unirte directamente a una empresa existente que te invitó:
          </p>
          <div className="mt-4 space-y-2.5">
            {invitations.map((inv) => (
              <div
                key={inv.workspaceId}
                className="border-border bg-background flex flex-col gap-3 border p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="text-foreground text-sm font-medium">
                    {inv.workspaceName}
                  </p>
                  <p className="text-muted-foreground font-mono text-xs">
                    Rol asignado: {inv.role}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={acceptInviteMutation.isPending}
                    onClick={() =>
                      acceptInviteMutation.mutate({
                        workspaceId: inv.workspaceId,
                      })
                    }
                    className="h-9 px-4 text-xs"
                  >
                    Aceptar y entrar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={declineInviteMutation.isPending}
                    onClick={() =>
                      declineInviteMutation.mutate({
                        workspaceId: inv.workspaceId,
                      })
                    }
                    className="h-9 px-3 text-xs"
                  >
                    Rechazar
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="border-border bg-card border p-6 md:p-8">
        <div className="border-border border-b pb-5">
          <p className="text-muted-foreground font-mono text-xs tracking-widest uppercase">
            PASO ÚNICO · PLAN STARTER
          </p>
          <h1 className="text-foreground mt-2 font-serif text-2xl font-normal tracking-tight">
            Configura tu empresa en Cendaro
          </h1>
          <p className="text-muted-foreground mt-1.5 text-sm leading-relaxed">
            Crearemos tu espacio aislado con tasa BCV al día, punto de venta,
            catálogo (hasta {STARTER_QUOTA.maxProducts} productos) y tu primer
            almacén operativo.
          </p>
        </div>

        {formError ? (
          <div className="border-destructive/30 bg-destructive/10 text-destructive mt-5 flex items-center gap-2.5 border p-3 text-xs">
            <Icons.Error className="size-4 shrink-0" />
            <span>{formError}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="onb-company"
              className="text-muted-foreground mb-1.5 block text-xs"
            >
              Nombre de la empresa o comercio *
            </label>
            <Input
              id="onb-company"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="Ej. Distribuidora Los Andes C.A."
              required
              maxLength={160}
              className="h-11"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="onb-rif"
                className="text-muted-foreground mb-1.5 block text-xs"
              >
                RIF fiscal (opcional)
              </label>
              <Input
                id="onb-rif"
                value={rif}
                onChange={(e) => setRif(e.target.value)}
                placeholder="J-12345678-9"
                maxLength={32}
                className="h-11 font-mono"
              />
            </div>

            <div>
              <label
                htmlFor="onb-phone"
                className="text-muted-foreground mb-1.5 block text-xs"
              >
                WhatsApp / Teléfono (opcional)
              </label>
              <Input
                id="onb-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0414-1234567"
                maxLength={40}
                className="h-11"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="onb-warehouse"
              className="text-muted-foreground mb-1.5 block text-xs"
            >
              Nombre de tu primer almacén
            </label>
            <Input
              id="onb-warehouse"
              value={warehouseName}
              onChange={(e) => setWarehouseName(e.target.value)}
              placeholder="Almacén Principal"
              maxLength={120}
              className="h-11"
            />
          </div>

          <div className="pt-2">
            <Button
              type="submit"
              disabled={bootstrapMutation.isPending}
              className="h-11 w-full text-sm font-medium"
            >
              {bootstrapMutation.isPending
                ? "Preparando tu empresa…"
                : "Activar mi empresa y abrir el panel"}
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
