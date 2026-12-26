import { useEffect, useState } from "react";
import { HandCoins, Package, ReceiptText, ShoppingCart, Smartphone, TrendingUp, Users, Wallet, Wrench } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorBox, Skeleton, Stat, useLoad, useMoney } from "../ui";
import { Period, TopSold, type Range } from "./Period";
import { METHODS, round } from "./shared";
import type { Expense, Report } from "./types";

/** حصة واحد من الربح: الباقي إله، وتحته من وين طلع */
function Share({ name, part, share, took, paid, expenses, left }: { name: string; part: string; share: number; took: number; paid: number; expenses?: Expense[]; left: number }) {
  const m = useMoney();
  const spent = round((expenses ?? []).reduce((n, e) => n + e.amount, 0)), taken = round(took - paid);
  const width = (n: number) => ({ width: `${share > 0 ? Math.min(100, Math.max(0, (n / share) * 100)) : 0}%` });
  return (
    <div className="card share">
      <div className="spread"><h3>{name}</h3><span className="badge">{part}</span></div>
      <small className="muted">الباقي إله</small>
      <b className={`share-left ${left < 0 ? "bad" : "good"}`}>{m(left)}</b>
      <div className="share-bar" aria-hidden><i className="left" style={width(left)} /><i className="taken" style={width(taken)} /><i className="spent" style={width(spent)} /></div>
      <dl>
        <div><dt>حصته</dt><dd>{m(share)}</dd></div>
        <div><dt><i className="taken" />{taken < 0 ? "سدد زيادة" : "أخذ من المحل"}{took > 0 && paid > 0 && <small className="muted">أخذ {m(took)} وسدد {m(paid)}</small>}</dt><dd className={taken > 0 ? "bad" : ""}>{taken < 0 ? "+" : taken > 0 ? "-" : ""}{m(Math.abs(taken))}</dd></div>
        {expenses && <div><dt><i className="spent" />مصاريف المحل</dt><dd className={spent > 0 ? "bad" : ""}>{spent > 0 && "-"}{m(spent)}</dd></div>}
      </dl>
      {!!expenses?.length && <details><summary>شو المصاريف؟ ({expenses.length})</summary><table><tbody>{expenses.map((e) => <tr key={e.id}><td>{e.name}<small className="muted"> · {e.local_date}</small></td><td>{m(e.amount)}</td></tr>)}</tbody></table></details>}
      <Link to="/shop/accounts">شوف الحسابات ←</Link>
    </div>
  );
}

/** تقارير المحل بس. الأونلاين إله صفحته (OnlineReport) */
export default function Reports() {
  const m = useMoney();
  const [range, setRange] = useState<Range | null>(null);
  const { data: r, error, reload } = useLoad(() => api.get<Report>(`/pos/report${range ? `?from=${range.from}&to=${range.to}` : ""}`), [range]);
  const row = (label: string, value: number, note?: string) => <tr><td>{label}{note && <small className="muted"> · {note}</small>}</td><td className={value < 0 ? "bad" : ""}>{m(value)}</td></tr>;
  // التقرير المفتوح بيتحدث لحاله: لما ترجع عليه، وكل دقيقة
  useEffect(() => {
    const fresh = () => { if (!document.hidden) reload(); };
    const timer = setInterval(fresh, 60_000);
    document.addEventListener("visibilitychange", fresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", fresh); };
  }, [reload]);
  return (
    <>
      <div className="toolbar"><h1>تقارير المحل</h1></div>
      {r && <Period r={r} onPick={setRange} />}
      <ErrorBox error={error} />
      {!r && !error && <Skeleton />}
      {r && (
        <>
          <div className="stats metrics nine">
            <Stat label="إجمالي المبيعات" value={<><ShoppingCart />{m(r.shop.total)}</>} />
            <Stat label="ربح البيع والخدمات" value={<><Wallet />{m(round(r.shop.profit + r.services.profit + r.supplier_discounts))}</>} />
            <Stat label="أرباح الصيانة" value={<><Wrench />{m(r.repairs)}</>} />
            <Stat label="الربح الجانبي" value={<><HandCoins />{m(r.side)}</>} />
            <Stat label="جميع الأرباح" value={<><TrendingUp />{m(r.total)}</>} />
            <Stat label={`الثلث، ${r.split.worker}`} value={<><Users />{m(r.split.third)}</>} />
            <Stat label="أجهزة الصيانة عنا هسا" value={<><Smartphone />{r.repairs_open}</>} />
            <Stat label="رأس مال القطع المسحوبة" value={<><Package />{m(r.parts_cost)}</>} />
            <Stat label="عدد الفواتير" value={<><ReceiptText />{r.shop.count}</>} />
          </div>
          <div className="shares">
            <Share name={r.split.worker} part="ثلث الربح" share={r.split.third} left={r.split.worker_left} {...r.split.taken.worker} />
            <Share name={r.split.owner} part="ثلثين الربح" share={r.split.two_thirds} left={r.split.owner_left} expenses={r.split.expenses} {...r.split.taken.owner} />
          </div>
          <div className="grid cols-2">
            <div className="card profits">
              <h3>من وين الأرباح</h3>
              <table><tbody>
                {row("البضاعة", r.shop.profit, `${r.shop.count} فاتورة بقيمة ${m(r.shop.total)}`)}
                {row("الصيانة", r.repairs, "الجاهز واللي تسلّم، حسب يوم الاستلام")}
                {row("الخدمات", r.services.profit, `${r.services.count} عملية بقيمة ${m(r.services.amount)}`)}
                {row("الربح الجانبي", r.side)}
                {row("خصومات الموردين", r.supplier_discounts)}
              </tbody></table>
              <div className="total-line"><span>جميع الأرباح</span><span className="total good">{m(r.total)}</span></div>
            </div>
            <div className="card"><h3>الدفع بالمحل والصيانة</h3><table><tbody>
              {Object.entries(r.methods).map(([k, n]) => <tr key={k}><td>{METHODS[k] ?? k}</td><td>{m(n)}</td></tr>)}
              {row("خصومات على الزبائن", r.shop.discount)}{row("انباع بالدين", r.shop.unpaid)}
            </tbody></table></div>
            <div className="card"><h3>الوضع هسا</h3><table><tbody>
              {row("ديون على الزبائن", r.customers_owe)}{row("علينا للموردين", r.suppliers_owed)}{row("البضاعة بسعر التكلفة", r.stock.cost_value, `${r.stock.units} قطعة`)}{row("البضاعة بسعر البيع", r.stock.sell_value)}
            </tbody></table></div>
            {!!r.providers.length && <div className="card"><h3>الخدمات حسب النوع</h3><table><tbody>{r.providers.map((p) => <tr key={p.name}><td>{p.name} <small className="muted">{p.count}</small></td><td>{m(p.amount)}</td><td className="good">{m(p.profit)}</td></tr>)}</tbody></table></div>}
            <TopSold rows={r.top} />
          </div>
        </>
      )}
    </>
  );
}
