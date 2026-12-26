// طباعة: بنرسم الورقة بعنصر ‎#print-root‎ وبنفتح نافذة الطباعة. الحجم من الإعدادات: 80 ملم أو A4.
import qrcode from "qrcode-generator";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Shop } from "../types";
import { byProduct, localPhone, METHODS, noteOf, round, when } from "./shared";
import type { Account, Entry, Profile, PurchaseBill, Receipt, Repair, Sale, Voucher } from "./types";

let root: Root | null = null;
type Size = "80mm" | "a4" | "sticker";
const sizeOf = (shop: Shop): Size => (shop.receipt_format === "a4" ? "a4" : "80mm");

async function print(node: ReactNode, size: Size) {
  let host = document.getElementById("print-root");
  if (!host) { host = document.createElement("div"); host.id = "print-root"; document.body.appendChild(host); }
  host.className = { "80mm": "fmt-80", a4: "fmt-a4", sticker: "fmt-sticker" }[size];
  root ??= createRoot(host);
  root.render(node);
  await new Promise((done) => setTimeout(done, 150));
  // الشعار والخط لازم يوصلوا قبل نافذة الطباعة. إذا النت معلّق ما بنستنى كثير.
  const ready = [...[...host.querySelectorAll("img")].map((i) => i.decode()), ...["400", "700"].map((w) => document.fonts.load(`${w} 14px "IBM Plex Sans Arabic"`, "سند 1"))];
  await Promise.race([Promise.allSettled(ready), new Promise((done) => setTimeout(done, 3000))]);
  // بعد ما تنرسم بنقيس طولها: ورق الطابعة الحرارية متصل، فطول الصفحة قد الفاتورة
  const style = document.getElementById("print-page-style") ?? document.head.appendChild(Object.assign(document.createElement("style"), { id: "print-page-style" }));
  if (size === "a4") style.textContent = "@page { size: A4; margin: 14mm; }";
  else if (size === "sticker") style.textContent = "@page { size: 72mm 51mm; margin: 0; }";
  else {
    host.style.cssText = "display:block;position:absolute;left:-10000px;top:0";
    style.textContent = `@page { size: 80mm ${Math.ceil((host.scrollHeight * 25.4) / 96) + 8}mm; margin: 3mm 4mm; }`;
    host.style.cssText = "";
  }
  window.print();
}

export const plain = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
export const cash = (n: number, shop: Shop, sign = "") => `${sign && sign + " "}\u2066${plain(n)}\u2069 ${shop.currency === "شيكل" ? "₪" : shop.currency}`;
/** الرقم والعنوان من الإعدادات */
export function contactOf(shop: Shop) {
  const phone = shop.receipt_phone || shop.store_contact;
  return [phone && `لأي ملاحظة: \u2066${localPhone(phone)}\u2069`, shop.receipt_address].filter(Boolean).join(" · ");
}
const Line = ({ label, value, className = "" }: { label: string; value: ReactNode; className?: string }) => <div className={`r-row ${className}`}><span>{label}</span><span>{value}</span></div>;

/** كل أوراق المحل بنفس الشكل: الشعار ونوعها، لمين ومتى، الأصناف، والمبلغ المهم بالآخر. عالحرارية أسود بدل الأزرق (styles.css). */
function Paper({ shop, kind, title, who, date, children }: { shop: Shop; kind: string; title: string; who?: ReactNode; date?: string; children: ReactNode }) {
  const contact = contactOf(shop);
  return (
    <div className="receipt">
      <div className="r-band"><img src="/logo.webp" alt="" /><b>{shop.name}</b><span>{kind}</span></div>
      {who && <div className="r-who">{who}</div>}
      {date && <div className="r-date"><bdi dir="ltr">{date}</bdi></div>}
      <div className="r-title">{title}</div>
      {children}
      <div className="r-foot">{contact && <div>{contact}</div>}<div>{shop.receipt_footer || "شكراً لزيارتكم"}</div></div>
    </div>
  );
}
const person = (name: string | null, phone: string | null) => (name || phone ? <>{name} <bdi dir="ltr" className="r-phone">{localPhone(phone)}</bdi></> : null);

interface Goods { name: string; product?: string | null; kind?: string | null; quantity?: number | null; price?: number | null; sum: number }
const Items = ({ lines }: { lines: Goods[] }) => lines.length > 0 && (
  <table className="r-items">
    <thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>المجموع</th></tr></thead>
    <tbody>{byProduct(lines).map((r, i) => {
      if ("head" in r) return <tr key={i} className="r-group"><td colSpan={4}>{r.head}</td></tr>;
      const l = r.line;
      return <tr key={i}><td className={r.inside ? "r-kind" : undefined}>{r.label}</td><td>{l.quantity != null && plain(l.quantity)}</td><td>{!!l.price && plain(l.price)}</td><td>{plain(l.sum)}</td></tr>;
    })}</tbody>
  </table>
);

/** فاتورة بيع: من نقطة البيع دغري، أو من شاشة الفواتير */
export function printSale(shop: Shop, r: Pick<Receipt, "sale" | "services" | "total" | "paid" | "owed" | "customer_name" | "customer_phone"> & { change?: number }) {
  const m = (n: number, sign?: string) => cash(n, shop, sign);
  const { sale } = r, at = sale?.created_at ?? r.services[0]?.created_at, kind = sale ? "فاتورة بيع" : "وصل خدمة";
  void print(
    <Paper shop={shop} kind={kind} title={sale ? `${kind} رقم ${sale.id}` : kind} who={person(r.customer_name, r.customer_phone)} date={at && when(at)}>
      <Items lines={[
        ...(sale?.items ?? []).map((i) => ({ name: i.name, quantity: i.quantity, price: i.unit_price, sum: i.quantity * i.unit_price })),
        ...r.services.map((s) => ({ name: (s.category === "side" ? s.note || s.provider : [s.provider, s.note, s.reference].filter(Boolean).join(" · ")) ?? "", sum: s.amount })),
      ]} />
      {!!sale?.discount && <Line label="الخصم" value={m(sale.discount, "−")} />}
      <Line className="r-final" label="المجموع" value={m(r.total)} />
      <Line label={`المدفوع (${METHODS[sale?.payment_method ?? "cash"] ?? sale?.payment_method})`} value={m(r.paid)} />
      {!!r.change && <Line label="رجع للزبون" value={m(r.change)} />}
      {r.owed > 0 && <Line className="r-debt" label="الباقي دين" value={m(r.owed)} />}
    </Paper>, sizeOf(shop));
}
/** الفاتورة المحفوظة: المدفوع = المجموع ناقص الدين اللي ضايل */
export const savedReceipt = (sale: Sale) => {
  const services = sale.services.reduce((n, s) => n + s.amount, 0);
  const total = sale.total + services, owed = sale.debt + sale.services_debt;
  return { sale, services: sale.services, total, owed, paid: total - owed, customer_name: sale.customer_name, customer_phone: sale.customer_phone };
};

function Qr({ text }: { text: string }) {
  const qr = qrcode(0, "L");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return <svg viewBox={`-2 -2 ${n + 4} ${n + 4}`} shapeRendering="crispEdges"><path d={d} fill="#000" /></svg>;
}

export function printRepair(shop: Shop, r: Repair) {
  const m = (n: number, sign?: string) => cash(n, shop, sign);
  const delivered = r.status === "delivered", kind = delivered ? "وصل تسليم" : "وصل استلام";
  const total = r.price ?? 0, left = Math.max(0, total - r.deposit);
  void print(
    <Paper shop={shop} kind={kind} title={`${kind} جهاز رقم ${r.id}`} who={person(r.customer_name, r.customer_phone)} date={when(r.created_at)}>
      <Line label="الجهاز" value={`${r.device} ${r.model ?? ""}`} />
      {r.imei && <Line label="IMEI" value={<bdi dir="ltr">{r.imei}</bdi>} />}
      <Line label="المشكلة" value={r.issue} />
      {delivered && <Items lines={[...r.parts.map((p) => ({ name: p.name, quantity: p.quantity, price: p.unit_price, sum: p.quantity * p.unit_price })), ...(r.labor > 0 ? [{ name: "أجرة التصليح", sum: r.labor }] : [])]} />}
      {r.discount > 0 && <Line label="الخصم" value={m(r.discount, "−")} />}
      {total > 0 && <Line className="r-final" label={delivered ? "المجموع" : "السعر المتوقع"} value={m(total)} />}
      <Line label={delivered ? "المدفوع" : "المدفوع مقدم"} value={m(delivered ? total - r.debt : r.deposit)} />
      {delivered ? r.debt > 0 && <Line className="r-debt" label="الباقي دين" value={m(r.debt)} /> : total > 0 && <Line className="r-debt" label="الباقي عند التسليم" value={m(left)} />}
      {!delivered && r.due_at && <Line label="الموعد" value={new Date(r.due_at).toLocaleDateString("en-GB")} />}
      {!delivered && r.customer_phone && shop.store_whatsapp && <div className="r-qr"><Qr text={`https://wa.me/${shop.store_whatsapp.replace(/\D/g, "")}?text=${encodeURIComponent(`رقم التصليح: ${r.id}`)}`} />صوّرها بجوالك وابعث الرسالة، بيوصلك خبر جهازك على الواتساب.</div>}
      {!delivered && <div className="r-terms">جيب هاد الوصل معك وقت الاستلام.</div>}
    </Paper>, sizeOf(shop));
}

const TITLES: Record<Voucher["kind"], string> = { out: "سند صرف", in: "سند قبض", return: "سند مرتجع", swap: "سند مرتجع", purchase: "فاتورة شراء" };
type Row = { label: string; value: string; good?: boolean };
/** كلام السند وحسابه، للصورة (Voucher.tsx) وللطباعة. المورد: الرصيد إله عنا. الزبون: الرصيد عليه. */
export function voucherText(shop: Shop, v: Voucher): { kind: string; title: string; heading: string; date: string; rows: Row[]; final: Row } {
  const kind = TITLES[v.kind], title = kind + (v.number ? ` رقم \u2068${v.number}\u2069` : ""), m = (n: number, sign?: string) => cash(n, shop, sign);
  const base = { kind, title, heading: title + (v.amount ? ` — ${m(v.amount)}` : ""), date: v.date.split("-").reverse().join("/") };
  if (v.debt === null) return { ...base, rows: [], final: { label: "المطلوب", value: "قطع بدالها" } };
  const customer = v.kind === "in", buying = v.kind === "purchase", paid = v.paid ?? 0;
  const balance = (n: number, at: string) => ({ label: customer ? (n < 0 ? `رصيدكم ${at} عنا` : `الحساب ${at} عليكم`) : n < 0 ? `رصيدنا ${at} عندكم` : `رصيدكم ${at} عنا`, value: m(Math.abs(n)) });
  const rows: Row[] = [balance(round(buying ? v.debt - v.amount + paid + v.discount : v.debt + v.amount + v.discount), "السابق"), { label: title, value: m(v.amount, buying ? "+" : "−"), good: !buying }];
  if (v.discount) rows.push({ label: "خصم", value: m(v.discount, "−"), good: true });
  if (paid) rows.push({ label: "دفعة مع الفاتورة", value: m(paid, "−"), good: true });
  return { ...base, rows, final: balance(v.debt, "الحالي") };
}

export function printVoucher(shop: Shop, v: Voucher) {
  const t = voucherText(shop, v);
  void print(
    <Paper shop={shop} kind={t.kind} title={t.heading} who={v.name} date={t.date}>
      <Items lines={v.lines} />
      {t.rows.map((r) => <Line key={r.label} label={r.label} value={r.value} />)}
      <Line className="r-final" label={t.final.label} value={t.final.value} />
    </Paper>, sizeOf(shop));
}

/** لزقة على الجهاز 7.2 × 5.1 سم */
export function printSticker(r: Repair) {
  void print(
    <div className="sticker">
      <b>صيانة #{r.id}</b><span dir="ltr">{when(r.created_at)}</span>
      <div>{r.customer_name} <bdi dir="ltr">{localPhone(r.customer_phone)}</bdi></div>
      <div>{r.device} {r.model}</div>
      {r.imei && <div dir="ltr">{r.imei}</div>}
      <div className="issue">{r.issue}</div>
    </div>, "sticker");
}

const today = () => when(new Date().toISOString().slice(0, 19));

export function printCustomer(shop: Shop, p: Profile) {
  const open = p.debts.filter((d) => !d.settled);
  void print(
    <Paper shop={shop} kind="كشف حساب" title="كشف حساب زبون" who={person(p.name, p.phone)} date={today()}>
      <table className="r-items">
        <thead><tr><th>التاريخ</th><th>عن شو</th><th>الباقي</th></tr></thead>
        <tbody>{open.map((d) => <tr key={d.id}><td className="r-day">{d.created_at.slice(0, 10)}</td><td>{d.note}</td><td>{plain(d.remaining)}</td></tr>)}</tbody>
      </table>
      <Line className="r-final" label="مجموع الدين" value={cash(open.reduce((n, d) => n + d.remaining, 0), shop)} />
    </Paper>, "a4");
}

export const KINDS: Record<Entry["kind"], string> = { purchase: "فاتورة شراء", payment: "دفعة", discount: "خصم", return: "مرتجع", adjust: "تصحيح" };
export function printSupplier(shop: Shop, a: Account) {
  const owes = (e: Entry) => e.kind === "purchase" || (e.kind === "adjust" && e.amount > 0);
  void print(
    <Paper shop={shop} kind="كشف حساب" title="كشف حساب مورد" who={a.supplier.name} date={today()}>
      <table className="r-items">
        <thead><tr><th>التاريخ</th><th>النوع</th><th>التفاصيل</th><th>إله</th><th>نزل من حسابه</th></tr></thead>
        <tbody>{[...a.entries].reverse().map((e) => <tr key={e.id}><td className="r-day">{e.local_date}</td><td className="r-day">{KINDS[e.kind]}</td><td>{noteOf(e.note)}</td><td>{owes(e) && plain(Math.abs(e.amount))}</td><td>{!owes(e) && plain(Math.abs(e.amount))}</td></tr>)}</tbody>
      </table>
      <Line className="r-final" label="الباقي إله" value={cash(a.debt, shop)} />
    </Paper>, "a4");
}

export function printPurchase(shop: Shop, b: PurchaseBill) {
  const m = (n: number, sign?: string) => cash(n, shop, sign);
  void print(
    <Paper shop={shop} kind="فاتورة شراء" title={`فاتورة شراء \u2068${b.invoice_no ?? `#${b.id}`}\u2069`} who={b.supplier} date={when(b.created_at)}>
      <Items lines={b.lines.map((l) => ({ name: l.name, product: l.product, kind: l.kind, quantity: l.quantity, price: l.unit_cost, sum: l.quantity * l.unit_cost }))} />
      <Line label="الإجمالي" value={m(b.amount)} />
      {b.returned > 0 && <Line label="رجع للمورد" value={m(b.returned, "−")} />}
      {b.discount > 0 && <Line label="الخصم" value={m(b.discount, "−")} />}
      <Line label="المدفوع" value={m(b.paid)} />
      <Line className="r-final" label="المتبقي" value={m(b.left)} />
    </Paper>, sizeOf(shop));
}
