"use client";

import { Modal } from "./Modal";
import { Button } from "@/components/ui/Button";

/**
 * A plain-language confirm for a deliberate, reversible change: a title that
 * asks the question, one sentence of consequence, Cancel, and an action button
 * named for what it does ("Set required visit", never "OK").
 *
 * Built on `Modal`, so it is a full-screen sheet under 640px and a centred card
 * above, with the shared focus trap and Escape handling. Escape, the X and
 * Cancel all mean "don't". For a destructive action that should make the
 * Studio type the word first, use `TypeConfirmModal` instead.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  /** One sentence: what happens if they go ahead. */
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footer={
        <div className="flex items-center justify-end gap-2.5">
          <Button variant="secondary"
            type="button"
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <p className="text-sm leading-relaxed text-[var(--color-brand-muted)]">{description}</p>
    </Modal>
  );
}
