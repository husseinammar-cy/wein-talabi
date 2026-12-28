// Telegram webhook: a courier sends "/start 07700000001" to link their chat; notifications then arrive free via Bot API.
import { json } from "@/lib/api";
import { S } from "@/lib/store";
import { sendTelegram } from "@/lib/notify";
export async function POST(req: Request) {
  if (process.env.TELEGRAM_WEBHOOK_SECRET && req.headers.get("x-telegram-bot-api-secret-token") !== process.env.TELEGRAM_WEBHOOK_SECRET) return json({ ok: false }, 401);
  const u = await req.json().catch(() => null);
  const text: string = u?.message?.text ?? ""; const chat: number | undefined = u?.message?.chat?.id;
  const m = text.match(/^\/start\s+(07\d{9})$/);
  if (m && chat) {
    const c = S().couriers.find((x) => x.phone === m[1]);
    if (c) { c.telegramChatId = chat; await sendTelegram(chat, `أهلاً ${c.name} 👋 تم ربط حسابك بإشعارات وين طلبي؟`); }
  }
  return json({ ok: true });
}
