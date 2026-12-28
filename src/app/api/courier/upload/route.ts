import { randomBytes } from "crypto";
import { actor, bad, json, limited } from "@/lib/api";
import { storagePut } from "@/lib/sb-session";

// Proof photo: the client sends a (downscaled) JPEG; it is stored under <order>/<kind>-<random>.jpg using the
// courier's OWN JWT, so the storage policy (proof_upload_ok) decides whether this courier may upload for this order.
export async function POST(req: Request) {
  const a = await actor("courier"); if (!a) return bad("unauthorized", 401);
  if (await limited("c-up", 20)) return bad("rate", 429);
  const u = new URL(req.url), order = u.searchParams.get("order") ?? "", kind = u.searchParams.get("kind");
  if (kind !== "pickup" && kind !== "delivery") return bad("kind");
  const buf = await req.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > 5 * 1024 * 1024) return bad("حجم الصورة غير مقبول (الحد 5MB)");
  const h = new Uint8Array(buf, 0, 3);
  if (!(h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff)) return bad("الملف ليس صورة JPEG");
  if (a.kind === "demo") return json({ ok: true, demo: true });             // demo store keeps no files
  if (!/^[0-9a-f-]{36}$/.test(order)) return bad("order");
  const path = `${order}/${kind}-${randomBytes(8).toString("hex")}.jpg`;
  try { await storagePut(a.s.token, "proofs", path, buf, "image/jpeg"); } catch { return bad("تعذّر رفع الصورة", 403); }
  return json({ ok: true, path });
}
