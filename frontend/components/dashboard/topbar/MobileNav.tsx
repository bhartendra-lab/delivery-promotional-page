"use client";

import { IconMenuBars } from "@/components/ui/icons";
import { NavSheetContent } from "../Sidebar";
import { MenuPanel, TOPBAR_BUTTON } from "./MenuPanel";
import { useMenu } from "./useMenu";

/**
 * The phone's menu button (the sidebar is hidden under 768px). It opens a
 * bottom sheet with the sidebar's content: Dashboard, Events, Reusable QR, then
 * the setup card, plan meter, Refer a Studio, Settings and Help. The sheet
 * closes on a route change, so a tap on any row both goes there and closes it.
 */
export function MobileNav() {
  const { open, toggle, close, wrapRef, triggerRef, panelRef } = useMenu();
  return (
    <div className="relative md:hidden" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Menu"
        title="Menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className={TOPBAR_BUTTON}
      >
        <IconMenuBars size={20} />
      </button>
      {open && (
        <MenuPanel panelRef={panelRef} label="Menu" onClose={() => close()} widthClass="" alwaysSheet>
          <NavSheetContent />
        </MenuPanel>
      )}
    </div>
  );
}
