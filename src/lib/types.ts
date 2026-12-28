import type { LatLng } from "./geo";

export type Status =
  | "created" | "confirmed" | "picked_up" | "at_hub" | "out_for_delivery" | "arriving"
  | "delivered" | "failed" | "rescheduled" | "returned";

export const ACTIVE: Status[] = ["picked_up", "at_hub", "out_for_delivery", "arriving"];
export const FINAL: Status[] = ["delivered", "returned"];

export type Zone = { id: string; name: string; fee: number; avgMin: number; center: LatLng };
export type Shop = { id: string; name: string; phone: string; pin: string };
export type Courier = {
  id: string; name: string; phone: string; pin: string; zoneId: string;
  pos: LatLng; telegramChatId?: number;
};
export type OrderEvent = {
  status: Status; actor: string; ts: string; photo?: string; reason?: string; lat?: number; lng?: number;
};
export type Order = {
  id: string; shopId: string; courierId: string; zoneId: string;
  customerName: string; phone: string; address: string; landmark: string;
  dest: LatLng; voiceNote?: boolean;
  items: { name: string; qty: number }[];
  amount: number; fee: number; payment: "cod";
  status: Status; token: string;
  code: string; codeHash: string; codeAttempts: number; codeExpiresAt: number; allowOverride: boolean; overrideReason?: string;
  etaFrom?: string; etaTo?: string;
  stopSeq: number; createdAt: string; deliveryDate: string;
  window?: { from: string; to: string };
  failReason?: string; cashCollected?: number;
  tag?: "featured" | "fresh";
  manual?: boolean;                 // simulator never auto-advances (used for the live demo)
  route?: LatLng[]; progress?: number; holdUntil?: number; notified3?: boolean;
  events: OrderEvent[];
};
export type Settlement = {
  shopId: string; courierId: string; day: string; handedOver: number;
  courierConfirmed: boolean; shopConfirmed: boolean;
};
export type Outbox = { ts: string; channel: "telegram" | "sms" | "whatsapp-link"; to: string; trigger: string; text: string; orderId: string };

export const STATUS_AR: Record<Status, string> = {
  created: "تم إنشاء الطلب", confirmed: "تم تأكيد الطلب", picked_up: "تم الاستلام من المتجر",
  at_hub: "وصل إلى مركز التوزيع", out_for_delivery: "المندوب بالطريق إليك", arriving: "المندوب وصل تقريباً",
  delivered: "تم التسليم", failed: "فشل التسليم", rescheduled: "تمت إعادة الجدولة", returned: "رجع للمتجر",
};
export const STATUS_COLOR: Record<Status, string> = {
  created: "bg-slate-100 text-slate-700", confirmed: "bg-sky-100 text-sky-800",
  picked_up: "bg-amber-100 text-amber-800", at_hub: "bg-amber-100 text-amber-800",
  out_for_delivery: "bg-amber-100 text-amber-800", arriving: "bg-amber-200 text-amber-900",
  delivered: "bg-green-100 text-green-800", failed: "bg-red-100 text-red-800",
  rescheduled: "bg-violet-100 text-violet-800", returned: "bg-red-100 text-red-800",
};
export const FAIL_REASONS = ["no_answer", "wrong_address", "refused", "postponed"] as const;
export const FAIL_AR: Record<string, string> = {
  no_answer: "الزبون ما يرد", wrong_address: "العنوان غلط", refused: "الزبون رفض الاستلام", postponed: "الزبون طلب التأجيل",
};
