import { redirect } from "next/navigation";

/** Personal Information is gone: the owner's name is on Studio Identity, Delete account at the bottom of Plan & Billing. */
export default function PersonalInformationPage() {
  redirect("/dashboard/settings");
}
