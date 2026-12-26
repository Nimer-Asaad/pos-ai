// حسابات أصحاب الشغل مع المحل، وعمليات المواقع بنقطة البيع، ومصاريف المحل وقسمة الربح. وكل حركة بترجع بالتراجع.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "partners-")), "shop.db");
process.env.SIMULATE = "true";
const { app } = await import("../src/server.js");
const { one, run } = await import("../src/db.js");
const { createShop } = await import("../src/business/shops.js");
const { addProduct, joinProducts } = await import("../src/business/inventory.js");
const { currentShift, openShift, shiftSummary } = await import("../src/business/cash.js");
const { saveProviderReport } = await import("../src/business/provider-reports.js");
const { localDate } = await import("../src/util.js");
const today = localDate("Asia/Hebron");
let server, base, n = 10;
before(async () => { server = app.listen(0); await new Promise((r) => server.once("listening", r)); base = `http://127.0.0.1:${server.address().port}/api`; });
after(() => server.close());

/** محل فيه حسابين، وطلباته */
async function start() {
  const shop = createShop({ name: "محل", owner_phone: `9705990000${n++}` });
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { Authorization: `Bearer ${shop.api_key}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    call.op = Number(res.headers.get("x-undo")) || call.op;
    return data;
  };
  const [owner, worker] = await call("POST", "/pos/partners", { owner: "صاحب", worker: "شغيل" });
  const balance = async (p) => (await call("GET", "/pos/partners/" + p.id)).balance;
  const undo = () => call("POST", `/operations/${call.op}/undo`, {});
  const report = () => call("GET", `/pos/report?from=${today}&to=${today}`);
  const op = (ref, x = {}) => ({ ref, at: `${today} 00:0${ref}`, name: "رصيد 10", amount: 10, cost: 9.5, profit: 0.5, phone: "0560000001", status: "done", ...x });
  const sync = (ops, provider = "telelink") => saveProviderReport(shop.id, { provider, from: today, to: today, balance: 100, ops });
  return { shop: shop.id, call, owner, worker, balance, undo, report, op, sync };
}

test("الأسماء: لازم اسمين مختلفين، وبيتعدلوا", async () => {
  const { call, owner } = await start();
  await assert.rejects(call("POST", "/pos/partners", { owner: "س", worker: "س" }), /الاسمين/);
  const list = await call("POST", "/pos/partners", { owner: "ثاني", worker: "شغيل" });
  assert.deepEqual(list.map((p) => [p.id === owner.id, p.name, p.role, p.balance]), [[true, "ثاني", "owner", 0], [false, "شغيل", "worker", 0]]);
});

test("بضاعة وكاش وتسديد: المخزون والجارور بيتغيروا، والربح والبيع لأ", async () => {
  const { shop, call, owner, worker, balance, undo, report } = await start();
  openShift(shop, { opening_cash: 100 });
  const drawer = () => shiftSummary(shop, currentShift(shop)).expected_cash;
  const p = addProduct(shop, { name: "كفر", cost_price: 7.5, sell_price: 20, quantity: 3 }), qty = () => one("SELECT quantity FROM products WHERE id = ?", p.id).quantity;
  const first = await report(), take = (x) => call("POST", "/pos/partners/" + owner.id, x);
  await assert.rejects(take({ kind: "goods", product_id: p.id, quantity: 4 }), /موجود منه 3/);
  await assert.rejects(take({ kind: "goods", product_id: p.id, quantity: 1.5 }), /الكمية/);
  await assert.rejects(take({ kind: "cash" }), /المبلغ/);
  await assert.rejects(call("POST", "/pos/partners/9999", { kind: "cash", amount: 5 }), /حساب مين/);
  // البيع بدون كمية شغال لحد ما يخلص الجرد: البضاعة اللي بتنأخذ زيه
  run("UPDATE shops SET sell_short = 1 WHERE id = ?", shop);
  await take({ kind: "goods", product_id: p.id, quantity: 4 });
  assert.equal(qty(), -1);
  await undo();
  run("UPDATE shops SET sell_short = 0 WHERE id = ?", shop);
  assert.equal((await take({ kind: "goods", product_id: p.id, quantity: 2 })).balance, 15);
  assert.equal(qty(), 1);
  await undo();
  assert.deepEqual([qty(), await balance(owner)], [3, 0]);
  await take({ kind: "goods", product_id: p.id, quantity: 2 });
  await take({ kind: "cash", amount: 50, note: "بنزين" });
  assert.deepEqual([await balance(owner), await balance(worker), drawer()], [65, 0, 50]);
  await take({ kind: "payment", amount: 20 });
  assert.deepEqual([await balance(owner), drawer()], [45, 70]);
  await take({ kind: "payment", amount: 50 });
  assert.equal(await balance(owner), -5);
  const last = await report();
  assert.deepEqual([last.total, last.shop, last.split.spent], [first.total, first.shop, 0]);
  // المنتج انضم لمنتج ثاني، وبعدها انلغت الحركة: القطع بترجع ع الجديد
  const into = addProduct(shop, { name: "كفر شفاف", cost_price: 7.5, sell_price: 20, quantity: 0 });
  joinProducts(shop, p.id, into.id);
  const { entries } = await call("GET", "/pos/partners/" + owner.id), goods = entries.find((e) => e.kind === "goods");
  await call("DELETE", "/pos/partner-entries/" + goods.id);
  assert.equal(one("SELECT quantity FROM products WHERE id = ?", into.id).quantity, 3);
  assert.equal(await balance(owner), -20);
});

test("شحن من برا: بينزل بالمبلغ كامل على صاحبه، وبينحسب مرة وحدة", async () => {
  const { call, owner, worker, balance, undo, report, op, sync } = await start();
  sync([op("1", { here: false }), op("2", { here: true }), op("3", { status: "failed" })]);
  const before = await report(), mark = (refs, partner, x = {}) => call("POST", "/pos/services/mark", { ops: refs.map((ref) => ({ provider: "telelink", ref })), partner, ...x });
  assert.equal(before.total, 1);
  assert.deepEqual((await call("GET", "/pos/services")).site_ops.map((o) => [o.ref, o.here, o.marked]).sort(), [["1", 0, 0], ["2", 1, 0], ["3", null, 0]]);
  await assert.rejects(mark(["3"], owner.id), /فاشلة/);
  await mark(["1"], owner.id);
  assert.deepEqual([await balance(owner), (await report()).total], [10, 1]);
  await undo();
  assert.equal(await balance(owner), 0);
  await mark(["1"], worker.id, { note: " باسل رصيد " });
  await mark(["1"], worker.id, { amount: 12, note: "اسلام" });
  const line = (await call("GET", "/pos/partners/" + worker.id)).entries;
  assert.deepEqual(line.map((e) => [e.kind, e.amount, e.note, e.phone]), [["topup", 12, "اسلام", "0560000001"]]);
  assert.equal((await call("GET", "/pos/services")).site_ops.find((o) => o.ref === "1").note, "اسلام");
  assert.deepEqual([await balance(worker), (await report()).total], [12, 3]);
  await assert.rejects(call("POST", "/pos/checkout", { services: [{ op: { provider: "telelink", ref: "1" }, amount: 10 }] }), /على حساب/);
  assert.deepEqual((await call("GET", "/pos/services/to-sell")).map((o) => o.ref), ["2"]);
  await call("POST", "/pos/partners/" + worker.id, { kind: "payment", amount: 5 });
  assert.equal(await balance(worker), 7);
  // الموقع لغاها بعدين: بتنشال من الحساب ومن الربح لحالها
  sync([op("1", { status: "cancelled" }), op("2")]);
  assert.deepEqual([await balance(worker), (await report()).total], [-5, 0.5]);
  await mark(["2"], "shop");
  assert.equal((await call("GET", "/pos/services")).site_ops.find((o) => o.ref === "2").marked, 1);
  assert.equal((await call("GET", "/pos/services/to-sell")).length, 1);
});

test("بيع عملية من الموقع: الزيادة ربح، والعملية ما بتنحسب مرتين", async () => {
  const { call, report, op, sync } = await start();
  sync([op("1")]);
  const sell = (amount, x = {}) => call("POST", "/pos/checkout", { services: [{ op: { provider: "telelink", ref: "1" }, amount }], ...x });
  await sell(13);
  const r = await report();
  assert.deepEqual([r.services.count, r.services.amount, r.total], [1, 13, 3.5]);
  await assert.rejects(sell(13), /انباعت/);
  const day = await call("GET", "/pos/services"), balance = day.balances.find((b) => b.balance === "telelink");
  assert.deepEqual([balance.sales, balance.used, day.site_ops[0].sold], [13, 9.5, 13]);
  sync([op("1")]);
  assert.equal((await report()).total, 3.5);
  await call("POST", `/pos/services/${day.services[0].id}/reverse`);
  assert.equal((await report()).total, 0.5);
  await sell(10, { paid: 0, customer_name: "زبون", customer_phone: "0590000009" });
  assert.deepEqual([(await report()).total, (await report()).customers_owe], [0.5, 10]);
});

test("قسمة الربح: المصاريف من حصة صاحب المحل بس، والأونلاين ما إله دخل", async () => {
  const { call, undo, report, op, sync } = await start();
  sync([op("1", { amount: 110, cost: 10, profit: 100 })]);
  await call("POST", "/pos/expenses", { name: "كهربا", amount: 20 });
  await undo();
  assert.equal((await report()).split.spent, 0);
  await call("POST", "/pos/expenses", { name: "كهربا", amount: 20 });
  await call("POST", "/pos/online-expenses", { name: "إعلان", amount: 7 });
  const { total, split } = await report();
  assert.deepEqual([total, split.owner, split.worker, split.third, split.two_thirds, split.spent, split.owner_left, split.worker_left], [100, "صاحب", "شغيل", 33.33, 66.67, 20, 46.67, 33.33]);
  await call("DELETE", "/pos/expenses/" + split.expenses[0].id);
  assert.equal((await report()).split.owner_left, 66.67);
  await assert.rejects(call("POST", "/pos/expenses", { name: "", amount: 5 }), /عن شو/);
});

test("شحنة برا المحل أو خدمة دين على أي زبون: الربح مرة وحدة، والجارور بس لما يدفع", async () => {
  const { shop, call, owner, balance, undo, report, op, sync } = await start();
  sync([op("1", { here: false }), op("2")]);
  openShift(shop, { opening_cash: 100 });
  const drawer = () => shiftSummary(shop, currentShift(shop)).expected_cash, day = () => call("GET", "/pos/services"), site = async (ref) => (await day()).site_ops.find((o) => o.ref === ref);
  const mark = (refs, x) => call("POST", "/pos/services/mark", { ops: refs.map((ref) => ({ provider: "telelink", ref })), partner: "customer", ...x });
  const who = { customer_name: "سامر", customer_phone: "0590000019" };
  await assert.rejects(mark(["1"], {}), /اسم الزبون/);
  assert.equal((await site("1")).sold, null);
  await mark(["1"], { ...who, note: "رصيد" });
  let r = await report(), o = await site("1");
  assert.deepEqual([r.total, r.services.count, r.customers_owe, drawer(), o.owed, o.customer], [1, 2, 10, 100, 10, "سامر"]);
  assert.match((await call("GET", "/pos/customer?phone=970590000019")).debts[0].note, /رصيد · 0560000001/);
  await assert.rejects(mark(["1"], who), /انباعت/);
  // التقرير انقرأ كمان مرة: ما بتنحسب مرتين
  sync([op("1", { here: false }), op("2")]);
  assert.equal((await report()).total, 1);
  await undo();
  assert.deepEqual([(await report()).customers_owe, (await site("1")).sold], [0, null]);
  // من حساب شريك لزبون، وبمبلغ أكثر
  await mark(["1"], { partner: owner.id });
  await mark(["1"], { ...who, amount: 12 });
  assert.deepEqual([await balance(owner), (await report()).customers_owe, (await report()).total], [0, 12, 3]);
  await call("POST", "/pos/debts/pay", { customer_phone: who.customer_phone, amount: 5 });
  assert.deepEqual([drawer(), (await site("1")).owed, (await report()).total], [105, 7, 3]);
  assert.equal((await call("POST", `/pos/services/${(await site("1")).sold_id}/reverse`)).cash_back, 5);
  assert.deepEqual([(await report()).customers_owe, (await report()).total], [0, 1]);

  // خدمة انكتبت مدفوعة، وهي بالدين
  await call("POST", "/pos/checkout", { services: [{ plan: "electricity", amount: 100 }] });
  const paid = drawer(), total = (await report()).total, s = (await day()).services.find((x) => x.balance === "palpay");
  assert.equal(s.owed, null);
  await assert.rejects(call("POST", `/pos/services/${s.id}/debt`, {}), /اسم الزبون/);
  await call("POST", `/pos/services/${s.id}/debt`, { customer_name: "ليث" });
  assert.deepEqual([drawer(), (await report()).total, (await report()).customers_owe], [paid - 100, total, 100]);
  await assert.rejects(call("POST", `/pos/services/${s.id}/debt`, { customer_name: "ليث" }), /من قبل/);
  await undo();
  assert.deepEqual([drawer(), (await report()).customers_owe], [paid, 0]);
  await call("POST", `/pos/services/${s.id}/debt`, { customer_name: "ليث" });
  await call("POST", "/pos/debts/pay", { customer_name: "ليث", amount: 100 });
  assert.deepEqual([drawer(), (await day()).services.find((x) => x.id === s.id).owed], [paid, 0]);
  await mark(["1", "2"], who);
  assert.equal((await report()).customers_owe, 20);
});

test("قسمة الربح: اللي أخذه كل واحد بينخصم من حصته بفترته، والربح ما بيتغيّر", async () => {
  const { shop, call, owner, worker, report, op, sync } = await start();
  sync([op("1", { amount: 100, cost: 10, profit: 90 }), op("2", { amount: 87, cost: 87, profit: 0 })]);
  const take = (p, x) => call("POST", "/pos/partners/" + p.id, x);
  await take(owner, { kind: "cash", amount: 25 });
  await take(worker, { kind: "cash", amount: 10 });
  await call("POST", "/pos/services/mark", { ops: [{ provider: "telelink", ref: "2" }], partner: worker.id });
  await take(worker, { kind: "payment", amount: 87 });
  await call("POST", "/pos/expenses", { name: "كهربا", amount: 20 });
  const { total, split } = await report();
  assert.deepEqual([total, split.third, split.two_thirds, split.taken], [90, 30, 60, { owner: { took: 25, paid: 0 }, worker: { took: 97, paid: 87 } }]);
  assert.deepEqual([split.worker_left, split.owner_left], [20, 15]);
  // حركة من شهر ثاني ما بتدخل بهاد التقرير، وبتدخل بتقرير شهرها بس
  run("UPDATE partner_entries SET local_date = '2020-01-05' WHERE shop_id = ? AND partner_id = ?", shop, owner.id);
  assert.equal((await report()).split.owner_left, 40);
  assert.equal((await call("GET", "/pos/report?from=2020-01-01&to=2020-01-31")).split.owner_left, -25);
});
