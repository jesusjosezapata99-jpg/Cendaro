"use client";

import { Suspense, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import Script from "next/script";

import { Button, Input } from "@cendaro/ui";
import { Icons } from "@cendaro/ui/icons";
import { STARTER_QUOTA } from "@cendaro/validators";

import { env } from "~/env";

declare global {
  interface Window {
    onRegisterTurnstileSuccess?: (token: string) => void;
    onRegisterTurnstileError?: () => void;
  }
}

interface InvitePreviewMeta {
  valid: boolean;
  workspaceName?: string;
  email?: string;
  role?: string;
  roleLabel?: string;
  expiresAt?: string;
  error?: string;
}

export default function RegisterPage() {
  return (
    <Suspense>
      <RegisterContent />
    </Suspense>
  );
}

function RegisterContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedPlan = searchParams.get("plan");
  const inviteToken = searchParams.get("invite");
  const turnstileSiteKey = env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

  const [inviteMeta, setInviteMeta] = useState<InvitePreviewMeta | null>(null);
  const [inviteLoading, setInviteLoading] = useState(Boolean(inviteToken));

  const [fullName, setFullName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rif, setRif] = useState("");
  const [phone, setPhone] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [verificationPending, setVerificationPending] = useState(false);
  const [resendMessage, setResendMessage] = useState("");
  const [resendBusy, setResendBusy] = useState(false);

  useEffect(() => {
    if (!inviteToken) {
      setInviteMeta(null);
      setInviteLoading(false);
      return;
    }

    let cancelled = false;
    setInviteLoading(true);
    fetch(`/api/auth/invite-link?token=${encodeURIComponent(inviteToken)}`)
      .then((res) => res.json() as Promise<InvitePreviewMeta>)
      .then((meta) => {
        if (cancelled) return;
        setInviteMeta(meta);
        if (meta.valid && meta.email) {
          setEmail(meta.email);
        } else if (meta.error) {
          setError(meta.error);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError("No pudimos validar el enlace de invitación.");
        }
      })
      .finally(() => {
        if (!cancelled) setInviteLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [inviteToken]);

  useEffect(() => {
    if (!turnstileSiteKey) return;
    window.onRegisterTurnstileSuccess = (token: string) => {
      setCaptchaToken(token);
    };
    window.onRegisterTurnstileError = () => {
      setCaptchaToken("");
    };
    return () => {
      delete window.onRegisterTurnstileSuccess;
      delete window.onRegisterTurnstileError;
    };
  }, [turnstileSiteKey]);

  const isInviteMode = Boolean(inviteToken && inviteMeta?.valid);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      if (inviteToken) {
        const res = await fetch("/api/auth/accept-invite-link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token: inviteToken,
            fullName,
            password,
            ...(phone.trim() ? { phone: phone.trim() } : {}),
            ...(captchaToken ? { captchaToken } : {}),
            websiteUrl,
          }),
        });

        const data = (await res.json()) as {
          status?: "authenticated";
          redirectTo?: string;
          error?: string;
        };

        if (!res.ok) {
          setError(data.error ?? "No se pudo aceptar la invitación");
          return;
        }

        router.push(data.redirectTo ?? "/dashboard");
        router.refresh();
        return;
      }

      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          companyName,
          email,
          password,
          ...(rif.trim() ? { rif: rif.trim() } : {}),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          ...(captchaToken ? { captchaToken } : {}),
          websiteUrl,
        }),
      });

      const data = (await res.json()) as {
        status?: "authenticated" | "verification_required";
        redirectTo?: string;
        error?: string;
      };

      if (!res.ok) {
        setError(data.error ?? "No se pudo crear la cuenta");
        return;
      }

      if (data.status === "authenticated") {
        router.push(data.redirectTo ?? "/dashboard");
        router.refresh();
        return;
      }

      setVerificationPending(true);
    } catch {
      setError("Error de conexión. Verifica tu red e intenta nuevamente.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResendVerification() {
    if (!email.trim()) return;
    setResendBusy(true);
    setResendMessage("");
    try {
      const res = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          ...(captchaToken ? { captchaToken } : {}),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setResendMessage(data.error ?? "Intenta nuevamente en unos minutos.");
      } else {
        setResendMessage(
          "Enviamos un nuevo enlace de confirmación a tu correo.",
        );
      }
    } catch {
      setResendMessage("No se pudo reenviar el correo en este momento.");
    } finally {
      setResendBusy(false);
    }
  }

  return (
    <div className="bg-background relative flex min-h-screen w-full">
      {turnstileSiteKey ? (
        <Script
          src="https://challenges.cloudflare.com/turnstile/v0/api.js"
          strategy="afterInteractive"
        />
      ) : null}

      {/* Top-left Logo */}
      <div className="fixed top-6 left-6 z-20">
        <Link
          href="/"
          className="focus-visible:ring-ring flex items-center gap-2.5 outline-none focus-visible:ring-1"
          aria-label="Cendaro — Ir al inicio"
        >
          <Image
            src="/cendaro-logo.png"
            alt="Cendaro"
            width={24}
            height={24}
            className="size-6 invert dark:invert-0"
            priority
          />
          <span className="text-foreground text-sm font-medium tracking-tight">
            Cendaro
          </span>
        </Link>
      </div>

      {/* Left Column — Starter Plan Summary + Commercial Upgrade Path */}
      <div className="border-border bg-card relative hidden border-r p-12 lg:flex lg:w-1/2 lg:flex-col lg:justify-between">
        <div />

        <div className="my-auto max-w-lg">
          <p className="text-muted-foreground font-mono text-xs tracking-widest uppercase">
            {isInviteMode
              ? "INVITACIÓN DE EQUIPO CORPORATIVO"
              : "CUENTA GRATUITA · PLAN STARTER"}
          </p>
          <h2 className="text-foreground mt-3 font-serif text-3xl font-normal tracking-tight">
            {isInviteMode
              ? `Únete al espacio operativo de ${inviteMeta?.workspaceName ?? "tu empresa"}.`
              : "Empieza a operar tu catálogo, stock y caja hoy mismo."}
          </h2>
          <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
            {isInviteMode
              ? `Recibiste acceso directo con el rol de ${inviteMeta?.roleLabel ?? inviteMeta?.role ?? "miembro"}. Configura tu nombre y contraseña para entrar al panel.`
              : "Tu empresa queda aislada con seguridad por compañía, conversión USD / Bs con tasa BCV y sin requerir tarjeta de crédito."}
          </p>

          {!isInviteMode ? (
            <>
              <ul className="border-border mt-8 space-y-3 border-t pt-6 text-sm">
                <li className="flex items-start gap-3">
                  <Icons.Check className="text-foreground mt-0.5 size-4 shrink-0" />
                  <span>
                    Catálogo, inventario, pedidos, punto de venta (POS),
                    clientes y pagos
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <Icons.Check className="text-foreground mt-0.5 size-4 shrink-0" />
                  <span>
                    {STARTER_QUOTA.maxUsers} usuario propietario ·{" "}
                    {STARTER_QUOTA.maxWarehouses} almacén operativo
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <Icons.Check className="text-foreground mt-0.5 size-4 shrink-0" />
                  <span>
                    Hasta {STARTER_QUOTA.maxProducts} productos y{" "}
                    {STARTER_QUOTA.maxCustomers} clientes incluidos
                  </span>
                </li>
              </ul>

              <div className="border-border bg-background mt-8 border p-5">
                <p className="text-foreground text-xs font-medium">
                  ¿Importas contenedores, tienes vendedores de calle o varios
                  almacenes?
                </p>
                <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                  En los planes Pro y Empresa migramos tu catálogo y stock desde
                  Excel y activamos todos los módulos acompañados por nuestro
                  equipo.
                </p>
                <Link
                  href="/contacto?plan=pro"
                  className="text-foreground mt-3 inline-flex items-center gap-1.5 text-xs font-medium underline underline-offset-4"
                >
                  <span>Solicitar diagnóstico para Plan Pro o Empresa</span>
                  <Icons.ArrowForward className="size-3.5" />
                </Link>
              </div>
            </>
          ) : null}
        </div>

        <p className="text-muted-foreground text-xs">
          Cendaro ERP · Dólares y bolívares con tasa BCV al día
        </p>
      </div>

      {/* Right Column — Registration Form or Verification Notice */}
      <div className="flex flex-1 items-center justify-center px-6 pt-20 pb-12 lg:p-12">
        <div className="w-full max-w-md">
          {verificationPending ? (
            <div className="border-border bg-card border p-6 md:p-8">
              <div className="border-border flex size-10 items-center justify-center border">
                <Icons.Mail className="text-foreground size-5" />
              </div>
              <h1 className="text-foreground mt-5 font-serif text-2xl font-normal tracking-tight">
                Confirma tu correo electrónico
              </h1>
              <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
                Enviamos un enlace de activación a{" "}
                <span className="text-foreground font-medium">{email}</span>. Al
                abrirlo, tu empresa{" "}
                <span className="text-foreground font-medium">
                  {companyName}
                </span>{" "}
                quedará creada automáticamente y entrarás directo al panel.
              </p>

              {resendMessage ? (
                <p className="border-border bg-background text-foreground mt-4 border p-3 text-xs">
                  {resendMessage}
                </p>
              ) : null}

              <div className="mt-6 flex flex-col gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  disabled={resendBusy}
                  onClick={handleResendVerification}
                  className="h-11 w-full text-xs font-medium"
                >
                  {resendBusy
                    ? "Reenviando enlace…"
                    : "Reenviar correo de confirmación"}
                </Button>
                <Link
                  href="/login"
                  className="text-muted-foreground hover:text-foreground py-2 text-center text-xs underline underline-offset-4"
                >
                  Ya confirmé mi correo · Ir a iniciar sesión
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div className="mb-6 text-left">
                <h1 className="text-foreground font-serif text-2xl font-normal tracking-tight">
                  {isInviteMode
                    ? "Aceptar invitación al equipo"
                    : "Crear cuenta en Cendaro"}
                </h1>
                <p className="text-muted-foreground mt-1.5 text-sm">
                  {isInviteMode
                    ? `Ingresa a ${inviteMeta?.workspaceName ?? "tu empresa"} como ${inviteMeta?.roleLabel ?? inviteMeta?.role ?? "miembro"}.`
                    : "Activa tu empresa en el Plan Starter gratuito en menos de un minuto."}
                </p>
              </div>

              {inviteLoading ? (
                <div className="border-border bg-card mb-5 border p-4 text-xs">
                  Verificando invitación corporativa…
                </div>
              ) : null}

              {isInviteMode ? (
                <div className="border-border bg-card mb-5 border p-3.5 text-xs">
                  <p className="text-foreground font-medium">
                    Empresa: {inviteMeta?.workspaceName}
                  </p>
                  <p className="text-muted-foreground mt-0.5">
                    Rol asignado:{" "}
                    <span className="text-foreground font-medium">
                      {inviteMeta?.roleLabel ?? inviteMeta?.role}
                    </span>
                  </p>
                </div>
              ) : null}

              {!inviteToken &&
              (requestedPlan === "pro" || requestedPlan === "empresa") ? (
                <div className="border-border bg-card mb-5 border p-3.5 text-xs">
                  <p className="text-foreground font-medium">
                    ¿Buscas activar el Plan{" "}
                    {requestedPlan === "pro" ? "Pro" : "Empresa"}?
                  </p>
                  <p className="text-muted-foreground mt-1 leading-relaxed">
                    Puedes abrir tu cuenta Starter gratuita aquí mismo o{" "}
                    <Link
                      href={`/contacto?plan=${requestedPlan}`}
                      className="text-foreground font-medium underline underline-offset-4"
                    >
                      dejar tus datos comerciales para migración asistida
                    </Link>
                    .
                  </p>
                </div>
              ) : null}

              {error ? (
                <div className="border-destructive/30 bg-destructive/10 text-destructive mb-5 flex items-center gap-2.5 border p-3 text-xs">
                  <Icons.Error className="size-4 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : null}

              <form onSubmit={handleSubmit} className="space-y-4">
                {/* Honeypot anti-bot field */}
                <div className="hidden" aria-hidden="true">
                  <label htmlFor="reg-website">Sitio web</label>
                  <input
                    id="reg-website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                  />
                </div>

                <div>
                  <label
                    htmlFor="fullName"
                    className="text-muted-foreground mb-1.5 block text-xs"
                  >
                    Tu nombre y apellido *
                  </label>
                  <Input
                    id="fullName"
                    name="fullName"
                    type="text"
                    required
                    maxLength={160}
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Ej. Carlos Mendoza"
                    className="h-11"
                  />
                </div>

                {!inviteToken ? (
                  <div>
                    <label
                      htmlFor="companyName"
                      className="text-muted-foreground mb-1.5 block text-xs"
                    >
                      Nombre de tu empresa o comercio *
                    </label>
                    <Input
                      id="companyName"
                      name="companyName"
                      type="text"
                      required
                      maxLength={160}
                      autoComplete="organization"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Ej. Inversiones El Faro C.A."
                      className="h-11"
                    />
                  </div>
                ) : null}

                <div>
                  <label
                    htmlFor="email"
                    className="text-muted-foreground mb-1.5 block text-xs"
                  >
                    Correo electrónico *
                  </label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    required
                    readOnly={isInviteMode}
                    maxLength={254}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="carlos@tuempresa.com"
                    className={
                      isInviteMode ? "bg-muted/40 h-11 font-mono" : "h-11"
                    }
                  />
                </div>

                <div>
                  <label
                    htmlFor="password"
                    className="text-muted-foreground mb-1.5 block text-xs"
                  >
                    Contraseña (mínimo 8 caracteres) *
                  </label>
                  <Input
                    id="password"
                    name="password"
                    type="password"
                    required
                    minLength={8}
                    maxLength={256}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Crea una contraseña segura"
                    className="h-11"
                  />
                </div>

                <div
                  className={
                    inviteToken
                      ? "grid grid-cols-1 gap-3"
                      : "grid grid-cols-1 gap-3 sm:grid-cols-2"
                  }
                >
                  {!inviteToken ? (
                    <div>
                      <label
                        htmlFor="rif"
                        className="text-muted-foreground mb-1.5 block text-xs"
                      >
                        RIF (opcional)
                      </label>
                      <Input
                        id="rif"
                        name="rif"
                        type="text"
                        maxLength={32}
                        value={rif}
                        onChange={(e) => setRif(e.target.value)}
                        placeholder="J-12345678-9"
                        className="h-11 font-mono"
                      />
                    </div>
                  ) : null}

                  <div>
                    <label
                      htmlFor="phone"
                      className="text-muted-foreground mb-1.5 block text-xs"
                    >
                      WhatsApp (opcional)
                    </label>
                    <Input
                      id="phone"
                      name="phone"
                      type="tel"
                      maxLength={40}
                      autoComplete="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0414-1234567"
                      className="h-11"
                    />
                  </div>
                </div>

                {turnstileSiteKey ? (
                  <div className="pt-1">
                    <div
                      className="cf-turnstile"
                      data-sitekey={turnstileSiteKey}
                      data-callback="onRegisterTurnstileSuccess"
                      data-error-callback="onRegisterTurnstileError"
                      data-theme="auto"
                    />
                  </div>
                ) : null}

                <div className="pt-2">
                  <Button
                    type="submit"
                    disabled={
                      loading ||
                      inviteLoading ||
                      Boolean(inviteToken && inviteMeta && !inviteMeta.valid)
                    }
                    className="h-11 w-full text-sm font-medium"
                  >
                    {loading
                      ? isInviteMode
                        ? "Uniendo al equipo…"
                        : "Creando cuenta y empresa…"
                      : isInviteMode
                        ? "Aceptar invitación y entrar"
                        : "Crear cuenta Starter"}
                  </Button>
                </div>

                <p className="text-muted-foreground pt-1 text-center text-[11px] leading-relaxed">
                  Al registrarte aceptas los{" "}
                  <Link
                    href="/terminos"
                    className="text-foreground underline underline-offset-4"
                  >
                    Términos de servicio
                  </Link>{" "}
                  y la{" "}
                  <Link
                    href="/privacidad"
                    className="text-foreground underline underline-offset-4"
                  >
                    Política de privacidad
                  </Link>
                  .
                </p>
              </form>

              <div className="border-border mt-8 space-y-2 border-t pt-5 text-center text-xs">
                <p className="text-muted-foreground">
                  ¿Ya tienes una cuenta activa?{" "}
                  <Link
                    href="/login"
                    className="text-foreground font-medium underline underline-offset-4"
                  >
                    Iniciar sesión
                  </Link>
                </p>
                {!isInviteMode ? (
                  <p className="text-muted-foreground">
                    ¿Necesitas Plan Pro o Empresa?{" "}
                    <Link
                      href="/contacto?plan=pro"
                      className="text-foreground font-medium underline underline-offset-4"
                    >
                      Hablar con ventas
                    </Link>
                  </p>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
