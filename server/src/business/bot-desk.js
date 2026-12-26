// قائمة "المحل" ببوت الواتساب: أرقام المحل، الديون، كشف حساب، النواقص، والصيانة. قراءة بس، والبوت بيعرضها على رقم صاحب المحل.
// المبالغ بالأغورة زي باقي مسارات البوت.
import { all, one } from "../db.js";
import { localDate, round2 } from "../util.js";
import { agorot, fail } from "./bot-bills.js";
import { everyone } from "./bot-payments.js";
import { currentShift, drawerForDay, shiftSummary } from "./cash.js";
import { customerProfile } from "./customers.js";
import { shopReport } from "./shop-report.js";
import { listShopRepairs } from "./shop-repairs.js";
import { getShop } from "./shops.js";
import { customerVoucher, ledgerVoucher, purchasePaper } from "./vouchers.js";
import { wantedList } from "./wanted.js";

const DAY = /^\d{4}-\d\d-\d\d$/;
/** أكثر عدد سطور بكشف الحساب، حتى تنقرأ الصورة. اللي قبلهم بيصيروا رصيد سابق. */
const ROWS = 40;
const MOST = 100;

/** جارور اليوم: الوردية المفتوحة، أو آخر وحدة تسكرت اليوم. وبدون وردية ما في جارور. */
function drawer(shopId, date) {
  const open = currentShift(shopId), s = open ? shiftSummary(shopId, open) : drawerForDay(shopId, date).at(-1);
  return s ? { open: !s.closed_at, expected: agorot(s.expected_cash), counted: s.counted_cash === null ? null : agorot(s.counted_cash) } : null;
}

/** أرقام المحل بدون الأونلاين، نفس حساب صفحة تقارير المحل */
export function deskReport(shopId, { from, to } = {}) {
  if (![from, to].every((d) => DAY.test(d ?? "")) || from > to) throw fail(400, "الفترة");
  const r = shopReport(shopId, from, to), today = localDate(getShop(shopId).timezone);
  const sum = (table, where = "1") => agorot(one(`SELECT IFNULL(SUM(amount),0) AS n FROM ${table} WHERE shop_id = ? AND local_date BETWEEN ? AND ? AND ${where}`, shopId, from, to).n);
  return {
    from, to,
    sales: { count: r.shop.count, total: agorot(r.shop.total), profit: agorot(r.shop.profit), unpaid: agorot(r.shop.unpaid) },
    services: { count: r.services.count, amount: agorot(r.services.amount), profit: agorot(r.services.profit) },
    side: agorot(r.side), repairs: agorot(r.repairs), supplier_discounts: agorot(r.supplier_discounts), profit: agorot(r.total),
    collected: sum("debt_payments"), paid_suppliers: sum("supplier_ledger", "kind = 'payment'"), expenses: sum("expenses"),
    top: r.top.map((t) => ({ name: t.name, quantity: t.quantity })),
    drawer: from === today && to === today ? drawer(shopId, today) : null,
  };
}

/** kind: customer = مين عليه إلنا، supplier = مين إله عنا (بالسالب إلنا عنده). الأكبر أول. */
export function deskDebts(shopId, { kind } = {}) {
  if (!["customer", "supplier"].includes(kind)) throw fail(400, "kind");
  const people = everyone(shopId).filter((p) => p.kind === kind && p.debt).sort((a, b) => b.debt - a.debt);
  return { total: people.reduce((n, p) => n + p.debt, 0), count: people.length, people: people.slice(0, MOST).map((p) => ({ ...p, phone: p.phone.slice(-3), exact: true })) };
}

const OLD = "رصيد من البرنامج القديم";

/** الكشف بينبعث للتاجر أو للزبون، فملاحظات صاحب المحل ما بتنكتب فيه */
function supplierRows(shopId, id) {
  const numbers = new Map(all("SELECT source_id, source_at, number FROM vouchers WHERE shop_id = ? AND source = 'supplier_ledger'", shopId).map((v) => [`${v.source_id} ${v.source_at}`, v.number]));
  return all("SELECT * FROM supplier_ledger WHERE shop_id = ? AND supplier_id = ? ORDER BY local_date, id", shopId, id).map((l) => {
    const number = numbers.get(`${l.id} ${l.created_at}`), numbered = (name, plain = name) => (number ? `${name} ${number}` : plain);
    const what = l.kind === "purchase" ? (l.note === OLD ? "رصيد سابق" : l.invoice_no ? `فاتورة ${l.invoice_no}` : "بضاعة")
      : l.kind === "payment" ? numbered("سند صرف", "دفعة") : l.kind === "return" ? numbered("مرتجع") : l.kind === "discount" ? "خصم" : "تصحيح حساب";
    return { date: l.local_date, what, amount: agorot(["purchase", "adjust"].includes(l.kind) ? l.amount : -l.amount) };
  });
}

function customerRows(shopId, ref) {
  const named = ref.startsWith("name:"), who = customerProfile(shopId, named ? "" : ref, named ? ref.slice(5) : ""), { timezone } = getShop(shopId);
  const what = (d) => ({ sale: `فاتورة ${d.source_id}`, repair: `تصليح ${d.source_id}`, service: "خدمة" })[d.source_type] ?? "دين";
  return [
    ...who.debts.map((d) => ({ at: d.created_at, date: localDate(timezone, new Date(d.created_at.replace(" ", "T") + "Z")), what: what(d), amount: agorot(d.amount) })),
    ...who.payments.map((p) => ({ at: p.created_at, date: p.local_date, what: "دفعة", amount: -agorot(p.amount) })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at)).map(({ at: _, ...row }) => row);
}

/**
 * حركات الحساب من يوم from. amount بالزايد = الحساب كبر. after = الحساب هلا زي ما هو بالموقع،
 * وbefore = اللي قبل أول حركة معروضة، فالمجموع دايماً مزبوط حتى لو دين قديم انحذف أو تصحح.
 */
export function deskStatement(shopId, { kind, ref, from } = {}) {
  const person = everyone(shopId).find((p) => p.kind === kind && p.ref === String(ref));
  if (!person) throw fail(400, kind === "customer" ? "ما عليه دين مفتوح" : "المورد مش موجود");
  if (from !== undefined && !DAY.test(from)) throw fail(400, "الفترة");
  const moves = (kind === "supplier" ? supplierRows(shopId, Number(ref)) : customerRows(shopId, person.ref)).filter((r) => r.date >= (from ?? "")), rows = moves.slice(-ROWS);
  return { kind, ref: person.ref, name: person.name, before: person.debt - rows.reduce((n, r) => n + r.amount, 0), after: person.debt, cut: moves.length > rows.length, rows };
}

/** دفعات وفواتير شراء الفترة، الجديد أول. الدفعة اللي مع الفاتورة بتبين معها (paid) مش لحالها، والمجاميع فيها الكل. */
export function deskMoves(shopId, { from, to } = {}) {
  if (![from, to].every((d) => DAY.test(d ?? "")) || from > to) throw fail(400, "الفترة");
  const ledger = all(`SELECT l.*, s.name FROM supplier_ledger l JOIN suppliers s ON s.id = l.supplier_id
    WHERE l.shop_id = ? AND l.local_date BETWEEN ? AND ? AND l.kind IN ('purchase','payment') AND IFNULL(l.note,'') <> ?`, shopId, from, to, OLD);
  const names = new Map(all("SELECT phone, name FROM contacts WHERE shop_id = ?", shopId).map((c) => [c.phone, c.name]));
  const bills = new Map(ledger.filter((l) => l.kind === "purchase").map((l) => [l.id, { source: "purchase", id: l.id, at: l.created_at, name: l.name, amount: agorot(l.amount), number: l.invoice_no ?? null, paid: 0 }]));
  const second = (at) => Date.parse(at.replace(" ", "T") + "Z"), out = ledger.filter((l) => l.kind === "payment");
  const alone = out.filter((l) => {
    const bill = bills.get(l.invoice_id);
    if (!bill || second(l.created_at) > second(bill.at) + 2000) return true;
    bill.paid += agorot(l.amount);
    return false;
  });
  const got = all("SELECT * FROM debt_payments WHERE shop_id = ? AND local_date BETWEEN ? AND ?", shopId, from, to);
  const items = [
    ...bills.values(),
    ...alone.map((l) => ({ source: "supplier", id: l.id, at: l.created_at, name: l.name, amount: agorot(l.amount), number: null, paid: 0 })),
    ...got.map((p) => ({ source: "customer", id: p.id, at: p.created_at, name: names.get(p.customer_phone) || p.customer_name || p.customer_phone || "", amount: agorot(p.amount), number: null, paid: 0 })),
  ].sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id);
  const sum = (list) => list.reduce((n, l) => n + agorot(l.amount), 0);
  return { bought: sum(ledger.filter((l) => l.kind === "purchase")), paid: sum(out), collected: sum(got), count: items.length, items: items.slice(0, MOST).map(({ at: _, ...i }) => i) };
}

const PAPERS = { purchase: purchasePaper, supplier: ledgerVoucher, customer: customerVoucher };
/** ورقة وحدة منهم، نفس اللي بتنطبع من الموقع. السند اللي لسا ما إله رقم بياخد رقمه هون. */
export function deskPaper(shopId, { source, id } = {}) {
  if (!Object.hasOwn(PAPERS, source ?? "") || !Number.isInteger(id)) throw fail(400, "الورقة");
  const v = PAPERS[source](shopId, id);
  return {
    number: v.number ?? null, kind: v.kind, name: v.name, amount: agorot(v.amount), discount: agorot(v.discount), paid: agorot(v.paid ?? 0), debt: v.debt === null ? null : agorot(v.debt), date: v.date,
    lines: v.lines.map((l) => ({ name: l.name, product: l.product ?? null, kind: l.kind ?? null, quantity: l.quantity ?? 1, price: agorot(l.price ?? l.sum) })),
  };
}

/** شو لازم نشتري، واللي انطلب */
export function deskWanted(shopId) {
  const items = wantedList(shopId).items;
  return {
    wanted: items.filter((w) => w.status === "wanted").length, ordered: items.filter((w) => w.status === "ordered").length,
    items: items.slice(0, MOST).map((w) => ({ name: w.name, quantity: w.quantity, status: w.status, note: w.note, left: w.left ?? null })),
  };
}

export function deskRepairs(shopId) {
  const open = listShopRepairs(shopId, { state: "open" });
  return {
    count: open.length, ready: open.filter((r) => r.status === "ready").length,
    items: open.slice(0, MOST).map((r) => ({
      id: r.id, device: [r.device, r.model].filter(Boolean).join(" "), issue: r.issue === "-" ? "" : r.issue, customer: r.customer_name ?? "", status: r.status, label: r.status_label,
      left: agorot(Math.max(0, round2((r.price ?? 0) - (r.deposit ?? 0)))),
    })),
  };
}
