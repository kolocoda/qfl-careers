"use client";

import { useState } from "react";
import { Share2, Check } from "lucide-react";

export function ShareRoleButtons({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setFailed(true);
    }
  };

  return (
    <div className="share-links flex items-center gap-2">
      {failed && <input aria-label="Role link" readOnly value={url} onFocus={e => e.target.select()} className="w-32 border p-2 text-xs"/>}
      <button
        type="button"
        onClick={handleCopy}
        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
      >
        {copied ? (
          <>
            <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            Link copied
          </>
        ) : (
          <>
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
            Copy link
          </>
        )}
      </button>
      <a
        href={`https://wa.me/?text=${encodeURIComponent(`${title} at Quantum Forge Labs: ${url}`)}`}
        target="_blank"
        rel="noopener noreferrer"
        className="min-h-[40px] inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-emerald-50 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
      >
        WhatsApp
      </a>
    </div>
  );
}
