"use client";

import Link from "next/link";

import type { IconName } from "@cendaro/ui/icons";
import { Button } from "@cendaro/ui";
import { Icon, Icons } from "@cendaro/ui/icons";

export interface OnboardingProgressData {
  hasActiveRate: boolean;
  bcvRate: number;
  productCount: number;
  customerCount: number;
  orderCount: number;
  completedCount: number;
  totalSteps: number;
}

interface OnboardingChecklistProps {
  progress: OnboardingProgressData;
  onDismiss: () => void;
  dismissing?: boolean;
}

interface ChecklistStep {
  id: string;
  title: string;
  description: string;
  done: boolean;
  href: string;
  ctaLabel: string;
  icon: IconName;
}

export function OnboardingChecklist({
  progress,
  onDismiss,
  dismissing = false,
}: OnboardingChecklistProps) {
  if (progress.completedCount >= progress.totalSteps) {
    return null;
  }

  const steps: ChecklistStep[] = [
    {
      id: "rate",
      title: "1. Verificar tasa oficial BCV",
      description: progress.hasActiveRate
        ? `Tasa activa: Bs. ${progress.bcvRate.toFixed(2)} / USD`
        : "Sincroniza o define la tasa USD / Bs para calcular precios duales.",
      done: progress.hasActiveRate,
      href: "/rates",
      ctaLabel: progress.hasActiveRate ? "Ver tasas" : "Configurar tasa",
      icon: "CurrencyExchange",
    },
    {
      id: "catalog",
      title: "2. Cargar primeros productos",
      description:
        progress.productCount > 0
          ? `${progress.productCount} producto(s) registrado(s) en catálogo`
          : "Crea tus SKUs manualmente o importa tu lista desde Excel.",
      done: progress.productCount > 0,
      href: "/catalog",
      ctaLabel: progress.productCount > 0 ? "Ver catálogo" : "Ir a catálogo",
      icon: "Inventory2",
    },
    {
      id: "customer",
      title: "3. Registrar primer cliente",
      description:
        progress.customerCount > 0
          ? `${progress.customerCount} cliente(s) en cartera`
          : "Guarda el RIF o cédula de tus compradores frecuentes.",
      done: progress.customerCount > 0,
      href: "/customers",
      ctaLabel: progress.customerCount > 0 ? "Ver clientes" : "Agregar cliente",
      icon: "Group",
    },
    {
      id: "sale",
      title: "4. Emitir primera venta o pedido",
      description:
        progress.orderCount > 0
          ? `${progress.orderCount} operación(es) registrada(s)`
          : "Prueba una venta rápida en mostrador (POS) o crea un pedido.",
      done: progress.orderCount > 0,
      href: "/pos",
      ctaLabel: progress.orderCount > 0 ? "Abrir POS" : "Abrir mostrador POS",
      icon: "PointOfSale",
    },
  ];

  const pct = Math.round((progress.completedCount / progress.totalSteps) * 100);

  return (
    <section
      aria-label="Guía de primeros pasos"
      className="border-border bg-card space-y-4 border p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground font-mono text-[11px] tracking-widest uppercase">
              PUESTA EN MARCHA
            </span>
            <span className="border-border bg-background text-foreground border px-2 py-0.5 font-mono text-[11px]">
              {progress.completedCount} / {progress.totalSteps} completados
            </span>
          </div>
          <h2 className="text-foreground mt-1 text-base font-medium tracking-tight">
            Configura tu operación comercial en 4 pasos
          </h2>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={dismissing}
          onClick={onDismiss}
          className="text-muted-foreground hover:text-foreground h-8 self-start text-xs sm:self-auto"
        >
          <Icons.Close className="mr-1 size-3.5" />
          Ocultar guía
        </Button>
      </div>

      {/* Progress Bar */}
      <div className="bg-muted h-1.5 w-full overflow-hidden">
        <div
          className="bg-foreground h-full transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* 4 Step Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((step) => (
          <div
            key={step.id}
            className="border-border bg-background flex flex-col justify-between gap-3 border p-4"
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Icon
                  name={step.icon}
                  className={
                    step.done
                      ? "text-foreground size-4"
                      : "text-muted-foreground size-4"
                  }
                />
                {step.done ? (
                  <span className="text-foreground inline-flex items-center gap-1 font-mono text-[11px]">
                    <Icons.Check className="size-3.5" />
                    Listo
                  </span>
                ) : (
                  <span className="text-muted-foreground font-mono text-[11px]">
                    Pendiente
                  </span>
                )}
              </div>
              <h3 className="text-foreground text-xs font-medium">
                {step.title}
              </h3>
              <p className="text-muted-foreground text-xs leading-relaxed">
                {step.description}
              </p>
            </div>

            <Link
              href={step.href}
              className={
                step.done
                  ? "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs underline underline-offset-4"
                  : "text-foreground inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4"
              }
            >
              <span>{step.ctaLabel}</span>
              <Icons.ArrowForward className="size-3" />
            </Link>
          </div>
        ))}
      </div>
    </section>
  );
}
