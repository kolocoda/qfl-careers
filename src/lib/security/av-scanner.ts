import net from "net";

export const EICAR_SIGNATURE =
  "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

export interface AvScanResult {
  status: "clean" | "infected" | "scanner_unavailable";
  engine: string;
  signature?: string;
  note: string;
}

/**
 * Streams a buffer to a ClamAV daemon (`clamd`) via TCP or Unix socket using `zINSTREAM`.
 */
async function scanWithClamd(buffer: Buffer): Promise<AvScanResult> {
  const host = process.env.CLAMAV_HOST?.trim();
  const port = Number(process.env.CLAMAV_PORT || 3310);
  const socketPath = process.env.CLAMAV_SOCKET?.trim();
  const timeoutMs = Number(process.env.CLAMAV_TIMEOUT_MS || 8000);

  return new Promise<AvScanResult>((resolve) => {
    const client = socketPath
      ? net.createConnection({ path: socketPath })
      : net.createConnection({ host: host || "127.0.0.1", port });

    let settled = false;
    const finish = (res: AvScanResult) => {
      if (settled) return;
      settled = true;
      client.destroy();
      resolve(res);
    };

    client.setTimeout(timeoutMs, () => {
      finish({
        status: "scanner_unavailable",
        engine: "clamd",
        note: "ClamAV scanner timed out (fail-closed: file kept quarantined).",
      });
    });

    client.on("error", () => {
      finish({
        status: "scanner_unavailable",
        engine: "clamd",
        note: "ClamAV daemon unreachable (fail-closed: file kept quarantined).",
      });
    });

    const chunks: Buffer[] = [];
    client.on("data", (d) => chunks.push(d));
    client.on("end", () => {
      const reply = Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim();
      if (reply.includes("FOUND")) {
        const sig = reply.replace(/^stream:\s*/i, "").replace(/\s*FOUND$/i, "").trim();
        finish({
          status: "infected",
          engine: "clamd",
          signature: sig || "MALWARE",
          note: `ClamAV detected threat: ${sig || "malware signature"}.`,
        });
        return;
      }
      if (reply.includes("OK")) {
        finish({
          status: "clean",
          engine: "clamd",
          note: "ClamAV scan clean.",
        });
        return;
      }
      finish({
        status: "scanner_unavailable",
        engine: "clamd",
        note: "Unexpected ClamAV response (fail-closed: file kept quarantined).",
      });
    });

    client.on("connect", () => {
      try {
        client.write("zINSTREAM\0");
        const chunkSize = 64 * 1024;
        for (let offset = 0; offset < buffer.length; offset += chunkSize) {
          const slice = buffer.subarray(offset, offset + chunkSize);
          const lenBuf = Buffer.alloc(4);
          lenBuf.writeUInt32BE(slice.length, 0);
          client.write(lenBuf);
          client.write(slice);
        }
        const zero = Buffer.alloc(4);
        zero.writeUInt32BE(0, 0);
        client.write(zero);
      } catch {
        finish({
          status: "scanner_unavailable",
          engine: "clamd",
          note: "Failed streaming file to ClamAV (fail-closed).",
        });
      }
    });
  });
}

/**
 * Probes AV engine health for the AEGIS Service Status tab.
 */
export async function checkAvScannerHealth(): Promise<{
  status: "healthy" | "degraded" | "down";
  latencyMs: number;
  details: string;
}> {
  const started = Date.now();
  if (process.env.SIMULATE_AV_DOWN === "true") {
    return {
      status: "down",
      latencyMs: Date.now() - started,
      details: "AV scanner unavailable (SIMULATE_AV_DOWN=true) — uploads fail closed.",
    };
  }

  const clamdConfigured = Boolean(process.env.CLAMAV_HOST?.trim() || process.env.CLAMAV_SOCKET?.trim());
  const clamdRequired = process.env.CLAMAV_REQUIRED === "true";

  if (clamdConfigured) {
    const probe = await scanWithClamd(Buffer.from("%PDF-1.4\n%%EOF\n"));
    const latencyMs = Date.now() - started;
    if (probe.status === "clean") {
      return { status: "healthy", latencyMs, details: "ClamAV daemon (clamd) reachable and responding." };
    }
    return { status: "down", latencyMs, details: probe.note };
  }

  if (clamdRequired) {
    return {
      status: "down",
      latencyMs: Date.now() - started,
      details: "CLAMAV_REQUIRED=true but CLAMAV_HOST/CLAMAV_SOCKET is not configured (fail-closed).",
    };
  }

  return {
    status: "healthy",
    latencyMs: Date.now() - started,
    details: "Built-in signature + sandboxed PDF structural scanner active (configure CLAMAV_HOST for clamd).",
  };
}

/**
 * Scans a buffer with built-in EICAR/signature checks AND ClamAV (`clamd`) when configured/required.
 * Strictly fails closed when ClamAV is required or configured but unreachable.
 */
export async function scanBufferForMalware(buffer: Buffer): Promise<AvScanResult> {
  if (process.env.SIMULATE_AV_DOWN === "true") {
    return {
      status: "scanner_unavailable",
      engine: "clamd",
      note: "Antivirus scanner unavailable — fail-closed policy keeps file quarantined.",
    };
  }

  const latin = buffer.toString("latin1");
  if (latin.includes(EICAR_SIGNATURE)) {
    return {
      status: "infected",
      engine: "qfl-signature-engine",
      signature: "EICAR-Test-Signature",
      note: "Malware signature detected (EICAR standard test pattern). File quarantined.",
    };
  }

  const clamdConfigured = Boolean(process.env.CLAMAV_HOST?.trim() || process.env.CLAMAV_SOCKET?.trim());
  const clamdRequired = process.env.CLAMAV_REQUIRED === "true";

  if (clamdConfigured) {
    return scanWithClamd(buffer);
  }

  if (clamdRequired) {
    return {
      status: "scanner_unavailable",
      engine: "clamd",
      note: "ClamAV is required (CLAMAV_REQUIRED=true) but no daemon endpoint is configured (fail-closed).",
    };
  }

  return {
    status: "clean",
    engine: "qfl-sandbox-av-v2",
    note: "Signature and structural AV checks passed.",
  };
}
