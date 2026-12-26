// قائمة "المحل" بالواتساب: الأرقام، الديون، وكشف الحساب
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "desk-")), "shop.db");
process.env.SIMULATE = "true";
process.env.TELEGRAM_BOT_TOKEN = "";
process.env.STORE_BOT_KEY = "bot-secret";

const { one, run } = await import("../src/db.js");
const { createShop, getShop } = await import("../src/business/shops.js");
const { addDebt, payDebt } = await import("../src/business/customers.js");
const { savePurchase, adjustSupplier } = await import("../src/business/shop-suppliers.js");
const { checkout } = await import("../src/business/shop-sales.js");
const { openShift } = await import("../src/business/cash.js");
const { saveRepair, setRepairStage } = await import("../src/business/shop-repairs.js");
const { addShopExpense } = await import("../src/business/partners.js");
const { payPerson } = await import("../src/business/bot-payments.js");
const { deskDebts, deskMoves, deskPaper, deskRepairs, deskReport, deskStatement, deskWanted } = await import("../src/business/bot-desk.js");
const { publicRoutes } = await import("../src/storefront.js");
const { localDate } = await import("../src/util.js");
const { default: express } = await import("express");

let n = 0;
function newShop() {
  const shop = createShop({ name: "محل", owner_phone: "9705970000" + String(++n).padStart(2, "0") }).id;
  savePurchase(shop, { supplier: "أبو أحمد", invoice_no: "17", items: [{ name: "كيبل", quantity: 100, unit_cost: 5, sell_price: 10 }], paid: 0, discount: 0 });
  return { shop, today: localDate(getShop(shop).timezone), supplier: String(one("SELECT id FROM suppliers WHERE shop_id = ?", shop).id), cable: one("SELECT id FROM products WHERE shop_id = ?", shop).id };
}
const status = (work, code) => assert.throws(work, (e) => (assert.equal(e.status, code, e.message), true));

test("أرقام اليوم: البيع والربح والدفعات والمصاريف والجارور", () => {
  const { shop, today, supplier, cable } = newShop();
  assert.equal(deskReport(shop, { from: today, to: today }).drawer, null);
  openShift(shop, { opening_cash: 100 });
  checkout(shop, { items: [{ product_id: cable, quantity: 3 }], paid: 20, customer_name: "سامي" });
  payDebt(shop, { customer_name: "سامي", amount: 4 });
  payPerson(shop, { key: "k1", kind: "supplier", ref: supplier, amount: 5000 });
  addShopExpense(shop, { name: "قهوة", amount: 6 });
  const r = deskReport(shop, { from: today, to: today });
  assert.deepEqual(r.sales, { count: 1, total: 3000, profit: 1500, unpaid: 1000 });
  assert.deepEqual([r.collected, r.paid_suppliers, r.expenses, r.profit], [400, 5000, 600, 1500]);
  assert.deepEqual(r.top, [{ name: "كيبل", quantity: 3 }]);
  assert.deepEqual(r.drawer, { open: true, expected: 10000 + 2000 + 400 - 5000 - 600, counted: null });
  assert.equal(deskReport(shop, { from: "2020-01-01", to: today }).drawer, null);
  for (const bad of [undefined, {}, { from: today }, { from: today, to: "2020-01-01" }, { from: "1", to: "2" }]) status(() => deskReport(shop, bad), 400);
});

test("كشف حساب التاجر: أرقام السندات، والرصيد السابق بيزبط، وبدون ملاحظات", () => {
  const { shop, supplier } = newShop();
  payPerson(shop, { key: "k1", kind: "supplier", ref: supplier, amount: 20000 });
  adjustSupplier(shop, Number(supplier), { by: -50, note: "ملاحظة خاصة" });
  const s = deskStatement(shop, { kind: "supplier", ref: supplier });
  assert.deepEqual([s.name, s.before, s.after, s.cut], ["أبو أحمد", 0, 25000, false]);
  assert.deepEqual(s.rows.map((r) => [r.what, r.amount]), [["فاتورة 17", 50000], ["سند صرف 1", -20000], ["تصحيح حساب", -5000]]);
  assert.ok(!JSON.stringify(s).includes("خاصة"));
  run("UPDATE supplier_ledger SET local_date = '2020-01-01' WHERE shop_id = ? AND kind = 'purchase'", shop);
  const later = deskStatement(shop, { kind: "supplier", ref: supplier, from: "2020-01-02" });
  assert.deepEqual([later.before, later.rows.length, later.after], [50000, 2, 25000]);
  for (let i = 0; i < 45; i++) adjustSupplier(shop, Number(supplier), { by: 1, note: "x" });
  const long = deskStatement(shop, { kind: "supplier", ref: supplier });
  assert.deepEqual([long.rows.length, long.cut, long.before + long.rows.reduce((sum, r) => sum + r.amount, 0)], [40, true, long.after]);
  status(() => deskStatement(shop, { kind: "supplier", ref: "999999" }), 400);
  status(() => deskStatement(shop, { kind: "supplier", ref: supplier, from: "x" }), 400);
});

test("كشف حساب الزبون والديون", () => {
  const { shop, supplier } = newShop();
  addDebt(shop, { customer_name: "أحمد خالد", customer_phone: "970599111222", amount: 70, note: "سر" });
  addDebt(shop, { customer_name: "سامي", amount: 30 });
  payDebt(shop, { customer_phone: "970599111222", amount: 20 });
  const s = deskStatement(shop, { kind: "customer", ref: "970599111222" });
  assert.deepEqual([s.before, s.after, s.rows.map((r) => [r.what, r.amount])], [0, 5000, [["دين", 7000], ["دفعة", -2000]]]);
  assert.ok(!JSON.stringify(s).includes("سر"));
  assert.equal(deskStatement(shop, { kind: "customer", ref: "name:سامي" }).after, 3000);
  const debts = deskDebts(shop, { kind: "customer" });
  assert.deepEqual([debts.total, debts.count, debts.people.map((p) => [p.name, p.debt, p.phone])], [8000, 2, [["أحمد خالد", 5000, "222"], ["سامي", 3000, ""]]]);
  assert.deepEqual(deskDebts(shop, { kind: "supplier" }).people.map((p) => [p.ref, p.debt]), [[supplier, 50000]]);
  status(() => deskDebts(shop, {}), 400);
});

test("النواقص والصيانة", () => {
  const { shop, cable } = newShop();
  deskWanted(shop);
  checkout(shop, { items: [{ product_id: cable, quantity: 100 }], paid: 1000 });
  assert.deepEqual(deskWanted(shop).items.map((w) => [w.name, w.status, w.left]), [["كيبل", "wanted", 0]]);
  const r = saveRepair(shop, null, { customer_name: "سامي", device: "سامسونج", model: "A15", issue: "شاشة", labor: 100, deposit: 30 });
  setRepairStage(shop, r.id, "ready");
  const { count, ready, items } = deskRepairs(shop);
  assert.deepEqual([count, ready, items[0].device, items[0].left, items[0].label], [1, 1, "سامسونج A15", 7000, "جاهز للتسليم"]);
});

test("دفعات وفواتير اليوم، وورقة كل وحدة", () => {
  const { shop, today, supplier } = newShop(), day = { from: today, to: today };
  savePurchase(shop, { supplier: "الأمل", invoice_no: "18", items: [{ name: "شاحن", quantity: 2, unit_cost: 30, sell_price: 50 }], paid: 20, discount: 5 });
  payPerson(shop, { key: "k1", kind: "supplier", ref: supplier, amount: 5000 });
  addDebt(shop, { customer_name: "سامي", amount: 40 });
  payDebt(shop, { customer_name: "سامي", amount: 15 });
  const m = deskMoves(shop, day), of = (source, name) => m.items.find((i) => i.source === source && i.name === name);
  assert.deepEqual([m.bought, m.paid, m.collected, m.count], [56000, 7000, 1500, 4]);
  assert.deepEqual([of("purchase", "الأمل").paid, of("purchase", "الأمل").number, of("purchase", "أبو أحمد").paid], [2000, "18", 0]);
  const paper = (i) => deskPaper(shop, { source: i.source, id: i.id });
  const bill = paper(of("purchase", "الأمل")), out = paper(of("supplier", "أبو أحمد")), got = paper(of("customer", "سامي"));
  assert.deepEqual([bill.kind, bill.amount, bill.discount, bill.paid, bill.debt, bill.lines], ["purchase", 6000, 500, 2000, 3500, [{ name: "شاحن", product: null, kind: null, quantity: 2, price: 3000 }]]);
  assert.deepEqual([out.kind, out.amount, out.debt, got.kind, got.amount, got.debt], ["out", 5000, 45000, "in", 1500, 2500]);
  assert.deepEqual([paper(of("supplier", "أبو أحمد")).number, deskMoves(shop, { from: "2020-01-01", to: "2020-01-02" }).count], [out.number, 0]);
  for (const bad of [undefined, { source: "x", id: 1 }, { source: "constructor", id: 1 }, { source: "purchase", id: "1" }]) status(() => deskPaper(shop, bad), 400);
  status(() => deskPaper(newShop().shop, { source: "customer", id: of("customer", "سامي").id }), 404);
  status(() => deskMoves(shop, { from: today }), 400);
});

test("المسارات بالمفتاح بس", async () => {
  const { shop, today } = newShop(), router = express.Router(), app = express();
  run("UPDATE shops SET catalog_enabled = id = ?", shop);
  publicRoutes(router);
  app.use("/api", router);
  const server = app.listen(0);
  await new Promise((done) => server.once("listening", done));
  const send = (what, body, key = "bot-secret") => fetch(`http://127.0.0.1:${server.address().port}/api/bot-desk/${what}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
  for (const [what, body] of [["report", { from: today, to: today }], ["debts", { kind: "supplier" }], ["statement", { kind: "supplier", ref: "0" }], ["wanted", {}], ["repairs", {}], ["moves", { from: today, to: today }], ["paper", { source: "purchase", id: 0 }]]) {
    assert.equal((await send(what, body, "x")).status, 401);
    assert.equal((await send(what, body)).status, what === "statement" ? 400 : what === "paper" ? 404 : 200);
  }
  server.close();
});
