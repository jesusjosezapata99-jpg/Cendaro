"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { Button, Input } from "@cendaro/ui";
import { Icons } from "@cendaro/ui/icons";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (password.length < 8) {
      setError("La contraseña debe tener al menos 8 caracteres.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Las contraseñas no coinciden.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as {
        error?: string;
        redirectTo?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "No se pudo actualizar la contraseña");
        return;
      }
      router.push("/login?reset=1");
      router.refresh();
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
        <h1 className="text-foreground font-serif text-2xl font-normal tracking-tight">
          Define tu nueva contraseña
        </h1>
        <p className="text-muted-foreground mt-1.5 text-sm">
          Ingresa una clave de al menos 8 caracteres para tu cuenta en Cendaro.
        </p>

        {error ? (
          <div className="border-destructive/30 bg-destructive/10 text-destructive mt-5 flex items-center gap-2.5 border p-3 text-xs">
            <Icons.Error className="size-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="new-password"
              className="text-muted-foreground mb-1.5 block text-xs"
            >
              Nueva contraseña
            </label>
            <Input
              id="new-password"
              type="password"
              required
              minLength={8}
              maxLength={256}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Mínimo 8 caracteres"
              className="h-11"
            />
          </div>

          <div>
            <label
              htmlFor="confirm-password"
              className="text-muted-foreground mb-1.5 block text-xs"
            >
              Confirmar contraseña
            </label>
            <Input
              id="confirm-password"
              type="password"
              required
              minLength={8}
              maxLength={256}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repite tu contraseña"
              className="h-11"
            />
          </div>

          <Button
            type="submit"
            disabled={loading}
            className="h-11 w-full text-sm font-medium"
          >
            {loading ? "Guardando contraseña…" : "Guardar nueva contraseña"}
          </Button>
        </form>

        <div className="border-border mt-6 border-t pt-4 text-center text-xs">
          <Link
            href="/forgot-password"
            className="text-muted-foreground hover:text-foreground underline underline-offset-4"
          >
            Solicitar un enlace nuevo
          </Link>
        </div>
      </div>
    </div>
  );
}
