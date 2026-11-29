import type { Metadata } from "next";
import Link from "next/link";

import {
  breadcrumbJsonLd,
  JsonLd,
  marketingAlternates,
} from "~/app/_components/landing/seo";

const TITLE = "Política de privacidad y protección de datos — Cendaro";
const DESCRIPTION =
  "Cómo Cendaro protege, aísla por empresa y permite exportar los datos comerciales, fiscales y operativos de tu negocio en Venezuela.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: marketingAlternates("/privacidad"),
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/privacidad",
  },
};

const SECTIONS: readonly { title: string; paragraphs: readonly string[] }[] = [
  {
    title: "1. Titularidad exclusiva de los datos comerciales",
    paragraphs: [
      "Los datos cargados en Cendaro ERP — incluyendo catálogo de productos, existencias de inventario, clientes, RIF o cédulas, pedidos, cobranzas, cierres de caja y documentos de importación — son propiedad exclusiva de la empresa titular del espacio de trabajo (workspace).",
      "Cendaro actúa únicamente como encargado tecnológico del procesamiento operativo. Nunca vendemos, alquilamos ni compartimos bases de clientes, listas de precios, proveedores o márgenes comerciales con terceros.",
    ],
  },
  {
    title: "2. Información recopilada y finalidad operativa",
    paragraphs: [
      "Recopilamos la información estrictamente necesaria para operar el sistema: datos de identificación de cuenta (nombre, correo electrónico, teléfono opcional y credenciales cifradas), datos mercantiles de la organización (razón social, RIF, sucursales) y registros transaccionales generados por tus usuarios autorizados.",
      "Cuando completas el formulario comercial en nuestra página de contacto o solicitas ampliar tu plan desde el sistema, conservamos tus datos de contacto y contexto operativo únicamente para coordinar diagnósticos, migraciones asistidas o soporte técnico.",
    ],
  },
  {
    title: "3. Aislamiento por empresa y seguridad técnica",
    paragraphs: [
      "Cada empresa opera bajo aislamiento estricto a nivel de base de datos mediante políticas de seguridad por fila (Row-Level Security). Ningún usuario puede consultar ni modificar registros pertenecientes a otra organización.",
      "Las sesiones cuentan con cierre automático por inactividad, soporte de verificación en dos pasos (TOTP / 2FA) para propietarios y administradores, cifrado en tránsito mediante TLS y bitácora de auditoría encadenada criptográficamente para trazabilidad interna.",
    ],
  },
  {
    title: "4. Procesamiento asistido por inteligencia artificial",
    paragraphs: [
      "Cuando utilizas funciones opcionales de lectura de listas de empaque o consultas en el copiloto interno, los fragmentos enviados se procesan aplicando controles de minimización de datos sensibles y respetando los permisos del rol activo del usuario.",
      "Los datos de tu empresa no se utilizan para entrenar modelos públicos ni quedan accesibles para otros clientes de la plataforma.",
    ],
  },
  {
    title: "5. Portabilidad sin permanencia y derechos del titular",
    paragraphs: [
      "Mantenemos un compromiso de cero bloqueo comercial: el propietario del workspace puede descargar en cualquier momento un respaldo integral de sus maestros y transacciones en formato Excel (.xlsx), así como exportar o solicitar la anonimización de sus datos personales desde el panel de configuración.",
      "Para consultas sobre privacidad, rectificación o baja definitiva de una organización, puedes escribirnos a través de nuestra página de contacto.",
    ],
  },
];

export default function PrivacidadPage() {
  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Inicio", path: "/" },
          { name: "Política de privacidad", path: "/privacidad" },
        ])}
      />

      <article className="mx-auto max-w-4xl px-4 pt-28 pb-20 sm:px-6 md:pt-36 md:pb-28">
        <header className="border-border border-b pb-8">
          <p className="text-muted-foreground font-mono text-xs tracking-[0.14em] uppercase">
            DOCUMENTACIÓN LEGAL · VENEZUELA
          </p>
          <h1 className="text-foreground mt-3 font-serif text-3xl font-normal tracking-tight sm:text-4xl">
            Política de privacidad y tratamiento de datos
          </h1>
          <p className="text-muted-foreground mt-4 text-sm leading-relaxed">
            Última actualización: noviembre de 2026 · Aplicable al sitio público
            y a la plataforma operativa Cendaro ERP.
          </p>
        </header>

        <div className="divide-border divide-y">
          {SECTIONS.map((section) => (
            <section key={section.title} className="py-8">
              <h2 className="text-foreground text-lg font-medium tracking-tight">
                {section.title}
              </h2>
              <div className="mt-3 space-y-3">
                {section.paragraphs.map((paragraph) => (
                  <p
                    key={paragraph}
                    className="text-muted-foreground text-sm leading-relaxed"
                  >
                    {paragraph}
                  </p>
                ))}
              </div>
            </section>
          ))}
        </div>

        <footer className="border-border bg-card mt-8 flex flex-col gap-3 border p-6 text-xs sm:flex-row sm:items-center sm:justify-between">
          <p className="text-muted-foreground">
            ¿Tienes dudas sobre el resguardo de información comercial de tu
            empresa?
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/terminos"
              className="text-foreground font-medium underline underline-offset-4"
            >
              Ver términos de servicio
            </Link>
            <Link
              href="/contacto?origen=Privacidad"
              className="text-foreground font-medium underline underline-offset-4"
            >
              Contactar al equipo
            </Link>
          </div>
        </footer>
      </article>
    </>
  );
}
