import { useState } from "react";
import { Trash2 } from "lucide-react";
import { api } from "../api";
import { useShop } from "../shop";
import { ErrorBox, Field, Modal, Skeleton, toast, useForm, useLoad, useMoney } from "../ui";
import { round, useAction } from "./shared";
import type { Expense, Partner, PartnerEntry, TillHome, TillProduct } from "./types";

type Kind = "goods" | "cash" | "payment";
const KINDS = { goods: "بضاعة", cash: "كاش", topup: "شحن من برا", payment: "سدد" };

/** نفس بضاعة الكاشير (‎/pos/home‎): بالاسم أو الباركود */
function PickProduct({ onPick }: { onPick: (p: TillProduct) => void }) {
  const { data, error } = useLoad(() => api.get<TillHome>("/pos/home"));
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? data?.products.filter((p) => p.scan_code === q.trim() || p.barcode === q.trim() || words.every((w) => p.name.toLowerCase().includes(w))).slice(0, 8) : [];
  return (
    <div className="site-list">
      <input autoFocus placeholder="اكتب اسم المنتج أو امسح الباركود" aria-label="المنتج" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (found?.length === 1) onPick(found[0]); } }} />
      <ErrorBox error={error} />
      {!!words.length && data && !found?.length && <p className="muted">ما في منه بالمحل.</p>}
      <div className="site-rows">{found?.map((p) => <button type="button" key={p.id} onClick={() => onPick(p)}><span>{p.name}</span><small className="muted">موجود {p.quantity}</small></button>)}</div>
    </div>
  );
}

function EntryDialog({ partner, kind, onClose, onSaved }: { partner: Partner; kind: Kind; onClose: () => void; onSaved: () => void }) {
  const m = useMoney();
  const { v, setV, bind } = useForm({ amount: "", quantity: "1", note: "" });
  const short = !!useShop().me!.shop.sell_short;
  const [product, setProduct] = useState<TillProduct | null>(null);
  const { busy, error, act } = useAction();
  const title = { goods: `بضاعة أخذها ${partner.name}`, cash: `كاش أخذه ${partner.name} من الجارور`, payment: `${partner.name} سدد للمحل` }[kind];
  return (
    <Modal title={title} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void act(async () => { await api.post("/pos/partners/" + partner.id, { ...v, kind, product_id: product?.id }); toast("انحفظت"); onSaved(); }); }}>
        {kind === "goods" && (product ? <div className="spread"><b>{product.name}</b><button type="button" className="ghost" onClick={() => setProduct(null)}>غيّره</button></div> : <PickProduct onPick={setProduct} />)}
        {kind === "goods" && product && <Field label={`كم قطعة؟ موجود ${product.quantity}`}><input required type="number" min="1" max={short ? undefined : product.quantity} step="1" {...bind("quantity")} /></Field>}
        {(kind !== "goods" || product) && <>
          <Field label={kind === "goods" ? "المبلغ (فاضي = سعر التكلفة)" : "المبلغ"}><input autoFocus={kind !== "goods"} required={kind !== "goods"} type="number" min="0.01" step="0.01" {...bind("amount")} /></Field>
          {kind === "payment" && partner.balance > 0 && <button type="button" onClick={() => setV({ ...v, amount: String(partner.balance) })}>كل اللي عليه، {m(partner.balance)}</button>}
          <Field label="ملاحظة"><input {...bind("note")} /></Field>
          <ErrorBox error={error} />
          <div className="actions"><button className="primary" disabled={busy}>احفظ</button></div>
        </>}
      </form>
      {kind === "goods" && <p className="muted">بتنقص من المخزون، وما بتنحسب بيعة ولا ربح.</p>}
    </Modal>
  );
}

function PartnerCard({ partner: p, version, onSaved }: { partner: Partner; version: number; onSaved: () => void }) {
  const m = useMoney();
  const { data, error } = useLoad(() => api.get<Partner & { entries: PartnerEntry[] }>("/pos/partners/" + p.id), [p.id, version]);
  const [add, setAdd] = useState<Kind | null>(null);
  const { busy, error: failed, act } = useAction();
  const remove = (e: PartnerEntry) => confirm(`إلغاء ${KINDS[e.kind]} بقيمة ${m(e.amount)}؟`) && act(async () => {
    if (e.kind === "topup") await api.post("/pos/services/mark", { ops: [{ provider: e.provider, ref: e.ref }], partner: null });
    else await api.del("/pos/partner-entries/" + e.id);
    toast(e.kind === "goods" ? "انلغت، ورجعت البضاعة ع المخزون" : "انلغت"); onSaved();
  });
  return (
    <div className="card account">
      <div className="spread"><h3>{p.name}</h3><b className={`total ${p.balance > 0 ? "bad" : "good"}`}>{p.balance > 0 ? `عليه ${m(p.balance)}` : p.balance < 0 ? `إله ${m(-p.balance)}` : "ما عليه إشي"}</b></div>
      <div className="actions">
        <button onClick={() => setAdd("goods")}>أخذ بضاعة</button><button onClick={() => setAdd("cash")}>أخذ كاش</button><button className="primary" onClick={() => setAdd("payment")}>سدد</button>
      </div>
      <ErrorBox error={error ?? failed} />
      {!data && !error && <Skeleton />}
      {data && !data.entries.length && <p className="muted">لسا ما في حركات. الشحن من برا بينحط من جرد الخدمات.</p>}
      {!!data?.entries.length && <div className="table-wrap"><table>
        <thead><tr><th>التاريخ</th><th>شو</th><th>المبلغ</th><th></th></tr></thead>
        <tbody>{data.entries.map((e) => (
          <tr key={e.id ?? e.provider! + e.ref}><td title={e.local_date}>{Number(e.local_date.slice(8))}/{Number(e.local_date.slice(5, 7))}</td>
            <td><span className={`badge ${e.kind === "payment" ? "good" : ""}`}>{KINDS[e.kind]}</span> {e.name && <>{(e.quantity ?? 1) > 1 && `${e.quantity} × `}<bdi>{e.name}</bdi></>} {e.note && <b><bdi>{e.note}</bdi></b>} {e.phone && <small className="muted"><bdi>{e.phone}</bdi></small>}</td>
            <td className={e.kind === "payment" ? "good" : ""}>{e.kind === "payment" && "-"}{m(e.amount)}</td>
            <td className="acts"><button className="ghost" aria-label="إلغاء الحركة" disabled={busy} onClick={() => remove(e)}><Trash2 size={16} /></button></td></tr>
        ))}</tbody>
      </table></div>}
      {add && <EntryDialog partner={p} kind={add} onClose={() => setAdd(null)} onSaved={() => { setAdd(null); onSaved(); }} />}
    </div>
  );
}

function Expenses({ rows, today, owner, onSaved }: { rows: Expense[]; today: string; owner: string; onSaved: () => void }) {
  const m = useMoney();
  const { v, bind, reset } = useForm({ name: "", amount: "" });
  const [date, setDate] = useState("");
  const { busy, error, act } = useAction();
  return (
    <div className="card profits">
      <div className="spread"><h3>مصاريف المحل هالشهر</h3><b className="total">{m(round(rows.reduce((n, e) => n + e.amount, 0)))}</b></div>
      <p className="muted">بتنخصم كلها من حصة {owner} بتقرير المحل، ومش محسوبة دين على حسابه.</p>
      <form className="form expense" onSubmit={(e) => { e.preventDefault(); void act(async () => { await api.post("/pos/expenses", { ...v, date: date || today }); toast("انحفظ المصروف"); reset(); onSaved(); }); }}>
        <Field label="عن شو؟"><input required placeholder="كهربا، أجار، نت..." {...bind("name")} /></Field>
        <Field label="المبلغ"><input required type="number" min="0.01" step="0.01" {...bind("amount")} /></Field>
        <Field label="التاريخ"><input type="date" max={today} value={date || today} onChange={(e) => setDate(e.target.value)} /></Field>
        <div className="actions"><button className="primary" disabled={busy}>ضيف</button></div>
      </form>
      <ErrorBox error={error} />
      {rows.length ? <table><tbody>{rows.map((e) => <tr key={e.id}><td>{e.name}<small className="muted"> · {e.local_date}</small></td><td>{m(e.amount)}</td>
        <td><button className="ghost" aria-label={`احذف مصروف ${e.name}`} disabled={busy} onClick={() => confirm(`حذف مصروف ${e.name}؟`) && act(async () => { await api.del("/pos/expenses/" + e.id); onSaved(); })}><Trash2 size={16} /></button></td></tr>)}</tbody></table>
        : <p className="muted">ما في مصاريف هالشهر.</p>}
    </div>
  );
}

function Names({ partners, onSaved }: { partners: Partner[]; onSaved: () => void }) {
  const name = (role: Partner["role"]) => partners.find((p) => p.role === role)?.name ?? "";
  const { v, bind } = useForm({ owner: name("owner"), worker: name("worker") });
  const { busy, error, act } = useAction();
  return (
    <form className="card form" onSubmit={(e) => { e.preventDefault(); void act(async () => { await api.post("/pos/partners", v); toast("انحفظت الأسماء"); onSaved(); }); }}>
      <Field label="صاحب المحل (الثلثين، وعليه المصاريف)"><input required {...bind("owner")} /></Field>
      <Field label="اللي بيشتغل بالمحل (الثلث)"><input required {...bind("worker")} /></Field>
      <ErrorBox error={error} />
      <div className="actions"><button className="primary" disabled={busy}>احفظ الأسماء</button></div>
    </form>
  );
}

/** شو على كل واحد للمحل، ومصاريف المحل */
export default function Accounts() {
  const { data, error, reload } = useLoad(() => api.get<{ today: string; partners: Partner[]; expenses: Expense[] }>("/pos/partners"));
  const [version, setVersion] = useState(0);
  const [names, setNames] = useState(false);
  const saved = () => { setNames(false); reload(); setVersion((n) => n + 1); };
  return (
    <>
      <div className="toolbar"><h1>الحسابات والمصاريف</h1><span className="spacer" />{!!data?.partners.length && <button className="ghost" onClick={() => setNames(!names)}>عدّل الأسماء</button>}</div>
      <p className="muted">كل إشي أخذه الواحد من المحل على اسمه: شحن من برا، بضاعة بسعر التكلفة، وكاش من الجارور. بينخصم من حصته بقسمة الربح، وبيسدد كامل أو جزء.</p>
      <ErrorBox error={error} />
      {!data && !error && <Skeleton />}
      {data && (names || !data.partners.length) && <Names partners={data.partners} onSaved={saved} />}
      {data && <div className="grid cols-2">
        {data.partners.map((p) => <PartnerCard key={p.id} partner={p} version={version} onSaved={saved} />)}
        <Expenses rows={data.expenses} today={data.today} owner={data.partners.find((p) => p.role === "owner")?.name ?? "صاحب المحل"} onSaved={saved} />
      </div>}
    </>
  );
}
