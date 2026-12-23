import { createHash, createCipheriv, randomBytes } from "node:crypto";
import { redis } from "../edukot-kv.js";

function send(res, status, data) {
  res.status(status).json(data);
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.setHeader("Allow", "GET, PUT, OPTIONS");
    return res.status(204).end();
  }
  if (req.method !== "GET" && req.method !== "PUT") {
    res.setHeader("Allow", "GET, PUT, OPTIONS");
    return send(res, 405, { error: "Niedozwolona metoda" });
  }

  const code = String(req.headers["x-sync-code"] || "").trim();
  if (code.length < 4 || code.length > 100) {
    return send(res, 401, { error: "Nieprawidłowy kod synchronizacji" });
  }

  const keyHash = createHash("sha256").update("dziennik-kotow:" + code).digest("hex");
  const storageKey = "dziennik-kotow:sync:" + keyHash;

  try {
    const revoked = await redis(["SISMEMBER", "dziennik-kotow:sync:revoked", keyHash]);
    if (Number(revoked) === 1) {
      return send(res, 403, { error: "Ten kod synchronizacji został usunięty przez administratora. Użyj nowego kodu." });
    }

    if (req.method === "GET") {
      const raw = await redis(["GET", storageKey]);
      let data = null;
      if (raw) {
        try { data = JSON.parse(raw); }
        catch { return send(res, 500, { error: "Dane synchronizacji są uszkodzone" }); }
      }
      return send(res, 200, { data });
    }

    let data = req.body;
    if (typeof data === "string") {
      try { data = JSON.parse(data); }
      catch { return send(res, 400, { error: "Nieprawidłowe dane" }); }
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return send(res, 400, { error: "Nieprawidłowe dane" });
    }

    // PIN blokady pozostaje lokalny na urządzeniu.
    delete data.pinHash;
    const saved = await redis(["SET", storageKey, JSON.stringify(data)]);
    if (saved !== "OK") return send(res, 502, { error: "Błąd zapisu do bazy danych" });

    // Szyfrowana kopia kodu jest używana wyłącznie przez panel administratora.
    // Pozostawiamy dotychczasowy sekret jako klucz szyfrujący, aby nie utracić zgodności.
    const legacySecret = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (legacySecret) {
      try {
        const encryptionKey = createHash("sha256").update("edukot-sync-code:" + legacySecret).digest();
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
        const encrypted = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
        const packed = [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
        await redis(["SET", "dziennik-kotow:sync-code:" + keyHash, packed]);
      } catch {
        // Nie blokujemy synchronizacji, jeśli zapis pomocniczej kopii kodu się nie uda.
      }
    }

    return send(res, 200, { ok: true });
  } catch {
    return send(res, 500, { error: "Nie udało się połączyć z bazą danych" });
  }
}
