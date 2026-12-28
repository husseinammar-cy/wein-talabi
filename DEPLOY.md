# النشر والتشغيل (Production)

## 0) ما تحتاجه
حساب Vercel (أو أي استضافة Node)، مشروع Supabase، ودومين (اختياري). مزوّد رسائل (Twilio أو بوابة محلية) اختياري لكنه مطلوب لإشعارات الزبون التلقائية.

## 1) قاعدة البيانات (Supabase جديد)
1. أنشئ مشروعاً. من SQL Editor شغّل بالترتيب كل ملفات `supabase/migrations/0001 … 0011` (0008 و0010 تعمل على Supabase فقط).
2. افتح `supabase/bootstrap.sql`، عدّل القيم الأربع في أعلاه (اسم الشركة، بريد الإدارة، كلمة المرور، وJOB_SECRET) وشغّله **مرة واحدة**.
3. من Auth → Providers → Email: اترك Confirm email كما هو (الحسابات تُنشأ جاهزة)، وعطّل **Allow new users to sign up**، وفعّل **Leaked password protection**.
4. (اختياري) Realtime غير مطلوب؛ الشاشات تستخدم SSE.

## 2) الاستضافة (Vercel)
```powershell
npm i -g vercel
vercel          # ربط المشروع
```
أضف متغيرات البيئة (Production) كما في `.env.example`:
| المتغير | ملاحظة |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | من Project Settings → API (المفتاح publishable) |
| `PUBLIC_BASE_URL` | رابط موقعك النهائي `https://…` (يُستخدم في روابط الرسائل) |
| `JOB_SECRET` | نفس قيمة `v_job` في bootstrap |
| `CRON_SECRET` | أي نص عشوائي ≥ 16 (`openssl rand -hex 24`) |
| `SMS_PROVIDER` + متغيراته | `twilio` أو `http` (انظر `.env.example`) |
| `SUPABASE_SERVICE_ROLE_KEY` | اختياري: فقط لحذف ملفات Storage المنتهية |

بعد النشر افتح `/api/health` وتأكد أن `supabase` و`jobs` و`cron` = true وأن `baseUrl` = true.

## 3) أول تشغيل
1. ادخل `/admin` بحساب الإدارة → قسم «الموظفون» → أضف المتاجر والمندوبين (المندوب: رقم هاتف + PIN من 6 أرقام).
2. عدّل أسعار المناطق من نفس الصفحة.
3. المندوب يفتح `/courier` على موبايله → «إضافة للشاشة الرئيسية» (PWA).
4. المتجر يدخل `/shop` بالبريد وكلمة المرور.

## 4) الرسائل والمهام الخلفية
- عند كل تغيّر حالة يسجّل قاعدة البيانات رسالة في طابور `notifications` (إنشاء، استلام، خروج للتوصيل، «3 طلبات بعدك»، وصل، تسليم، فشل، إعادة جدولة).
- تُرسَل خلال ثوانٍ بعد كل إجراء (`kick`)، ويوجد Cron يومي كاحتياط (`vercel.json`). خطة Vercel المجانية تسمح بـ Cron يومي فقط؛ الإرسال الفوري لا يحتاج Cron.
- بدون `SMS_PROVIDER` لا تُسحب الرسائل (تنتهي صلاحيتها بعد يوم) والنظام يعمل بدونها (واتساب اليدوي من لوحة المتجر).
- الاحتفاظ بالبيانات: `pg_cron` يمسح بيانات الزبائن الأقدم من مدة الشركة (90 يوماً افتراضياً) ليلاً، والـCron في التطبيق يحذف ملفات Storage المقابلة إن وُجد `SUPABASE_SERVICE_ROLE_KEY`.

## 5) تدوير الأسرار
- `JOB_SECRET`: `update app_secrets set v = '…' where k = 'job';` ثم حدّث متغير البيئة.
- كلمات مرور/PIN الموظفين: من `/admin` → «تغيير السر».
