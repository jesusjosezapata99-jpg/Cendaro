import {
  RootDocumentShell,
  sharedRootMetadata,
  sharedRootViewport,
} from "../_components/root-shell";

export const metadata = {
  ...sharedRootMetadata,
  title: "Crear cuenta Starter — Cendaro ERP",
};
export const viewport = sharedRootViewport;

export default function RegisterRootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <RootDocumentShell>{children}</RootDocumentShell>;
}
