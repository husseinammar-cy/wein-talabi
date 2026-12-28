import type { Order, Outbox, Status } from "./types";

/** SMS sits behind an interface so any Iraqi provider can be plugged in. */
export interface SmsProvider { send(to: string, text: string): Promise<void> }
export const NoopSms: SmsProvider = { async send() {} };

export const BASE = () => process.env.PUBLIC_BASE_URL || "http://localhost:3000";
export const trackUrl = (token: string) => `${BASE()}/t/${token}`;

export const TRIGGER_TEXT: Partial<Record<Status | "three_away", (o: Order) => string>> = {
  confirmed: (o) => `✅ تم تأكيد طلبك من المتجر. تابعه من هنا: ${trackUrl(o.token)}`,
  picked_up: (o) => `📦 المندوب استلم طلبك من المتجر.`,
  out_for_delivery: (o) => `🛵 طلبك طلع للتوصيل! تابع المندوب مباشرة: ${trackUrl(o.token)}`,
  three_away: () => `⏳ المندوب بقي بينه وبينك 3 طلبات. جهّز نفسك.`,
  arriving: () => `📍 المندوب وصل تقريباً. جهّز المبلغ ورمز الاستلام.`,
  delivered: () => `🎉 تم تسليم طلبك. شكراً لثقتك!`,
  failed: (o) => `⚠️ ما تمكّن المندوب من التسليم (${o.failReason ?? ""}). تقدر تعيد الجدولة: ${trackUrl(o.token)}`,
  rescheduled: (o) => `🗓️ تمت إعادة جدولة طلبك.`,
};

/** Prefilled WhatsApp link (no paid API in the MVP). */
export function waLink(o: Pick<Order, "phone" | "customerName" | "token">, shopName: string, base = BASE()): string {
  const intl = "964" + o.phone.replace(/^0/, "");
  const msg = `هلا ${o.customerName} 👋\nطلبك من ${shopName} جاهز للتتبع.\nتابع وين وصل طلبك لحظة بلحظة:\n${base}/t/${o.token}`;
  return `https://wa.me/${intl}?text=${encodeURIComponent(msg)}`;
}

export async function sendTelegram(chatId: number | undefined, text: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) return false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    return r.ok;
  } catch { return false; }
}

export function makeOutbox(o: Order, trigger: string, text: string): Outbox {
  return { ts: new Date().toISOString(), channel: "telegram", to: o.customerName, trigger, text, orderId: o.id };
}
