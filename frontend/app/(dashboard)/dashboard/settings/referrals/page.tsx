"use client";

import { trackEvent } from "@/lib/analytics";
import { useEffect, useState } from "react";
import { getMyReferrals } from "@/lib/api";
import {
  allTicketsUsedNote,
  emptyTicketsLine,
  readTicketsSeen,
  referralStatusChip,
  ticketPerkLine,
  ticketSlots,
  ticketToTear,
  ticketsHeadline,
  whatsappShareUrl,
  writeTicketsSeen,
  type MyReferrals,
  type ReferralChipTone,
} from "@/lib/referral";
import { IconGift, IconTicket, IconUsers, IconWhatsApp } from "@/components/ui/icons";
import { ReferralTicketRow } from "@/components/dashboard/ReferralTickets";
import { SectionHeading, Card, CopyableIdField, SectionSkeleton, FetchError } from "../SettingsUI";
import { buttonClass } from "@/components/ui/Button";

const formatDate = (when: string) =>
  new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(
    new Date(when),
  );

const CHIP_CLASS: Record<ReferralChipTone, string> = {
  neutral: "border border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] text-[var(--color-brand-body)]",
  positive: "bg-[var(--color-brand-success-soft)] text-[var(--color-brand-success)]",
  waiting: "bg-[var(--color-brand-warning-soft)] text-[var(--color-brand-warning)]",
};

/** The browser's localStorage, or null where it is blocked (private windows). */
function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Refer a Studio: the tickets this studio can still earn, its code and link,
 * and the studios that joined with its code. Every code, link, figure and
 * message comes from GET /referrals/me; the page words them and nothing more.
 *
 * Only a studio that has paid, or whose plan our team set up by hand, has a
 * code (the API says `eligible: false` before that), and the reward depends on
 * the plan it is on when a referred studio pays, so the line under the tickets
 * follows its current plan.
 *
 * A ticket tears once on the visit after it was used: the count of used
 * tickets last seen is kept in this browser (see ticketToTear).
 */
export default function ReferralsSettingsPage() {
  const [data, setData] = useState<MyReferrals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tearIndex, setTearIndex] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    getMyReferrals()
      .then((res) => {
        if (cancelled) return;
        setData(res);
        if (res.eligible && res.code && res.tickets) {
          const store = browserStorage();
          setTearIndex(ticketToTear(res.tickets.used, readTicketsSeen(store, res.code)));
          writeTicketsSeen(store, res.code, res.tickets.used);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Couldn't load your referrals.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const heading = (
    <SectionHeading title="Refer a Studio" description="Invite other studios to Vyavasth with your code." />
  );

  if (error) {
    return (
      <div className="space-y-6">
        {heading}
        <FetchError message={error} />
      </div>
    );
  }
  if (!data) return <SectionSkeleton />;

  const referredBy = data.referred_by?.studio_name ? (
    <p className="type-body">
      You were referred by <strong className="font-semibold text-[var(--color-brand-ink)]">{data.referred_by.studio_name}</strong>.
    </p>
  ) : null;

  if (!data.eligible || !data.code || !data.link) {
    return (
      <div className="space-y-6">
        {heading}
        <Card title="Your Referral code" icon={<IconGift size={15} />}>
          <p className="type-body">
            Your Referral code shows up here once you have bought a plan or events, or once our team has set up your plan for you.
          </p>
        </Card>
        {referredBy}
      </div>
    );
  }

  const { tickets } = data;
  const perk = ticketPerkLine(data.rewards_for_my_plan, tickets);
  const slots = ticketSlots(tickets, data.referrals);
  const usedUpNote = allTicketsUsedNote(tickets);
  const nobodyYet = data.referrals.length === 0;

  return (
    <div className="space-y-6">
      {heading}

      <Card title="Your referral tickets" icon={<IconTicket size={15} />}>
        <div className="space-y-4">
          <div>
            <p className="text-2xl font-semibold tracking-[-0.01em] text-[var(--color-brand-ink)] sm:text-[28px]">{ticketsHeadline(tickets)}</p>
            {perk && <p className="type-body mt-1.5">{perk}</p>}
          </div>
          {slots && <ReferralTicketRow slots={slots} tearIndex={tearIndex} />}
          {usedUpNote ? (
            <p className="type-body rounded-field bg-[var(--color-brand-bg)] px-4 py-3">{usedUpNote}</p>
          ) : (
            nobodyYet && <p className="type-body">{emptyTicketsLine(tickets)}</p>
          )}
        </div>
      </Card>

      <Card title="Your referral code" icon={<IconGift size={15} />}>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <CopyableIdField label="Code" value={data.code} />
            <CopyableIdField label="Link" value={data.link} onCopied={() => trackEvent("referral_link_shared", { channel: "copy" })} />
          </div>
          <a
            href={whatsappShareUrl(data.share_message, data.link)}
            onClick={() => trackEvent("referral_link_shared", { channel: "whatsapp" })}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClass()}
          >
            <IconWhatsApp size={15} />
            Share on WhatsApp
          </a>
        </div>
      </Card>

      <Card title="Studios you referred" icon={<IconUsers size={15} />}>
        {nobodyYet ? (
          <p className="type-body">No studio has joined with your code yet.</p>
        ) : (
          <ul className="divide-y divide-[var(--color-brand-divider)]">
            {data.referrals.map((referral, i) => {
              const chip = referralStatusChip(referral, tickets);
              return (
                <li key={`${referral.studio_name}-${referral.createdAt}-${i}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[var(--color-brand-ink)]">{referral.studio_name ?? "A studio"}</p>
                    <p className="mt-0.5 text-xs text-[var(--color-brand-muted)]">Joined {formatDate(referral.createdAt)}</p>
                  </div>
                  <span className={`inline-flex max-w-full rounded-field px-2.5 py-1 text-xs font-medium ${CHIP_CLASS[chip.tone]}`}>{chip.text}</span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {referredBy}
    </div>
  );
}
