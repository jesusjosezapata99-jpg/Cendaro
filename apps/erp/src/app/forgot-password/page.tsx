"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";

import { Button, Input } from "@cendaro/ui";
import { Icons } from "@cendaro/ui/icons";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, websiteUrl }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "No se pudo procesar la solicitud");
        return;
      }
      setSubmitted(true);
    } catch {
      setError("Error de conexión. Intenta nuevamente.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="bg-background relative flex min-h-screen w-full items-center justify-center p-6">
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

      <div className="border-border bg-card w-full max-w-md border p-6 md:p-8">
        {submitted ? (
          <div>
            <div className="border-border flex size-10 items-center justify-center border">
              <Icons.Mail className="text-foreground size-5" />
            </div>
            <h1 className="text-foreground mt-5 font-serif text-2xl font-normal tracking-tight">
              Revisa tu correo electrónico
            </h1>
            <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
              Si existe una cuenta asociada a{" "}
              <span className="text-foreground font-medium">{email}</span>,
              recibirás un enlace de un solo uso para definir tu nueva
              contraseña.
            </p>
            <Link
              href="/login"
              className="border-border bg-background hover:bg-muted/40 text-foreground mt-6 inline-flex h-11 w-full items-center justify-center border text-xs font-medium transition-colors"
            >
              Volver a iniciar sesión
            </Link>
          </div>
        ) : (
          <div>
            <h1 className="text-foreground font-serif text-2xl font-normal tracking-tight">
              Recuperar contraseña
            </h1>
            <p className="text-muted-foreground mt-1.5 text-sm leading-relaxed">
              Ingresa tu correo electrónico y te enviaremos un enlace seguro
              para restablecer tu clave.
            </p>

            {error ? (
              <div className="border-destructive/30 bg-destructive/10 text-destructive mt-5 flex items-center gap-2.5 border p-3 text-xs">
                <Icons.Error className="size-4 shrink-0" />
                <span>{error}</span>
              </div>
            ) : null}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div className="hidden" aria-hidden="true">
                <input
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="recover-email"
                  className="text-muted-foreground mb-1.5 block text-xs"
                >
                  Correo electrónico
                </label>
                <Input
                  id="recover-email"
                  type="email"
                  required
                  maxLength={254}
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nombre@tuempresa.com"
                  className="h-11"
                />
              </div>

              <Button
                type="submit"
                disabled={loading}
                className="h-11 w-full text-sm font-medium"
              >
                {loading ? "Enviando enlace…" : "Enviar enlace de recuperación"}
              </Button>
            </form>

            <div className="border-border mt-6 border-t pt-4 text-center text-xs">
              <Link
                href="/login"
                className="text-muted-foreground hover:text-foreground underline underline-offset-4"
              >
                Volver a iniciar sesión
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
