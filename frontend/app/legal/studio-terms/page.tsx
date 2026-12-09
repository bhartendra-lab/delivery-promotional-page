import { LegalDocument, legalDocMetadata } from "@/components/legal/LegalDocument";

export const dynamic = "force-static";
export const metadata = legalDocMetadata("studio-terms");

export default function StudioTermsPage() {
  return <LegalDocument doc="studio-terms" />;
}
