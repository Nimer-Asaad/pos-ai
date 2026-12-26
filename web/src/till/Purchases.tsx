import { useRef, useState } from "react";
import { Banknote, Minus, PackageOpen, Plus, Printer, Search, ShoppingCart, Trash2, Undo2, X } from "lucide-react";
import { api } from "../api";
import { Picture } from "../Media";
import { useShop } from "../shop";
import type { Product } from "../types";
import { ErrorBox, Field, Modal, Skeleton, toast, useForm, useLoad, useMoney } from "../ui";
import { Offers } from "./Offers";
import { OldPurchases } from "./OldPurchases";
import { printPurchase } from "./print";
import { byProduct, noteOf, round, useAction, useSettled, when } from "./shared";
import type { PurchaseBill, PurchaseRow, Supplier } from "./types";
import { VoucherDialog } from "./Voucher";

interface Bought { key: number; name: string; product: Product | null; quantity: number; cost: string; sell: string; category: string }

/** فاتورة شراء جديدة: البحث بيضيف الأصناف، والحساب جنبهم بيتحدّث لحاله */
export function NewPurchase({ suppliers, supplier, onClose, onDone }: { suppliers: Supplier[]; supplier?: string; onClose: () => void; onDone: () => void }) {
  const m = useMoney();
  const { data: products } = useLoad(() => api.get<Product[]>("/products?limit=-1"));
  const { v, bind, setV } = useForm({ supplier: supplier ?? "", invoice_no: "", discount: "", paid: "" });
  const [lines, setLines] = useState<Bought[]>([]);
  const [q, setQ] = useState("");
  const count = useRef(0), search = useRef<HTMLInputElement>(null), table = useRef<HTMLDivElement>(null);
  const { busy, error, act } = useAction();
  const change = (key: number, patch: Partial<Bought>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const sum = (l: Bought) => round(l.quantity * Number(l.cost));
  const total = round(lines.reduce((n, l) => n + sum(l), 0)), after = round(total - Number(v.discount)), left = round(after - Number(v.paid));
  const owner = suppliers.find((s) => s.name === v.supplier.trim());
  const text = q.trim(), words = text.toLowerCase().split(/\s+/).filter(Boolean);
  // المنتج الموجود بالمحل أول
  const found = words.length ? (products ?? []).filter((p) => p.scan_code === text || words.every((w) => p.name.toLowerCase().includes(w))).sort((a, b) => b.quantity - a.quantity).slice(0, 7) : [];
  const add = (product: Product | null) => {
    const old = lines.find((l) => (product ? l.product?.id === product.id : l.name === text));
    if (old) change(old.key, { quantity: old.quantity + 1 });
    else {
      setLines([...lines, { key: ++count.current, name: product?.name ?? text, product, quantity: 1, cost: String(product?.cost_price || ""), sell: String(product?.sell_price || ""), category: product?.category ?? "" }]);
      // الصنف الجديد بده سعر، فبننزل عليه دغري
      if (!product) setTimeout(() => table.current?.querySelector<HTMLInputElement>(".buy-row:last-child .unit input")?.focus());
    }
    setQ("");
    if (product) search.current?.focus();
  };
  const enter = () => { const exact = found.find((p) => p.scan_code === text) ?? (found.length === 1 ? found[0] : null); if (exact) add(exact); };
  const close = () => { if (!lines.length || confirm("الفاتورة لسا ما انحفظت. تسكّرها؟")) onClose(); };
  const save = () => act(async () => {
    const r = await api.post<{ debt_now: number }>("/pos/purchases", { ...v, items: lines.map((l) => ({ name: l.name, product_id: l.product?.id ?? null, quantity: l.quantity, unit_cost: l.cost, sell_price: l.sell || 0, category: l.category })) });
    toast(`دخلت البضاعة للمخزون${v.supplier.trim() ? `. مجموع اللي إله هسا ${m(r.debt_now)}` : ""}`);
    onDone(); onClose();
  });
  return (
    <div className="modal-bg">
      <form className="modal purchase" role="dialog" aria-label="فاتورة شراء جديدة" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <header><span className="mark"><ShoppingCart size={22} /></span><div><h3>فاتورة شراء جديدة</h3><small>البضاعة بتدخل المخزون لما تحفظ</small></div><button type="button" className="ghost" aria-label="سكّر" onClick={close}><X size={20} /></button></header>
        <section className="buy-goods">
          <div className="who">
            <div className="find"><Search size={19} /><input ref={search} autoFocus autoComplete="off" aria-label="ضيف صنف" placeholder="اكتب اسم الصنف أو امسح الباركود" value={q} onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); enter(); } if (e.key === "Escape") setQ(""); }} /></div>
            {!!text && <div className="suggest">
              {found.map((p) => <button type="button" key={p.id} onClick={() => add(p)}><span className="mini"><Picture name={p.name} url={p.image_url} /></span><span className="long">{p.name}<small className="muted">عندك {p.quantity} · آخر تكلفة {m(p.cost_price)}</small></span></button>)}
              <button type="button" className="fresh" onClick={() => add(null)}><Plus size={18} /> صنف جديد: "{text}"</button>
            </div>}
          </div>
          {!lines.length && <div className="no-lines"><PackageOpen size={44} strokeWidth={1.4} /><b>لسا ما في أصناف</b><span className="muted">ابحث فوق أو امسح الباركود، وكل صنف بينزل هون</span></div>}
          <div ref={table} className="buy-rows">{lines.map((l) => (
            <div key={l.key} className="buy-row">
              <div className="mini"><Picture name={l.name} url={l.product?.image_url} /></div>
              <div className="name"><b>{l.name}</b>{l.product ? <small className="muted">عندك {l.product.quantity}، بيصيروا {l.product.quantity + l.quantity}</small>
                : <span className="new-kind"><span className="badge">جديد</span><input list="shop-categories" aria-label={`تصنيف ${l.name}`} placeholder="التصنيف" value={l.category} onChange={(e) => change(l.key, { category: e.target.value })} /></span>}</div>
              <div className="step"><button type="button" aria-label="زيد" onClick={() => change(l.key, { quantity: l.quantity + 1 })}><Plus size={14} /></button>
                <input required aria-label={`كمية ${l.name}`} inputMode="numeric" value={l.quantity || ""} onFocus={(e) => e.target.select()} onChange={(e) => change(l.key, { quantity: Number(e.target.value.replace(/\D/g, "")) })} />
                <button type="button" aria-label="نقّص" disabled={l.quantity <= 1} onClick={() => change(l.key, { quantity: l.quantity - 1 })}><Minus size={14} /></button></div>
              <label className="unit"><small>سعر الوحدة</small><input required type="number" min="0" step="0.01" value={l.cost} onChange={(e) => change(l.key, { cost: e.target.value })} /></label>
              <label><small>سعر البيع</small><input type="number" min="0" step="0.01" value={l.sell} onChange={(e) => change(l.key, { sell: e.target.value })} /></label>
              <b className="sum">{m(sum(l))}</b>
              <button type="button" className="ghost" aria-label={`شيل ${l.name}`} onClick={() => setLines(lines.filter((x) => x !== l))}><Trash2 size={17} /></button>
              <Offers compact productId={l.product?.id} name={l.name} cost={Number(l.cost)} />
            </div>
          ))}</div>
          <datalist id="shop-categories">{[...new Set(products?.map((p) => p.category))].map((c) => c && <option key={c} value={c} />)}</datalist>
        </section>
        <section className="buy-side">
          <Field label="المورد"><input list="shop-suppliers" autoComplete="off" placeholder="بدون مورد" {...bind("supplier")} /></Field>
          <datalist id="shop-suppliers">{suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist>
          {v.supplier.trim() && <small className="muted hint">{owner ? (owner.debt > 0 ? `إله من قبل ${m(owner.debt)}` : "ما إله إشي من قبل") : "مورد جديد، بينضاف مع الفاتورة"}</small>}
          <Field label="رقم الفاتورة"><input autoComplete="off" placeholder="بينحط لحاله" {...bind("invoice_no")} /></Field>
          <hr />
          <div className="total-line"><span>الإجمالي <small className="muted">({lines.reduce((n, l) => n + l.quantity, 0)} قطعة)</small></span><b>{m(total)}</b></div>
          <label className="total-line"><span>خصم الفاتورة</span><input type="number" min="0" max={total} step="0.01" placeholder="0" {...bind("discount")} /></label>
          {Number(v.discount) > 0 && <div className="total-line"><span>بعد الخصم</span><b>{m(after)}</b></div>}
          <label className="total-line"><span>المدفوع</span><input type="number" min="0" step="0.01" placeholder="0" {...bind("paid")} /></label>
          <div className="pay-quick"><button type="button" disabled={after <= 0} className={after > 0 && left === 0 ? "on" : ""} onClick={() => setV({ ...v, paid: String(after) })}>دفعنا كله</button><button type="button" className={after > 0 && !Number(v.paid) ? "on" : ""} onClick={() => setV({ ...v, paid: "" })}>كله دين</button></div>
          <div className={`left-box ${left > 0 ? "bad" : "good"}`}><span>{left > 0 ? "المتبقي للمورد" : left < 0 ? "دفعنا زيادة" : lines.length ? "مدفوعة كاملة" : "المتبقي"}</span><b>{m(Math.abs(left))}</b></div>
          <ErrorBox error={error} />
          <button className="primary sell" disabled={busy || !lines.length}>{busy ? "لحظة..." : "احفظ الفاتورة"}</button>
        </section>
      </form>
    </div>
  );
}

export function PurchaseDialog({ id, onClose, onChange }: { id: number; onClose: () => void; onChange: () => void }) {
  const m = useMoney();
  const { me } = useShop();
  const { data: b, error, reload } = useLoad(() => api.get<PurchaseBill>("/pos/purchases/" + id), [id]);
  const [back, setBack] = useState<Record<number, string> | null>(null);
  const [pay, setPay] = useState<string | null>(null);
  const { busy, error: failed, act } = useAction();
  const refresh = () => { reload(); onChange(); };
  const row = (label: string, value: string, tone = "") => <div className="total-line"><span>{label}</span><b className={tone}>{value}</b></div>;
  return (
    <Modal wide title={b ? `فاتورة شراء \u2068${b.invoice_no ?? `#${id}`}\u2069` : "فاتورة شراء"} onClose={onClose}>
      <ErrorBox error={error ?? failed} />
      {!b && !error && <Skeleton />}
      {b && <>
        <p className="muted">المورد: <b>{b.supplier}</b> · {when(b.created_at)}</p>
        {b.lines.length ? <div className="table-wrap"><table>
          <thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>المجموع</th>{back && <th>كم بدك ترجّع؟</th>}</tr></thead>
          <tbody>{byProduct(b.lines).map((r) => "head" in r ? <tr key={r.head} className="bill-group"><td colSpan={back ? 5 : 4}>{r.head}</td></tr> : (
            <tr key={r.line.id}><td className={r.inside ? "long bill-kind" : "long"}>{r.label}</td><td>{r.line.quantity}{r.line.returned > 0 && <small className="muted"> رجع {r.line.returned}</small>}</td><td>{m(r.line.unit_cost)}</td><td>{m(round(r.line.quantity * r.line.unit_cost))}</td>
              {back && <td><input type="number" min="0" max={r.line.quantity - r.line.returned} aria-label={`كم بدك ترجّع من ${r.line.name}`} value={back[r.line.id] ?? ""} placeholder="0" onChange={(e) => setBack({ ...back, [r.line.id]: e.target.value })} /></td>}</tr>
          ))}</tbody>
        </table></div> : <p className="muted">{b.note}</p>}
        <div className="card bill-sum">
          {row("الإجمالي", m(b.amount), "blue")}
          {b.returned > 0 && row("رجع للمورد", "\u200f-" + m(b.returned))}
          {b.discount > 0 && row("الخصم", "\u200f-" + m(b.discount))}
          {row("المدفوع", m(b.paid))}
          {row(b.left < 0 ? "إلنا عنده" : "المتبقي", m(Math.abs(b.left)), b.left > 0 ? "bad" : "good")}
        </div>
        {pay !== null && <form className="toolbar" onSubmit={(e) => { e.preventDefault(); void act(async () => { await api.post(`/pos/purchases/${id}/payment`, { amount: pay }); toast("انسجلت الدفعة"); setPay(null); refresh(); }); }}>
          <Field label="كم دفعنا؟"><input autoFocus required type="number" min="0.01" max={b.left} step="0.01" value={pay} onChange={(e) => setPay(e.target.value)} /></Field>
          <button className="primary" disabled={busy}>سجّل الدفعة</button><button type="button" onClick={() => setPay(null)}>تراجع</button>
        </form>}
        {pay === null && <div className="actions">{back ? <>
          <button className="primary" disabled={busy || !Object.values(back).some(Number)} onClick={() => act(async () => {
            const r = await api.post<{ total: number }>(`/pos/purchases/${id}/return`, { items: Object.entries(back).map(([line_id, quantity]) => ({ line_id, quantity })) });
            toast(`رجعت للمورد بقيمة ${m(r.total)}`); setBack(null); refresh();
          })}>رجّع للمورد</button><button onClick={() => setBack(null)}>تراجع</button></> : <>
          {b.left > 0 && <button className="primary" onClick={() => setPay(String(b.left))}><Banknote size={18} /> ادفع</button>}
          <button onClick={() => printPurchase(me!.shop, b)}><Printer size={18} /> اطبع</button>
          {b.lines.some((l) => l.returned < l.quantity) && <button onClick={() => setBack({})}><Undo2 size={18} /> إرجاع</button>}</>}</div>}
      </>}
    </Modal>
  );
}

function PaymentDialog({ suppliers, onClose, onDone }: { suppliers: Supplier[]; onClose: () => void; onDone: () => void }) {
  const m = useMoney();
  const { v, bind } = useForm({ supplier: "", amount: "", discount: "", note: "" });
  const { busy, error, act } = useAction();
  const picked = suppliers.find((s) => String(s.id) === v.supplier);
  return (
    <Modal title="دفعة للمورد" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void act(async () => { await api.post(`/pos/suppliers/${v.supplier}/payment`, { amount: v.amount, discount: v.discount, note: v.note || undefined }); toast("انسجلت الدفعة"); onDone(); onClose(); }); }}>
        <div className="form">
          <Field label="المورد"><select required {...bind("supplier")}><option value="">اختار</option>{[...suppliers].sort((a, b) => b.debt - a.debt).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Field label="دفعنا"><input required type="number" min="0.01" step="0.01" {...bind("amount")} /></Field>
          <Field label="خصم معها"><input type="number" min="0" step="0.01" {...bind("discount")} /></Field>
          <Field label="ملاحظة"><input {...bind("note")} /></Field>
        </div>
        {picked && <p className="sums">إله هسا <b>{m(picked.debt)}</b>، وبيضل <b>{m(round(picked.debt - Number(v.amount) - Number(v.discount)))}</b></p>}
        <p className="muted">إذا الدفعة على فاتورة معيّنة، افتح الفاتورة واكبس "ادفع".</p>
        <ErrorBox error={error} />
        <div className="actions"><button className="primary" disabled={busy}>سجّل الدفعة</button><button type="button" onClick={onClose}>إلغاء</button></div>
      </form>
    </Modal>
  );
}

export default function Purchases() {
  const m = useMoney();
  const [q, setQ] = useState("");
  const [range, setRange] = useState({ from: "", to: "" });
  const word = useSettled(q);
  const { data, error, reload } = useLoad(() => api.get<PurchaseRow[]>(`/pos/purchases?from=${range.from}&to=${range.to}&q=${encodeURIComponent(word)}`), [range, word]);
  const suppliers = useLoad(() => api.get<Supplier[]>("/pos/suppliers"));
  const [old, setOld] = useState(false);
  const [show, setShow] = useState<number | null>(null);
  const [voucher, setVoucher] = useState<string | null>(null);
  const [adding, setAdding] = useState<"bill" | "payment" | null>(null);
  const { busy, error: failed, act } = useAction();
  const refresh = () => { reload(); suppliers.reload(); };
  const bills = (data ?? []).filter((b) => b.kind === "purchase"), sum = (f: (b: PurchaseRow) => number) => m(round(bills.reduce((n, b) => n + f(b), 0)));
  return (
    <>
      <div className="toolbar"><h1>فواتير المشتريات</h1><span className="spacer" /><button onClick={() => setAdding("payment")}>+ دفعة للمورد</button><button className="primary" onClick={() => setAdding("bill")}>+ فاتورة جديدة</button></div>
      <div className="chips"><button className={old ? "" : "primary"} aria-pressed={!old} onClick={() => setOld(false)}>الفواتير</button><button className={old ? "primary" : ""} aria-pressed={old} onClick={() => setOld(true)}>سجل البرنامج القديم</button></div>
      <div className="toolbar bill-filter">
        <input placeholder={old ? "اسم المورد أو المنتج" : "اسم المورد أو رقم الفاتورة"} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="from-to"><Field label="من"><input type="date" max={range.to} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
        <Field label="إلى"><input type="date" min={range.from} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field></div>
        {(q || range.from || range.to) && <button onClick={() => { setQ(""); setRange({ from: "", to: "" }); }}>مسح الفلتر</button>}
      </div>
      {old ? <OldPurchases q={q} {...range} /> : <>
      <ErrorBox error={error ?? failed} />
      {!data && !error && <Skeleton />}
      {bills.length > 0 && <p className="muted">{bills.length} فاتورة، مجموعها <b>{sum((b) => b.amount)}</b>، والمدفوع عليها <b>{sum((b) => b.paid)}</b>{([["والخصم", "discount"], ["والمرتجع", "returned"]] as const).map(([label, key]) => bills.some((b) => b[key]) && <span key={key}>، {label} <b>{sum((b) => b[key])}</b></span>)}، والمتبقي <b>{sum((b) => b.left)}</b></p>}
      {data && !data.length && <p className="muted">ما في فواتير هون.</p>}
      <div className="bills">{data?.map((b) => b.kind === "purchase" ? (
        <div key={b.id} className="card bill">
          <button className="open" onClick={() => setShow(b.id)}>
            <span className="mark"><ShoppingCart size={22} /></span>
            <span className="what-in"><b><bdi>{b.invoice_no ?? `#${b.id}`}</bdi></b><span>{b.supplier}</span><small className="muted">{noteOf(b.note)}</small><small className="muted">{when(b.created_at)}</small></span>
            <span className="much"><b className="blue">{m(b.amount)}</b>{b.left > 0 ? <span className="badge warn">متبقي {m(b.left)}</span> : <span className="badge good">مدفوعة</span>}</span>
          </button>
          <button onClick={() => setVoucher(`/pos/purchases/${b.id}/paper`)}><Printer size={16} /> اطبع</button>
        </div>
      ) : (
        <div key={b.id} className="card bill">
          <span className="mark good"><Banknote size={22} /></span>
          <span className="what-in"><b>دفعة للمورد</b><span>{b.supplier}</span>{b.note && b.note !== "دفعة" && <small className="muted">{noteOf(b.note)}</small>}<small className="muted">{when(b.created_at)}</small></span>
          <span className="much"><b className="good">{m(b.amount)}</b>
            <button className="ghost" aria-label={`احذف دفعة ${b.supplier}`} disabled={busy} onClick={() => confirm(`حذف دفعة ${m(b.amount)} لـ${b.supplier}؟ للي انكتب بالغلط بس.`) && act(async () => { await api.del("/pos/supplier-payments/" + b.id); refresh(); })}><Trash2 size={16} /></button></span>
          <button onClick={() => setVoucher(`/pos/supplier-entries/${b.id}/voucher`)}><Printer size={16} /> السند</button>
        </div>
      ))}</div>
      </>}
      {voucher && <VoucherDialog url={voucher} onClose={() => setVoucher(null)} />}
      {show && <PurchaseDialog id={show} onClose={() => setShow(null)} onChange={refresh} />}
      {adding === "bill" && <NewPurchase suppliers={suppliers.data ?? []} onClose={() => setAdding(null)} onDone={refresh} />}
      {adding === "payment" && <PaymentDialog suppliers={suppliers.data ?? []} onClose={() => setAdding(null)} onDone={refresh} />}
    </>
  );
}
