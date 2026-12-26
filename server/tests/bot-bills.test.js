// فاتورة مورد من صورة بالواتساب: المطابقة، الإدخال مرة وحدة، السند، والتراجع
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bills-"));
process.env.DB_PATH = path.join(dir, "shop.db");
process.env.SIMULATE = "true";
process.env.TELEGRAM_BOT_TOKEN = "";
process.env.STORE_BOT_KEY = "bot-secret";

const { one, run } = await import("../src/db.js");
const { createShop } = await import("../src/business/shops.js");
const { addKinds, addProduct, getProduct } = await import("../src/business/inventory.js");
const { modelKey, checkBill, enterBill, payBill, undoBill } = await import("../src/business/bot-bills.js");
const { addSupplier, supplierDebt } = await import("../src/business/suppliers.js");
const { purchaseDetails, savePurchase } = await import("../src/business/shop-suppliers.js");
const { operations, undo } = await import("../src/business/undo.js");
const { config } = await import("../src/config.js");
const { publicRoutes } = await import("../src/storefront.js");
const { default: express } = await import("express");

let n = 0;
const newShop = () => createShop({ name: "محل", owner_phone: "9705980000" + String(++n).padStart(2, "0") }).id;
const refused = (work, status, more = {}) => assert.throws(work, (e) => { assert.equal(e.status, status, e.message); for (const [k, v] of Object.entries(more)) assert.equal(e.before?.[k], v); return true; });

test("المطابقة: الباركود والاسم أكيد، والقريب بينسأل عنه، والموديل المختلف ما بيطلع", () => {
  const shop = newShop(), add = (name, more = {}) => addProduct(shop, { name, cost_price: 5, sell_price: 10, quantity: 3, ...more });
  const scanned = add("شاحن قديم", { scan_code: "8800000973369" }), s01t = add("كيبل 6A USB S01T"), s01v = add("كيبل 6A USB S01V"), warrior = add("Warrior كابل");
  const samsung = add("شاحن سامسونج 25W"); add("شاحن سامسونج 45W"); add("بوربانك PZX C139 10000mAh");
  const site = add("PZX C136 10000mAh", { quantity: 0 });
  run("INSERT INTO store_items (product_id, shop_id, code, card_id, card_name, category, subcategory, options, choice, position, list_price, available) VALUES (?,?,?,?,?,'شواحن','شواحن','[]','[]',1,35,1)", site.id, shop, "atoz-1", "atoz-1", "PZX C136 10000mAh");
  const r = checkBill(shop, { lines: [
    { name: "إشي ثاني", code: "8800000 973369" }, { name: "6A USB CABLE S01T", code: "6976883930151" }, { name: "كابل Warrior", code: "" }, { name: "25W SAMSUNG PD علبة", code: "1" }, { name: "PZX C136 10000mAh", code: "" },
  ] });
  assert.equal(r.lines[0].known.id, scanned.id);
  assert.deepEqual([r.lines[1].known, r.lines[1].maybe[0].id, r.lines[1].maybe.some((p) => p.id === s01v.id)], [null, s01t.id, false]);
  assert.equal(r.lines[2].known.id, warrior.id);
  assert.deepEqual(r.lines[3].maybe.map((p) => p.id), [samsung.id]);
  assert.equal(r.lines[4].known, null);
  assert.ok(r.lines.every((l) => l.maybe.every((p) => p.id !== site.id && !p.name.includes("C139"))), "موديل ثاني، أو منتج مورد ما عنا منه");
});

test("نفس رقم الموديل بيطلع أول واحد، حتى لو النوع أو الشرطة مكتوبين غير", () => {
  const shop = newShop(), add = (name) => addProduct(shop, { name, cost_price: 10, sell_price: 20, quantity: 0 });
  const speaker = add("سبيكر Sing-e بلوتوث ZQS-1372"); add("سبيكر Sing-e ZQS-6141 بلوتوث"); add("سماعة لاسلكية اسود"); add("كيبل USB 100W");
  const ids = (name) => checkBill(shop, { lines: [{ name, code: "" }] }).lines[0].maybe.map((p) => p.id);
  for (const name of ["سماعة لاسلكية اسود Sing-e ZQS1372", "Speaker zqs 1372"]) assert.equal(ids(name)[0], speaker.id, name);
  assert.equal(ids("سماعة ZQS1373").includes(speaker.id), false);
  assert.equal(ids("شاحن USB 100W").length, 0, "القوة مش موديل");
});

test("منتج إله أصناف: بنعرض أصنافه، واللي اختاره المرة الماضية أول واحد", () => {
  const shop = newShop(), glass = addProduct(shop, { name: "لزقة شاشة", cost_price: 2, sell_price: 10, quantity: 1 });
  addKinds(shop, glass.id, { kinds: [{ name: "A15", quantity: 0 }, { name: "A25", quantity: 0 }] });
  run("UPDATE products SET quantity = -2 WHERE shop_id = ? AND kind = 'A25'", shop);
  const lines = [{ name: "لزقة شاشة", code: "" }], [line] = checkBill(shop, { lines }).lines;
  assert.equal(line.known, null);
  assert.deepEqual(line.maybe.map((p) => p.kind), [null, "A25", "A15"]);
  const a25 = line.maybe[1];
  enterBill(shop, { key: "kinds", supplier: "سند", number: "3", lines: [{ product_id: a25.id, name: "لزقة شاشة", quantity: 5, price: 200 }] });
  assert.equal(getProduct(shop, a25.id).quantity, 3, "من تحت الصفر");
  const [again, exact] = checkBill(shop, { supplier: "سند", lines: [...lines, { name: "لزقة شاشة - A25", code: "" }] }).lines;
  assert.deepEqual([again.known, again.maybe[0].id, again.maybe.length], [null, a25.id, 3], "ممكن يكون صنف ثاني هالمرة");
  assert.equal(exact.known.id, a25.id);
});

test("المورد من اسمه أو من كلمة منه، وإذا في اثنين ما منخمّن", () => {
  const shop = newShop(), amal = addSupplier(shop, { name: "الأمل للاتصالات" }), a = addSupplier(shop, { name: "أبو علي نابلس" });
  addSupplier(shop, { name: "أبو علي طولكرم" });
  const of = (supplier) => checkBill(shop, { supplier, lines: [] }).supplier?.id;
  assert.deepEqual([of("الامل"), of("شركة الأمل للاتصالات"), of("أبو علي"), of("ابو علي نابلس"), of("حدا ثاني"), of("")], [amal.id, amal.id, undefined, a.id, undefined, undefined]);
});

const bill = (more) => ({ key: "wamid.A", supplier: "الأمل", number: "17", lines: [{ name: "S01T كيبل", code: "6976883930151", quantity: 15, price: 300 }, { name: "Warrior", code: "", quantity: 10, price: 250 }], ...more });

test("الإدخال: مخزون وتكلفة ودين، والجديد مخفي وبدون سعر، والتكرار ممنوع", () => {
  const shop = newShop(), old = addProduct(shop, { name: "كيبل S01T", cost_price: 2, sell_price: 10, quantity: 1 });
  const lines = bill().lines.map((l, i) => (i ? l : { ...l, product_id: old.id }));
  const r = enterBill(shop, bill({ lines, discount: 100, paid: 2000 }));
  assert.deepEqual([r.total, r.debt, r.number, r.added.map((p) => p.name)], [7000, 4900, "17", ["Warrior"]]);
  const p = getProduct(shop, old.id), fresh = getProduct(shop, r.added[0].id);
  assert.deepEqual([p.quantity, p.cost_price, p.sell_price, p.scan_code], [16, 3, 10, "6976883930151"]);
  assert.deepEqual([fresh.quantity, fresh.cost_price, fresh.sell_price, fresh.online], [10, 2.5, 0, 0]);
  // الجواب ضاع والبوت أعاد
  assert.deepEqual(enterBill(shop, bill({ lines })), r);
  assert.equal(getProduct(shop, old.id).quantity, 16);
  // صورة ثانية لنفس الفاتورة: ممنوع حتى لو أصرّ. ونفس الرقم بمجموع ثاني بيمشي إذا وافق
  refused(() => enterBill(shop, bill({ key: "B", lines, again: true })), 409, { where: "here", exact: true });
  const other = bill({ key: "C", lines: [lines[1]] });
  refused(() => enterBill(shop, other), 409, { exact: false });
  assert.equal(enterBill(shop, { ...other, again: true }).total, 2500);
  // بدون رقم، بس نفس المورد والمجموع بنفس الأسبوعين
  refused(() => enterBill(shop, bill({ key: "D", number: "", lines })), 409, { exact: false });
  assert.equal(checkBill(shop, bill({ total: 7000 })).before.exact, true);
  // آخر سعر من نفس المورد، وإذا ما اشتريناه منه فمن غيره
  const last = (supplier) => checkBill(shop, bill({ supplier })).lines[0].known;
  assert.deepEqual([last("الأمل").here.cost, last("الأمل").here.date, last("الأمل").other], [300, one("SELECT local_date FROM supplier_ledger WHERE id = ?", r.id).local_date, null]);
  addSupplier(shop, { name: "سند" });
  assert.deepEqual([last("سند").here, last("سند").other.supplier, last("سند").other.cost], [null, "الأمل", 300]);
  // المرة الجاي بيعرفهم من الاسم أو الباركود
  assert.deepEqual(checkBill(shop, bill()).lines.map((l) => l.known.id), [old.id, fresh.id]);
});

test("أسطر الفاتورة بتعرف منتجها وصنفها، للورقة", async () => {
  const { purchasePaper } = await import("../src/business/vouchers.js");
  const shop = newShop(), root = addProduct(shop, { name: "حماية شاشة", quantity: 0, sell_price: 30 });
  const r = enterBill(shop, bill({ key: "G", number: "G1", total: undefined, lines: [{ name: "شاحن", quantity: 1, price: 1000 }, ...["17", "15"].map((model) => ({ name: "حماية شاشة", quantity: 2, price: 1000, parent_id: root.id, kind: model }))] }));
  assert.deepEqual(r.lines.map((l) => [l.product, l.kind]), [[null, null], ["حماية شاشة", "17"], ["حماية شاشة", "15"]]);
  assert.deepEqual(purchaseDetails(shop, r.id).lines.map((l) => [l.product, l.kind]), r.lines.map((l) => [l.product, l.kind]));
  assert.deepEqual(purchasePaper(shop, r.id).lines.map((l) => [l.product, l.kind, l.sum]), [[undefined, undefined, 10], ["حماية شاشة", "17", 20], ["حماية شاشة", "15", 20]]);
});

test("فاتورة من البرنامج القديم: بضاعتها محسوبة، فبننبّه", () => {
  const shop = newShop();
  addSupplier(shop, { name: "الأمل" });
  run("INSERT INTO old_purchases (shop_id, kind, supplier, amount, paid, discount, returned, created_at) VALUES (?,'purchase','الأمل',70,0,0,0,'2026-12-06 15:00:00')", shop);
  const { before } = checkBill(shop, bill({ total: 7000 }));
  assert.deepEqual([before.where, before.date], ["old", "2026-12-06"]);
  refused(() => enterBill(shop, bill()), 409, { where: "old" });
  assert.equal(enterBill(shop, bill({ again: true })).total, 7000);
});

test("سند قبض: دفعة وخصم على الفاتورة، والمكرر بينسأل عنه", () => {
  const shop = newShop(), r = enterBill(shop, bill()), pay = { key: "P", supplier_id: r.supplier_id, amount: 6900, discount: 100, bill_id: r.id };
  assert.deepEqual(payBill(shop, pay), { supplier: "الأمل", supplier_id: r.supplier_id, amount: 6900, discount: 100, debt: 0, receipt: 1 });
  assert.equal(purchaseDetails(shop, r.id).left, 0);
  payBill(shop, pay);
  assert.equal(supplierDebt(shop, r.supplier_id), 0);
  refused(() => payBill(shop, { ...pay, key: "Q" }), 409, { exact: false });
  refused(() => payBill(shop, { ...pay, key: "R", amount: 100, discount: 500 }), 400);
  undoBill(shop, "P");
  assert.equal(supplierDebt(shop, r.supplier_id), 70);
});

test("دفعة لمورد جديد: بينضاف معها مرة وحدة، والتراجع بيشيله", () => {
  const shop = newShop(), pay = { key: "N", supplier: "غنيم", amount: 135000 }, count = () => one("SELECT COUNT(*) AS n FROM suppliers WHERE shop_id = ? AND active = 1", shop).n;
  const first = payBill(shop, pay);
  assert.deepEqual([first.supplier, first.debt, count()], ["غنيم", -135000, 1]);
  assert.deepEqual(payBill(shop, pay), first);
  refused(() => payBill(shop, { ...pay, key: "N2" }), 409, { exact: false });
  assert.equal(payBill(shop, { ...pay, key: "N3", amount: 100 }).supplier_id, first.supplier_id);
  undoBill(shop, "N3");
  undoBill(shop, "N");
  assert.equal(count(), 0);
  for (const supplier of ["", "  ", "بدون مورد", undefined]) refused(() => payBill(shop, { key: "E", supplier, amount: 100 }), 400);
  refused(() => payBill(shop, { key: "E", supplier_id: 999, supplier: "غنيم", amount: 100 }), 400);
  assert.equal(count(), 0);
});

test("المورد بيتعرّف بدون ال التعريف وبأي ترتيب، وبدون تخمين", () => {
  const shop = newShop(), ghnaim = addSupplier(shop, { name: "غنيم مضافي" }), hope = addSupplier(shop, { name: "الأمل" });
  const who = (supplier) => checkBill(shop, { supplier, lines: [] }).supplier?.id ?? null;
  assert.deepEqual(["المضافي غنيم", "غنيم", "أمل", "محمد", "ال"].map(who), [ghnaim.id, ghnaim.id, hope.id, null, null]);
});

test("التراجع بيرجّع كل إشي، وبيبان بسجل العمليات", () => {
  const shop = newShop(), r = enterBill(shop, bill());
  assert.deepEqual([operations(shop)[0].title, operations(shop)[0].side], ["فاتورة شراء من الواتساب", "shop"]);
  undoBill(shop, "wamid.A");
  assert.deepEqual([supplierDebt(shop, r.supplier_id), getProduct(shop, r.added[0].id), one("SELECT COUNT(*) AS n FROM bill_names WHERE shop_id = ?", shop).n], [0, undefined, 0]);
  refused(() => enterBill(shop, bill()), 409);
  assert.equal(enterBill(shop, bill({ key: "again" })).total, 7000);
  // تراجع عنها من الموقع أول
  undo(shop, operations(shop)[0].id);
  refused(() => undoBill(shop, "again"), 409);
});

test("بيانات غلط ما بتدخل", () => {
  const shop = newShop(), line = bill().lines[0];
  for (const more of [{ lines: [] }, { lines: [{ ...line, quantity: 1.5 }] }, { lines: [{ ...line, price: -1 }] }, { lines: [{ ...line, product_id: 999999 }] }, { supplier: "" }, { supplier_id: 999999 }, { paid: 999999 }, { key: "" }])
    refused(() => enterBill(shop, bill(more)), 400);
  assert.equal(one("SELECT COUNT(*) AS n FROM products WHERE shop_id = ?", shop).n, 0);
});

test("المسارات بسر البوت بس", async () => {
  const router = express.Router(), app = express();
  publicRoutes(router);
  app.use("/api", router);
  const shop = newShop();
  run("UPDATE shops SET catalog_enabled = id = ?", shop);
  const server = app.listen(0);
  await new Promise((done) => server.once("listening", done));
  const send = (what, body, key = config.storeBotKey) => fetch(`http://127.0.0.1:${server.address().port}/api/bot-bills/${what}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key }, body: JSON.stringify(body) });
  assert.equal((await send("enter", bill(), "x")).status, 401);
  assert.equal((await send("enter", bill())).status, 200);
  const again = await send("enter", bill({ key: "B" }));
  assert.deepEqual([again.status, (await again.json()).before.exact], [409, true]);
  assert.equal((await send("undo", { key: "wamid.A" })).status, 200);
  server.close();
});

test("سعر البيع مع الصنف: بيتغيّر للموجود وبينحط للجديد، والتراجع بيرجّعه", () => {
  const shop = newShop(), old = addProduct(shop, { name: "كيبل S01T", cost_price: 2, sell_price: 10, quantity: 1 }), kept = addProduct(shop, { name: "شاحن", cost_price: 5, sell_price: 20, quantity: 0 });
  const lines = [{ product_id: old.id, name: "كيبل S01T", quantity: 2, price: 300, sell: 1250 }, { product_id: kept.id, name: "شاحن", quantity: 1, price: 600 }, { name: "سماعة P9", quantity: 1, price: 2000, sell: 3500 }];
  refused(() => enterBill(shop, bill({ key: "bad", lines: [{ ...lines[0], sell: 0 }] })), 400);
  const r = enterBill(shop, bill({ key: "pieces", number: "", lines, paid: 1000 }));
  assert.deepEqual([r.total, r.debt, r.priced], [3200, 2200, 2]);
  const fresh = getProduct(shop, r.added[0].id);
  assert.deepEqual([old.id, kept.id].map((id) => getProduct(shop, id).sell_price), [12.5, 20]);
  assert.deepEqual([fresh.sell_price, fresh.cost_price, fresh.quantity, fresh.online], [35, 20, 1, 0]);
  undoBill(shop, "pieces");
  assert.deepEqual([getProduct(shop, old.id).sell_price, getProduct(shop, old.id).quantity], [10, 1]);
});

test("موديلات اللزقات والجفرات: الموجود بينعرف كيف ما انكتب، والجديد بينزل تحت منتجه", () => {
  assert.deepEqual(["15 برو ماكس", "iPhone 15 Pro Max", "ايفون 15 برو ماكس", "15promax"].map(modelKey), Array(4).fill("15promax"));
  assert.notEqual(modelKey("15 برو"), modelKey("15 برو ماكس"));
  const shop = newShop(), glass = addProduct(shop, { name: "لزقة شاشة زجاج", category: "لزقات", cost_price: 3, sell_price: 15, quantity: 0 });
  addProduct(shop, { name: "لزقة شاشة ايفون 11", cost_price: 3, sell_price: 15, quantity: 0 });
  addKinds(shop, glass.id, { kinds: [{ name: "14 Pro Max", quantity: 2 }, { name: "13/14", quantity: 1 }] });
  const line = (kind) => ({ name: "لزقة", code: "", kind });
  const { lines, categories } = checkBill(shop, { lines: [line("14 برو ماكس"), line("15 برو ماكس"), line("14")] });
  assert.deepEqual(lines.map((l) => l.roots.map((r) => [r.name, r.match?.kind ?? null])), [[["لزقة شاشة زجاج", "14 Pro Max"]], [["لزقة شاشة زجاج", null]], [["لزقة شاشة زجاج", "13/14"]]]);
  assert.deepEqual([lines[1].category, categories], ["لزقات", ["لزقات"]]);

  const r = enterBill(shop, bill({ key: "models", number: "", lines: [
    { name: "لزقة", kind: "15 برو ماكس", parent_id: glass.id, quantity: 5, price: 500, sell: 2000 }, { name: "لزقة", kind: "14 برو ماكس", parent_id: glass.id, quantity: 3, price: 500, sell: 2000 },
    { name: "كفر سيليكون", kind: "14", category: "كفرات", quantity: 1, price: 700, sell: 2500 }, { name: "كفر سيليكون", kind: "15", category: "كفرات", quantity: 2, price: 700, sell: 2500 },
  ] }));
  assert.deepEqual(r.added.map((p) => p.name), ["لزقة شاشة زجاج - 15 برو ماكس", "كفر سيليكون - 14", "كفر سيليكون - 15"]);
  const [fifteen, a, b] = r.added.map(({ id }) => getProduct(shop, id));
  assert.deepEqual([fifteen.parent_id, fifteen.quantity, fifteen.sell_price, fifteen.category], [glass.id, 5, 20, "لزقات"]);
  assert.deepEqual([a.parent_id === b.parent_id, a.category, a.online, b.quantity], [true, "كفرات", 0, 2]);
  assert.equal(one("SELECT quantity FROM products WHERE parent_id = ? AND kind = '14 Pro Max'", glass.id).quantity, 5);
  undoBill(shop, "models");
  assert.equal(one("SELECT COUNT(*) AS n FROM products WHERE shop_id = ? AND active = 1 AND name LIKE '%15%'", shop).n, 0);
});
