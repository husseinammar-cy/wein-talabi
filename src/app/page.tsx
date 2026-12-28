import Link from "next/link";
export default function Home() {
  const C = [
    ["/demo", "▶️ تشغيل العرض التجريبي", "ابدأ من هنا — روابط جاهزة لكل الشاشات", "btn-primary"],
    ["/shop", "🏪 لوحة المتجر", "الطلبات، الخريطة، التسويات", "btn-ghost"],
    ["/courier", "🛵 تطبيق المندوب", "PWA — الهاتف + PIN", "btn-ghost"],
    ["/admin", "🏢 إدارة شركة التوصيل", "المندوبون والمناطق والأسعار", "btn-ghost"],
  ];
  return (
    <main className="mx-auto max-w-lg px-4 py-10">
      <h1 className="text-4xl font-black text-accent">📍 وين طلبي؟</h1>
      <p className="mt-2 text-lg muted">تتبّع التوصيل لحظة بلحظة — بدون تطبيق وبدون حساب للزبون.</p>
      <div className="mt-8 grid gap-3">
        {C.map(([href, t, d, cls]) => (
          <Link key={href} href={href} className={`${cls} !justify-start !py-4 text-start`}><span><span className="block text-lg">{t}</span><span className="block text-sm font-normal opacity-80">{d}</span></span></Link>
        ))}
      </div>
    </main>
  );
}
