import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";

import { Icons } from "@cendaro/ui/icons";

import { OFFER } from "~/app/_components/landing/content";
import {
  breadcrumbJsonLd,
  JsonLd,
  marketingAlternates,
} from "~/app/_components/landing/seo";
import { accessRequestLinks } from "~/lib/site-env";
import { ContactFormClient } from "./contact-form-client";

const TITLE = "Contacto y planes comerciales — Cendaro";
const DESCRIPTION =
  "Solicita un diagnóstico operativo de 30 minutos o activa los planes Pro y Empresa con migración asistida desde Excel.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: marketingAlternates("/contacto"),
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/contacto",
  },
};

export default function ContactoPage() {
  const { whatsapp, email } = accessRequestLinks("Página de contacto");

  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Inicio", path: "/" },
          { name: "Contacto y ventas", path: "/contacto" },
        ])}
      />

      <section className="mx-auto max-w-7xl px-4 pt-28 pb-20 sm:px-6 md:pt-36 md:pb-28">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:gap-16">
          {/* Left Editorial Column */}
          <div className="lg:col-span-5">
            <p className="text-muted-foreground font-mono text-xs tracking-[0.14em] uppercase">
              VENTAS Y PUESTA EN MARCHA
            </p>
            <h1 className="text-foreground mt-3 font-serif text-3xl font-normal tracking-tight sm:text-4xl">
              Hablemos de cómo opera tu negocio hoy.
            </h1>
            <p className="text-muted-foreground mt-4 text-base leading-relaxed">
              Déjanos tus datos para coordinar un diagnóstico de 30 minutos o
              activar los planes Pro y Empresa con carga asistida de tu catálogo
              y stock inicial.
            </p>

            <ul className="border-border mt-8 space-y-5 border-t pt-6">
              {OFFER.map((item) => (
                <li key={item.title} className="flex items-start gap-3">
                  <Icons.Check className="text-foreground mt-1 size-4 shrink-0" />
                  <div>
                    <p className="text-foreground text-sm font-medium">
                      {item.title}
                    </p>
                    <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
                      {item.body}
                    </p>
                  </div>
                </li>
              ))}
            </ul>

            <div className="border-border bg-card mt-8 border p-5">
              <p className="text-foreground text-xs font-medium">
                ¿Prefieres probar por tu cuenta primero?
              </p>
              <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                El Plan Starter permite abrir tu cuenta gratuita ahora mismo con
                catálogo, inventario, pedidos y punto de venta.
              </p>
              <Link
                href="/register?plan=starter"
                className="text-foreground mt-3 inline-flex items-center gap-1.5 text-xs font-medium underline underline-offset-4"
              >
                <span>Crear cuenta Starter gratuita</span>
                <Icons.ArrowForward className="size-3.5" />
              </Link>
            </div>
          </div>

          {/* Right Form Column */}
          <div className="lg:col-span-7">
            <Suspense
              fallback={
                <div className="border-border bg-card h-136 animate-pulse border p-8" />
              }
            >
              <ContactFormClient whatsappHref={whatsapp} mailtoHref={email} />
            </Suspense>
          </div>
        </div>
      </section>
    </>
  );
}
