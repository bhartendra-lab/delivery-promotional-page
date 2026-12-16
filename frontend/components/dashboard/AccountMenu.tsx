"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { clearToken, clearCompany } from "@/lib/auth";
import { useCompany } from "@/lib/useCompany";
import { useUploadingBookingIds } from "@/lib/r2-upload/useActiveUploads";
import { IconCheck, IconCreditCard, IconLogout, IconUser, IconWhatsApp } from "@/components/ui/icons";
import { buttonClass } from "@/components/ui/Button";
import { formatWhatsappNumber } from "@/app/(dashboard)/dashboard/settings/SettingsUI";
import { useChrome } from "./ChromeContext";
import { MenuPanel, TOPBAR_BUTTON } from "./topbar/MenuPanel";
import { useMenu } from "./topbar/useMenu";

/**
 * Signing out clears the token the running upload needs for its presign +
 * create-media calls, so an in-flight run really would die with it. Unlike
 * navigation (which the engine survives; it lives in a module-level registry),
 * this one still warrants a stop-and-think, but it's the studio's call to make,
 * not ours, so it's a confirm rather than a block.
 */
const SIGN_OUT_GUARD =
  "An upload is still running. Signing out now will stop it. Photos already uploaded stay in the gallery. Sign out anyway?";

/** The studio's Referral code page. */
const REFER_HREF = "/dashboard/settings/referrals";

const ITEM =
  "brand-focus flex h-10 w-full items-center gap-3 px-4 text-left text-[14px] font-medium text-[var(--color-brand-ink)] no-underline transition-colors hover:bg-[var(--color-brand-hover)]";

/**
 * Account: the studio's avatar in the top bar, opening one menu that holds
 * everything the old sidebar chip did (who is signed in, Settings, Sign out)
 * plus the studio's contact details, Refer a Studio, Plan and billing and
 * Manage account. The details are the ones Settings > Studio identity shows
 * (the cached company); no request of its own. Refer a Studio appears only for
 * a studio with a Referral code, like the sidebar row.
 */
export function AccountMenu() {
  const router = useRouter();
  const company = useCompany();
  const { referralEligible } = useChrome();
  const uploadingIds = useUploadingBookingIds();
  const { open, toggle, close, wrapRef, triggerRef, panelRef } = useMenu();

  const name = company?.name?.trim() || "Studio";
  const email = company?.business_email?.trim();
  const whatsappRaw = company?.whatsapp_number?.trim();
  const whatsapp = whatsappRaw ? (formatWhatsappNumber(whatsappRaw) ?? whatsappRaw) : null;

  function signOut() {
    if (uploadingIds.size > 0 && !window.confirm(SIGN_OUT_GUARD)) return;
    close();
    clearToken();
    clearCompany();
    router.replace("/login");
  }

  return (
    <div className="relative" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Account"
        title={name}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className={TOPBAR_BUTTON}
      >
        <StudioAvatar logo={company?.logo} name={name} size={32} />
      </button>
      {open && (
        <MenuPanel panelRef={panelRef} label="Account" onClose={() => close()} widthClass="sm:w-[380px]">
          <div className="flex items-center gap-3.5 border-b border-[var(--color-brand-divider)] px-4 py-4">
            <StudioAvatar logo={company?.logo} name={name} size={52} />
            <div className="min-w-0 flex-1">
              <p className="type-title truncate">{name}</p>
              {email && <p className="type-meta mt-0.5 truncate">{email}</p>}
              {whatsapp && (
                <p className="type-meta mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="flex items-center gap-1.5">
                    <IconWhatsApp size={14} className="shrink-0 text-[var(--color-whatsapp)]" />
                    {whatsapp}
                  </span>
                  {company?.whatsapp_verified && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--color-brand-success-soft)] px-2.5 py-0.5 text-[12px] font-bold text-[var(--color-brand-success)]">
                      <IconCheck size={12} />
                      Verified
                    </span>
                  )}
                </p>
              )}
            </div>
          </div>

          {referralEligible && (
            <div className="flex items-center justify-between gap-3 border-b border-[var(--color-brand-divider)] px-4 py-3.5">
              <div className="min-w-0">
                <p className="text-[15px] font-bold text-[var(--color-brand-ink)]">Refer a Studio</p>
                <p className="type-meta">Invite a studio you know</p>
              </div>
              <Link href={REFER_HREF} role="menuitem" className={buttonClass({ variant: "secondary", size: "sm", className: "shrink-0 no-underline" })}>
                Refer
              </Link>
            </div>
          )}

          <div className="py-1.5">
            <Link href="/dashboard/settings/billing" role="menuitem" className={ITEM}>
              <IconCreditCard size={18} className="text-[var(--color-brand-body-strong)]" />
              Plan and billing
            </Link>
            <Link href="/dashboard/settings" role="menuitem" className={ITEM}>
              <IconUser size={18} className="text-[var(--color-brand-body-strong)]" />
              Manage account
            </Link>
            <button type="button" role="menuitem" onClick={signOut} className={ITEM}>
              <IconLogout size={18} className="text-[var(--color-brand-body-strong)]" />
              Sign out
            </button>
          </div>
        </MenuPanel>
      )}
    </div>
  );
}

/** The studio's logo as a circle, or its first letter on terracotta-soft. */
export function StudioAvatar({ logo, name, size }: { logo?: string; name: string; size: number }) {
  const box = { width: size, height: size };
  if (logo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={logo} alt="" style={box} className="shrink-0 rounded-full border border-[var(--color-brand-border)] bg-white object-contain" />
    );
  }
  return (
    <span
      aria-hidden
      style={{ ...box, fontSize: Math.round(size * 0.42) }}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--color-brand-terracotta-soft)] font-bold text-[var(--color-brand-terracotta-deep)]"
    >
      {name[0]?.toUpperCase() ?? "S"}
    </span>
  );
}
