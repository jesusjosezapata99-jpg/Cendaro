import {
  RootDocumentShell,
  sharedRootMetadata,
  sharedRootViewport,
} from "../_components/root-shell";

export const metadata = {
  ...sharedRootMetadata,
  title: "Recuperar contraseña — Cendaro ERP",
};
export const viewport = sharedRootViewport;

export default function ForgotPasswordRootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <RootDocumentShell>{children}</RootDocumentShell>;
}
