"use client";

import { useId, useRef, useState } from "react";
import { Icon } from "@/components/Icon";

/**
 * Unified Share modal for a team booking (matches ShareLabButton 1-to-1):
 * shows a scannable QR code, direct link with one-tap Copy, Share on WhatsApp,
 * native mobile share, and Download QR (.svg).
 */
export function QrModal({
  svg,
  title,
  subtitle,
  shareUrl,
  shareText,
  downloadName = "lab-booking-qr.svg",
  triggerLabel = "Share",
  triggerClassName = "btn-secondary btn-sm",
}: {
  svg: string;
  title: string;
  subtitle: string;
  shareUrl: string;
  shareText: string;
  downloadName?: string;
  triggerLabel?: string;
  triggerClassName?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [copied, setCopied] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

  const open = () => {
    setCopied(false);
    setCanNativeShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
    dialog.current?.showModal();
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked; URL remains selectable in the modal.
    }
  };

  const downloadQr = () => {
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const nativeShare = async () => {
    try {
      await navigator.share({ title, text: shareText, url: shareUrl });
    } catch {
      // User dismissed share sheet.
    }
  };

  return (
    <>
      <button type="button" className={triggerClassName} onClick={open}>
        <Icon name="share" />
        {triggerLabel}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[90dvh] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/45"
      >
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="eyebrow">Share with teammates</p>
              <h2 id={titleId} className="truncate text-lg font-extrabold">{title}</h2>
              <p className="muted mt-0.5 text-xs">{subtitle}</p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col items-center gap-2 rounded-xl border border-line bg-surface-muted/60 p-4">
            <div
              className="flex h-44 w-44 items-center justify-center rounded-lg border border-line bg-white p-2.5 [&_svg]:h-full [&_svg]:w-full"
              dangerouslySetInnerHTML={{ __html: svg }}
            />
            <p className="muted text-xs">Scan directly or share the link below</p>
          </div>

          <div className="flex items-center gap-2 rounded-lg border border-line bg-surface-muted/50 px-3 py-2">
            <span className="min-w-0 flex-1 truncate font-mono text-xs select-all">{shareUrl}</span>
            <button
              type="button"
              onClick={copyLink}
              className="btn-secondary btn-sm !min-h-10 shrink-0 text-xs sm:!min-h-8"
            >
              {copied ? "Copied ✓" : "Copy link"}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <a href={whatsappHref} target="_blank" rel="noreferrer" className="btn btn-sm flex-1">
              Share on WhatsApp
            </a>
            {canNativeShare && (
              <button type="button" onClick={nativeShare} className="btn-secondary btn-sm">
                More…
              </button>
            )}
            <button type="button" onClick={downloadQr} className="btn-secondary btn-sm">
              Download QR
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
