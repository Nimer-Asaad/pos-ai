// موردين المحل: كشف الحساب، تفاصيل فواتير الشراء، والإرجاع للمورد.
import { all, one, run, tx } from "../db.js";
import { localDate, round2 } from "../util.js";
import { getProduct, logMovement } from "./inventory.js";
import { getShop } from "./shops.js";
import { addSupplier, getSupplier, recordPurchase, recordSupplierPayment, supplierDebt } from "./suppliers.js";
import { swapsOf } from "./vouchers.js";

/** سطور فاتورة شراء، وكم رجع من كل سطر. product وkind للصنف (موديل أو لون)، مشان الأصناف تبيّن تحت منتجها. */
const linesOf = (invoiceId) => all(
  `SELECT l.id, l.product_id, p.name, r.name AS product, CASE WHEN r.id THEN p.kind END AS kind, l.quantity, l.unit_cost, (SELECT IFNULL(SUM(quantity),0) FROM purchase_returns WHERE line_id = l.id) AS returned
   FROM supplier_prices l JOIN products p ON p.id = l.product_id LEFT JOIN products r ON r.id = p.parent_id WHERE l.ledger_id = ? AND l.kind = 'purchase' ORDER BY l.id`, invoiceId);

export function supplierAccount(shopId, id) {
  const supplier = getSupplier(shopId, id);
  if (!supplier) throw Object.assign(new Error("ما في مورد"), { status: 404 });
  const rows = all("SELECT * FROM supplier_ledger WHERE shop_id = ? AND supplier_id = ? ORDER BY id DESC LIMIT 300", shopId, id);
  return { supplier, debt: supplierDebt(shopId, id), swaps: swapsOf(shopId, id), entries: rows.map((e) => ({ ...e, lines: e.kind === "purchase" ? linesOf(e.id) : [] })) };
}

const NOBODY = "بدون مورد", OLD = "رصيد من البرنامج القديم";
/** المورد بالاسم، وإذا مش موجود بينضاف */
export const supplierNamed = (shopId, name) => one("SELECT id FROM suppliers WHERE shop_id = ? AND active = 1 AND name = ?", shopId, name)?.id ?? addSupplier(shopId, { name }).id;

/** فاتورة شراء من شاشة المحل. بدون رقم = التاريخ وتسلسل اليوم. المنتج الجديد بينزل مخفي عن الأونلاين. */
export function savePurchase(shopId, { supplier, invoice_no, items, paid, discount }) {
  const name = String(supplier ?? "").trim(), day = localDate(getShop(shopId).timezone);
  let number = String(invoice_no ?? "").trim();
  return tx(() => {
    for (let n = 1; !number; n++) {
      const next = `${day}-${String(n).padStart(3, "0")}`;
      if (!one("SELECT 1 FROM supplier_ledger WHERE shop_id = ? AND invoice_no = ?", shopId, next)) number = next;
    }
    return recordPurchase(shopId, {
      supplier_id: supplierNamed(shopId, name || NOBODY), keepSupplier: !name || name === NOBODY, invoice_no: number,
      paid: paid || 0, discount: discount || 0, items: (items ?? []).map((i) => ({ ...i, online: 0 })),
    });
  });
}

const OFF = "(SELECT IFNULL(SUM(amount),0) FROM supplier_ledger WHERE invoice_id = l.id AND kind = ";
const BILL = `l.id, l.kind, l.amount, l.note, l.local_date, l.created_at, l.invoice_no, l.supplier_id, s.name AS supplier,
  ${OFF}'payment') AS paid, ${OFF}'discount') AS discount, ${OFF}'return') AS returned`;
const left = (b) => (b.kind === "purchase" ? { ...b, left: round2(b.amount - b.paid - b.discount - b.returned) } : b);

/** فواتير المشتريات والدفعات اللي لحالها. رصيد البرنامج القديم مش فاتورة، فبيبان بحساب المورد بس. */
export function purchaseList(shopId, { q = "", from = "", to = "" } = {}) {
  return all(`SELECT ${BILL} FROM supplier_ledger l JOIN suppliers s ON s.id = l.supplier_id
    WHERE l.shop_id = ? AND (l.kind = 'purchase' OR (l.kind = 'payment' AND l.invoice_id IS NULL)) AND IFNULL(l.note,'') <> ?
      AND (s.name LIKE ? OR IFNULL(l.invoice_no,'') LIKE ?) AND l.local_date >= ? AND l.local_date <= ? ORDER BY l.id DESC LIMIT 500`,
  shopId, OLD, `%${q.trim()}%`, `%${q.trim()}%`, from, to || "9999").map(left);
}

export function purchaseDetails(shopId, id) {
  const bill = one(`SELECT ${BILL} FROM supplier_ledger l JOIN suppliers s ON s.id = l.supplier_id WHERE l.shop_id = ? AND l.id = ? AND l.kind = 'purchase'`, shopId, id);
  if (!bill) throw Object.assign(new Error("ما في فاتورة شراء بهاد الرقم"), { status: 404 });
  return { ...left(bill), lines: linesOf(id) };
}

/** دفعة على فاتورة معيّنة */
export function payPurchase(shopId, id, { amount }) {
  const bill = purchaseDetails(shopId, id);
  if (Number(amount) > bill.left) throw new Error(`ضايل على الفاتورة ${bill.left} بس`);
  return recordSupplierPayment(shopId, bill.supplier_id, amount, `دفعة على فاتورة ${bill.invoice_no ?? id}`, 0, id);
}

/** items: [{line_id, quantity}]. القطع بتطلع من المخزون وحقها بينزل من حسابه. */
export function returnPurchase(shopId, invoiceId, { items, note }) {
  const invoice = one("SELECT * FROM supplier_ledger WHERE shop_id = ? AND id = ? AND kind = 'purchase'", shopId, invoiceId);
  if (!invoice) throw new Error("ما في فاتورة شراء بهاد الرقم");
  const lines = linesOf(invoiceId);
  return tx(() => {
    let total = 0;
    const back = [];
    for (const i of items ?? []) {
      const quantity = Number(i.quantity || 0);
      if (!quantity) continue;
      const line = lines.find((l) => l.id === Number(i.line_id));
      if (!line) throw new Error("القطعة مش بهاي الفاتورة");
      if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > line.quantity - line.returned) throw new Error(`"${line.name}": بيرجع منه ${line.quantity - line.returned} بس`);
      const have = getProduct(shopId, line.product_id).quantity;
      if (have < quantity) throw new Error(`"${line.name}" موجود منه ${have} بس`);
      back.push({ ...line, quantity });
      line.returned += quantity;
      total += line.unit_cost * quantity;
    }
    if (!back.length) throw new Error("اختار شو بدك ترجّع");
    const ledgerId = Number(run("INSERT INTO supplier_ledger (shop_id, supplier_id, kind, amount, note, local_date, invoice_id) VALUES (?,?,'return',?,?,?,?)",
      shopId, invoice.supplier_id, round2(total), note || back.map((b) => `\u2068${b.quantity}× ${b.name}\u2069`).join("، "), localDate(getShop(shopId).timezone), invoiceId).lastInsertRowid);
    for (const b of back) {
      run("UPDATE products SET quantity = quantity - ? WHERE id = ?", b.quantity, b.product_id);
      logMovement(shopId, b.product_id, -b.quantity, "purchase_return", ledgerId);
      run("INSERT INTO purchase_returns (line_id, ledger_id, quantity) VALUES (?,?,?)", b.id, ledgerId, b.quantity);
    }
    return { id: ledgerId, total: round2(total), debt_now: supplierDebt(shopId, invoice.supplier_id) };
  });
}

/**
 * حساب المورد مش مزبوط: set = الرصيد الصح (سالب = إلنا عنده)، أو by = زيادة أو نقص. السبب لازم.
 * بيغيّر حسابه بس: لا مخزون ولا جارور ولا ربح.
 */
export function adjustSupplier(shopId, id, { set, by, note }) {
  if (!getSupplier(shopId, id)) throw new Error("ما في مورد");
  const reason = String(note ?? "").trim(), value = Number(set ?? by);
  if (!reason) throw new Error("اكتب سبب التصحيح");
  if ((set == null) === (by == null) || (set ?? by) === "" || !Number.isFinite(value) || Math.abs(value) > 1e7) throw new Error("اكتب المبلغ");
  const debt = supplierDebt(shopId, id), change = round2(set != null ? value - debt : value);
  if (!change) throw new Error(set != null ? "الحساب أصلاً هيك" : "اكتب المبلغ");
  run("INSERT INTO supplier_ledger (shop_id, supplier_id, kind, amount, note, local_date) VALUES (?,?,'adjust',?,?,?)", shopId, id, change, reason, localDate(getShop(shopId).timezone));
  return { debt_now: supplierDebt(shopId, id) };
}

/** دفعة أو خصم أو تصحيح انكتبوا بالغلط */
export function removePayment(shopId, id) {
  if (!run("DELETE FROM supplier_ledger WHERE shop_id = ? AND id = ? AND kind IN ('payment','discount','adjust')", shopId, id).changes) throw new Error("بس الدفعات والخصومات والتصحيحات بتنحذف");
}
