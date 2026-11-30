"use client";

import { useEffect, useRef, useState } from "react";
import type { CompanyUpdateInput, UserProfileUpdateInput } from "@/lib/api";
import type { Company } from "@/lib/types";
import { ownerNameOf } from "@/lib/owner-name";
import { useSubscription } from "@/components/billing/SubscriptionProvider";
import { ImageUpload } from "@/components/ui/ImageUpload";
import { useSettings, useSectionSave, useReportDirty } from "./SettingsContext";
import { useReminders } from "@/components/dashboard/RemindersProvider";
import { ChangeWhatsappModal } from "./ChangeWhatsappModal";
import { ChangeBusinessEmailModal } from "./ChangeBusinessEmailModal";
import {
  SectionHeading,
  Card,
  Field,
  VerifiedWhatsappField,
  VerifiedBusinessEmailField,
  SaveBar,
  BuildingIcon,
  ImageIcon,
  UserIcon,
  changed,
} from "./SettingsUI";

const NAME_MAX_LENGTH = 120;

// Permissive "looks like a URL" check: scheme, then something, a dot, then
// something more — not a full RFC validator, just enough to catch garbage
// that survives the auto-prefix below (e.g. no dot at all).
const WEBSITE_RE = /^https?:\/\/[^\s]+\.[^\s]+$/i;

/**
 * Studio Identity — the logo first (it is on every delivery page and is what
 * studios notice), then the business details, most of which sign-up already
 * filled in, then the owner's name. Google reviews has its own section now
 * (settings/google). One shared save bar for the whole page.
 */
export default function StudioIdentityPage() {
  const { company, userProfile, profileLoad, setCompanyState } = useSettings();
  const { loading: accessLoading, hasBillingAccess } = useSubscription();
  const { saveState, errorMsg, submit } = useSectionSave();
  const { refresh: refreshReminders } = useReminders();

  const [name, setName] = useState(company.name ?? "");
  const [website, setWebsite] = useState(company.website ?? "");

  const loginEmail = userProfile?.email?.trim() ?? "";

  // The profile loads on its own, after this page may already be on screen, so
  // a name is held only once it is edited (null: show the saved one).
  const savedName = ownerNameOf(userProfile);
  const [firstEdit, setFirstEdit] = useState<string | null>(null);
  const [lastEdit, setLastEdit] = useState<string | null>(null);
  const firstName = firstEdit ?? savedName.first;
  const lastName = lastEdit ?? savedName.last;
  const firstChanged = changed(firstName, savedName.first);
  const lastChanged = changed(lastName, savedName.last);
  const ownerReady = profileLoad.status === "ready";
  // The profile is the signed-in person's. A team member who is not the admin
  // or billing contact edits their own name here, so it is not called the owner's.
  const ownName = !accessLoading && !hasBillingAccess;

  const [darkFile, setDarkFile] = useState<File | null>(null);
  const [lightFile, setLightFile] = useState<File | null>(null);

  const [changeWhatsappOpen, setChangeWhatsappOpen] = useState(false);
  const [whatsappUpdatedFlash, setWhatsappUpdatedFlash] = useState(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function handleWhatsappChanged(updatedCompany: Company) {
    setCompanyState(updatedCompany);
    setWhatsappUpdatedFlash(true);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setWhatsappUpdatedFlash(false), 3000);
  }

  // business_email is only ever writable via the OTP-gated verify flow (see
  // ChangeBusinessEmailModal) — it's intentionally excluded from `dirty` and
  // the save payload below so the shared SaveBar never claims unsaved changes
  // for a field this form no longer owns.
  const [emailVerifyOpen, setEmailVerifyOpen] = useState(false);
  const [emailVerifiedFlash, setEmailVerifiedFlash] = useState(false);
  const emailFlashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Neither flash timer was cleared on unmount before — unlike useSaveState
  // and CopyableIdField, which both do — so navigating away from Settings
  // within the 3s flash window fired a setState on an unmounted component.
  useEffect(() => {
    return () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
      if (emailFlashTimer.current) clearTimeout(emailFlashTimer.current);
    };
  }, []);

  function handleBusinessEmailVerified(updatedCompany: Company) {
    setCompanyState(updatedCompany);
    setEmailVerifiedFlash(true);
    if (emailFlashTimer.current) clearTimeout(emailFlashTimer.current);
    emailFlashTimer.current = setTimeout(() => setEmailVerifiedFlash(false), 3000);
    // Resolves the branding-readiness "Business Email" checkpoint — refresh
    // so a studio returning to an event doesn't see a stale reminder.
    void refreshReminders();
  }

  const dirty =
    changed(name, company.name) ||
    changed(website, company.website) ||
    firstChanged ||
    lastChanged ||
    !!darkFile ||
    !!lightFile;
  useReportDirty(dirty);

  // Whitespace-only passes the input's native `required` (it isn't empty),
  // so without this the save bar just sits there permanently disabled with
  // no indication why — canSave already correctly blocked it via
  // `!!name.trim()`, this only adds the explanation.
  const nameError = name.length > 0 && !name.trim() ? "Studio name can't be blank." : null;
  const trimmedWebsite = website.trim();
  const websiteError = trimmedWebsite && !WEBSITE_RE.test(trimmedWebsite) ? "Enter a valid website address." : null;
  // The backend requires a first name, so it can be changed but not cleared.
  const firstNameError =
    (firstChanged || lastChanged) && !firstName.trim() ? "First name can't be blank." : null;
  const canSave = !!name.trim() && !websiteError && !firstNameError && dirty;
  const blockedReason = nameError ?? websiteError ?? firstNameError ?? null;

  // Auto-prefixes a bare domain ("royalorchidbanquet.com") with https:// on
  // blur rather than relying on native `type="url"` validation — that
  // bubble anchors to the input, which can sit below the sticky save bar on
  // a scrolled page, making the explanation invisible when the button
  // appears to just do nothing. Chosen over validate-and-explain-only:
  // completing an obviously-implied scheme on a *website* field is a safe,
  // low-risk assist (unlike guessing at a phone number's country code),
  // and matches how people actually type a website address.
  function normalizeWebsiteOnBlur() {
    if (!trimmedWebsite || /^https?:\/\//i.test(trimmedWebsite)) return;
    setWebsite(`https://${trimmedWebsite}`);
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!name.trim() || websiteError || firstNameError) return;
    const payload: CompanyUpdateInput = {};
    if (changed(name, company.name)) payload.name = name.trim();
    if (changed(website, company.website)) payload.website = trimmedWebsite;
    if (darkFile) payload.logo = darkFile;
    if (lightFile) payload.logo_light = lightFile;
    const profile: UserProfileUpdateInput = {};
    if (firstChanged || lastChanged) {
      // Both together: while the sign-up placeholder is saved, changing only
      // one of them would leave half of it behind.
      profile.first_name = firstName.trim();
      profile.last_name = lastName.trim();
    }
    const ok = await submit(payload, profile);
    if (ok) {
      setFirstEdit(null);
      setLastEdit(null);
      setDarkFile(null);
      setLightFile(null);
    }
  }

  function handleDiscard() {
    setName(company.name ?? "");
    setWebsite(company.website ?? "");
    setFirstEdit(null);
    setLastEdit(null);
    setDarkFile(null);
    setLightFile(null);
  }

  return (
    <form id="studio-identity-form" onSubmit={handleSubmit} className="space-y-6">
      <SectionHeading
        title="Studio Identity"
        description="Your logo and the details clients see on every delivery page."
      />

      <Card title="Studio logo" icon={<ImageIcon />}>
        <div id="studio-logo" className="scroll-mt-24">
          <div className="grid gap-5 sm:grid-cols-2">
            <ImageUpload
              label="Business logo (dark) · default"
              existingUrl={company.logo ?? null}
              file={darkFile}
              onChange={setDarkFile}
            />
            <ImageUpload
              label="Business logo (light)"
              existingUrl={company.logo_light ?? null}
              file={lightFile}
              onChange={setLightFile}
            />
          </div>
          <p className="mt-3 text-xs text-[var(--color-brand-muted)]">
            Shown on every delivery page. PNG, JPG or WEBP, up to 5 MB. Add a light logo
            too if any of your pages use a dark background; it falls back to the dark one
            where it isn&apos;t set.
          </p>
        </div>
      </Card>


      <Card
        title="Business information"
        icon={<BuildingIcon />}
        description="Core details clients see on every delivery page."
      >
        <div className="space-y-5">
          <Field
            label="Studio name"
            value={name}
            onChange={setName}
            required
            placeholder="e.g. Radiant Studios"
            error={nameError ?? undefined}
            layout="row"
          />
          <VerifiedBusinessEmailField
            businessEmail={company.business_email}
            verified={company.business_email_verified}
            onActionClick={() => setEmailVerifyOpen(true)}
            layout="row"
          />
        </div>
        {emailVerifiedFlash && (
          <p className="mt-1.5 text-xs font-semibold text-[var(--color-brand-success)]" aria-live="polite">
            Email verified. You can sign in with it now.
          </p>
        )}
        <div className="mt-5">
          <VerifiedWhatsappField
            whatsappNumber={company.whatsapp_number}
            verified={company.whatsapp_verified}
            onChangeClick={() => setChangeWhatsappOpen(true)}
            layout="row"
          />
          {whatsappUpdatedFlash && (
            <p className="mt-1.5 text-xs font-semibold text-[var(--color-brand-success)]" aria-live="polite">
              WhatsApp number updated.
            </p>
          )}
        </div>
        <Field
          label="Website"
          value={website}
          onChange={setWebsite}
          onBlur={normalizeWebsiteOnBlur}
          placeholder="yourstudio.com"
          type="text"
          className="mt-5"
          error={websiteError ?? undefined}
          layout="row"
        />
      </Card>

      <Card
        title={ownName ? "Your name" : "Owner name"}
        icon={<UserIcon />}
        description="Only for your account. Clients and guests don't see it."
      >
        <div className="space-y-5">
          <Field
            label="First name"
            value={firstName}
            onChange={setFirstEdit}
            readOnly={!ownerReady}
            placeholder={ownerReady ? "e.g. Anjali" : ""}
            maxLength={NAME_MAX_LENGTH}
            error={firstNameError ?? undefined}
            layout="row"
          />
          <Field
            label="Last name"
            value={lastName}
            onChange={setLastEdit}
            readOnly={!ownerReady}
            placeholder={ownerReady ? "e.g. Rao" : ""}
            maxLength={NAME_MAX_LENGTH}
            layout="row"
          />
        </div>
        {profileLoad.status === "error" && (
          <p role="alert" className="mt-3 text-xs text-[var(--color-brand-danger)]">
            We couldn&apos;t load the name. Reload the page to edit it.
          </p>
        )}
      </Card>

      <SaveBar
        saveState={saveState}
        errorMsg={errorMsg}
        canSave={canSave}
        dirty={dirty}
        formId="studio-identity-form"
        idleHint="Changes apply to all delivery pages immediately."
        blockedReason={blockedReason}
        onDiscard={handleDiscard}
      />


      <ChangeWhatsappModal
        open={changeWhatsappOpen}
        onClose={() => setChangeWhatsappOpen(false)}
        currentNumber={company.whatsapp_number}
        onSuccess={handleWhatsappChanged}
      />

      <ChangeBusinessEmailModal
        open={emailVerifyOpen}
        onClose={() => setEmailVerifyOpen(false)}
        currentEmail={company.business_email}
        verified={company.business_email_verified}
        loginEmail={loginEmail}
        onSuccess={handleBusinessEmailVerified}
      />
    </form>
  );
}
