import { bad, json, limited } from "@/lib/api";
import { byToken } from "@/lib/store";
import { sbEnabled, sbVoiceDone, sbVoiceSlot, RpcError } from "@/lib/supabase-public";
import { storagePut } from "@/lib/sb-session";

const EXT: Record<string, [string, string]> = { "audio/webm": ["webm", "audio/webm"], "audio/ogg": ["ogg", "audio/ogg"], "audio/mp4": ["m4a", "audio/mp4"], "audio/mpeg": ["mp3", "audio/mpeg"] };

// Customer voice note (≤ 2 MB). Uses only the anon key: a one-time upload slot is reserved by an RPC that checks the secret token.
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (await limited("track-voice", 6)) return bad("rate", 429);
  const { token } = await params;
  const ct = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const kind = EXT[ct]; if (!kind) return bad("نوع الملف غير مدعوم");
  const buf = await req.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > 2 * 1024 * 1024) return bad("التسجيل طويل جداً");
  const h = new Uint8Array(buf, 0, Math.min(8, buf.byteLength)), s = String.fromCharCode(...h);
  const magic = (h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3) || s.startsWith("OggS") || s.startsWith("ID3") || (h[0] === 0xff && (h[1] & 0xe0) === 0xe0) || s.slice(4, 8) === "ftyp";
  if (!magic) return bad("ملف صوتي غير صالح");
  const o = byToken(token);
  if (o) { o.voiceNote = true; return json({ ok: true }); }                  // demo store
  if (!sbEnabled) return bad("not found", 404);
  try {
    const path = await sbVoiceSlot(token, kind[0]);
    if (!path) return bad("لا يمكن إضافة ملاحظة الآن", 400);
    await storagePut(null, "voice", path, buf, kind[1]);
    const v = await sbVoiceDone(token, path);
    return v ? json({ ok: true }) : bad("not found", 404);
  } catch (e) { return bad(e instanceof RpcError ? e.message : "تعذّر رفع التسجيل"); }
}
