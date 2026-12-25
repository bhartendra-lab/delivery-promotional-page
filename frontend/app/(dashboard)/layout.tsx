import type { Metadata } from "next";
import { GoogleTagManager } from "@next/third-parties/google";
import { ConsentBanner } from "@/components/ConsentBanner";
import { SignupReport } from "@/components/onboarding/SignupReport";
import { PosthogProvider } from "@/components/PosthogProvider";
import { ReferralCapture } from "@/components/onboarding/ReferralCapture";
import { CONSENT_BOOTSTRAP_SCRIPT, GTM_ID } from "@/lib/analytics";

/** The browser tab on login, onboarding and the dashboard says who the app is for. */
export const metadata: Metadata = { title: "Vyavasth for photography studios" };

export default function DashboardGroupLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen flex flex-col">
      {/*
        Analytics (GTM) is loaded for the studio dashboard group only. The guest
        gallery routes (app/(client), app/e) sit outside this group on purpose,
        so no tracking tag ever runs on a page a guest sees.
      */}
      {GTM_ID && (
        <>
          {/* Consent defaults must be in the dataLayer before GTM loads. */}
          <script dangerouslySetInnerHTML={{ __html: CONSENT_BOOTSTRAP_SCRIPT }} />
          <GoogleTagManager gtmId={GTM_ID} />
        </>
      )}
      <ReferralCapture />
      <SignupReport />
      <PosthogProvider />
      {children}
      <ConsentBanner />
    </div>
  );
}
