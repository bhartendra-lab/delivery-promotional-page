"use client";

import { AccountMenu } from "./AccountMenu";
import { NotificationBell } from "./NotificationBell";
import { AppearanceMenu } from "./topbar/AppearanceMenu";
import { MobileNav } from "./topbar/MobileNav";

/**
 * The top bar: 60px, the frame colour (same as the sidebar), no rule under it, no title and no
 * breadcrumb (each page's header says where you are). Only icons on the right:
 * Notifications, Appearance, Account. On a phone the menu button sits on the
 * left, since the sidebar is hidden there.
 */
export function Topbar() {
  return (
    <header className="flex h-[60px] shrink-0 items-center justify-between gap-3 bg-[var(--color-brand-chrome)] px-3">
      <MobileNav />
      <div className="ml-auto flex items-center gap-1">
        <NotificationBell />
        <AppearanceMenu />
        <AccountMenu />
      </div>
    </header>
  );
}
