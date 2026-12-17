"use client";

import { useEffect, useState } from "react";

export function CvPdfPreview({ url, filename }: { url: string; filename: string }) {
  const [source, setSource] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;

    async function load() {
      if (navigator.pdfViewerEnabled === false) {
        setError("This browser can’t display PDFs. Download the original to read it.");
        return;
      }
      try {
        // Reuse the authorised attachment endpoint without navigating away or saving a file.
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "application/pdf") {
          throw new Error("PDF unavailable");
        }
        const file = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(file);
        setSource(objectUrl);
      } catch {
        if (!controller.signal.aborted) setError("The PDF couldn’t be opened. Check your connection and access to this CV.");
      }
    }

    void load();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, attempt]);

  if (error) {
    return (
      <div className="cv-feedback" role="alert">
        <p>{error}</p>
        {navigator.pdfViewerEnabled !== false && (
          <button type="button" className="read-cv" onClick={() => { setError(""); setAttempt(n => n + 1); }}>
            Try again
          </button>
        )}
      </div>
    );
  }
  if (!source) return <div className="cv-feedback" role="status">Opening PDF…</div>;
  return <iframe title={`Original CV · ${filename}`} src={`${source}#view=FitH&navpanes=0`} />;
}
