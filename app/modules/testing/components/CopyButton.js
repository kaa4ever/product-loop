// Copies a text to the clipboard. Its icon briefly turns into a checkmark to confirm the copy.
// If the clipboard cannot be written, nothing happens.
import { useEffect, useState } from "preact/hooks";
import { html } from "../../../ui/shell.js";

const CONFIRM_MS = 1500;

export function CopyButton({ text, label = "Copy" }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  // The button sits inside a clickable card: its clicks and keys must not reach the card.
  const onClick = async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Copying fails silently.
    }
  };

  return html`
    <button class="copy-button" type="button" aria-label=${copied ? "Copied" : label} title=${copied ? "Copied" : label} onClick=${onClick} onKeyDown=${(e) => e.stopPropagation()}>
      ${copied ? checkIcon : copyIcon}
    </button>
  `;
}

const copyIcon = html`
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5v-.5a1.5 1.5 0 0 0-1.5-1.5H4a1.5 1.5 0 0 0-1.5 1.5v5a1.5 1.5 0 0 0 1.5 1.5h.5"/></svg>
`;

const checkIcon = html`
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-7"/></svg>
`;
