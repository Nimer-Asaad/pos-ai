// حسابات أصحاب الشغل مع المحل: صاحب المحل (owner) واللي بيشتغل فيه (worker). الأسماء بيكتبها صاحب المحل من صفحة الحسابات.
// على كل واحد: شحن من برا المحل (provider_marks)، وبضاعة أخذها بالتكلفة، وكاش من الجارور. وبيسدد كامل أو جزء.
// مصاريف المحل (expenses) مش دين على حدا: بتنخصم من حصة صاحب المحل بالتقرير، شوف splitProfit.
import { all, one, run, tx } from "../db.js";
import { localDate, round2 } from "../util.js";
import { getProduct, logMovement } from "./inventory.js";
import { agorot, amount } from "./shop-sales.js";
import { getShop } from "./shops.js";

const DAY = /^\d{4}-\d\d-\d\d$/;
const today = (shopId) => localDate(getShop(shopId).timezone);
const named = (v) => String(v ?? "").trim().slice(0, 60);
const text = (v) => String(v ?? "").trim().slice(0, 300) || null;

const MARKS = "provider_marks k JOIN provider_ops o ON o.shop_id = k.shop_id AND o.provider = k.provider AND o.ref = k.ref AND o.status IN ('done', 'pending')";

/** صاحب المحل أول. balance = اللي عليه للمحل، وبالسالب إله. الشحنة الملغية بالموقع ما بتنحسب. */
export const partners = (shopId) => all(`SELECT p.id, p.name, p.role,
    ROUND(IFNULL((SELECT SUM(k.amount) FROM ${MARKS} WHERE k.partner_id = p.id), 0) + IFNULL((SELECT SUM(CASE kind WHEN 'payment' THEN -amount ELSE amount END) FROM partner_entries WHERE partner_id = p.id), 0), 2) AS balance
  FROM partners p WHERE p.shop_id = ? ORDER BY p.role`, shopId);

/** أسماء الاثنين، أول مرة أو تعديل */
export function namePartners(shopId, { owner, worker } = {}) {
  const names = [["owner", named(owner)], ["worker", named(worker)]];
  if (names.some(([, n]) => !n) || names[0][1] === names[1][1]) throw new Error("اكتب الاسمين، وكل واحد باسمه");
  return tx(() => {
    for (const [role, name] of names) run("INSERT INTO partners (shop_id, role, name) VALUES (?,?,?) ON CONFLICT (shop_id, role) DO UPDATE SET name = excluded.name", shopId, role, name);
    return partners(shopId);
  });
}

export function partnerOf(shopId, id) {
  const p = partners(shopId).find((x) => x.id === Number(id));
  if (!p) throw new Error("اختار على حساب مين");
  return p;
}

/** حساب واحد بحركاته، الجديد أول */
export function partnerAccount(shopId, id) {
  const p = partnerOf(shopId, id);
  return { ...p, entries: all(`SELECT * FROM (
      SELECT id, NULL AS provider, NULL AS ref, kind, name, quantity, amount, note, NULL AS phone, local_date, created_at FROM partner_entries WHERE partner_id = ?
      UNION ALL SELECT NULL, o.provider, o.ref, 'topup', o.name, NULL, k.amount, k.note, o.phone, substr(o.at, 1, 10), k.created_at FROM ${MARKS} WHERE k.partner_id = ?
    ) ORDER BY local_date DESC, created_at DESC LIMIT 500`, p.id, p.id) };
}

/** goods = بضاعة أخذها بالتكلفة (مش بيعة وما فيها ربح)، cash = كاش من الجارور، payment = سدد */
export function addPartnerEntry(shopId, id, { kind, amount: value, product_id, quantity, note } = {}) {
  const p = partnerOf(shopId, id);
  if (!["goods", "cash", "payment"].includes(kind)) throw new Error("نوع الحركة مش معروف");
  return tx(() => {
    const row = { product_id: null, name: null, quantity: null };
    let cents = value === "" || value == null ? null : amount(value, "المبلغ");
    if (kind === "goods") {
      const item = getProduct(shopId, Number(product_id)), n = Number(quantity ?? 1);
      if (!item?.active) throw new Error("اختار المنتج");
      if (!Number.isInteger(n) || n < 1) throw new Error("الكمية غلط");
      // زي البيع: الجرد لسا مش خالص، فبتنزل تحت الصفر وبتطلع بصفحة الجرد
      if (item.quantity < n && !getShop(shopId).sell_short) throw new Error(`"${item.name}" موجود منه ${item.quantity} بس`);
      cents ??= agorot(item.cost_price * n);
      if (!cents) throw new Error(`"${item.name}" ما إله تكلفة مكتوبة، اكتب المبلغ`);
      Object.assign(row, { product_id: item.id, name: item.name, quantity: n });
    }
    if (!cents) throw new Error("اكتب المبلغ");
    const entry = Number(run("INSERT INTO partner_entries (shop_id, partner_id, kind, amount, product_id, name, quantity, note, local_date) VALUES (?,?,?,?,?,?,?,?,?)",
      shopId, p.id, kind, cents / 100, row.product_id, row.name, row.quantity, text(note), today(shopId)).lastInsertRowid);
    if (row.product_id) move(shopId, row.product_id, -row.quantity, entry);
    return partnerOf(shopId, p.id);
  });
}

function move(shopId, productId, delta, entry) {
  run("UPDATE products SET quantity = quantity + ?, updated_at = datetime('now') WHERE id = ?", delta, productId);
  logMovement(shopId, productId, delta, "partner", entry);
}

/** إلغاء حركة. البضاعة بترجع ع المخزون. الشحن من برا بينشال من جرد الخدمات (markOps) */
export function removePartnerEntry(shopId, id) {
  return tx(() => {
    const e = one("SELECT * FROM partner_entries WHERE shop_id = ? AND id = ?", shopId, id);
    if (!e) throw new Error("الحركة مش موجودة");
    if (e.product_id) move(shopId, e.product_id, e.quantity, e.id);
    run("DELETE FROM partner_entries WHERE id = ?", e.id);
    return partnerOf(shopId, e.partner_id);
  });
}

export const shopExpenses = (shopId, from, to) => all("SELECT id, IFNULL(note, category) AS name, amount, local_date FROM expenses WHERE shop_id = ? AND local_date BETWEEN ? AND ? ORDER BY local_date DESC, id DESC", shopId, from, to);

export function addShopExpense(shopId, { name, amount: value, date } = {}) {
  const day = date || today(shopId), label = text(name), cents = amount(value, "المبلغ");
  if (!label) throw new Error("اكتب عن شو المصروف");
  if (!DAY.test(day) || day > today(shopId)) throw new Error("التاريخ غلط");
  if (!cents) throw new Error("اكتب المبلغ");
  run("INSERT INTO expenses (shop_id, amount, note, local_date) VALUES (?,?,?,?)", shopId, cents / 100, label, day);
}

export function removeShopExpense(shopId, id) {
  if (!run("DELETE FROM expenses WHERE shop_id = ? AND id = ?", shopId, id).changes) throw new Error("المصروف مش موجود");
}

/** شو أخذ الواحد من المحل بهاي الفترة وشو سدد. كل حركة بتنحسب بيومها، فما بتنخصم من حصة شهرين */
function takenBy(partner, from, to) {
  const r = partner && one(`SELECT IFNULL(SUM(CASE WHEN kind <> 'payment' THEN amount END), 0) AS took, IFNULL(SUM(CASE WHEN kind = 'payment' THEN amount END), 0) AS paid FROM (
      SELECT kind, amount, local_date AS day FROM partner_entries WHERE partner_id = ?
      UNION ALL SELECT 'topup', k.amount, substr(o.at, 1, 10) FROM ${MARKS} WHERE k.partner_id = ?
    ) WHERE day BETWEEN ? AND ?`, partner.id, partner.id, from, to);
  return { took: round2(r?.took ?? 0), paid: round2(r?.paid ?? 0) };
}

/**
 * قسمة ربح المحل: الثلث للي بيشتغل، والثلثين لصاحب المحل، والمصاريف كلها من حصته هو.
 * واللي أخذه كل واحد من المحل (ناقص اللي سدده) بينخصم من حصته هو. ربح المحل نفسه ما بيتغيّر.
 * إذا اتفقوا على ميزانية للمصاريف، هون بس بتتغيّر القسمة.
 */
export function splitProfit(shopId, from, to, total) {
  const cents = agorot(total), third = Math.round(cents / 3), expenses = shopExpenses(shopId, from, to), spent = expenses.reduce((n, e) => n + agorot(e.amount), 0);
  const by = Object.fromEntries(partners(shopId).map((p) => [p.role, p])), owner = takenBy(by.owner, from, to), worker = takenBy(by.worker, from, to);
  const owes = (x) => agorot(x.took) - agorot(x.paid);
  return {
    owner: by.owner?.name ?? "صاحب المحل", worker: by.worker?.name ?? "الثلث", third: third / 100, two_thirds: (cents - third) / 100, expenses, spent: round2(spent / 100),
    taken: { owner, worker }, owner_left: (cents - third - spent - owes(owner)) / 100, worker_left: (third - owes(worker)) / 100,
  };
}
