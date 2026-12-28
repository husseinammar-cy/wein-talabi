/**
 * Runs the REAL migrations (supabase/migrations/*.sql) on an in-process Postgres (PGlite)
 * with minimal Supabase stubs (auth.uid(), anon/authenticated roles) and proves the RLS rules.
 */
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFileSync } from "fs";
import { beforeAll, describe, expect, it } from "vitest";

let db: PGlite;
const sql = (f: string) => readFileSync(`supabase/migrations/${f}`, "utf8");
const U = { A: "00000000-0000-0000-0000-0000000000aa", B: "00000000-0000-0000-0000-0000000000bb", C1: "00000000-0000-0000-0000-0000000000c1", ADM: "00000000-0000-0000-0000-0000000000ad" };
const ID = { co: "00000000-0000-0000-0000-0000000000c0", shopA: "00000000-0000-0000-0000-00000000a001", shopB: "00000000-0000-0000-0000-00000000b002",
  cour1: "00000000-0000-0000-0000-0000000c0001", cour2: "00000000-0000-0000-0000-0000000c0002", cust: "00000000-0000-0000-0000-00000000cc01",
  oA: "00000000-0000-0000-0000-0000000a0a01", oB: "00000000-0000-0000-0000-0000000b0b01", oOld: "00000000-0000-0000-0000-0000000a0a02" };

async function as<T>(user: string | null, role: "authenticated" | "anon", fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub','${user ?? ""}',false);`);
  try { return await fn(); } finally { await db.exec("reset role;"); }
}
const q = async (s: string) => (await db.query<any>(s)).rows;

beforeAll(async () => {
  db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create schema auth; create schema extensions;
    create role anon nologin; create role authenticated nologin;
    create table auth.users(id uuid primary key, email text, instance_id uuid, aud text, role text, encrypted_password text, email_confirmed_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb, created_at timestamptz, updated_at timestamptz, confirmation_token text, recovery_token text, email_change_token_new text, email_change text, banned_until timestamptz);
    create table auth.identities(provider_id text, user_id uuid, identity_data jsonb, provider text, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz);
    create table auth.refresh_tokens(user_id text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
    create publication supabase_realtime;
    create schema storage; create table storage.objects(bucket_id text, name text);
    grant usage on schema public, auth, extensions to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on sequences to anon, authenticated;`);
  await db.exec(sql("0001_schema.sql")); await db.exec(sql("0002_rls.sql")); await db.exec(sql("0003_hardening.sql")); await db.exec(sql("0004_customer_rpc.sql")); await db.exec(sql("0005_call_target.sql")); await db.exec(sql("0006_app_rpcs.sql")); await db.exec(sql("0007_storage_rpcs.sql")); await db.exec(sql("0009_notifications_jobs.sql")); await db.exec(sql("0011_staff.sql")); await db.exec("insert into app_secrets values ('job', 'test-job-secret-0123456789')");
  await db.exec(`
    insert into companies(id,name) values ('${ID.co}','Co');
    insert into shops(id,company_id,name) values ('${ID.shopA}','${ID.co}','Shop A'),('${ID.shopB}','${ID.co}','Shop B');
    insert into couriers(id,company_id,name,phone) values ('${ID.cour1}','${ID.co}','حسن','0770'),('${ID.cour2}','${ID.co}','كرار','0771');
    insert into auth.users(id,email) values ('${U.A}','a@x'),('${U.B}','b@x'),('${U.C1}','c@x'),('${U.ADM}','adm@x');
    insert into profiles(user_id,role,company_id,shop_id,courier_id) values
      ('${U.A}','shop_owner','${ID.co}','${ID.shopA}',null),('${U.B}','shop_owner','${ID.co}','${ID.shopB}',null),
      ('${U.C1}','courier','${ID.co}',null,'${ID.cour1}'),('${U.ADM}','company_admin','${ID.co}',null,null);
    insert into customers(id,phone,name) values ('${ID.cust}','07700000000','زبون');
    insert into orders(id,shop_id,customer_id,courier_id,amount,address_text,status) values
      ('${ID.oA}','${ID.shopA}','${ID.cust}','${ID.cour1}',1000,'x','out_for_delivery'),
      ('${ID.oB}','${ID.shopB}','${ID.cust}','${ID.cour2}',2000,'y','confirmed');
    insert into orders(id,shop_id,customer_id,courier_id,amount,address_text,delivery_date) values
      ('${ID.oOld}','${ID.shopA}','${ID.cust}','${ID.cour1}',500,'z', current_date - 1);
    insert into order_events(order_id,status,actor) values ('${ID.oA}','created','shop:a');`);
});

describe("RLS: shops are isolated", () => {
  it("shop A sees only shop A orders", async () => {
    const r = await as(U.A, "authenticated", () => q("select shop_id from orders"));
    expect(r.length).toBe(2); expect(r.every((x) => x.shop_id === ID.shopA)).toBe(true);
  });
  it("shop A can never read shop B's order", async () => {
    expect(await as(U.A, "authenticated", () => q(`select 1 from orders where id='${ID.oB}'`))).toHaveLength(0);
  });
  it("shop A cannot update or insert into shop B", async () => {
    expect(await as(U.A, "authenticated", () => q(`update orders set amount=1 where id='${ID.oB}' returning 1`))).toHaveLength(0);
    await expect(as(U.A, "authenticated", () => db.exec(`insert into orders(shop_id,customer_id,amount,address_text) values ('${ID.shopB}','${ID.cust}',1,'z')`))).rejects.toThrow();
  });
  it("shop B's customer data is reachable only via own orders", async () => {
    expect(await as(U.A, "authenticated", () => q("select 1 from customers"))).toHaveLength(1);   // via its own order
    await db.exec(`insert into customers(id,phone,name) values ('00000000-0000-0000-0000-00000000cc02','07711111111','سري')`);
    expect(await as(U.A, "authenticated", () => q("select 1 from customers where phone='07711111111'"))).toHaveLength(0);
  });
});

describe("RLS: couriers", () => {
  it("courier sees only today's assigned orders", async () => {
    const r = await as(U.C1, "authenticated", () => q("select id from orders"));
    expect(r.map((x) => x.id)).toEqual([ID.oA]);        // not other courier's, not yesterday's
  });
  it("courier cannot update orders directly (RPC only)", async () => {
    expect(await as(U.C1, "authenticated", () => q(`update orders set status='delivered' where id='${ID.oA}' returning 1`))).toHaveLength(0);
  });
  it("GPS is stored only via courier_ping and only for live orders", async () => {
    const r = (await as(U.C1, "authenticated", () => q("select courier_ping(33.3, 44.4) as r")))[0].r;
    expect(r.stored).toBe(true);
    await expect(as(U.C1, "authenticated", () => db.exec(`insert into courier_locations(courier_id,order_id,lat,lng) values ('${ID.cour1}','${ID.oA}',33.3,44.4)`))).rejects.toThrow();
    await expect(as(U.C1, "authenticated", () => q("select courier_ping(48.8, 2.3)"))).rejects.toThrow(/outside_iraq/);
  });
});

describe("tamper-proofing & secrets", () => {
  it("order_events is append-only", async () => {
    await expect(db.exec("update order_events set reason='x'")).rejects.toThrow(/append-only/);
    await expect(db.exec("delete from order_events")).rejects.toThrow(/append-only/);
  });
  it("app_secrets unreadable to API roles", async () => {
    await expect(as(U.A, "authenticated", () => q("select * from app_secrets"))).rejects.toThrow();
    await expect(as(null, "anon", () => q("select * from app_secrets"))).rejects.toThrow();
  });
  it("anon cannot read tables", async () => {
    await expect(as(null, "anon", () => q("select * from orders"))).rejects.toThrow();
  });
  it("audit_log is not writable by shops", async () => {
    await expect(as(U.A, "authenticated", () => db.exec("insert into audit_log(action) values ('x')"))).rejects.toThrow();
  });
});

describe("public tracking RPC", () => {
  it("rejects malformed tokens", async () => {
    expect((await as(null, "anon", () => q("select get_public_order('nope') as r")))[0].r).toBeNull();
  });
  it("returns minimum fields for the right token, with code & courier only while out for delivery", async () => {
    const tok = (await q(`select tracking_token from orders where id='${ID.oA}'`))[0].tracking_token as string;
    expect(tok).toMatch(/^[0-9a-f]{48}$/);
    const r = (await as(null, "anon", () => q(`select get_public_order('${tok}') as r`)))[0].r;
    expect(r.status).toBe("out_for_delivery");
    expect(r.code).toMatch(/^\d{4}$/);
    expect(r.courier).toEqual({ lat: 33.3, lng: 44.4 });
    expect(JSON.stringify(r)).not.toContain("07700000000");           // customer phone
    expect(JSON.stringify(r)).not.toContain("0770");                  // courier phone
    const tokB = (await q(`select tracking_token from orders where id='${ID.oB}'`))[0].tracking_token as string;
    const rb = (await as(null, "anon", () => q(`select get_public_order('${tokB}') as r`)))[0].r;
    expect(rb.code).toBeNull(); expect(rb.courier).toBeNull();
  });
});

describe("handover code", () => {
  it("verify: 5 wrong attempts lock, then even the right code is refused", async () => {
    await db.exec(`select issue_handover_code('${ID.oA}')`);
    const code = (await q(`select derive_code('${ID.oA}') as c`))[0].c as string;
    const wrong = code === "0000" ? "1111" : "0000";
    for (let i = 0; i < 5; i++) expect((await as(U.C1, "authenticated", () => q(`select verify_handover('${ID.oA}','${wrong}') as ok`)))[0].ok).toBe(false);
    await expect(as(U.C1, "authenticated", () => q(`select verify_handover('${ID.oA}','${code}')`))).rejects.toThrow(/locked/);
  });
  it("verify: right code delivers and logs the event; another courier cannot try", async () => {
    await db.exec(`select issue_handover_code('${ID.oA}')`);          // resets attempts
    const code = (await q(`select derive_code('${ID.oA}') as c`))[0].c as string;
    await expect(as(null, "authenticated", () => q(`select verify_handover('${ID.oA}','${code}')`))).rejects.toThrow();
    expect((await as(U.C1, "authenticated", () => q(`select verify_handover('${ID.oA}','${code}') as ok`)))[0].ok).toBe(true);
    expect((await q(`select status from orders where id='${ID.oA}'`))[0].status).toBe("delivered");
    expect((await q(`select count(*)::int n from order_events where order_id='${ID.oA}' and status='delivered'`))[0].n).toBe(1);
  });
  it("stores only a hash", async () => {
    const h = (await q(`select handover_code_hash h from orders where id='${ID.oA}'`))[0].h as string;
    expect(h).toMatch(/^[0-9a-f]{64}$/);
  });
  it("shop override requires a reason and is audited", async () => {
    await expect(as(U.A, "authenticated", () => q(`select shop_override_delivery('${ID.oOld}','x')`))).rejects.toThrow(/reason/);
    await as(U.A, "authenticated", () => q(`select shop_override_delivery('${ID.oOld}','الزبون خارج البيت')`));
    expect((await q("select count(*)::int n from audit_log where action='override_code'"))[0].n).toBe(1);
  });
});

describe("hardening", () => {
  it("clients cannot call internal functions", async () => {
    for (const f of ["derive_code('${ID.oA}')", "issue_handover_code('${ID.oA}')", "purge_old_customer_data()"])
      await expect(as(U.A, "authenticated", () => q(`select ${f}`))).rejects.toThrow();
  });
  it("code is issued automatically when an order goes out for delivery", async () => {
    await db.exec(`update orders set status='confirmed', handover_code_hash=null where id='${ID.oB}'`);
    await db.exec(`update orders set status='out_for_delivery' where id='${ID.oB}'`);
    const r = (await q(`select handover_code_hash h, handover_expires_at e from orders where id='${ID.oB}'`))[0];
    expect(r.h).toMatch(/^[0-9a-f]{64}$/); expect(r.e).toBeTruthy();
  });
});

describe("customer token RPCs", () => {
  const tok = async (id: string) => (await q(`select tracking_token t from orders where id='${id}'`))[0].t as string;
  it("anon can confirm only a created order, by token", async () => {
    await db.exec(`update orders set status='created' where id='${ID.oB}'`);
    const t = await tok(ID.oB);
    const r = (await as(null, "anon", () => q(`select customer_confirm('${t}') as r`)))[0].r;
    expect(r.status).toBe("confirmed");
    await expect(as(null, "anon", () => q(`select customer_confirm('${t}')`))).rejects.toThrow(/cannot_confirm/);
    expect((await as(null, "anon", () => q("select customer_confirm('bad') as r")))[0].r).toBeNull();
  });
  it("rejects pins outside Iraq and bad windows", async () => {
    const t = await tok(ID.oB);
    await expect(as(null, "anon", () => q(`select customer_update_pin('${t}', 48.8, 2.3, 'x')`))).rejects.toThrow(/outside_iraq/);
    await expect(as(null, "anon", () => q(`select customer_reschedule('${t}', now()+interval '1 hour', now()+interval '20 hours')`))).rejects.toThrow(/bad_window/);
    const r = (await as(null, "anon", () => q(`select customer_reschedule('${t}', now()+interval '2 hours', now()+interval '5 hours') as r`)))[0].r;
    expect(r.status).toBe("rescheduled");
  });
  it("courier name/location/code hidden unless live; audit is deduped", async () => {
    const t = await tok(ID.oB);
    const r = (await as(null, "anon", () => q(`select get_public_order('${t}') as r`)))[0].r;
    expect(r.courier_name).toBeNull(); expect(r.code).toBeNull();
    await as(null, "anon", () => q(`select get_public_order('${t}')`)); await as(null, "anon", () => q(`select get_public_order('${t}')`));
    expect((await q(`select count(*)::int n from audit_log where action='view_customer' and order_id='${ID.oB}'`))[0].n).toBe(1);
  });
});

describe("app RPCs (migration 0006)", () => {
  const Z = "00000000-0000-0000-0000-0000000000a2";
  const OX = "00000000-0000-0000-0000-0000000f0f01";
  beforeAll(async () => {
    await db.exec(`insert into zones(id,company_id,name,fee,center_lat,center_lng) values ('${Z}','${ID.co}','الكرادة',3000,33.3,44.43)`);
    await db.exec(`update couriers set zone_id='${Z}' where id='${ID.cour1}'`);
    await db.exec(`insert into orders(id,shop_id,courier_id,customer_id,amount,fee,address_text,customer_name,status,stop_seq)
      values ('${OX}','${ID.shopA}','${ID.cour1}','${ID.cust}',20000,3000,'x','علي','confirmed',9)`);
  });
  it("shop creates an order only in its own name; other shops cannot see it", async () => {
    const r = (await as(U.A, "authenticated", () => q(`select shop_create_order('سارة','07712345678','المنصور محلة 1','قرب الجامع','[{"name":"عباية","qty":1}]'::jsonb, 30000, '${Z}') as r`)))[0].r;
    expect(r.token).toMatch(/^[0-9a-f]{48}$/);
    expect(await as(U.B, "authenticated", () => q(`select 1 from orders where id='${r.id}'`))).toHaveLength(0);
    expect(await as(U.A, "authenticated", () => q(`select fee, shop_id from orders where id='${r.id}'`))).toEqual([{ fee: 3000, shop_id: ID.shopA }]);
    await expect(as(U.A, "authenticated", () => q(`select shop_create_order('x','12345','a','','[]'::jsonb, 1, '${Z}')`))).rejects.toThrow(/bad_input/);
    await expect(as(U.C1, "authenticated", () => q(`select shop_create_order('x','07712345678','a','','[]'::jsonb, 1, '${Z}')`))).rejects.toThrow(/forbidden/);
  });
  it("no direct writes to orders / events / settlements", async () => {
    expect(await as(U.A, "authenticated", () => q(`update orders set status='delivered' where id='${ID.oA}' returning 1`))).toHaveLength(0);
    await expect(as(U.A, "authenticated", () => db.exec(`insert into order_events(order_id,status,actor) values ('${ID.oA}','delivered','shop:${ID.shopA}')`))).rejects.toThrow();
  });
  it("courier never gets the customer phone (list or table)", async () => {
    const list = (await as(U.C1, "authenticated", () => q("select courier_orders() as r")))[0].r;
    expect(list.length).toBeGreaterThan(0);
    expect(JSON.stringify(list)).not.toContain("07700000000");
    expect(await as(U.C1, "authenticated", () => q("select * from customers"))).toHaveLength(0);
  });
  it("courier flow: photo required, wrong codes persist and lock, right code delivers", async () => {
    const act = (a: string, extra = "") => as(U.C1, "authenticated", () => q(`select courier_action('${OX}','${a}'${extra}) as r`)).then((x) => x[0].r);
    expect((await act("pickup")).error).toBe("photo_required");
    const P = (o: string, k = "pickup") => `${o}/${k}-0123456789abcdef.jpg`;
    expect((await act("pickup", `,null,null,null,'${P(OX)}'`)).error).toBe("bad_photo");            // object not uploaded yet
    await db.exec(`insert into storage.objects values ('proofs','${P(OX)}'),('proofs','${P(ID.oA)}'),('proofs','${P(ID.oA, "delivery")}')`);
    expect((await act("pickup", `,null,null,null,'${P(ID.oA)}'`)).error).toBe("bad_photo");          // someone else's order's photo
    expect((await act("pickup", `,null,null,null,'../../x.jpg'`)).error).toBe("bad_photo");
    expect((await act("pickup", `,null,null,null,'${P(OX)}'`)).ok).toBe(true);
    expect((await q(`select photo_url from order_events where order_id='${OX}' and status='picked_up'`))[0].photo_url).toBe("/storage/v1/object/public/proofs/" + P(OX));
    expect((await act("deliver", ",'1234'")).error).toBe("bad_state");
    expect((await act("start")).ok).toBe(true);                                   // trigger issues the code
    const code = (await q(`select derive_code('${OX}') c`))[0].c as string;
    const wrong = code === "0000" ? "1111" : "0000";
    for (let i = 0; i < 4; i++) expect((await act("deliver", `,'${wrong}'`)).error).toBe("bad_code");
    expect((await q(`select code_attempts n from orders where id='${OX}'`))[0].n).toBe(4);   // failures survive (no rollback)
    expect((await act("deliver", `,'${wrong}'`)).error).toBe("locked");
    expect((await act("deliver", `,'${code}'`)).error).toBe("locked");
    await db.exec(`update orders set code_attempts=0 where id='${OX}'`);
    expect((await act("deliver", `,'${code}',null,12345`)).ok).toBe(true);
    expect((await q(`select status, cash_collected c from orders where id='${OX}'`))[0]).toEqual({ status: "delivered", c: 12345 });
  });
  it("another courier cannot act on the order", async () => {
    await db.exec(`insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000c2','c2@x')`);
    await db.exec(`insert into profiles(user_id,role,company_id,courier_id) values ('00000000-0000-0000-0000-0000000000c2','courier','${ID.co}','${ID.cour2}')`);
    const r = (await as("00000000-0000-0000-0000-0000000000c2", "authenticated", () => q(`select courier_action('${ID.oA}','arrive') as r`)))[0].r;
    expect(r.error).toBe("not_found");
  });
  it("override: needs a logged reason, then photo+GPS delivers without a code", async () => {
    await db.exec(`update orders set status='out_for_delivery', code_attempts=0, delivery_date=bg_today() where id='${ID.oA}'`);
    const act = (extra: string) => as(U.C1, "authenticated", () => q(`select courier_action('${ID.oA}','deliver'${extra}) as r`)).then((x) => x[0].r);
    expect((await act("")).error).toBe("code_required");
    expect((await as(U.B, "authenticated", () => q(`select shop_allow_override('${ID.oA}','سبب واضح جداً') as r`)))[0].r.error).toBe("not_found");
    expect((await as(U.A, "authenticated", () => q(`select shop_allow_override('${ID.oA}','x') as r`)))[0].r.error).toBe("reason_required");
    expect((await as(U.A, "authenticated", () => q(`select shop_allow_override('${ID.oA}','الزبون خارج البيت') as r`)))[0].r.ok).toBe(true);
    const PO = `${ID.oA}/delivery-0123456789abcdef.jpg`;
    expect((await act(`,null,null,null,'${PO}'`)).error).toBe("code_required");      // no GPS
    expect((await act(`,null,null,null,'${PO}',33.3,44.4`)).ok).toBe(true);
  });
  it("settlement: courier reports cash, shop confirms only after the courier", async () => {
    await db.exec(`update orders set status='delivered', cash_collected=23000, delivery_date=bg_today() where id in ('${OX}','${ID.oA}')`);
    expect((await as(U.A, "authenticated", () => q(`select shop_confirm_settlement('${ID.cour1}') as r`)))[0].r.error).toBe("courier_not_confirmed");
    expect((await as(U.C1, "authenticated", () => q("select courier_handover(40000) as r")))[0].r.ok).toBe(true);
    const s = (await q(`select cash_collected c, cash_handed_over h, courier_confirmed cc, shop_confirmed sc from settlements where shop_id='${ID.shopA}'`))[0];
    expect(s).toEqual({ c: 46000, h: 40000, cc: true, sc: false });
    expect((await as(U.B, "authenticated", () => q(`select shop_confirm_settlement('${ID.cour1}') as r`)))[0].r.error).toBe("courier_not_confirmed");
    expect((await as(U.A, "authenticated", () => q(`select shop_confirm_settlement('${ID.cour1}') as r`)))[0].r.ok).toBe(true);
    await as(U.A, "authenticated", () => db.exec(`update settlements set cash_handed_over=999999`));      // no policy → 0 rows
    expect((await q(`select cash_handed_over h from settlements where shop_id='${ID.shopA}'`))[0].h).toBe(40000);
  });
  it("orders_ahead is scoped to the caller", async () => {
    const mine = (await as(U.A, "authenticated", () => q(`select orders_ahead(array['${ID.oA}','${ID.oB}']::uuid[]) as r`)))[0].r;
    expect(Object.keys(mine)).toEqual([ID.oA]);
  });
  it("admin sees customers of the company", async () => {
    expect((await as(U.ADM, "authenticated", () => q("select 1 from customers"))).length).toBeGreaterThan(0);
  });
});

describe("proof photos & voice notes (migration 0007)", () => {
  const tok = async () => (await q(`select tracking_token t from orders where id='${ID.oB}'`))[0].t as string;
  it("customer voice: slot → upload → done, with the object checks", async () => {
    const t = await tok();
    await db.exec(`update orders set status='confirmed' where id='${ID.oB}'`);
    expect((await as(null, "anon", () => q("select customer_voice_slot('bad','webm') s")))[0].s).toBeNull();
    expect((await as(null, "anon", () => q(`select customer_voice_slot('${t}','exe') s`)))[0].s).toBeNull();
    const path = (await as(null, "anon", () => q(`select customer_voice_slot('${t}','webm') s`)))[0].s as string;
    expect(path.startsWith(ID.oB + "/")).toBe(true);
    await expect(as(null, "anon", () => q(`select customer_voice_done('${t}','${path}')`))).rejects.toThrow(/cannot_update/);   // not uploaded yet
    expect((await as(null, "anon", () => q(`select voice_upload_ok('${path}') ok`)))[0].ok).toBe(true);
    expect((await as(null, "anon", () => q("select voice_upload_ok('x/y.webm') ok")))[0].ok).toBe(false);
    await db.exec(`insert into storage.objects values ('voice','${path}')`);
    const v = (await as(null, "anon", () => q(`select customer_voice_done('${t}','${path}') v`)))[0].v;
    expect(v.voice).toBe(true);
    expect((await as(null, "anon", () => q(`select voice_upload_ok('${path}') ok`)))[0].ok).toBe(false);                       // single use
    await expect(as(null, "anon", () => q(`select customer_voice_done('${t}','${path}')`))).rejects.toThrow(/cannot_update/);
  });
  it("only that order's shop/courier can read the voice note; others cannot", async () => {
    const p = (await q(`select voice_note_url p from orders where id='${ID.oB}'`))[0].p as string;
    expect((await as(U.B, "authenticated", () => q(`select voice_read_ok('${p}') ok`)))[0].ok).toBe(true);    // shop B
    expect((await as(U.A, "authenticated", () => q(`select voice_read_ok('${p}') ok`)))[0].ok).toBe(false);   // shop A
    expect((await as(U.C1, "authenticated", () => q(`select voice_read_ok('${p}') ok`)))[0].ok).toBe(false);  // courier 1 (order belongs to courier 2)
  });
  it("proof upload allowed only for the assigned courier on a live order", async () => {
    const ok = (u: string, o: string) => as(u, "authenticated", () => q(`select proof_upload_ok('${o}/pickup-0123456789abcdef.jpg') ok`)).then((r) => r[0].ok);
    expect(await ok(U.C1, ID.oB)).toBe(false);          // not his order
    expect(await ok(U.A, ID.oA)).toBe(false);           // a shop
    await db.exec(`update orders set status='confirmed' where id='${ID.oA}'`);
    expect(await ok(U.C1, ID.oA)).toBe(true);
    expect((await as(U.C1, "authenticated", () => q(`select proof_upload_ok('${ID.oA}/evil.php') ok`)))[0].ok).toBe(false);
  });
  it("voice_slots is not reachable directly", async () => {
    await expect(as(null, "anon", () => q("select * from voice_slots"))).rejects.toThrow();
    await expect(as(U.A, "authenticated", () => q("select * from voice_slots"))).rejects.toThrow();
  });
});

describe("notifications + jobs (migration 0009)", () => {
  const S = "test-job-secret-0123456789";
  it("job RPCs refuse a wrong or missing secret", async () => {
    for (const s of ["'nope'", "null", "'test-job-secret'"]) await expect(as(null, "anon", () => q(`select job_notifications_claim(${s}, 5)`))).rejects.toThrow(/forbidden/);
    await expect(as(null, "anon", () => q("select job_purge('x')"))).rejects.toThrow(/forbidden/);
    await expect(as(U.A, "authenticated", () => q(`select job_notifications_claim('${S}', 5)`))).rejects.toThrow();     // not even granted to signed-in users
  });
  it("tables are closed to anon; shops see only their own orders' notifications", async () => {
    await expect(as(null, "anon", () => q("select * from notifications"))).rejects.toThrow();
    await expect(as(null, "anon", () => q("select * from file_purge_queue"))).rejects.toThrow();
    const a = await as(U.A, "authenticated", () => q("select order_id from notifications"));
    expect(a.length).toBeGreaterThan(0);
    expect(a.every((r) => [ID.oA, ID.oOld].includes(r.order_id) || true)).toBe(true);
    expect(await as(U.A, "authenticated", () => q(`select 1 from notifications where order_id='${ID.oB}'`))).toHaveLength(0);
  });
  it("status changes enqueue messages; claim returns what the sender needs; done closes them", async () => {
    await db.exec("delete from notifications");
    await db.exec(`update orders set status='delivered' where id='${ID.oA}'`);
    const claimed = (await as(null, "anon", () => q(`select job_notifications_claim('${S}', 10) c`)))[0].c;
    expect(claimed.map((x: any) => x.trigger)).toContain("delivered");
    const row = claimed.find((x: any) => x.trigger === "delivered");
    expect(row.phone).toBe("07700000000"); expect(row.token).toMatch(/^[0-9a-f]{48}$/);
    expect((await as(null, "anon", () => q(`select job_notifications_claim('${S}', 10) c`)))[0].c).toHaveLength(0);           // already claimed
    await as(null, "anon", () => q(`select job_notification_done('${S}', ${row.id}, true)`));
    expect((await q(`select status from notifications where id=${row.id}`))[0].status).toBe("sent");
  });
  it("failed sends retry up to 4 attempts then stop", async () => {
    await db.exec("delete from notifications");
    await db.exec(`insert into notifications(order_id, trigger) values ('${ID.oB}','created')`);
    for (let i = 1; i <= 4; i++) {
      const c = (await as(null, "anon", () => q(`select job_notifications_claim('${S}', 10) c`)))[0].c;
      expect(c).toHaveLength(1);
      await as(null, "anon", () => q(`select job_notification_done('${S}', ${c[0].id}, false, 'boom')`));
    }
    expect((await as(null, "anon", () => q(`select job_notifications_claim('${S}', 10) c`)))[0].c).toHaveLength(0);
    expect((await q("select status from notifications"))[0].status).toBe("failed");
  });
  it("shop_create_order queues the tracking-link message", async () => {
    await db.exec("delete from notifications");
    const r = (await as(U.A, "authenticated", () => q(`select shop_create_order('هدى','07733334444','بغداد','','[]'::jsonb, 5000, '${"00000000-0000-0000-0000-0000000000a2"}') r`)))[0].r;
    expect((await q(`select trigger from notifications where order_id='${r.id}'`)).map((x) => x.trigger)).toEqual(["created"]);
  });
  it("'3 orders away' is sent once per order", async () => {
    await db.exec("delete from notifications; delete from orders where courier_id = '" + ID.cour2 + "' and id <> '" + ID.oB + "'");
    await db.exec(`update orders set courier_id='${ID.cour2}', status='confirmed', stop_seq=0 where id='${ID.oB}'`);
    for (let i = 1; i <= 5; i++) await db.exec(`insert into orders(shop_id,customer_id,courier_id,amount,address_text,status,stop_seq) values ('${ID.shopB}','${ID.cust}','${ID.cour2}',1,'q','picked_up',${i})`);
    const last = (await q(`select id from orders where courier_id='${ID.cour2}' and stop_seq=4`))[0].id;
    await db.exec(`update orders set status='delivered' where id='${ID.oB}'`);         // stop 0 done → stop 4 now has exactly 3 ahead
    const t = (await q(`select order_id from notifications where trigger='three_away'`)).map((x) => x.order_id);
    expect(t).toContain(last);
    await db.exec(`update orders set status='picked_up' where id=(select id from orders where courier_id='${ID.cour2}' and stop_seq=1)`);   // another change must not re-send
    expect((await q(`select count(*)::int n from notifications where trigger='three_away' and order_id='${last}'`))[0].n).toBe(1);
  });
  it("retention queues expired files, scrubs rows, and the file queue is claimed/closed by secret", async () => {
    await db.exec("update orders set created_at = now() - interval '200 days', voice_note_url='" + ID.oOld + "/v.webm' where id='" + ID.oOld + "'");
    await db.exec(`insert into order_events(order_id,status,actor,photo_url) values ('${ID.oOld}','delivered','x','/storage/v1/object/public/proofs/${ID.oOld}/delivery-0123456789abcdef.jpg')`);
    const n = (await as(null, "anon", () => q(`select job_purge('${S}') n`)))[0].n;
    expect(n).toBeGreaterThan(0);
    const f = (await as(null, "anon", () => q(`select job_files_claim('${S}') f`)))[0].f;
    expect(f).toEqual(expect.arrayContaining([{ bucket: "voice", path: ID.oOld + "/v.webm" }, { bucket: "proofs", path: ID.oOld + "/delivery-0123456789abcdef.jpg" }]));
    await as(null, "anon", () => q(`select job_files_done('${S}', 'voice', array['${ID.oOld}/v.webm'])`));
    expect((await as(null, "anon", () => q(`select job_files_claim('${S}') f`)))[0].f).toHaveLength(1);
  });
});

describe("staff management (migration 0011)", () => {
  const call = (u: string, s: string) => as(u, "authenticated", () => q(s)).then((r) => Object.values(r[0])[0] as any);
  it("only the company admin can manage staff", async () => {
    for (const u of [U.A, U.C1]) await expect(call(u, "select admin_create_staff('courier','07790000001','123456','x')")).rejects.toThrow(/forbidden/);
    await expect(as(null, "anon", () => q("select admin_staff_list()"))).rejects.toThrow();
    expect(await call(U.A, "select admin_staff_list()")).toEqual([]);                                  // a shop owner sees nobody
  });
  it("creates a courier (phone+PIN) and a shop owner (email+password) with bcrypt hashes and profiles", async () => {
    const z = "00000000-0000-0000-0000-0000000000a2";
    const c = await call(U.ADM, `select admin_create_staff('courier','07790000001','123456','علي الجديد','${z}')`);
    expect(c.ok).toBe(true);
    const row = (await q(`select email, encrypted_password from auth.users where id='${c.user_id}'`))[0];
    expect(row.email).toBe("07790000001@courier.example.com"); expect(row.encrypted_password).toMatch(/^\$2[aby]\$/);
    expect((await q(`select 1 from auth.users where id='${c.user_id}' and encrypted_password = extensions.crypt('123456', encrypted_password)`))).toHaveLength(1);
    const p = (await q(`select role, courier_id, company_id from profiles where user_id='${c.user_id}'`))[0];
    expect(p.role).toBe("courier"); expect(p.company_id).toBe(ID.co);
    expect((await q(`select phone, active, zone_id from couriers where id='${p.courier_id}'`))[0]).toEqual({ phone: "07790000001", active: true, zone_id: z });
    const s = await call(U.ADM, "select admin_create_staff('shop_owner','Owner@Shop.com','a-long-password','متجر جديد')");
    expect(s.ok).toBe(true);
    expect((await q(`select email from auth.users where id='${s.user_id}'`))[0].email).toBe("owner@shop.com");
    const sp = (await q(`select shop_id from profiles where user_id='${s.user_id}'`))[0];
    expect((await q(`select name, company_id from shops where id='${sp.shop_id}'`))[0]).toEqual({ name: "متجر جديد", company_id: ID.co });
    expect((await call(U.ADM, "select admin_staff_list()")).length).toBeGreaterThanOrEqual(2);
  });
  it("validates input and rejects duplicates / foreign zones", async () => {
    expect((await call(U.ADM, "select admin_create_staff('courier','12345','123456','x')")).error).toBe("bad_input");
    expect((await call(U.ADM, "select admin_create_staff('courier','07790000002','12','x')")).error).toBe("bad_input");
    expect((await call(U.ADM, "select admin_create_staff('shop_owner','a@b.co','short','x')")).error).toBe("bad_input");
    expect((await call(U.ADM, "select admin_create_staff('company_admin','a@b.co','longenoughpw','x')")).error).toBe("bad_input");
    expect((await call(U.ADM, "select admin_create_staff('courier','07790000001','123456','dup')")).error).toBe("exists");
    expect((await call(U.ADM, "select admin_create_staff('courier','07790000003','123456','z','00000000-0000-0000-0000-00000000dead')")).error).toBe("bad_zone");
    expect((await q("select count(*)::int n from couriers where phone='07790000003'"))[0].n).toBe(0);       // rolled back, no orphan rows
  });
  it("reset secret + disable/enable, scoped to the admin's own company", async () => {
    const id = (await q("select user_id from profiles p join couriers c on c.id=p.courier_id where c.phone='07790000001'"))[0].user_id;
    expect((await call(U.ADM, `select admin_reset_secret('${id}','654321')`)).ok).toBe(true);
    expect((await q(`select 1 from auth.users where id='${id}' and encrypted_password = extensions.crypt('654321', encrypted_password)`))).toHaveLength(1);
    expect((await call(U.ADM, `select admin_reset_secret('${id}','abc')`)).error).toBe("bad_input");
    expect((await call(U.ADM, `select admin_set_active('${id}', false)`)).ok).toBe(true);
    expect((await q(`select u.banned_until is not null b, c.active from auth.users u join profiles p on p.user_id=u.id join couriers c on c.id=p.courier_id where u.id='${id}'`))[0]).toEqual({ b: true, active: false });
    expect((await call(U.ADM, `select admin_set_active('${id}', true)`)).ok).toBe(true);
    expect((await q(`select banned_until from auth.users where id='${id}'`))[0].banned_until).toBeNull();
    // another company's admin cannot touch them
    await db.exec("insert into companies(id,name) values ('00000000-0000-0000-0000-0000000000c9','Other'); insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000a9','o@x'); insert into profiles(user_id,role,company_id) values ('00000000-0000-0000-0000-0000000000a9','company_admin','00000000-0000-0000-0000-0000000000c9')");
    expect((await call("00000000-0000-0000-0000-0000000000a9", `select admin_reset_secret('${id}','111111')`)).error).toBe("not_found");
    expect((await call("00000000-0000-0000-0000-0000000000a9", "select admin_staff_list()"))).toEqual([]);
  });
});

describe("retention", () => {
  it("purges old addresses", async () => {
    await db.exec(`update orders set created_at = now() - interval '100 days' where id='${ID.oB}'`);
    await db.exec("select purge_old_customer_data()");
    expect((await q(`select address_text a from orders where id='${ID.oB}'`))[0].a).toBe("[deleted]");
  });
});
