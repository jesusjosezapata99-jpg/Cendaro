import {
  RootDocumentShell,
  sharedRootMetadata,
  sharedRootViewport,
} from "../_components/root-shell";

export const metadata = {
  ...sharedRootMetadata,
  title: "Nueva contraseña — Cendaro ERP",
};
export const viewport = sharedRootViewport;

export default function ResetPasswordRootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <RootDocumentShell>{children}</RootDocumentShell>;
}
