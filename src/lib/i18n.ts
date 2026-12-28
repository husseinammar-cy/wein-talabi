"use client";
import { useEffect, useState } from "react";

export type Lang = "ar" | "ckb" | "en";
export const DIR: Record<Lang, "rtl" | "ltr"> = { ar: "rtl", ckb: "rtl", en: "ltr" };

const D = {
  ar: {
    title: "وين طلبي؟", loading: "جاري التحميل…", notFound: "الرابط غير صحيح أو انتهت صلاحيته",
    eta: "تستلم بين", etaNone: "سنحدّد موعد الوصول قريباً", stopsBefore: "قبلك {n} طلبات", stopsNext: "أنت التالي! 🎉", stopsOne: "قبلك طلب واحد",
    mapOnlyLive: "الخريطة تظهر مباشرة عند خروج المندوب للتوصيل", yourPlace: "موقعك", courier: "المندوب",
    timeline: "مراحل الطلب", summary: "ملخص الطلب", shop: "المتجر", items: "المنتجات", fee: "أجرة التوصيل", total: "المبلغ المطلوب منك", cod: "الدفع عند الاستلام (كاش)",
    confirm: "أكّد طلبي", confirmHint: "أكّد الطلب حتى يجهّزه المتجر ويطلع للتوصيل", confirmed: "تم التأكيد ✅",
    reschedule: "إعادة جدولة التوصيل", rescheduleHint: "اختر وقتاً يناسبك", adjustPin: "تعديل موقع التوصيل", call: "اتصل بالمندوب",
    code: "رمز الاستلام", codeWarn: "لا تعطي الرمز للمندوب إلا بعد ما تستلم طلبك.", save: "حفظ", cancel: "إلغاء", landmark: "أقرب نقطة دالة", voice: "ملاحظة صوتية (اختياري)",
    dragPin: "حرّك الدبوس لمكانك بالضبط", today: "اليوم", tomorrow: "بكرة", morning: "9 – 12 صباحاً", noon: "12 – 4 عصراً", evening: "4 – 8 مساءً",
    live: "مباشر", polling: "اتصال ضعيف — نحدّث كل بضع ثوانٍ", offline: "لا يوجد اتصال",
    reason: "السبب", rescheduledFor: "موعد التسليم الجديد", attempt: "محاولة",
    s_created: "تم إنشاء الطلب", s_confirmed: "تم تأكيد الطلب", s_picked_up: "استلمه المندوب من المتجر", s_at_hub: "وصل إلى مركز التوزيع",
    s_out_for_delivery: "المندوب بالطريق إليك", s_arriving: "المندوب وصل تقريباً", s_delivered: "تم التسليم", s_failed: "ما تمّ التسليم", s_rescheduled: "تمت إعادة الجدولة", s_returned: "رجع الطلب للمتجر",
    f_no_answer: "الزبون ما يرد", f_wrong_address: "العنوان غلط", f_refused: "الزبون رفض الاستلام", f_postponed: "الزبون طلب التأجيل",
    iqd: "د.ع", lang: "اللغة", dark: "الوضع الداكن", courierSoon: "المندوب {n} — يصلك قريباً",
  },
  ckb: {
    title: "کوا داواکارییەکەم؟", loading: "بارکردن…", notFound: "بەستەرەکە هەڵەیە یان بەسەرچووە",
    eta: "وەردەگریت لە نێوان", etaNone: "کاتی گەیشتن بەم زووانە دیاری دەکرێت", stopsBefore: "{n} داواکاری پێش تۆ", stopsNext: "تۆ دواتریت! 🎉", stopsOne: "یەک داواکاری پێش تۆ",
    mapOnlyLive: "نەخشە کاتێک دەردەکەوێت کە شوفێر بۆ گەیاندن دەرچێت", yourPlace: "شوێنی تۆ", courier: "شوفێر",
    timeline: "قۆناغەکانی داواکاری", summary: "کورتەی داواکاری", shop: "دووکان", items: "کاڵاکان", fee: "کرێی گەیاندن", total: "بڕی داواکراو", cod: "پارەدان لە کاتی وەرگرتن (کاش)",
    confirm: "داواکارییەکەم پشتڕاست بکەرەوە", confirmHint: "پشتڕاستی بکەرەوە تا دووکان ئامادەی بکات", confirmed: "پشتڕاستکرایەوە ✅",
    reschedule: "گۆڕینی کاتی گەیاندن", rescheduleHint: "کاتێک هەڵبژێرە", adjustPin: "ڕێکخستنی شوێن", call: "پەیوەندی بە شوفێر",
    code: "کۆدی وەرگرتن", codeWarn: "کۆدەکە مەدە بە شوفێر تا داواکارییەکەت وەرنەگریت.", save: "پاشەکەوتکردن", cancel: "هەڵوەشاندنەوە", landmark: "نزیکترین نیشانە", voice: "تێبینی دەنگی (ئارەزوومەندانە)",
    dragPin: "دەرزییەکە بۆ شوێنی خۆت بجووڵێنە", today: "ئەمڕۆ", tomorrow: "سبەی", morning: "٩ – ١٢ بەیانی", noon: "١٢ – ٤ نیوەڕۆ", evening: "٤ – ٨ ئێوارە",
    live: "ڕاستەوخۆ", polling: "پەیوەندی لاواز — نوێکردنەوە هەر چەند چرکەیەک", offline: "پەیوەندی نییە",
    reason: "هۆکار", rescheduledFor: "کاتی نوێی گەیاندن", attempt: "هەوڵ",
    s_created: "داواکاری دروستکرا", s_confirmed: "داواکاری پشتڕاستکرایەوە", s_picked_up: "شوفێر لە دووکان وەریگرت", s_at_hub: "گەیشتە ناوەندی دابەشکردن",
    s_out_for_delivery: "شوفێر لە ڕێگایە بۆ لای تۆ", s_arriving: "شوفێر نزیکە", s_delivered: "گەیەندرا", s_failed: "گەیاندن سەرکەوتوو نەبوو", s_rescheduled: "کات گۆڕدرا", s_returned: "گەڕایەوە بۆ دووکان",
    f_no_answer: "وەڵام نادات", f_wrong_address: "ناونیشان هەڵەیە", f_refused: "وەرنەگیرا", f_postponed: "داوای دواخستنی کرد",
    iqd: "د.ع", lang: "زمان", dark: "دۆخی تاریک", courierSoon: "شوفێر {n} — بەم زووانە دەگات",
  },
  en: {
    title: "Wein Talabi?", loading: "Loading…", notFound: "This link is invalid or has expired",
    eta: "Arriving between", etaNone: "We'll set your arrival time shortly", stopsBefore: "{n} orders before you", stopsNext: "You're next! 🎉", stopsOne: "1 order before you",
    mapOnlyLive: "The map appears once the courier is on the way", yourPlace: "You", courier: "Courier",
    timeline: "Order progress", summary: "Order summary", shop: "Shop", items: "Items", fee: "Delivery fee", total: "Amount to pay", cod: "Cash on delivery",
    confirm: "Confirm my order", confirmHint: "Confirm so the shop can prepare and dispatch", confirmed: "Confirmed ✅",
    reschedule: "Reschedule delivery", rescheduleHint: "Pick a time window", adjustPin: "Adjust my location", call: "Call courier",
    code: "Handover code", codeWarn: "Don't give the code to the courier until you've received your order.", save: "Save", cancel: "Cancel", landmark: "Nearest landmark", voice: "Voice note (optional)",
    dragPin: "Drag the pin to your exact spot", today: "Today", tomorrow: "Tomorrow", morning: "9 – 12 AM", noon: "12 – 4 PM", evening: "4 – 8 PM",
    live: "Live", polling: "Weak connection — refreshing every few seconds", offline: "Offline",
    reason: "Reason", rescheduledFor: "New delivery window", attempt: "attempt",
    s_created: "Order created", s_confirmed: "Order confirmed", s_picked_up: "Picked up from shop", s_at_hub: "At the hub",
    s_out_for_delivery: "Courier is on the way", s_arriving: "Courier is almost there", s_delivered: "Delivered", s_failed: "Delivery failed", s_rescheduled: "Rescheduled", s_returned: "Returned to shop",
    f_no_answer: "No answer", f_wrong_address: "Wrong address", f_refused: "Customer refused", f_postponed: "Customer postponed",
    iqd: "IQD", lang: "Language", dark: "Dark mode", courierSoon: "Courier {n} — arriving soon",
  },
} as const;
export type Key = keyof typeof D["ar"];

export function useI18n() {
  const [lang, setLang] = useState<Lang>("ar");
  useEffect(() => {
    const l = (localStorage.getItem("wt_lang") as Lang) || "ar";
    if (l in D) setLang(l);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang === "ckb" ? "ckb" : lang;
    document.documentElement.dir = DIR[lang];
  }, [lang]);
  const t = (k: Key, v?: Record<string, string | number>) => {
    let s: string = D[lang][k] ?? D.ar[k] ?? k;
    if (v) for (const [a, b] of Object.entries(v)) s = s.replace(`{${a}}`, String(b));
    return s;
  };
  const change = (l: Lang) => { localStorage.setItem("wt_lang", l); setLang(l); };
  return { t, lang, setLang: change, dir: DIR[lang] };
}

export const money = (n: number, lang: Lang = "ar") => `${Math.round(n).toLocaleString(lang === "en" ? "en-US" : "ar-IQ")} ${D[lang].iqd}`;
