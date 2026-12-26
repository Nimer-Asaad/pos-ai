// فاتورة مورد صوّرها صاحب المحل للبوت: مطابقة الأصناف، التأكد إنها مش داخلة من قبل، والإدخال بعد ما يوافق.
// المبالغ من البوت وإله بالأغورة، زي باقي مساراته. الشراء نفسه هو savePurchase تبع شاشة المشتريات.
import { all, one, run, tx } from "../db.js";
import { localDate, round2 } from "../util.js";
import { addKinds, addProduct, getProduct } from "./inventory.js";
import { kindOf, nameKey, traits } from "./matches.js";
import { pricesOf } from "./offers.js";
import { words } from "./shop-move.js";
import { getShop } from "./shops.js";
import { purchaseDetails, savePurchase, supplierNamed } from "./shop-suppliers.js";
import { getSupplier, listSuppliers, recordSupplierPayment, supplierDebt } from "./suppliers.js";
import { recorded, undo } from "./undo.js";
import { ledgerVoucher } from "./vouchers.js";

export const fail = (status, message, more = {}) => Object.assign(new Error(message), { status, ...more });
export const agorot = (n) => Math.round(n * 100);
export const text = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
export const whole = (n, min, max = 1e8) => Number.isSafeInteger(n) && n >= min && n <= max;
const codeOf = (v) => String(v ?? "").replace(/\D/g, "").slice(0, 40);
const NOBODY = "بدون مورد", MAX_LINES = 200, MAX_KINDS = 40;

// الموردين بيكتبوا بالإنجليزي اللي عنا مكتوب بالعربي
const SAY = [[/samsung|سامسونغ/g, "سامسونج"], [/iphone|آيفون/g, "ايفون"], [/remax/g, "ريماكس"], [/magnet(ic)?|magsafe|ماج ?سيف|مغناطيسي/g, "مغناطيس"], [/holder|ستاند|حامل|حماله|حمالة/g, "حمالة"],
  [/type ?-?c|usb ?-?c|تايب ?سي/g, "تايبسي"], [/lightning|لايتننج/g, "لايتنينج"], [/cable|كابل|كبل/g, "كيبل"], [/power ?bank|بور بانك|باور ?بانك/g, "بوربانك"], [/charger|adapter/g, "شاحن"], [/(\d) (?=w\b|mah\b)/g, "$1"]];
const inOneWay = (name) => SAY.reduce((s, [r, to]) => s.replace(r, ` ${to} `), String(name).toLowerCase());
const apart = (a, b) => a && b && ![...a].some((x) => b.has(x));
/** رقم موديل: حرف ورقم مع بعض (C136، S01T). القوة والسعة مش موديل */
const models = (set) => [...set].filter((w) => /\d/.test(w) && /[a-z]/.test(w) && !/^\d+(w|mah|gb|a|k|m|cm|mm)$/.test(w));

/** أرقام الموديل الطويلة (حرفين وفوق و3 أرقام وفوق)، مكتوبة بنفس الشكل: "ZQS-1372" و"zqs 1372" هي "zqs1372". القوة والسعة مش موديل */
const CODES = /(?<![a-z\d])(?:([a-z]{2,})[-_]?(?=\d)|([a-z]{2,4}) (?=\d{4}))(\d{3,})(?!\d)(?! ?(?:w|mah|gb|mm|cm)\b)([a-z]?)(?![a-z\d])/g;
const codes = (name) => new Set([...String(name).toLowerCase().matchAll(CODES)].map(([, joined, spaced, digits, end]) => (joined ?? spaced) + digits + end));

/** بيرجّع دالة: اسم ← منتجات المحل اللي ممكن تكون هو، الأقرب أول. اللي موديله أو قوته غير ما بيطلع. */
function likely(products) {
  const list = products.map((p) => { const name = inOneWay(p.name); return { p, words: words(name), traits: traits(name), codes: codes(p.name) }; });
  const often = new Map();
  for (const { words: w } of list) for (const x of w) often.set(x, (often.get(x) ?? 0) + 1);
  const weight = (w) => Math.log(1 + (list.length + 1) / ((often.get(w) ?? 0) + 1));
  return (name) => {
    const mine = words(inOneWay(name)), facts = traits(inOneWay(name)), code = codes(name), model = models(mine), sum = (set) => [...set].reduce((n, w) => n + weight(w), 0);
    return list.map((x) => {
      const theirs = models(x.words), same = [...code].some((c) => x.codes.has(c)), both = [...mine].filter((w) => x.words.has(w));
      // نفس الموديل بالزبط هو هو، حتى لو الصورة سمّته "سماعة" وعنا "سبيكر"
      if (!(both.length || same) || (!same && facts.kind && x.traits.kind && facts.kind !== x.traits.kind) || ["watts", "mah", "gb"].some((k) => apart(facts[k], x.traits[k]))) return null;
      if (!same && model.length && theirs.length && !model.some((m) => theirs.includes(m))) return null;
      const all = new Set([...mine, ...x.words]);
      return { p: x.p, score: sum(both) / sum(all) + (same ? 1 : model.some((m) => theirs.includes(m)) ? 0.3 : 0) };
    }).filter((x) => x && x.score >= 0.2).sort((a, b) => b.score - a.score).slice(0, 5).map((x) => x.p);
  };
}

/** here = آخر مرة اشتريناه من هاد المورد، other = آخر مرة من غيره. فيهم فواتير البرنامج القديم */
function seen(shopId, p, supplier) {
  const bought = pricesOf(shopId, p).filter((o) => o.bought), brief = (o) => (o ? { supplier: o.supplier, cost: agorot(o.cost), date: localDate(getShop(shopId).timezone, new Date(o.bought.replace(" ", "T") + "Z")) } : null);
  return { id: p.id, name: p.name, kind: p.kind ?? null, quantity: p.quantity, cost: agorot(p.cost_price), price: agorot(p.sell_price), here: brief(bought.find((o) => o.supplier === supplier)), other: brief(bought.find((o) => o.supplier !== supplier && o.supplier !== NOBODY)) };
}

/** known = أكيد هو (باركود، أو نفس الاسم، أو جواب صاحب المحل بفاتورة قبل)، maybe = ممكن يكون واحد منهم، والبوت بيقرر أو بيسأل */
function matchLines(shopId, lines, supplier) {
  // منتجات مواقع الموردين اللي ما عنا منها قطع مش بضاعة المحل
  const products = all(`SELECT p.* FROM products p LEFT JOIN store_items s ON s.product_id = p.id
    WHERE p.shop_id = ? AND p.active = 1 AND (s.product_id IS NULL OR p.quantity > 0 OR p.scan_code IS NOT NULL) ORDER BY p.quantity > 0 DESC, p.id DESC`, shopId);
  const byId = new Map(products.map((p) => [p.id, p])), byCode = new Map(products.filter((p) => p.scan_code).map((p) => [p.scan_code, p])), byName = new Map();
  for (const p of products) if (!byName.has(nameKey(p.name))) byName.set(nameKey(p.name), p);
  const told = all("SELECT * FROM bill_names WHERE shop_id = ? ORDER BY supplier_id = ? DESC, id DESC", shopId, supplier?.id ?? 0);
  const closest = likely(products);
  // منتج إله أصناف: الفاتورة ما بتحكي أي صنف، فبنعرضهم كلهم
  const kinds = new Map();
  for (const p of products) if (p.parent_id) kinds.set(p.parent_id, [...(kinds.get(p.parent_id) ?? []), p]);
  const open = (p) => (kinds.has(p.id) ? [p, ...kinds.get(p.id)] : [p]);
  return lines.map(({ name, code }) => {
    const key = nameKey(name);
    const before = (test) => byId.get(told.find((t) => test(t) && byId.has(t.product_id))?.product_id);
    const byCodeSaid = code && before((t) => t.code === code), byNameSaid = key && before((t) => t.name_key === key && (!code || !t.code || t.code === code));
    const found = byCodeSaid || (code && byCode.get(code)) || byNameSaid || (key && byName.get(key)) || null;
    // نفس الاسم بالفاتورة ممكن يكون صنف ثاني هالمرة، إلا إذا مكتوب فيه الصنف
    const sure = found && (found === byCodeSaid || !(kinds.has(found.id) || (found.parent_id && found === byNameSaid && !nameKey(found.kind).split(" ").every((w) => key.split(" ").includes(w)))));
    const known = sure ? found : null, root = found?.parent_id && byId.get(found.parent_id);
    const maybe = known ? [] : [...new Set((found ? [found, ...(root ? [root] : [])] : closest(name)).flatMap(open))].slice(0, MAX_KINDS);
    return { known: known && seen(shopId, known, supplier?.name), maybe: maybe.map((p) => seen(shopId, p, supplier?.name)) };
  });
}

/** الموديل بشكل واحد: "15 برو ماكس" و"iPhone 15 Pro Max" و"15promax" هم "15promax" */
const SAID = [[/سامسونج|سامسونغ|samsung|galaxy|جالاكسي|جلاكسي|ايفون|iphone|عادي|(?<!\p{L})موديل(?!\p{L})/gu, " "], [/برو/g, "pro"], [/ماكس|مكس/g, "max"], [/بلس|بلاس|\+/g, "plus"], [/ميني/g, "mini"], [/الترا/g, "ultra"], [/نوت/g, "note"], [/ريدمي/g, "redmi"], [/لايت/g, "lite"], [/اير/g, "air"]];
export const modelKey = (v) => SAID.reduce((s, [r, to]) => s.replace(r, to), String(v ?? "").toLowerCase().replace(/[أإآ]/g, "ا").replace(/ى/g, "ي")).replace(/[^\p{L}\p{N}]/gu, "");
/** صنف "13/14" بيغطي الاثنين */
const isModel = (kind, key) => [String(kind), ...String(kind).split(/[/،,]| و/)].some((k) => modelKey(k) === key);

/** منتجات المحل اللي ممكن هالموديل ينزل تحتها، ومعها صنفه إذا موجود. اللي إلها أصناف أول، واللي اسمها فيه موديل ثاني مش أب */
function rootsFor(shopId) {
  const products = all("SELECT p.* FROM products p LEFT JOIN store_items s ON s.product_id = p.id WHERE p.shop_id = ? AND p.active = 1 AND s.product_id IS NULL ORDER BY p.id DESC", shopId);
  const kinds = new Map();
  for (const p of products) if (p.parent_id) kinds.set(p.parent_id, [...(kinds.get(p.parent_id) ?? []), p]);
  const roots = products.filter((p) => !p.parent_id && (kinds.has(p.id) || !traits(p.name).model)), closest = likely(roots);
  return (name, kind, supplier) => {
    const key = modelKey(kind), type = kindOf(name);
    const found = [...new Set([...roots.filter((p) => nameKey(p.name) === nameKey(name)), ...closest(name), ...(type ? roots.filter((p) => kinds.has(p.id) && kindOf(p.name) === type) : [])])];
    return found.sort((a, b) => kinds.has(b.id) - kinds.has(a.id)).slice(0, 7).map((p) => {
      const match = (kinds.get(p.id) ?? []).find((k) => isModel(k.kind, key));
      return { id: p.id, name: p.name, exact: nameKey(p.name) === nameKey(name), kinds: kinds.get(p.id)?.length ?? 0, match: match ? seen(shopId, match, supplier?.name) : null };
    });
  };
}

/** أقسام المحل، والقسم اللي فيه أغلب منتجاتنا من نفس نوع هالاسم */
function categoriesOf(shopId) {
  const rows = all("SELECT p.name, p.category FROM products p LEFT JOIN store_items s ON s.product_id = p.id WHERE p.shop_id = ? AND p.active = 1 AND s.product_id IS NULL AND IFNULL(TRIM(p.category),'') <> ''", shopId);
  const most = (list) => [...list.reduce((m, c) => m.set(c, (m.get(c) ?? 0) + 1), new Map())].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const byKind = new Map();
  for (const { name, category } of rows) byKind.set(kindOf(name), [...(byKind.get(kindOf(name)) ?? []), category]);
  return { list: most(rows.map((r) => r.category)), guess: (name) => (kindOf(name) && most(byKind.get(kindOf(name)) ?? [])[0]) || null };
}

/** المورد من الاسم المكتوب: نفسه، أو الوحيد اللي بيحتوي كلماته */
export function findSupplier(suppliers, name) {
  // "المضافي غنيم" هو "غنيم مضافي"
  const bare = (v) => new Set([...words(v)].map((w) => w.replace(/^ال(?=..)/, "")));
  const mine = bare(name), has = (a, b) => [...b].every((w) => a.has(w));
  if (!mine.size) return null;
  const sets = suppliers.map((s) => ({ s, w: bare(s.name) }));
  const only = (list) => (list.length === 1 ? list[0].s : null);
  return sets.find(({ w }) => w.size === mine.size && has(w, mine))?.s ?? only(sets.filter(({ w }) => has(w, mine))) ?? only(sets.filter(({ w }) => w.size && has(mine, w)));
}

/** هل دخلت من قبل؟ exact = نفس المورد والرقم والمجموع، وهاي ما بتدخل مرة ثانية أبداً. الباقي صاحب المحل بيقرر. */
function enteredBefore(shopId, { supplierId, supplier, number, total }) {
  const amount = total / 100, near = (a) => Math.abs(a - amount) < 0.01;
  const bills = all(`SELECT id, supplier_id, invoice_no, amount, local_date FROM supplier_ledger
    WHERE shop_id = ? AND kind = 'purchase' AND (? IS NULL OR supplier_id = ?) ORDER BY id DESC`, shopId, supplierId ?? null, supplierId ?? null);
  const since = localDate(getShop(shopId).timezone, new Date(Date.now() - 14 * 86400_000));
  const found = (number && supplierId && bills.find((b) => b.invoice_no === number && near(b.amount))) || (number && supplierId && bills.find((b) => b.invoice_no === number)) ||
    (number && !supplierId && bills.find((b) => b.invoice_no === number && near(b.amount))) || (supplierId && bills.find((b) => near(b.amount) && b.local_date >= since && (!number || !b.invoice_no || /^\d{4}-\d\d-\d\d-\d+$/.test(b.invoice_no))));
  if (found) return { where: "here", id: found.id, date: found.local_date, total: agorot(found.amount), number: found.invoice_no, exact: !!(number && supplierId && found.invoice_no === number && near(found.amount)) };
  // فواتير البرنامج القديم: بضاعتها محسوبة بالمخزون من يوم النقل
  const old = supplier && all("SELECT id, amount, note, created_at FROM old_purchases WHERE shop_id = ? AND kind = 'purchase' AND supplier = ? ORDER BY created_at DESC", shopId, supplier).find((o) => near(o.amount));
  return old ? { where: "old", id: old.id, date: old.created_at.slice(0, 10), total: agorot(old.amount), number: old.note, exact: false } : null;
}

export const realSuppliers = (shopId) => listSuppliers(shopId).filter((s) => s.name !== NOBODY);
export const brief = (s) => s && ({ id: s.id, name: s.name, debt: agorot(s.debt) });

/** ما بيحفظ إشي. supplier اسم من الصورة أو اللي كتبه صاحب المحل، أو supplier_id لما يختار. */
export function checkBill(shopId, body) {
  const lines = (Array.isArray(body?.lines) ? body.lines : []).slice(0, MAX_LINES).map((l) => ({ name: text(l?.name, 200), code: codeOf(l?.code), kind: text(l?.kind, 80) }));
  const suppliers = realSuppliers(shopId);
  const supplier = suppliers.find((s) => s.id === body?.supplier_id) ?? findSupplier(suppliers, text(body?.supplier, 100));
  const last = new Map(all("SELECT supplier_id, MAX(id) AS id FROM supplier_ledger WHERE shop_id = ? GROUP BY supplier_id", shopId).map((r) => [r.supplier_id, r.id]));
  const matched = matchLines(shopId, lines.map((l) => (l.kind ? { ...l, name: `${l.name} ${l.kind}` } : l)), supplier);
  const roots = lines.some((l) => l.kind) ? rootsFor(shopId) : null, categories = categoriesOf(shopId);
  return {
    supplier: brief(supplier) ?? null,
    suppliers: suppliers.sort((a, b) => (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0)).map(brief),
    lines: matched.map((m, i) => ({ ...m, category: categories.guess(lines[i].name), ...(lines[i].kind ? { roots: roots(lines[i].name, lines[i].kind, supplier) } : {}) })),
    categories: categories.list.slice(0, 60),
    before: whole(body?.total, 1) ? enteredBefore(shopId, { supplierId: supplier?.id, supplier: supplier?.name, number: text(body.number, 40), total: body.total }) : null,
  };
}

/** نفس الطلب مرتين (الجواب ضاع) = نفس الجواب، بدون ما يدخل مرة ثانية */
export function once(shopId, key, title, work) {
  if (typeof key !== "string" || !/^[\w.:=+/-]{1,200}$/.test(key)) throw fail(400, "key");
  return tx(() => {
    const done = one("SELECT * FROM bot_bills WHERE shop_id = ? AND key = ?", shopId, key);
    if (done?.undone) throw fail(409, "تراجعت عنها من قبل. ابعث الصورة من جديد");
    if (done) return JSON.parse(done.answer);
    const { out, id } = recorded(shopId, { title, side: "shop" }, work);
    run("INSERT INTO bot_bills (shop_id, key, op_id, answer) VALUES (?,?,?,?)", shopId, key, id, JSON.stringify(out));
    return out;
  });
}

/** product_id من checkBill، وبدونه صنف جديد: بينزل مخفي عن الموقع. sell سعر البيع إذا حكاه صاحب المحل، وبدونه السعر القديم بيضل والجديد بيضل بدون سعر. category قسم الجديد.
 * kind موديل (15 برو ماكس): صنف تحت parent_id، وبدون parent_id تحت منتج بهاد الاسم، وإذا مش موجود بينعمل */
export function enterBill(shopId, body) {
  const { lines, discount = 0, paid = 0 } = body ?? {};
  if (!Array.isArray(lines) || !lines.length || lines.length > MAX_LINES) throw fail(400, "ما في أصناف");
  const items = lines.map((l) => {
    const name = text(l?.name, 200), p = l?.product_id ? getProduct(shopId, l.product_id) : null;
    if (!name || !whole(l.quantity, 1, 100000) || !whole(l.price, 0)) throw fail(400, `"${name}": الكمية أو السعر مش مزبوطين`);
    if (l.sell != null && !whole(l.sell, 1)) throw fail(400, `"${name}": سعر البيع مش مزبوط`);
    if (l.product_id && !p?.active) throw fail(400, `"${name}": المنتج اللي اخترته مش موجود`);
    const kind = p ? "" : text(l.kind, 80), parent = kind && l.parent_id ? getProduct(shopId, l.parent_id) : null;
    if (kind && l.parent_id && (!parent?.active || parent.parent_id)) throw fail(400, `"${name}": المنتج اللي اخترته مش موجود`);
    return { kind, parent, category: p ? undefined : text(l.category, 60) || undefined, product_id: p?.id ?? null, name: p?.name ?? name, quantity: l.quantity, unit_cost: l.price / 100, sell_price: l.sell ? l.sell / 100 : 0, written: kind ? `${name} ${kind}` : name, code: codeOf(l.code) };
  });
  const total = lines.reduce((n, l) => n + l.quantity * l.price, 0), number = text(body.number, 40);
  if (!whole(discount, 0, total) || !whole(paid, 0, total - discount)) throw fail(400, "الدفعة أو الخصم أكثر من الفاتورة");
  const chosen = body.supplier_id ? getSupplier(shopId, body.supplier_id) : null;
  const supplier = chosen?.name ?? text(body.supplier, 100);
  if (!supplier || (body.supplier_id && !chosen?.active)) throw fail(400, "المورد");
  return once(shopId, body.key, "فاتورة شراء من الواتساب", () => {
    const known = chosen ?? one("SELECT * FROM suppliers WHERE shop_id = ? AND active = 1 AND name = ?", shopId, supplier);
    const before = enteredBefore(shopId, { supplierId: known?.id ?? -1, supplier, number, total });
    if (before && (before.exact || body.again !== true)) throw fail(409, "الفاتورة داخلة من قبل", { before });
    const existed = new Set(all("SELECT id FROM products WHERE shop_id = ? AND active = 1", shopId).map((p) => p.id));
    for (const i of items) if (i.kind) Object.assign(i, kindFor(shopId, i));
    const r = savePurchase(shopId, { supplier, invoice_no: number, items: items.map(({ written, code, kind, parent, ...i }) => i), paid: paid / 100, discount: discount / 100 });
    const bill = one("SELECT supplier_id, invoice_no FROM supplier_ledger WHERE id = ?", r.invoice_id);
    r.lines.forEach((l, i) => remember(shopId, bill.supplier_id, l.product_id, items[i]));
    const fresh = new Map(r.lines.filter((l) => !existed.has(l.product_id)).map((l) => [l.product_id, l.name]));
    return { id: r.invoice_id, number: bill.invoice_no, supplier_id: bill.supplier_id, supplier, total, paid, discount, debt: agorot(r.debt_now), added: [...fresh].map(([id, name]) => ({ id, name })), priced: items.filter((i) => i.sell_price).length,
      // للورقة: كل صنف ومنتجه، بترتيب السطور
      lines: r.lines.map((l) => ({ ...one("SELECT p.name, r.name AS product, CASE WHEN r.id THEN p.kind END AS kind FROM products p LEFT JOIN products r ON r.id = p.parent_id WHERE p.id = ?", l.product_id) })) };
  });
}

/** صنف الموديل تحت منتجه، موجود أو جديد. الجديد بيوخذ قسم المنتج وصورته، وإذا المنتج معروض بينعرض معه */
function kindFor(shopId, { name, kind, parent, category, unit_cost, sell_price }) {
  const same = parent ?? one("SELECT p.* FROM products p LEFT JOIN store_items s ON s.product_id = p.id WHERE p.shop_id = ? AND p.active = 1 AND p.parent_id IS NULL AND s.product_id IS NULL AND p.name = ?", shopId, name);
  const root = same ?? addProduct(shopId, { name, category, cost_price: unit_cost, sell_price, online: 0 });
  const find = () => all("SELECT * FROM products WHERE shop_id = ? AND active = 1 AND parent_id = ? ORDER BY id DESC", shopId, root.id).find((k) => isModel(k.kind, modelKey(kind)));
  let product = find();
  if (!product) {
    addKinds(shopId, root.id, { kinds: [{ name: kind, quantity: 0, cost_price: unit_cost, ...(sell_price ? { sell_price } : {}) }] });
    product = find();
  }
  return { product_id: product.id, name: product.name };
}

/** الاسم والباركود اللي بفاتورة المورد ← منتجنا، فالمرة الجاي ما بنسأل. والمنتج بدون باركود بياخد هاد إذا فاضي */
function remember(shopId, supplierId, productId, { written, code }) {
  const key = nameKey(written);
  run("DELETE FROM bill_names WHERE shop_id = ? AND supplier_id = ? AND name_key = ? AND IFNULL(code,'') = ?", shopId, supplierId, key, code);
  run("INSERT INTO bill_names (shop_id, supplier_id, name_key, code, product_id) VALUES (?,?,?,?,?)", shopId, supplierId, key, code || null, productId);
  if (/^\d{8,14}$/.test(code) && !one("SELECT 1 FROM products WHERE shop_id = ? AND active = 1 AND scan_code = ?", shopId, code))
    run("UPDATE products SET scan_code = ? WHERE id = ? AND scan_code IS NULL", code, productId);
}

/** سند قبض من المورد: دفعة، ومعها خصم إذا مكتوب. bill_id = الفاتورة اللي اندفعت، إذا المبلغ بيوسعها. supplier بدل supplier_id = مورد جديد، بعد ما صاحب المحل يوافق */
export function payBill(shopId, body, title = "دفعة لمورد من الواتساب") {
  const { amount, discount = 0 } = body ?? {}, chosen = body?.supplier_id ? getSupplier(shopId, body.supplier_id) : null, name = body?.supplier_id ? "" : text(body?.supplier, 100);
  if (!chosen?.active && (!name || name === NOBODY)) throw fail(400, "المورد");
  if (!whole(amount, 1) || !whole(discount, 0)) throw fail(400, "المبلغ");
  return once(shopId, body.key, title, () => {
    const supplier = chosen ?? getSupplier(shopId, supplierNamed(shopId, name));
    const since = localDate(getShop(shopId).timezone, new Date(Date.now() - 3 * 86400_000));
    const same = one("SELECT local_date FROM supplier_ledger WHERE shop_id = ? AND supplier_id = ? AND kind = 'payment' AND ABS(amount - ?) < 0.01 AND local_date >= ? ORDER BY id DESC", shopId, supplier.id, amount / 100, since);
    if (same && body.again !== true) throw fail(409, "في دفعة بنفس المبلغ", { before: { where: "here", date: same.local_date, total: amount, exact: false } });
    const bill = body.bill_id ? purchaseDetails(shopId, body.bill_id) : null;
    const fits = bill && bill.supplier_id === supplier.id && agorot(bill.left) >= amount + discount;
    const owed = supplierDebt(shopId, supplier.id);
    if (discount && round2(owed - amount / 100) < discount / 100) throw fail(400, `عنا إله ${owed} بس، فما بينحسب خصم زيادة عن الدين`);
    const r = recordSupplierPayment(shopId, supplier.id, amount / 100, text(body.note, 200) || "دفعة من الواتساب", discount / 100, fits ? bill.id : null);
    return { supplier: supplier.name, supplier_id: supplier.id, amount, discount, debt: agorot(r.debt_now), receipt: ledgerVoucher(shopId, r.id).number };
  });
}

export function undoBill(shopId, key) {
  return tx(() => {
    const done = one("SELECT * FROM bot_bills WHERE shop_id = ? AND key = ?", shopId, String(key ?? ""));
    if (!done) throw fail(404, "ما لقيتها");
    try { if (!done.undone) undo(shopId, done.op_id); } catch (e) { throw fail(409, e.message); }
    run("UPDATE bot_bills SET undone = 1 WHERE id = ?", done.id);
    return { ok: true };
  });
}
