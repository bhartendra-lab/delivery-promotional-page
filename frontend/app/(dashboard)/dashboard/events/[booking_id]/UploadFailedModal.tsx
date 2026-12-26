"use client";

import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { failedPhotoCount, uploadFailureLines, uploadFailureTitle, type UploadFailure } from "@/lib/upload-failure";
import { IconWarning } from "./icons";

/** What failed and what to do, with the button that does it. Also shown inside the upload-done dialog. */
export function UploadFailureNotice({ failure }: { failure: UploadFailure }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-field border border-[var(--color-brand-warning-border)] bg-[var(--color-brand-warning-soft)] px-4 py-3.5"
    >
      <IconWarning size={16} className="mt-0.5 shrink-0 text-[var(--color-brand-warning)]" />
      <ul className="flex min-w-0 flex-col gap-2">
        {uploadFailureLines(failure).map((line) => (
          <li key={line} className="type-body text-[var(--color-brand-ink)]">
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function UploadFailureButton({
  failure,
  onChooseAgain,
  onRetrySave,
}: {
  failure: UploadFailure;
  onChooseAgain: () => void;
  onRetrySave: () => void;
}) {
  // Saving comes first: those photos are one press away from the gallery.
  return failure.notSaved > 0 ? (
    <Button type="button" onClick={onRetrySave} className="px-5">
      Try again
    </Button>
  ) : (
    <Button type="button" onClick={onChooseAgain} className="px-5">
      Choose photos again
    </Button>
  );
}

/** Shown when an upload ends and none of its photos reached the gallery. */
export function UploadFailedModal({
  failure,
  onClose,
  onChooseAgain,
  onRetrySave,
}: {
  failure: UploadFailure;
  onClose: () => void;
  onChooseAgain: () => void;
  onRetrySave: () => void;
}) {
  return (
    <Modal
      open
      onClose={onClose}
      title={uploadFailureTitle(failure)}
      subtitle={failedPhotoCount(failure) > 0 ? "Nothing from this upload is in the gallery yet." : undefined}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onClose} className="px-5">
            Close
          </Button>
          <UploadFailureButton failure={failure} onChooseAgain={onChooseAgain} onRetrySave={onRetrySave} />
        </div>
      }
    >
      <UploadFailureNotice failure={failure} />
    </Modal>
  );
}
