"use client";

import QRCode from "qrcode";
import { useId, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { projectHref } from "@/lib/paths";

type Variant = "button" | "icon" | "menu";

/**
 * Reusable "Share lab" trigger + modal:
 *  - Lazily generates a crisp SVG QR code only when opened.
 *  - Offers one-tap Copy link, Copy code, Share on WhatsApp, Native Share (mobile), and Download QR (.svg).
 *  - Shows a reminder banner if the lab is still in Draft status.
 */
export function ShareLabButton({
  slug,
  name,
  term,
  status,
  siteUrl,
  variant = "button",
  label = "Share",
  onOpen,
  tabIndex,
}: {
  slug: string;
  name: string;
  term?: string | null;
  status?: string;
  siteUrl: string;
  variant?: Variant;
  label?: string;
  onOpen?: () => void;
  tabIndex?: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [copied, setCopied] = useState<"link" | "code" | null>(null);
  const [canNativeShare, setCanNativeShare] = useState(false);

  const shareUrl = `${siteUrl.replace(/\/$/, "")}${projectHref(slug)}`;
  const shareText = `Book your lab turn for ${name}${term ? ` (${term})` : ""}: ${shareUrl} (code: ${slug})`;
  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

  const open = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (variant === "menu") {
      e.currentTarget.closest("details")?.removeAttribute("open");
    }
    onOpen?.();
    setCopied(null);
    setCanNativeShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
    dialog.current?.showModal();
    if (!qrSvg) {
      try {
        const svg = await QRCode.toString(shareUrl, {
          type: "svg",
          margin: 1,
          errorCorrectionLevel: "M",
          color: { dark: "#111318", light: "#ffffff" },
        });
        setQrSvg(svg);
      } catch {
        setQrSvg(null);
      }
    }
  };

  const copy = async (kind: "link" | "code", value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      window.setTimeout(() => setCopied((cur) => (cur === kind ? null : cur)), 2000);
    } catch {
      // Clipboard blocked; text remains selectable in the modal.
    }
  };

  const downloadQr = () => {
    if (!qrSvg) return;
    const blob = new Blob([qrSvg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug}-qr.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const nativeShare = async () => {
    try {
      await navigator.share({ title: name, text: shareText, url: shareUrl });
    } catch {
      // User dismissed share sheet.
    }
  };

  const trigger =
    variant === "menu" ? (
      <button
        type="button"
        role="menuitem"
        tabIndex={tabIndex}
        onClick={open}
        className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm font-semibold text-fg no-underline transition hover:bg-accent-soft hover:text-accent"
      >
        <Icon name="share" />
        {label}
      </button>
    ) : variant === "icon" ? (
      <button
        type="button"
        onClick={open}
        aria-label={`Share ${name}`}
        title={`Share ${name}`}
        className="btn-secondary btn-sm !w-10 !px-0 sm:!w-9"
      >
        <Icon name="share" />
      </button>
    ) : (
      <button type="button" onClick={open} className="btn-secondary btn-sm">
        <Icon name="share" />
        {label}
      </button>
    );

  return (
    <>
      {trigger}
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
              <p className="eyebrow">Share lab</p>
              <h2 id={titleId} className="truncate text-lg font-extrabold">{name}</h2>
              {term && <p className="muted text-xs">{term}</p>}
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

          {status === "draft" && (
            <p className="rounded-lg border border-warn-border bg-warn-bg px-3 py-2 text-xs text-warn">
              This lab is currently a <b>Draft</b> (only admins can open it). Switch Lab status to <b>Live</b> in Admin →
              Settings before sharing with participants.
            </p>
          )}

          <div className="flex flex-col items-center gap-2 rounded-xl border border-line bg-surface-muted/60 p-4">
            <div className="flex h-44 w-44 items-center justify-center rounded-lg border border-line bg-white p-2.5 [&_svg]:h-full [&_svg]:w-full">
              {qrSvg ? (
                <span className="block h-full w-full" dangerouslySetInnerHTML={{ __html: qrSvg }} />
              ) : (
                <span className="muted text-xs">Generating QR…</span>
              )}
            </div>
            <p className="muted text-xs">Scan to open the lab schedule directly</p>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 rounded-lg border border-line bg-surface-muted/50 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-mono text-xs select-all">{shareUrl}</span>
              <button
                type="button"
                onClick={() => copy("link", shareUrl)}
                className="btn-secondary btn-sm !min-h-10 shrink-0 text-xs sm:!min-h-8"
              >
                {copied === "link" ? "Copied ✓" : "Copy link"}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface-muted/50 px-3 py-1.5">
              <span className="text-xs">
                <span className="muted">Lab code: </span>
                <code className="font-mono font-semibold select-all">{slug}</code>
              </span>
              <button
                type="button"
                onClick={() => copy("code", slug)}
                className="btn-secondary btn-sm !min-h-10 shrink-0 text-xs sm:!min-h-8"
              >
                {copied === "code" ? "Copied ✓" : "Copy code"}
              </button>
            </div>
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
            <button type="button" onClick={downloadQr} disabled={!qrSvg} className="btn-secondary btn-sm">
              Download QR
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
