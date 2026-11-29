"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import Script from "next/script";

import type {
  ApproxSkusOption,
  CurrentToolsOption,
  LeadIntent,
  TeamSizeOption,
} from "@cendaro/validators";
import { Button, Input } from "@cendaro/ui";
import { Icons } from "@cendaro/ui/icons";
import {
  APPROX_SKUS_OPTIONS,
  CURRENT_TOOLS_OPTIONS,
  TEAM_SIZE_OPTIONS,
} from "@cendaro/validators";

import { WhatsAppMark } from "~/app/_components/landing/primitives/whatsapp-mark";
import { env } from "~/env";

declare global {
  interface Window {
    onLeadTurnstileSuccess?: (token: string) => void;
    onLeadTurnstileError?: () => void;
  }
}

interface ContactFormClientProps {
  whatsappHref: string | null;
  mailtoHref: string | null;
}

const INTENT_OPTIONS: { value: LeadIntent; label: string; summary: string }[] =
  [
    {
      value: "plan_pro",
      label: "Plan Pro (Recomendado)",
      summary:
        "Importaciones con IA, tasas automáticas, precios, cobranzas, vendedores y hasta 10 usuarios.",
    },
    {
      value: "plan_enterprise",
      label: "Plan Empresa",
      summary:
        "Los 18 módulos, usuarios y almacenes sin límite, varias empresas y capacitación del equipo.",
    },
    {
      value: "diagnosis",
      label: "Diagnóstico gratis (30 min)",
      summary:
        "Revisamos cómo llevas hoy tu inventario, caja y cobranzas antes de elegir plan.",
    },
    {
      value: "plan_starter",
      label: "Dudas sobre Plan Starter",
      summary:
        "Consulta comercial antes de activar tu tienda o distribuidora pequeña.",
    },
  ];

function resolveInitialIntent(rawPlan: string | null): LeadIntent {
  if (!rawPlan) return "plan_pro";
  const clean = rawPlan.trim().toLowerCase();
  if (clean === "pro" || clean === "plan_pro") return "plan_pro";
  if (
    clean === "empresa" ||
    clean === "enterprise" ||
    clean === "plan_enterprise"
  ) {
    return "plan_enterprise";
  }
  if (clean === "starter" || clean === "plan_starter") return "plan_starter";
  if (clean === "diagnostico" || clean === "diagnosis") return "diagnosis";
  return "plan_pro";
}

export function ContactFormClient({
  whatsappHref,
  mailtoHref,
}: ContactFormClientProps) {
  const searchParams = useSearchParams();
  const planParam = searchParams.get("plan");
  const originParam = searchParams.get("origen");
  const utmSource = searchParams.get("utm_source") ?? "";
  const utmMedium = searchParams.get("utm_medium") ?? "";
  const utmCampaign = searchParams.get("utm_campaign") ?? "";
  const turnstileSiteKey = env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

  const [intent, setIntent] = useState<LeadIntent>(() =>
    resolveInitialIntent(planParam),
  );
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [rif, setRif] = useState("");
  const [teamSize, setTeamSize] = useState<TeamSizeOption>("2-5");
  const [approxSkus, setApproxSkus] = useState<ApproxSkusOption>("500-2000");
  const [currentTools, setCurrentTools] = useState<CurrentToolsOption>(
    "Excel / Hojas de cálculo",
  );
  const [message, setMessage] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [formRenderedAt, setFormRenderedAt] = useState(0);
  const [captchaToken, setCaptchaToken] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  useEffect(() => {
    setFormRenderedAt(Date.now());
  }, []);

  useEffect(() => {
    if (planParam) {
      setIntent(resolveInitialIntent(planParam));
    }
  }, [planParam]);

  useEffect(() => {
    if (!turnstileSiteKey) return;
    window.onLeadTurnstileSuccess = (token: string) => {
      setCaptchaToken(token);
    };
    window.onLeadTurnstileError = () => {
      setCaptchaToken("");
    };
    return () => {
      delete window.onLeadTurnstileSuccess;
      delete window.onLeadTurnstileError;
    };
  }, [turnstileSiteKey]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const res = await fetch("/api/public/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent,
          fullName,
          email,
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          companyName,
          ...(rif.trim() ? { rif: rif.trim() } : {}),
          teamSize,
          approxSkus,
          currentTools,
          ...(message.trim() ? { message: message.trim() } : {}),
          sourcePath: "/contacto",
          sourceContext:
            originParam ??
            INTENT_OPTIONS.find((o) => o.value === intent)?.label ??
            "Contacto directo",
          ...(utmSource ? { utmSource } : {}),
          ...(utmMedium ? { utmMedium } : {}),
          ...(utmCampaign ? { utmCampaign } : {}),
          ...(captchaToken ? { captchaToken } : {}),
          websiteUrl,
          formRenderedAt,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        leadId?: string;
        error?: string;
      };

      if (!res.ok || !data.ok) {
        setError(
          data.error ??
            "No pudimos enviar tu solicitud. Revisa los datos e intenta nuevamente.",
        );
        return;
      }

      setSubmittedId(data.leadId ?? "registrado");
    } catch {
      setError("Error de conexión. Verifica tu red e intenta nuevamente.");
    } finally {
      setLoading(false);
    }
  }

  if (submittedId) {
    return (
      <div className="border-border bg-card border p-6 md:p-10">
        <div className="border-foreground inline-flex size-10 items-center justify-center border">
          <Icons.Check className="text-foreground size-5" />
        </div>
        <h2 className="text-foreground mt-5 font-serif text-2xl font-normal tracking-tight md:text-3xl">
          Solicitud recibida para {companyName}
        </h2>
        <p className="text-muted-foreground mt-3 max-w-xl text-sm leading-relaxed">
          Guardamos tus datos de contacto ({email}
          {phone ? ` · ${phone}` : ""}). Nuestro equipo revisará tu operación
          para coordinar el diagnóstico de 30 minutos y la puesta en marcha de
          tu cuenta.
        </p>

        <div className="border-border bg-background mt-6 border p-5">
          <p className="text-foreground text-xs font-medium">
            ¿Quieres explorar el sistema desde ya?
          </p>
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
            Mientras coordinamos tu plan comercial y la migración de tu Excel,
            puedes abrir una cuenta Starter gratuita inmediatamente.
          </p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/register?plan=starter"
              className="bg-primary text-primary-foreground inline-flex h-11 items-center justify-center px-5 text-xs font-medium"
            >
              Crear cuenta Starter ahora
            </Link>
            {whatsappHref ? (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="border-border bg-card hover:bg-muted/40 text-foreground inline-flex h-11 items-center justify-center gap-2 border px-5 text-xs font-medium"
              >
                <WhatsAppMark />
                <span>Escribir también por WhatsApp</span>
              </a>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const activeIntentMeta = INTENT_OPTIONS.find((o) => o.value === intent);

  return (
    <div className="border-border bg-card border p-6 md:p-8">
      {turnstileSiteKey ? (
        <Script
          src="https://challenges.cloudflare.com/turnstile/v0/api.js"
          strategy="afterInteractive"
        />
      ) : null}

      <div className="mb-6">
        <p className="text-muted-foreground font-mono text-xs tracking-widest uppercase">
          ¿QUÉ NECESITAS ACTIVAR?
        </p>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {INTENT_OPTIONS.map((opt) => {
            const selected = intent === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setIntent(opt.value)}
                className={
                  selected
                    ? "border-foreground bg-background text-foreground flex min-h-11 items-center justify-between border px-3.5 py-2.5 text-left text-xs font-medium"
                    : "border-border bg-background/50 text-muted-foreground hover:text-foreground flex min-h-11 items-center justify-between border px-3.5 py-2.5 text-left text-xs transition-colors"
                }
              >
                <span>{opt.label}</span>
                {selected ? (
                  <Icons.Check className="size-3.5 shrink-0" />
                ) : null}
              </button>
            );
          })}
        </div>
        {activeIntentMeta ? (
          <p className="text-muted-foreground mt-2.5 text-xs leading-relaxed">
            {activeIntentMeta.summary}
          </p>
        ) : null}
      </div>

      {error ? (
        <div className="border-destructive/30 bg-destructive/10 text-destructive mb-5 flex items-center gap-2.5 border p-3 text-xs">
          <Icons.Error className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="hidden" aria-hidden="true">
          <label htmlFor="lead-website">Website</label>
          <input
            id="lead-website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={websiteUrl}
            onChange={(e) => setWebsiteUrl(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="lead-name"
              className="text-muted-foreground mb-1.5 block text-xs"
            >
              Nombre y apellido *
            </label>
            <Input
              id="lead-name"
              required
              maxLength={160}
              autoComplete="name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ej. María Fernanda Gómez"
              className="h-11"
            />
          </div>

          <div>
            <label
              htmlFor="lead-company"
              className="text-muted-foreground mb-1.5 block text-xs"
            >
              Empresa o distribuidora *
            </label>
            <Input
              id="lead-company"
              required
              maxLength={200}
              autoComplete="organization"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="Ej. Comercializadora Oriente C.A."
              className="h-11"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="lead-email"
              className="text-muted-foreground mb-1.5 block text-xs"
            >
              Correo electrónico *
            </label>
            <Input
              id="lead-email"
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="gerencia@tuempresa.com"
              className="h-11"
            />
          </div>

          <div>
            <label
              htmlFor="lead-phone"
              className="text-muted-foreground mb-1.5 block text-xs"
            >
              WhatsApp / Teléfono de contacto
            </label>
            <Input
              id="lead-phone"
              type="tel"
              maxLength={40}
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+58 414-1234567"
              className="h-11"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label
              htmlFor="lead-team"
              className="text-muted-foreground mb-1.5 block text-xs"
            >
              Personas en el equipo
            </label>
            <select
              id="lead-team"
              value={teamSize}
              onChange={(e) => setTeamSize(e.target.value as TeamSizeOption)}
              className="border-input bg-background text-foreground focus-visible:ring-ring flex h-11 w-full border px-3 text-sm outline-none focus-visible:ring-1"
            >
              {TEAM_SIZE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt} {opt === "1" ? "persona" : "personas"}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="lead-skus"
              className="text-muted-foreground mb-1.5 block text-xs"
            >
              Productos (SKUs aprox.)
            </label>
            <select
              id="lead-skus"
              value={approxSkus}
              onChange={(e) =>
                setApproxSkus(e.target.value as ApproxSkusOption)
              }
              className="border-input bg-background text-foreground focus-visible:ring-ring flex h-11 w-full border px-3 text-sm outline-none focus-visible:ring-1"
            >
              {APPROX_SKUS_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt} productos
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="lead-rif"
              className="text-muted-foreground mb-1.5 block text-xs"
            >
              RIF (opcional)
            </label>
            <Input
              id="lead-rif"
              maxLength={32}
              value={rif}
              onChange={(e) => setRif(e.target.value)}
              placeholder="J-12345678-9"
              className="h-11 font-mono"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="lead-tools"
            className="text-muted-foreground mb-1.5 block text-xs"
          >
            ¿Cómo llevas tu inventario y cobranzas hoy?
          </label>
          <select
            id="lead-tools"
            value={currentTools}
            onChange={(e) =>
              setCurrentTools(e.target.value as CurrentToolsOption)
            }
            className="border-input bg-background text-foreground focus-visible:ring-ring flex h-11 w-full border px-3 text-sm outline-none focus-visible:ring-1"
          >
            {CURRENT_TOOLS_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="lead-message"
            className="text-muted-foreground mb-1.5 block text-xs"
          >
            Cuéntanos brevemente tu operación (opcional)
          </label>
          <textarea
            id="lead-message"
            rows={3}
            maxLength={2000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Ej. Importamos repuestos desde China, vendemos al mayor con vendedores y en mostrador en USD y Bs."
            className="border-input bg-background text-foreground placeholder:text-muted-foreground focus-visible:ring-ring flex w-full border px-3 py-2 text-sm outline-none focus-visible:ring-1"
          />
        </div>

        {turnstileSiteKey ? (
          <div className="pt-1">
            <div
              className="cf-turnstile"
              data-sitekey={turnstileSiteKey}
              data-callback="onLeadTurnstileSuccess"
              data-error-callback="onLeadTurnstileError"
              data-theme="auto"
            />
          </div>
        ) : null}

        <div className="pt-2">
          <Button
            type="submit"
            disabled={loading}
            className="h-11 w-full text-sm font-medium"
          >
            {loading
              ? "Registrando tu solicitud…"
              : "Enviar solicitud comercial"}
          </Button>
        </div>
      </form>

      {whatsappHref || mailtoHref ? (
        <div className="border-border mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-xs">
          <span className="text-muted-foreground">
            También puedes escribirnos directo:
          </span>
          <div className="flex items-center gap-4">
            {whatsappHref ? (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground inline-flex items-center gap-1.5 font-medium underline underline-offset-4"
              >
                <WhatsAppMark />
                <span>WhatsApp</span>
              </a>
            ) : null}
            {mailtoHref ? (
              <a
                href={mailtoHref}
                className="text-foreground inline-flex items-center gap-1.5 font-medium underline underline-offset-4"
              >
                <Icons.Mail className="size-3.5" />
                <span>Correo</span>
              </a>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
