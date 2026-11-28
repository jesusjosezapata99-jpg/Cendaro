import Link from "next/link";

import { cn } from "@cendaro/ui";
import { buttonVariants } from "@cendaro/ui/button";
import { Icons } from "@cendaro/ui/icons";

import { accessRequestLinks } from "~/lib/site-env";
import { WhatsAppMark } from "./whatsapp-mark";

interface CtaButtonsProps {
  /** Where the visitor is (sent in the prefilled context), e.g. "Inicio" or "Importaciones". */
  context?: string;
  align?: "center" | "start";
  /** Show "Iniciar sesión" helper link below or beside actions. */
  showLogin?: boolean;
  /** Show direct WhatsApp / email channel hint under the buttons when configured. */
  showEmailHint?: boolean;
  /** Full-width buttons (pricing columns, mobile menu). */
  block?: boolean;
  className?: string;
}

const PRIMARY = cn(
  buttonVariants({ size: "lg" }),
  "h-11 px-6 transition-[background-color,transform] duration-(--motion-micro) active:translate-y-px",
);
const SECONDARY = cn(
  buttonVariants({ variant: "outline", size: "lg" }),
  "h-11 px-6 transition-[background-color,transform] duration-(--motion-micro) active:translate-y-px",
);

function emailAddress(mailto: string): string {
  return decodeURIComponent(mailto.slice("mailto:".length).split("?")[0] ?? "");
}

/**
 * Dual-path conversion CTAs:
 *  - Primary self-serve entry: `/register?plan=starter` ("Crear cuenta Starter")
 *  - Secondary commercial/diagnosis entry: `/contacto?origen=...` ("Hablar con ventas")
 * Always functional even before external WhatsApp / email env vars are configured.
 */
export function CtaButtons({
  context,
  align = "center",
  showLogin = true,
  showEmailHint = false,
  block = false,
  className,
}: CtaButtonsProps) {
  const { whatsapp, email } = accessRequestLinks(context);
  const contactHref = context
    ? `/contacto?origen=${encodeURIComponent(context)}`
    : "/contacto";

  return (
    <div
      className={cn(
        "flex flex-col gap-3",
        align === "center" ? "items-center" : "items-start",
        className,
      )}
    >
      <div
        className={cn(
          "flex w-full flex-col gap-3 sm:flex-row",
          align === "center" ? "sm:justify-center" : "sm:justify-start",
          !block && "sm:w-auto",
        )}
      >
        <Link
          href="/register?plan=starter"
          className={cn(PRIMARY, block && "w-full")}
        >
          Crear cuenta Starter
        </Link>

        <Link href={contactHref} className={cn(SECONDARY, block && "w-full")}>
          Hablar con ventas
        </Link>
      </div>

      {showLogin ? (
        <p className="text-muted-foreground text-xs">
          ¿Ya tienes una cuenta activa?{" "}
          <Link
            href="/login"
            aria-label={context ? `Iniciar sesión (${context})` : undefined}
            className="text-foreground font-medium underline underline-offset-4"
          >
            Iniciar sesión
          </Link>
        </p>
      ) : null}

      {showEmailHint && (whatsapp || email) ? (
        <p className="text-muted-foreground flex flex-wrap items-center gap-3 text-xs">
          {whatsapp ? (
            <a
              href={whatsapp}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground inline-flex items-center gap-1.5 underline underline-offset-4"
            >
              <WhatsAppMark />
              <span>WhatsApp directo</span>
            </a>
          ) : null}
          {email ? (
            <a
              href={email}
              className="text-foreground inline-flex items-center gap-1.5 underline underline-offset-4"
            >
              <Icons.Mail className="size-3.5" />
              <span>{emailAddress(email)}</span>
            </a>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
