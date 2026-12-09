import { LegalDocument, legalDocMetadata } from "@/components/legal/LegalDocument";

export const dynamic = "force-static";
export const metadata = legalDocMetadata("extension-terms");

export default function ExtensionTermsPage() {
  return <LegalDocument doc="extension-terms" />;
}
