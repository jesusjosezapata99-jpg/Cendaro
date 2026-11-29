import type { Metadata } from "next";
import Link from "next/link";

import {
  breadcrumbJsonLd,
  JsonLd,
  marketingAlternates,
} from "~/app/_components/landing/seo";

const TITLE = "Términos y condiciones de servicio — Cendaro";
const DESCRIPTION =
  "Condiciones de uso de Cendaro ERP: propiedad de tus datos sin permanencia, alcance administrativo y niveles de seguridad empresarial.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: marketingAlternates("/terminos"),
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/terminos",
  },
};

const CLAUSES: readonly { title: string; paragraphs: readonly string[] }[] = [
  {
    title: "1. Objeto del servicio",
    paragraphs: [
      "Cendaro ofrece una plataforma empresarial en la nube para la gestión de catálogo, inventario multialmacén, importaciones, cotizaciones, pedidos, mostrador, cobranzas y auditoría operativa orientada a comercios y distribuidoras en Venezuela.",
      "Al registrar una cuenta o acceder a un espacio de trabajo autorizado, el usuario acepta operar el sistema conforme a estos términos y a las políticas internas de su organización.",
    ],
  },
  {
    title: "2. Cuentas, roles jerárquicos y responsabilidad de acceso",
    paragraphs: [
      "El propietario del workspace administra las invitaciones, permisos y roles de su equipo (administrador, supervisor, empleado, vendedor y marketing). Cada usuario es responsable de resguardar sus credenciales y códigos de autenticación de dos factores.",
      "Los planes cuentan con capacidades definidas de usuarios, almacenes y módulos operativos. La activación de los planes comerciales Pro y Empresa se realiza mediante acuerdo directo con nuestro equipo comercial.",
    ],
  },
  {
    title: "3. Alcance administrativo, cambiario y tributario",
    paragraphs: [
      "Cendaro facilita el control administrativo en dólares estadounidenses (USD) y bolívares (Bs) tomando referencias cambiarias públicas o tasas manuales autorizadas por la gerencia de cada negocio.",
      "Los comprobantes internos, pedidos, recibos de mostrador y notas de entrega generados en el sistema son documentos de control administrativo y logístico. El cumplimiento de deberes formales tributarios ante el SENIAT — incluyendo facturación fiscal mediante máquina fiscal o imprenta digital autorizada — recae exclusivamente en el contribuyente titular de cada empresa.",
    ],
  },
  {
    title: "4. Propiedad de datos y salida sin permanencia",
    paragraphs: [
      "No exigimos cláusulas de permanencia forzosa. La empresa cliente conserva en todo momento la titularidad sobre su información comercial y puede exportar el respaldo completo de sus tablas operativas en formato abierto (.xlsx) desde Configuración.",
      "En caso de cierre voluntario de cuenta, facilitamos un período razonable de descarga antes de ejecutar la eliminación definitiva de los registros del workspace.",
    ],
  },
  {
    title: "5. Uso aceptable y continuidad operativa",
    paragraphs: [
      "Queda prohibido utilizar la plataforma para almacenar contenido ilícito, intentar vulnerar el aislamiento entre empresas, automatizar ataques contra las rutas públicas o eludir controles de sesión y límites de cuota.",
      "Cendaro aplica respaldos periódicos, monitoreo de errores y controles de integridad financiera, sin garantizar disponibilidad ininterrumpida frente a fallas de telecomunicaciones externas o mantenimientos programados.",
    ],
  },
  {
    title: "6. Legislación aplicable",
    paragraphs: [
      "Estos términos se interpretan conforme a las leyes mercantiles y civiles vigentes en la República Bolivariana de Venezuela. Cualquier controversia procurará resolverse inicialmente por vía de conciliación directa entre las partes.",
    ],
  },
];

export default function TerminosPage() {
  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Inicio", path: "/" },
          { name: "Términos de servicio", path: "/terminos" },
        ])}
      />

      <article className="mx-auto max-w-4xl px-4 pt-28 pb-20 sm:px-6 md:pt-36 md:pb-28">
        <header className="border-border border-b pb-8">
          <p className="text-muted-foreground font-mono text-xs tracking-[0.14em] uppercase">
            CONDICIONES COMERCIALES · VENEZUELA
          </p>
          <h1 className="text-foreground mt-3 font-serif text-3xl font-normal tracking-tight sm:text-4xl">
            Términos y condiciones de servicio
          </h1>
          <p className="text-muted-foreground mt-4 text-sm leading-relaxed">
            Última actualización: noviembre de 2026 · Condiciones aplicables al
            Plan Starter y a los acuerdos comerciales Pro y Empresa.
          </p>
        </header>

        <div className="divide-border divide-y">
          {CLAUSES.map((clause) => (
            <section key={clause.title} className="py-8">
              <h2 className="text-foreground text-lg font-medium tracking-tight">
                {clause.title}
              </h2>
              <div className="mt-3 space-y-3">
                {clause.paragraphs.map((paragraph) => (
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
            Consulta también cómo protegemos y aislamos los datos de tu negocio.
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/privacidad"
              className="text-foreground font-medium underline underline-offset-4"
            >
              Política de privacidad
            </Link>
            <Link
              href="/contacto?origen=Terminos"
              className="text-foreground font-medium underline underline-offset-4"
            >
              Hablar con ventas
            </Link>
          </div>
        </footer>
      </article>
    </>
  );
}
