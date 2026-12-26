// أوراق المحل (الشكل بـ web/src/till/Voucher.tsx). سندات: صرف (دفعنا لمورد)، قبض (قبضنا من زبون)، ومرتجع لمورد. سلسلة أرقام وحدة للمحل، والبوت بيستعمل نفس الرقم.
// السند بينعمل من البوت مع العملية، ولعمليات الموقع أول مرة بينفتح فيها. بيضل زي ما كان وقتها، ورقمه ما بينعطى مرة ثانية حتى لو انحذفت العملية،
// فعشان هيك vouchers مش من جداول التراجع (undo.js). فاتورة الشراء برقم المورد، فما بتنحفظ هون.
import { all, one, run, tx } from "../db.js";
import { localDate, round2 } from "../util.js";
import { mineOf } from "./customers.js";
import { getShop } from "./shops.js";

const view = (v) => ({ number: v.number, kind: v.kind, name: v.name, amount: v.amount, discount: v.discount, debt: v.debt, lines: JSON.parse(v.lines), date: v.local_date });

/**
 * from = [الجدول، السطر] اللي السند إله. رقم سطر انحذف ممكن ياخده سطر جديد، فبنتأكد كمان من وقته.
 * debt = الباقي بعدها، وفاضي إذا العملية ما بتغيّر الحساب.
 */
function voucher(shopId, [source, row], read) {
  return tx(() => {
    const made = row && one("SELECT * FROM vouchers WHERE shop_id = ? AND source = ? AND source_id = ? AND source_at = ?", shopId, source, row.id, row.created_at);
    if (made) return view(made);
    const { kind, name, amount, discount = 0, debt = null, lines = [] } = read();
    const { number } = one("SELECT IFNULL(MAX(number),0) + 1 AS number FROM vouchers WHERE shop_id = ?", shopId);
    run("INSERT INTO vouchers (shop_id, number, kind, name, amount, discount, debt, lines, local_date, source, source_id, source_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      shopId, number, kind, name, amount, discount, debt, JSON.stringify(lines), row?.local_date ?? localDate(getShop(shopId).timezone), source, row?.id ?? null, row?.created_at ?? null);
    return view(one("SELECT * FROM vouchers WHERE shop_id = ? AND number = ?", shopId, number));
  });
}

const line = ({ name, quantity, price, product, kind }) => ({ name, quantity, price, sum: round2(quantity * price), ...(product ? { product, kind } : {}) });
/** مرتجع مش من فاتورة: القطعة مكتوبة بالملاحظة "2× كيبل" (bot-returns.js) */
function noted({ note, amount }) {
  const text = (note || "بضاعة").replace(/[\u2068\u2069]/g, ""), [, quantity, name] = /^(\d+)× (.+)$/.exec(text) ?? [];
  return quantity ? { name, quantity: Number(quantity), price: round2(amount / quantity), sum: amount } : { name: text, quantity: null, price: null, sum: amount };
}
const missing = () => Object.assign(new Error("ما لقيت العملية"), { status: 404 });

/** قبضنا من زبون. الباقي عليه وقتها = اللي عليه هلا، بدون الديون اللي انكتبت بعدها، ومع الدفعات اللي بعدها. */
export function customerVoucher(shopId, id) {
  const p = one("SELECT * FROM debt_payments WHERE shop_id = ? AND id = ?", shopId, id);
  if (!p) throw missing();
  return voucher(shopId, ["debt_payments", p], () => {
    const [where, who] = mineOf(p.customer_phone, p.customer_name);
    const { owes } = one(`SELECT IFNULL(SUM(amount - paid),0) AS owes FROM customer_debts WHERE shop_id = ? AND ${where}`, shopId, who);
    const { later } = one(`SELECT IFNULL(SUM(amount),0) AS later FROM customer_debts WHERE shop_id = ? AND ${where} AND created_at > ?`, shopId, who, p.created_at);
    const { paid } = one(`SELECT IFNULL(SUM(amount),0) AS paid FROM debt_payments WHERE shop_id = ? AND ${where} AND id > ?`, shopId, who, id);
    const contact = one("SELECT name FROM contacts WHERE shop_id = ? AND phone = ?", shopId, p.customer_phone);
    return { kind: "in", name: contact?.name || p.customer_name || p.customer_phone, amount: p.amount, debt: Math.max(0, round2(owes - later + paid)) };
  });
}

/** دفعة لمورد، أو مرتجع نزل حقه من حسابه */
export function ledgerVoucher(shopId, id) {
  const l = one("SELECT l.*, s.name AS supplier FROM supplier_ledger l JOIN suppliers s ON s.id = l.supplier_id WHERE l.shop_id = ? AND l.id = ? AND l.kind IN ('payment','return')", shopId, id);
  if (!l) throw missing();
  return voucher(shopId, ["supplier_ledger", l], () => {
    const { debt } = one("SELECT SUM(CASE WHEN kind IN ('purchase','adjust') THEN amount ELSE -amount END) AS debt FROM supplier_ledger WHERE shop_id = ? AND supplier_id = ? AND id <= ?", shopId, l.supplier_id, l.id);
    const base = { name: l.supplier, amount: l.amount, debt: round2(debt) };
    if (l.kind === "payment") {
      // الخصم اللي مع الدفعة بينكتب بالسطر اللي قبلها دغري (recordSupplierPayment)
      const off = one("SELECT amount FROM supplier_ledger WHERE id = ? AND supplier_id = ? AND kind = 'discount' AND note = 'خصم دفعة' AND created_at >= datetime(?, '-2 seconds')", l.id - 1, l.supplier_id, l.created_at);
      return { ...base, kind: "out", discount: off?.amount ?? 0 };
    }
    const items = all("SELECT p.name, m.name AS product, p.kind, r.quantity, l.unit_cost AS price FROM purchase_returns r JOIN supplier_prices l ON l.id = r.line_id JOIN products p ON p.id = l.product_id LEFT JOIN products m ON m.id = p.parent_id WHERE r.ledger_id = ? ORDER BY r.rowid", l.id);
    return { ...base, kind: "return", lines: items.length ? items.map(line) : [noted(l)] };
  });
}

/** فاتورة شراء زي ما دخلت، مع اللي اندفع وانخصم معها وقتها. رقمها من المورد. */
export function purchasePaper(shopId, id) {
  const l = one("SELECT l.*, s.name AS supplier FROM supplier_ledger l JOIN suppliers s ON s.id = l.supplier_id WHERE l.shop_id = ? AND l.id = ? AND l.kind = 'purchase'", shopId, id);
  if (!l) throw missing();
  const withIt = (kind) => one("SELECT IFNULL(SUM(amount),0) AS n FROM supplier_ledger WHERE invoice_id = ? AND kind = ? AND created_at <= datetime(?, '+2 seconds')", id, kind, l.created_at).n;
  const { before } = one("SELECT IFNULL(SUM(CASE WHEN kind IN ('purchase','adjust') THEN amount ELSE -amount END),0) AS before FROM supplier_ledger WHERE shop_id = ? AND supplier_id = ? AND id < ?", shopId, l.supplier_id, id);
  const paid = withIt("payment"), discount = withIt("discount");
  const lines = all("SELECT p.name, r.name AS product, p.kind, l.quantity, l.unit_cost AS price FROM supplier_prices l JOIN products p ON p.id = l.product_id LEFT JOIN products r ON r.id = p.parent_id WHERE l.ledger_id = ? AND l.kind = 'purchase' ORDER BY l.id", id).map(line);
  return { number: l.invoice_no, kind: "purchase", name: l.supplier, amount: l.amount, discount, paid, debt: round2(before + l.amount - paid - discount), lines, date: l.local_date };
}

/** مرتجع بيستنى بداله: الحساب ما بيتغيّر */
export function swapVoucher(shopId, id) {
  const r = one("SELECT r.*, s.name AS supplier, p.name AS product FROM supplier_returns r JOIN suppliers s ON s.id = r.supplier_id JOIN products p ON p.id = r.product_id WHERE r.shop_id = ? AND r.id = ? AND r.way = 'swap'", shopId, id);
  if (!r) throw missing();
  const sum = round2(r.quantity * r.unit_cost);
  return voucher(shopId, ["supplier_returns", r], () => ({ kind: "swap", name: r.supplier, amount: sum, lines: [line({ name: r.product, quantity: r.quantity, price: r.unit_cost })] }));
}

/** المرتجعات اللي بدالها قطع. left = اللي لسا ما وصل بداله. */
export const swapsOf = (shopId, supplierId) => all(`SELECT r.id, p.name, r.quantity, r.quantity - r.settled AS left, r.reason, r.local_date FROM supplier_returns r JOIN products p ON p.id = r.product_id
  WHERE r.shop_id = ? AND r.supplier_id = ? AND r.way = 'swap' ORDER BY r.id DESC LIMIT 100`, shopId, supplierId);
