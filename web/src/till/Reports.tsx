import { useState } from "react";
import { HandCoins, Package, ReceiptText, ShoppingCart, Smartphone, TrendingUp, Users, Wallet, Wrench } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorBox, Skeleton, Stat, useLoad, useMoney } from "../ui";
import { Period, TopSold, type Range } from "./Period";
import { METHODS, round } from "./shared";
import type { Report } from "./types";

/** تقارير المحل بس. الأونلاين إله صفحته (OnlineReport) */
export default function Reports() {
  const m = useMoney();
  const [range, setRange] = useState<Range | null>(null);
  const { data: r, error } = useLoad(() => api.get<Report>(`/pos/report${range ? `?from=${range.from}&to=${range.to}` : ""}`), [range]);
  const row = (label: string, value: number, note?: string) => <tr><td>{label}{note && <small className="muted"> · {note}</small>}</td><td className={value < 0 ? "bad" : ""}>{m(value)}</td></tr>;
  // سدد أكثر ما أخذ بهاي الفترة: الفرق بيرجعله
  const taken = ({ took, paid }: Report["split"]["taken"]["owner"]) => (took > 0 || paid > 0) && row(took >= paid ? "أخذ من المحل" : "سدد للمحل", round(paid - took), took > 0 && paid > 0 ? `أخذ ${m(took)} وسدد ${m(paid)}` : undefined);
  const left = (name: string, value: number) => <div className="total-line"><span>الباقي لـ{name}</span><span className={`total ${value < 0 ? "bad" : "good"}`}>{m(value)}</span></div>;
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
            <div className="card profits">
              <h3>قسمة الربح</h3>
              <table><tbody>
                {row(r.split.worker, r.split.third, "الثلث")}
                {taken(r.split.taken.worker)}
              </tbody></table>
              {left(r.split.worker, r.split.worker_left)}
              <table><tbody>
                {row(r.split.owner, r.split.two_thirds, "الثلثين")}
                {r.split.expenses.map((e) => <tr key={e.id}><td>{e.name}<small className="muted"> · مصروف {e.local_date}</small></td><td className="bad">-{m(e.amount)}</td></tr>)}
                {taken(r.split.taken.owner)}
              </tbody></table>
              {left(r.split.owner, r.split.owner_left)}
              <p className="muted">اللي أخذه كل واحد بهاي الفترة بينخصم من حصته. المصاريف كلها من حصة {r.split.owner}. {r.split.spent > 0 ? `مجموعها ${m(r.split.spent)}. ` : "ما في مصاريف بهاي الفترة. "}<Link to="/shop/accounts">سجّل مصروف أو شوف الحسابات ←</Link></p>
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
