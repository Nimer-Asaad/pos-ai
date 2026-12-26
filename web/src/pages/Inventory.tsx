import { Fragment, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, ChevronLeft, Trash2 } from "lucide-react";
import { Skeleton } from "../ui";
import { CleanSwitch, Upload, Picture, useClean } from "../Media";
import { VideoUpload } from "../VideoUpload";
import { useShop } from "../shop";
import { Offers } from "../till/Offers";
import { FindOne, FindsBar, FindsDialog, useFinds } from "../till/Finds";
import { FindTwin } from "../till/FindTwin";
import { KindsDialog } from "../till/Kinds";
import { SwapDialog, swapProduct } from "../till/Swap";
import { TwinDialog, TwinLine, type Twin } from "../till/Twins";
import { api } from "../api";
import type { Product } from "../types";
import { TAGS } from "../store/catalog";
import { Pager } from "../store/Pager";
import { brandOf, kindOf, tally } from "../store/facets";
import { ErrorBox, Table, Field, Modal, num, toast, useForm, useLoad, useMoney, TOUCH } from "../ui";

const PER_PAGE = 50;
/** الرئيسية و10 زيادة، نفس حد السيرفر */
const MAX_PHOTOS = 11;
/** التوفر بالترتيب اللي بتظهر فيه الأزرار */
const STATES = ["موجودة عندك", "خلصانة", "بمستودع الشركة", "إنت علّمتها غير متوفرة"];
const SEEN = ["ظاهرة", "مخفية"];
const TWINS = ["بتستنى جوابك", "نفس المنتج"];
const ALL = { supplier: "", brand: "", category: "", kind: "", state: "", seen: "", twin: "" };
const NOBODY = "ما كتبت من مين";
const EMPTY = { brand: "", name: "", category: "", cost_price: "", sell_price: "", quantity: "", notes: "", supplier: "", scan_code: "", about: "", kind: "" };

/** find: الكبسة اللي بتحفظ وبتدوّر صور وشرح */
function ProductForm({ product, shop, find, onDone }: { product?: Product; shop?: boolean; find: boolean; onDone: (id: number, find: boolean) => void }) {
  const { v, bind } = useForm(product ? {
    brand:product.brand||"", name: product.name, category: product.category || "",
    cost_price: String(product.cost_price), sell_price: String(product.sell_price), quantity: String(product.quantity), notes: product.notes || "", supplier: product.supplier || "", scan_code: product.scan_code || "", about: product.about || "", kind: product.kind || "",
  } : EMPTY);
  // أول صورة هي الرئيسية
  const [images,setImages]=useState<string[]>(()=>[...new Set([product?.image_url||"",...(product?.photos??[])])].filter(Boolean));
  const [video,setVideo]=useState<string|null>(product?.video??null);
  const [filming,setFilming]=useState(false);
  const [everyModel,setEveryModel]=useState(false);
  const models=product?.choices??1;
  const [online,setOnline]=useState(product?product.online!==0:!shop);
  const [tag,setTag]=useState(product?.tag||"");
  const [uploading,setUploading]=useState(false);
  const [err, setErr] = useState<string | null>(null);
  const clean = useClean();
  // بضاعة A to Z تاجرها معروف من النقل
  const imported = !!product && product.supplied !== null;
  const kinds = !!product && !imported && (product.choices > 1 || product.parent_id !== null);
  const suppliers = useLoad(() => api.get<{ id: number; name: string }[]>("/suppliers"), []);
  const save = async (look = false) => {
    const body = {
      image_url:images[0]||null, photos:images.slice(1), video, image_for_all:everyModel, online:Number(online), tag:tag||null, brand:v.brand||null, name: v.name, category: v.category || null, cost_price: num(v.cost_price) ?? 0,
      sell_price: num(v.sell_price) ?? 0, quantity: num(v.quantity) ?? 0, notes: v.notes || null, scan_code: v.scan_code,
      ...(imported ? {} : { supplier: v.supplier, about: v.about.trim() || null }),
      ...(kinds ? { kind: v.kind } : {}),
    };
    try {
      const { id } = product ? await api.patch<Product>(`/products/${product.id}`, body) : await api.post<Product>("/products", body);
      toast("✅ انحفظ"); onDone(id, look);
    } catch (e) { setErr((e as Error).message); }
  };
  const unready = uploading || filming || !v.name || (!!product?.parent_id && !v.kind.trim());
  return (
    <>
      <div className="form">
        {product?.parent_id ? <Field label={`اسم الصنف * (من ${product.card_name})`}><input {...bind("kind")} autoFocus={!TOUCH} /></Field>
          : <Field label="الاسم *"><input {...bind("name")} autoFocus={!TOUCH} /></Field>}
        {kinds && !product.parent_id && <Field label="اسم الصنف لهاي القطع (فاضي = عادي)"><input {...bind("kind")} /></Field>}
        {kinds && <p className="muted">الاسم الأساسي والتصنيف والماركة والشرح للمنتج كله. الكمية والسعر والصورة والباركود لهاد الصنف لحاله.</p>}
        <Field label="الماركة"><input {...bind("brand")}/></Field>
        <Field label={`صور المنتج (${images.length} من ${MAX_PHOTOS})`}>
          {images.length<MAX_PHOTOS?<Upload many={MAX_PHOTOS-images.length} clean={clean.on} onBusy={setUploading} onPhoto={async(photo)=>{const {url}=await api.post<{url:string}>("/photos",{photo});setImages((old)=>[...old,url]);}}/>:<span className="muted">وصلت أكثر إشي. احذف صورة مشان تضيف غيرها.</span>}
        </Field>
        <CleanSwitch {...clean} />
        {uploading&&<p className="muted">بجهّز الصورة...</p>}
        {!!images.length&&<div className="my-photos">
          {images.map((url,i)=><div key={url} className={i?"":"main"}>
            <Picture url={url}/>
            {i?<button type="button" onClick={()=>setImages([url,...images.filter((x)=>x!==url)])}>خليها الرئيسية</button>:<b>الرئيسية</b>}
            <button type="button" className="ghost" aria-label={`حذف صورة ${i+1}`} disabled={uploading} onClick={()=>setImages(images.filter((x)=>x!==url))}><Trash2 size={16}/></button>
          </div>)}
        </div>}
        {models>1&&!!images.length&&<label><input type="checkbox" checked={everyModel} onChange={e=>setEveryModel(e.target.checked)}/> الصورة الرئيسية لكل الموديلات الـ{models} <small className="muted">الصور الزيادة بتبين مع كل الموديلات.</small></label>}
        {!imported && <Field label="الشرح (بيبين للزبون لما تعرض المنتج)"><textarea rows={3} {...bind("about")} /></Field>}
        <div className="field"><span>فيديو المنتج (أول دقيقة منه، بيبين مع كل الموديلات)</span><VideoUpload video={video} onVideo={setVideo} onBusy={setFilming}/></div>
        <label><input type="checkbox" checked={online} onChange={e=>setOnline(e.target.checked)}/> اعرضه بالمتجر</label>
        <Field label="شارة بالمتجر (بتنحط على كل ألوان وموديلات المنتج)"><select value={tag} onChange={e=>setTag(e.target.value as typeof tag)}>
          <option value="">بدون</option>{Object.entries(TAGS).map(([k,label])=><option key={k} value={k}>{label}</option>)}
        </select></Field>
        <Field label="التصنيف"><input {...bind("category")} /></Field>
        <Field label="سعر التكلفة"><input type="number" {...bind("cost_price")} /></Field>
        <Offers productId={product?.id} name={v.name} cost={num(v.cost_price) ?? 0} />
        <Field label="سعر البيع"><input type="number" {...bind("sell_price")} /></Field>
        <Field label={product && product.supplied !== null ? "الكمية اللي عندك (بتقدر تتركها صفر)" : "الكمية"}><input type="number" {...bind("quantity")} /></Field>
        {!!product?.held&&<p className="muted">غيرها {product.held} محجوز لطلبات أونلاين.</p>}
        <Field label="الباركود (اكبس هون وامسحه بالسكانر)"><input dir="ltr" {...bind("scan_code")} /></Field>
        <Field label="من مين بتجيبه؟ (ما بيظهر للزبائن)">
          <input {...bind("supplier")} disabled={imported} list="suppliers" placeholder="اسم التاجر" />
        </Field>
        <datalist id="suppliers">{suppliers.data?.map((s) => <option key={s.id} value={s.name} />)}</datalist>
        <Field label="ملاحظات"><input {...bind("notes")} /></Field>
      </div>
      <ErrorBox error={err} />
      <div className="actions"><button className="primary" onClick={() => void save()} disabled={unready}>حفظ</button>
        {find && product && !imported && <button onClick={() => void save(true)} disabled={unready}>احفظ ودوّر صور وشرح</button>}</div>
      {find && !product && <p className="muted">إذا ما حطيت صورة أو شرح، بندوّر لحالنا بعد الحفظ وبتوافق إنت.</p>}
    </>
  );
}

/** shop = من وضع المحل: بيبلّش بالبضاعة الموجودة عندك، والمنتج الجديد بينزل مخفي عن الأونلاين */
export default function Inventory({ shop }: { shop?: boolean }) {
  const m = useMoney();
  const go = useNavigate();
  const {me,refresh}=useShop();
  const link=location.origin;
  const live=!!me!.shop.catalog_enabled;
  const [q, setQ] = useState("");
  const [mine, setMine] = useState(false);
  const { data, error, reload } = useLoad(() => api.get<Product[]>(`/products?limit=-1&q=${encodeURIComponent(q)}`), [q]);
  const mark = async (p: Product, whole = false, available = !!p.stopped) => {
    try {
      await api.post(`/products/${p.id}/availability`, { available, whole });
      toast(available ? "✅ شلت علامة غير متوفر" : "صار غير متوفر بالمتجر");
      reload();
    } catch (e) { toast((e as Error).message); }
  };
  const show = async (p: Product, online: boolean, whole = false) => {
    try {
      await api.post(`/products/${p.id}/online`, { online, whole });
      toast(online ? "✅ صار ظاهر للزباين" : "صار مخفي عن الزباين");
      reload();
    } catch (e) { toast((e as Error).message); }
  };
  const twins = useLoad(() => api.get<Twin[]>("/twins"), []);
  const [compare, setCompare] = useState<Twin | null>(null);
  // المنتج وزيّه عند المورد: السطر بيطلع تحت الاثنين
  const twinsBy = useMemo(() => {
    const by = new Map<number, Twin[]>();
    for (const t of twins.data ?? []) for (const id of [t.product_id, ...t.site.ids]) by.set(id, [...(by.get(id) ?? []), t]);
    return by;
  }, [twins.data]);
  const finds = useFinds();
  const [answering, setAnswering] = useState(false);
  const [seeking, setSeeking] = useState<number | null>(null);
  const saved = async (id: number, look: boolean, fresh: boolean) => {
    setEdit(null);
    reload();
    if (!finds.data?.able || !(look || fresh)) return;
    try {
      await api.post(look ? "/finds/ask" : "/finds/notice", { product_id: id });
      const f = await api.get<{ state: string } | null>(`/finds/of/${id}`);
      if (look || f?.state === "queued") setSeeking(id);
      finds.reload();
    } catch (e) { toast((e as Error).message); }
  };
  const [edit, setEdit] = useState<Product | "new" | null>(null);
  const [pick, setPick] = useState(shop ? { ...ALL, state: "موجودة عندك" } : ALL);
  // بضاعة Ovi تقليد، فما بتنحسب على الشركة اللي اسمها مكتوب عليها
  // منتج كل قطعه موزعة عالأصناف: سطر "عادي 0" ما إله لزوم، والتعديل عليه من "عدّل المنتج"
  const bases = useMemo(() => new Map((data || []).filter((p) => p.supplied === null && p.parent_id === null && p.choices > 1 && p.quantity === 0 && !p.held).map((p) => [p.card, p])), [data]);
  const facts = useMemo(() => (data || []).filter((p) => bases.get(p.card) !== p).map((p) => ({
    p, supplier: p.supplier || NOBODY, brand: p.supplier === "Ovi Mobile" ? "" : brandOf(p), category: p.category || "", kind: kindOf(p.card_name),
    seen: p.online === 0 ? "مخفية" : "ظاهرة",
    // الفلتر على منتجات المحل بس، مشان كل زوج يبين مرة
    twin: p.supplied !== null ? "" : twinsBy.get(p.id)?.some((t) => t.same === null) ? TWINS[0] : twinsBy.has(p.id) ? TWINS[1] : "",
    state: p.stopped ? "إنت علّمتها غير متوفرة" : p.quantity > 0 ? "موجودة عندك" : p.supplied ? "بمستودع الشركة" : "خلصانة",
  })), [data, bases, twinsBy]);
  const keys = Object.keys(ALL) as (keyof typeof ALL)[];
  const fits = (f: (typeof facts)[number], skip?: keyof typeof ALL) => (!mine || f.p.supplied === null) && keys.every((k) => k === skip || !pick[k] || f[k] === pick[k]);
  // كل منتج مرة وحدة، ومعه أصنافه اللي بتناسب البحث والفلتر
  const groups = useMemo(() => {
    const byCard = new Map<string, Product[]>();
    for (const f of facts) if (fits(f)) byCard.set(f.p.card, [...(byCard.get(f.p.card) ?? []), f.p]);
    return [...byCard.values()];
  }, [facts, mine, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const pages = Math.max(1, Math.ceil(groups.length / PER_PAGE));
  const [wanted, setPage] = useState(1);
  const page = Math.min(wanted, pages);
  // بحث أو فلتر جديد بيبلّش من أول صفحة، والحفظ والحذف بيخلّوك مكانك
  useEffect(() => setPage(1), [q, mine, pick]);
  const turn = (n: number) => { setPage(n); window.scrollTo(0, 0); };
  const count = groups.reduce((n, g) => n + g.length, 0);
  /** كم منتج (مش صنف) لكل قيمة */
  const cardsBy = (k: keyof typeof ALL) => tally([...new Map(facts.filter((f) => fits(f, k)).map((f) => [f.p.card + "|" + f[k], f[k]])).values()]);
  const bySource = new Map(cardsBy("supplier"));
  // كل التجار بضلوا ظاهرين حتى لو عددهم صفر مع باقي الفلاتر
  const sources = tally(facts.map((f) => f.supplier)).map(([v]): [string, number] => [v, bySource.get(v) ?? 0]);
  const shownNow = groups.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  // اللي ملاحظته "للفرز" لسا ما انعرف أصلي أو تقليد، فبينعرض لحاله بس
  const hiddenGroups = shownNow.map((g) => g.filter((p) => p.online === 0)).filter((g) => g.length);
  const ready = hiddenGroups.map((g) => g.filter((p) => !p.notes?.includes("للفرز"))).filter((g) => g.length);
  const [showing, setShowing] = useState(false);
  const showPage = async () => {
    const left = hiddenGroups.length - ready.length, free = ready.filter((g) => g.every((p) => !(p.sell_price > 0))).length;
    if (!confirm([`عرض ${ready.length} منتج من هاي الصفحة للزباين؟`, left && `${left} للفرز بضلوا مخفيين.`, free && `${free} منهم بدون سعر.`, "بتقدر ترجّعها من سجل العمليات."].filter(Boolean).join("\n"))) return;
    setShowing(true);
    try {
      await api.post("/products/show", { ids: ready.flatMap((g) => [...g, ...(bases.has(g[0].card) ? [bases.get(g[0].card)!] : [])]).map((p) => p.id) });
      toast(`✅ صار ${ready.length} منتج ظاهر للزباين`);
      reload();
    } catch (e) { toast((e as Error).message); }
    setShowing(false);
  };
  const [swap, setSwap] = useState<Product | null>(null);
  const [adding, setAdding] = useState<Product | null>(null);
  const [finding, setFinding] = useState<Product | null>(null);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  // البحث اللي بيلاقي موديل أو كم موديل من المنتج بيفتحه لحاله
  const isOpen = (g: Product[]) => opened[g[0].card] ?? (g.length < g[0].choices - (bases.has(g[0].card) ? 1 : 0) && g.length <= 5);
  const range = (values: number[]) => {
    const real = values.filter((v) => v > 0);
    if (!real.length) return "";
    const low = Math.min(...real), high = Math.max(...real);
    return low === high ? m(low) : `${m(low)} - ${m(high)}`;
  };
  const profits = (g: Product[]) => {
    const list = g.filter((p) => p.sell_price > 0 && p.cost_price > 0).map((p) => p.sell_price - p.cost_price);
    if (!list.length) return "—";
    const low = Math.min(...list), high = Math.max(...list);
    return low === high ? m(low) : `${m(low)} - ${m(high)}`;
  };
  const remove = async (p: Product, whole = false) => {
    if (!confirm(whole ? `حذف "${p.card_name}" كله من المتجر، بكل موديلاته الـ${p.choices}؟` : `حذف "${p.name}" من المتجر؟`)) return;
    try {
      await api.del(`/products/${p.id}${whole ? "?whole=1" : ""}`);
      reload();
    } catch (e) { toast((e as Error).message); }
  };
  // الزر جنب الاسم مشان يبين ع التلفون بدون ما تسحب الجدول
  const unhide = (text: string, act: () => void) => <><span className="badge warn">مخفي</span><button className="models" onClick={(e) => { e.stopPropagation(); act(); }}>{text}</button></>;
  const label = (p: Product) => <>{p.online === 0 && unhide("اعرضه للزباين", () => void show(p, true))}{p.tag && <span className="badge good">{TAGS[p.tag]}</span>}</>;
  const from = (p: Product) => <small className="muted from">{p.supplier ? `من: ${p.supplier}` : NOBODY}</small>;
  const photo = (url: string | null, name: string) => url && <div className="mini"><Picture name={name} url={url} /></div>;
  const single = (p: Product, inside = false) => (
    <tr key={p.id} className={inside ? "clickable model" : "clickable"} onClick={() => setEdit(p)}>
      <td className="wide">{photo(p.image_url, p.name)}{inside ? p.model || p.name : p.name} {label(p)}{!inside && from(p)}{!inside && twinLines([p])}</td><td>{!inside && p.category}</td>
      <td>{p.held > 0 && p.quantity > 0 && <small className="muted from">و{p.held} محجوز لطلبات</small>}{p.stopped ? <span className="badge bad">غير متوفر (إنت علّمته)</span> : p.quantity > 0 ? <span className="badge good">عندك {p.quantity}</span> : p.quantity < 0 ? <span className="badge warn">انباع {-p.quantity} زيادة، بده عدّ</span> : p.held ? <span className="badge warn">محجوز</span> : p.supplied ? <span className="badge">بمستودع الشركة</span> : <span className="badge bad">غير متوفر</span>}</td>
      <td>{m(p.cost_price)}</td><td>{p.sell_price > 0 ? m(p.sell_price) : <span className="badge warn">بدون سعر</span>}{p.site_price !== null && p.site_price !== p.sell_price && <small className="muted from">بموقع {p.supplier ?? "المورد"} هسا {m(p.site_price)}</small>}</td>
      <td>{p.sell_price > 0 && p.cost_price > 0 ? m(p.sell_price - p.cost_price) : "—"}</td>
      <td className="acts">
        <button onClick={(e) => { e.stopPropagation(); void mark(p); }}>{p.stopped ? "رجّعه متوفر" : "غير متوفر"}</button>
        {p.online !== 0 && <button onClick={(e) => { e.stopPropagation(); void show(p, false); }}>اخفيه</button>}
        {p.supplied === null && !inside && <button onClick={(e) => { e.stopPropagation(); setAdding(p); }}>+ أصناف</button>}
        {p.supplied === null && !twinsBy.get(p.id)?.some((t) => t.same) && <button onClick={(e) => { e.stopPropagation(); setFinding(p); }}>زيّه عند المورد</button>}
        {shop && p.supplied === null && (p.choices === 1 || p.parent_id !== null) && <button onClick={(e) => { e.stopPropagation(); setSwap(p); }}>بدّله</button>}
        <button className="danger" onClick={(e) => { e.stopPropagation(); void remove(p); }}>حذف</button>
      </td>
    </tr>
  );
  const grouped = (g: Product[]) => {
    const p = g[0], open = isOpen(g), own = p.supplied === null;
    const root = bases.get(p.card), choices = p.choices - (root ? 1 : 0);
    const stopped = g.every((x) => x.stopped), hidden = g.every((x) => x.online === 0), ready = g.filter((x) => !x.stopped && (x.quantity > 0 || x.supplied)).length;
    const toggle = () => setOpened({ ...opened, [p.card]: !open });
    const part = g.length < choices;
    const sure = () => !part || confirm(`التغيير على كل موديلات "${p.card_name}" الـ${choices}، مش بس الظاهر هون. تمام؟`);
    return (
      <Fragment key={p.card}>
        <tr className="clickable" onClick={toggle}>
          <td className="wide">
            {photo(g.find((x) => x.image_url)?.image_url ?? null, p.card_name)}{p.card_name}{" "}
            <button className="models" aria-expanded={open} onClick={(e) => { e.stopPropagation(); toggle(); }}>
              {part ? `${g.length} من ${choices}` : choices} {own ? (choices === 1 ? "صنف" : "أصناف") : "موديل"} {open ? <ChevronDown size={15} /> : <ChevronLeft size={15} />}
            </button>
            {own && !open && <small className="muted from">{g.slice(0, 8).map((x) => `${(x.model || x.name).replace(/ /g, "\u00a0")}:\u00a0\u2066${x.quantity}\u2069`).join(" · ")}{g.length > 8 && ` · و${g.length - 8} غيرهم`}</small>}
            {p.tag && <span className="badge good">{TAGS[p.tag]}</span>}{hidden && unhide("اعرضه كله للزباين", () => { if (pick.seen || sure()) void show(p, true, true); })}{from(p)}{twinLines(g)}
          </td>
          <td>{p.category}</td>
          <td>{stopped ? <span className="badge bad">غير متوفر (إنت علّمته)</span> : own && ready ? <span className="badge good">عندك {g.reduce((n, x) => n + Math.max(0, x.quantity), 0)}</span> : ready === g.length ? <span className="badge good">كله متوفر</span> : ready ? <span className="badge">متوفر {ready} من {g.length}</span> : <span className="badge bad">غير متوفر</span>}</td>
          <td>{range(g.map((x) => x.cost_price)) || "—"}</td><td>{range(g.map((x) => x.sell_price)) || <span className="badge warn">بدون سعر</span>}</td>
          <td>{profits(g)}</td>
          <td className="acts">
            {own && <button onClick={(e) => { e.stopPropagation(); setAdding(p); }}>+ أصناف</button>}
            {root && <button onClick={(e) => { e.stopPropagation(); setEdit(root); }}>عدّل المنتج</button>}
            <button onClick={(e) => {
              e.stopPropagation();
              if (sure()) void mark(p, true, stopped);
            }}>{stopped ? "رجّعه كله متوفر" : "كله غير متوفر"}</button>
            {!hidden && <button onClick={(e) => { e.stopPropagation(); if (sure()) void show(p, false, true); }}>اخفيه كله</button>}
            <button className="danger" onClick={(e) => { e.stopPropagation(); void remove(p, true); }}>حذف الكل</button>
          </td>
        </tr>
        {open && g.map((x) => single(x, true))}
      </Fragment>
    );
  };
  /** كل زوج مرة وحدة تحت المنتج، حتى لو إله كم لون */
  const twinLines = (list: Product[]) => [...new Set(list.flatMap((p) => twinsBy.get(p.id) ?? []))].map((t) =>
    <TwinLine key={`${t.product_id}|${t.card}|${t.model}`} twin={t} mine={list[0].supplied === null} onOpen={() => setCompare(t)} />);
  const chips = (k: "state" | "seen" | "twin", title: string, values: string[]) => {
    const by = new Map(cardsBy(k));
    return (
      <div className="chips sources" role="group" aria-label={title}>
        <b>{title}:</b>
        {["", ...values].map((v) => (
          <button key={v} aria-pressed={pick[k] === v} className={pick[k] === v ? "primary" : ""} onClick={() => setPick(k === "twin" && v ? { ...ALL, twin: v } : { ...pick, [k]: v })}>
            {v || "الكل"} ({v ? by.get(v) ?? 0 : new Set(facts.filter((f) => fits(f, k)).map((f) => f.p.card)).size})
          </button>
        ))}
      </div>
    );
  };
  const facet = (k: keyof typeof ALL, label: string, all: string) => (
    <select aria-label={label} value={pick[k]} onChange={(e) => setPick({ ...pick, [k]: e.target.value })}>
      <option value="">{all}</option>
      {pick[k] && !facts.some((f) => f[k] === pick[k] && fits(f)) && <option value={pick[k]}>{pick[k]} (0)</option>}
      {cardsBy(k).map(([v, n]) => <option key={v} value={v}>{v} ({n})</option>)}
    </select>
  );
  return (
    <>
      <div className="toolbar">
        <h1>📦 المنتجات</h1><span className="spacer" />
        <input placeholder="بحث بالاسم أو التصنيف أو الباركود" value={q} onChange={(e) => setQ(e.target.value)} />
        <label><input type="checkbox" style={{ width: "auto" }} checked={mine} onChange={(e) => setMine(e.target.checked)} /> اللي ضفتها أنا بس</label>
        {shop && <button onClick={() => go("/shop/count")}>جرد وصور</button>}
        <button className="primary" onClick={() => setEdit("new")}>+ منتج جديد</button>
      </div>
      {!shop && <div className="toolbar">
        <button onClick={async()=>{
          if(!confirm(live?"إغلاق المتجر؟ الزبائن ما رح يقدروا يشوفوا المنتجات.":"فتح المتجر للزبائن؟"))return;
          try {await api.patch("/shop",{catalog_enabled:Number(!live)});await refresh()} catch(e){toast((e as Error).message)}
        }}>{live?"إغلاق المتجر":"فتح المتجر"}</button>
        {live&&<><a target="_blank" rel="noreferrer" href={"/store/"+me!.shop.id}>افتح المتجر ↗</a><button onClick={()=>navigator.clipboard.writeText(link).then(()=>toast("تم نسخ الرابط")).catch(()=>prompt("انسخ الرابط",link))}>نسخ رابط المتجر</button></>}
      </div>}
      <FindsBar finds={finds} onOpen={() => setAnswering(true)} />
      {chips("seen", "عند الزباين", SEEN)}
      {chips("state", "التوفر", STATES)}
      {!!twins.data?.length && chips("twin", "زيّه عند المورد", TWINS)}
      <div className="chips sources" role="group" aria-label="من وين البضاعة">
        <b>من وين:</b>
        {[["", new Set(facts.filter((f) => fits(f, "supplier")).map((f) => f.p.card)).size] as [string, number], ...sources].map(([v, n]) => (
          <button key={v} aria-pressed={pick.supplier === v} className={pick.supplier === v ? "primary" : ""} onClick={() => setPick({ ...pick, supplier: v })}>{v || "الكل"} ({n})</button>
        ))}
      </div>
      <div className="toolbar picks">
        {facet("brand", "الشركة", "كل الشركات")}
        {facet("category", "التصنيف", "كل التصنيفات")}
        {facet("kind", "النوع", "كل الأنواع")}
        {Object.values(pick).some(Boolean) && <button onClick={() => setPick(ALL)}>مسح الفلتر</button>}
      </div>
      <p className="muted">{groups.length} منتج، فيهم {count} موديل ولون. اكبس على المنتج لتشوف موديلاته.{pages > 1 && ` صفحة ${page} من ${pages}.`}</p>
      {!!hiddenGroups.length && <div className="toolbar">
        {!!ready.length && <button className="primary" disabled={showing} onClick={() => void showPage()}>اعرض كل اللي بالصفحة للزباين ({ready.length})</button>}
        {hiddenGroups.length > ready.length && <span className="muted">{hiddenGroups.length - ready.length} للفرز، اعرضهم واحد واحد بعد ما تتأكد منهم.</span>}
      </div>}
      <Pager page={page} pages={pages} turn={turn} />
      <ErrorBox error={error} />
      {!data&&!error&&<Skeleton/>}
      <Table className="goods" head={["الاسم", "التصنيف", "التوفر", "التكلفة", "البيع", "الربح", ""]}>
            {shownNow.map((g) => g[0].choices > 1 ? grouped(g) : single(g[0]))}
          </Table>
      <Pager page={page} pages={pages} turn={turn} />
      {edit && (
        <Modal title={edit === "new" ? "منتج جديد" : `تعديل: ${edit.name}`} onClose={() => setEdit(null)}>
          <ProductForm shop={shop} product={edit === "new" ? undefined : edit} find={!!finds.data?.able} onDone={(id, look) => void saved(id, look, edit === "new")} />
        </Modal>
      )}
      {adding && <KindsDialog product={adding} stock={data?.find((p) => p.id === (adding.parent_id ?? adding.id))?.quantity ?? 0} onClose={() => setAdding(null)} onDone={() => { setAdding(null); setOpened({ ...opened, [adding.card]: true }); reload(); }} />}
      {answering && finds.data && <FindsDialog finds={finds.data.ready} onChange={() => { finds.reload(); reload(); }} onClose={() => setAnswering(false)} />}
      {seeking && <FindOne productId={seeking} onChange={reload} onClose={() => { setSeeking(null); finds.reload(); }} />}
      {finding && <FindTwin product={finding} onClose={() => setFinding(null)} onDone={() => { setFinding(null); twins.reload(); }} />}
      {compare && <TwinDialog twins={twins.data ?? []} first={compare} onChange={twins.reload} onClose={() => setCompare(null)} />}
      {swap && <SwapDialog product={{ id: swap.id, name: swap.name, price: swap.sell_price, quantity: swap.quantity, image_url: swap.image_url }} onClose={() => setSwap(null)}
        onSwap={async (into) => { await swapProduct(swap.id, into); setSwap(null); toast(`صار "${into.name}"`); reload(); }} />}
    </>
  );
}
