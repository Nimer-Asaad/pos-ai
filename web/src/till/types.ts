/** شكل ردود ‎/api/pos/...‎ (server/src/shop-api.js). المبالغ بالشيكل. */
import type { Told } from "../types";

export interface TillProduct { id: number; name: string; category: string | null; sell_price: number; cost_price: number; quantity: number; scan_code: string | null; barcode: string | null; image_url: string | null;
  /** family = المنتج اللي الصنف منه. المنتج بدون أصناف family هو رقمه */
  kind: string | null; family: number; family_name: string | null }
export interface Person { name: string | null; phone: string; debt: number }
export interface TillHome { today: string; products: TillProduct[]; best: number[]; /** كم منتج انباع منه أكثر من الكمية المكتوبة */ short: number; customers: Person[]; moving: number }
export interface Service {
  id: number; provider: string | null; category: string; amount: number; profit: number; note: string | null; reference: string | null;
  customer_name: string | null; status: "done" | "reversed"; created_at: string; sale_id: number | null; old_id: string | null;
}
export interface SaleRow {
  id: number; total: number; profit: number; paid: number; discount: number; customer_name: string | null; customer_phone: string | null;
  payment_method: string; source: string; repair_id: number | null; created_at: string; local_date: string; online: boolean; old_id: string | null; summary?: string;
}
export interface Sale extends SaleRow {
  items: { id: number; product_id: number | null; name: string; quantity: number; unit_price: number }[];
  services: Service[]; debt: number; services_debt: number;
  returns: { id: number; items: { name: string; quantity: number; unit_price: number }[]; refund: number; cash: number; created_at: string }[];
}
export interface Receipt {
  sale: Sale | null; services: Service[]; total: number; paid: number; change: number; owed: number;
  customer_name: string | null; customer_phone: string | null; low: { name: string; quantity: number }[];
}
export interface Debt {
  id: number; source_type: "sale" | "repair" | "service" | "manual"; source_id: number | null; amount: number; paid: number; remaining: number;
  note: string | null; due_date: string | null; settled: 0 | 1; created_at: string;
}
export interface Profile {
  phone: string; name: string | null; debts: Debt[]; sales: SaleRow[]; repairs: Repair[];
  payments: { id: number; amount: number; created_at: string }[];
}
export interface Supplier { id: number; name: string; phone: string | null; address: string | null; debt: number }
export interface Entry {
  id: number; kind: "purchase" | "payment" | "discount" | "return" | "adjust"; amount: number; note: string | null; local_date: string; invoice_id: number | null; invoice_no: string | null;
  lines: PurchaseLine[];
}
export interface PurchaseLine { id: number; product_id: number; name: string; product: string | null; kind: string | null; quantity: number; unit_cost: number; returned: number }
/** فاتورة شراء، أو دفعة للمورد مش على فاتورة */
export interface PurchaseRow {
  id: number; kind: "purchase" | "payment"; amount: number; note: string | null; local_date: string; created_at: string; invoice_no: string | null;
  supplier_id: number; supplier: string; paid: number; discount: number; returned: number; left: number;
}
export interface PurchaseBill extends PurchaseRow { lines: PurchaseLine[] }
/** مرتجع بداله قطع. left = لسا ما وصل بداله */
export interface SwapReturn { id: number; name: string; quantity: number; left: number; reason: string | null; local_date: string }
export interface Account { supplier: Supplier; debt: number; swaps: SwapReturn[]; entries: Entry[] }
/** out = دفعنا، in = قبضنا، return = مرتجع نزل حقه، swap = مرتجع بداله قطع. debt = بعد العملية، وفاضي = الحساب ما تغيّر. paid = اللي اندفع مع الفاتورة */
export interface Voucher {
  number: number | string | null; kind: "out" | "in" | "return" | "swap" | "purchase"; name: string; amount: number; discount: number; paid?: number; debt: number | null; date: string;
  lines: { name: string; product?: string; kind?: string; quantity: number | null; price: number | null; sum: number }[];
}
/** left = الموجود منه هسا، وauto = دخل لحاله لما خلص. best = أرخص سعر لنفس المنتج */
export interface Wanted {
  id: number; name: string; quantity: number; note: string | null; status: "wanted" | "ordered"; created_at: string; product_id: number | null; auto: 0 | 1;
  left: number | null; image_url: string | null; best: { supplier: string; cost: number; bought: string | null } | null;
}
export interface WantedPage { items: Wanted[]; empty: { id: number; name: string; category: string | null }[] }
export interface RepairPart { id: number; product_id: number | null; name: string; quantity: number; unit_price: number; unit_cost: number }
export interface Repair {
  id: number; customer_name: string | null; customer_phone: string; device: string; model: string | null; imei: string | null; issue: string;
  status: string; labor: number; price: number | null; discount: number; deposit: number; paid: number; debt: number; due_at: string | null;
  notes: string | null; created_at: string; sale_id: number | null; old_id: string | null; parts: RepairPart[]; parts_total: number;
  stage_sent: string | null; customer_told: Told;
}
export interface Balance { balance: string; name: string; sales: number; used: number; profit: number; saved: { opening: number; closing: number; note: string | null } | null; last_closing: number | null; site: SiteDay | null }
interface SiteSums { count: number; amount: number; cost: number; profit: number }
/** من تقرير الموقع نفسه (تيلي لينك، المنصة، فرح نت). read = انقرأ هاد اليوم، counts = ربحه محسوب من الموقع. */
export interface SiteDay extends SiteSums { month: SiteSums; balance: number | null; synced_at: string | null; problem: "" | "signed_out" | "closed" | "error"; read: boolean; since: string | null; gaps: number; counts: boolean; missing: number }
export interface SiteOp { provider: string; ref: string; at: string; name: string; amount: number; cost: number; profit: number; phone: string; status: "done" | "pending" | "cancelled" | "failed";
  /** 1 = من كروم المحل، 0 = لأ */ here: 0 | 1 | null; /** marked بدون partner = تأكد إنها من المحل */ marked: 0 | 1; partner_id: number | null; partner: string | null; owes: number | null; /** لمين انشحنت */ note: string | null; /** بقديش انباعت أو نزلت دين */ sold: number | null; sold_id: number | null; customer: string | null; /** قديش ضل دين على الزبون، وفاضي = ما كانت دين */ owed: number | null }
/** server/src/business/partners.js. balance = اللي عليه للمحل، وبالسالب إله */
export interface Partner { id: number; name: string; role: "owner" | "worker"; balance: number }
export interface PartnerEntry {
  id: number | null; provider: string | null; ref: string | null; kind: "goods" | "cash" | "payment" | "topup"; name: string | null; quantity: number | null; amount: number; note: string | null; phone: string | null; local_date: string;
}
export interface Expense { id: number; name: string | null; amount: number; local_date: string }
export interface Split { owner: string; worker: string; third: number; two_thirds: number; expenses: Expense[]; spent: number; /** اللي أخذه كل واحد بالفترة واللي سدده */ taken: Record<"owner" | "worker", { took: number; paid: number }>; owner_left: number; worker_left: number }
export interface ServicesDay { today: string; date: string; balances: Balance[]; services: (Service & { counted: boolean; op_ref: string | null; /** قديش ضل دين منها، وفاضي = ما كانت دين */ owed: number | null })[]; site_ops: SiteOp[]; partners: Partner[] }
interface Totals { count: number; total: number; profit: number; discount: number; unpaid: number }
export interface Report {
  today: string; from: string; to: string; shop: Totals;
  parts_cost: number; repairs_open: number;
  services: { count: number; amount: number; profit: number };
  side: number; supplier_discounts: number; repairs: number; total: number; split: Split;
  methods: Record<string, number>; providers: { name: string; count: number; amount: number; profit: number }[];
  top: { name: string; quantity: number; profit: number }[]; stock: { cost_value: number; sell_value: number; units: number }; customers_owe: number; suppliers_owed: number;
}
export interface OnlineSales {
  today: string; from: string; to: string; count: number; total: number; profit: number; discounts: number;
  expenses: Expense[]; spent: number; mine: number; partner: number; top: Report["top"];
}
export interface MoveItem {
  id: number; name: string; category: string | null; barcode: string | null; cost: number; price: number; quantity: number; supplier: string | null;
  state: "waiting" | "added" | "skipped"; product_id: number | null; own: number; like: { id: number; name: string; sell_price: number; quantity: number; site_price: number | null; same: boolean } | null;
}
/** رد إرجاع فاتورة. unknown = قطع من فاتورة قديمة ما زادت كميتها */
export interface SaleBack { refund: number; off_debt: number; cash: number; unknown: string[] }
export interface DayRow {
  kind: "sale" | "repair" | "service" | "side"; id: number | string; at: string; title: string; detail: string | null; customer: string | null; amount: number; profit: number; discount: number;
  debt: boolean; old: boolean; reversed: boolean; redo: number | null; site?: boolean; outside?: string; uncounted?: boolean;
}
export interface ShopDay {
  today: string; date: string; count: number; revenue: number; profit: number; before_discount: number; discount: number; net: number; cost: number; sales_profit: number;
  services_profit: number; side: number; repairs: number; supplier_discounts: number; rows: DayRow[]; first: string | null;
}
