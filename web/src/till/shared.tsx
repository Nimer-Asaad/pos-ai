import { useEffect, useRef, useState } from "react";
import { toast } from "../ui";
import type { Person } from "./types";

export const METHODS: Record<string, string> = { cash: "كاش", card: "بطاقة", transfer: "تحويل" };
/** وقت السيرفر غرينتش "YYYY-MM-DD HH:MM:SS" */
const at = (stamp: string) => new Date(stamp.replace(" ", "T") + "Z");
export const when = (stamp: string) => at(stamp).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }).replace(",", "");
/** البوت كان يكتب دفعة المورد "سند قبض"، وهي سند صرف */
export const noteOf = (note: string | null) => note?.replace("سند قبض من الواتساب", "دفعة من الواتساب") ?? null;
export const clock = (stamp: string) => at(stamp).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
export const dayBefore = (day: string, days: number) => new Date(Date.parse(day) - days * 86400000).toISOString().slice(0, 10);
export const round = (n: number) => Math.round(n * 100) / 100;
/** أرقام بس من الرقم اللي بينعرض: 0599... بدون 970 */
export const localPhone = (phone: string | null) => (phone ?? "").replace(/^97[02](?=5\d{8}$)/, "0");

/** إضافة كروم (مجلد extension) بتعلّم الصفحة، وبتخبّرها لما يوصل تقرير. بيرجّع كبسة التحديث، أو null بدون الإضافة. */
export function useSites(reload: () => void) {
  const [extension] = useState(() => !!document.documentElement.dataset.sync);
  useEffect(() => {
    window.addEventListener("toplink-synced", reload);
    return () => window.removeEventListener("toplink-synced", reload);
  }, [reload]);
  return extension ? () => { window.dispatchEvent(new Event("toplink-sync")); toast("بنسحب التقارير، والمنصة بتطوّل دقيقة أو أكثر"); } : null;
}

/** عملية على السيرفر: بتقفل الكبسات لحد ما تخلص، وبتعرض الغلط */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const act = async (work: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try { await work(); } catch (e) { setError((e as Error).message); toast("⚠️ " + (e as Error).message); }
    running.current = false;
    setBusy(false);
  };
  return { busy, error, act, setError };
}

/** البحث بعد ما يوقف الكتابة شوي */
export function useSettled<T>(value: T, ms = 250) {
  const [settled, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return settled;
}

export interface Who { name: string; phone: string }
/** اسم الزبون ورقمه، مع اقتراح الزباين الموجودين */
export function CustomerFields({ value, onChange, people, need }: { value: Who; onChange: (w: Who) => void; people: Person[]; need?: boolean }) {
  const [open, setOpen] = useState(false);
  const typed = value.name.trim();
  const found = typed && open ? people.filter((p) => p.name?.includes(typed) || localPhone(p.phone).startsWith(typed)).slice(0, 6) : [];
  const known = people.find((p) => p.name === typed && localPhone(p.phone) === localPhone(value.phone));
  return (
    <div className="who" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <div className="row">
        <input aria-label="اسم الزبون" className={need ? "need" : ""} placeholder={need ? "اسم الزبون (لازم للدين)" : "اسم الزبون (مش لازم)"} value={value.name} autoComplete="off"
          onFocus={() => setOpen(true)} onChange={(e) => { setOpen(true); onChange({ ...value, name: e.target.value }); }} />
        <input aria-label="رقم الزبون" placeholder="رقمه 05..." dir="ltr" inputMode="tel" autoComplete="off" value={value.phone} onChange={(e) => onChange({ ...value, phone: e.target.value })} />
      </div>
      {found.length > 0 && (
        <div className="suggest">
          {found.map((p) => (
            <button key={p.phone + p.name} type="button" onClick={() => { onChange({ name: p.name ?? "", phone: localPhone(p.phone) }); setOpen(false); }}>
              {p.name} <small className="muted" dir="ltr">{localPhone(p.phone)}</small>{p.debt > 0 && <span className="badge warn">عليه {p.debt}</span>}
            </button>
          ))}
        </div>
      )}
      {known && known.debt > 0 && <small className="untold">عليه دين قديم: {known.debt} شيكل</small>}
    </div>
  );
}

interface Kindly { name: string; product?: string | null; kind?: string | null }
/** أصناف نفس المنتج ورا بعض، واسمه مرة وحدة فوقهم. head = سطر الاسم، وlabel = اللي بينكتب عالسطر. */
export function byProduct<T extends Kindly>(lines: T[]): ({ head: string; size: number } | { line: T; label: string; inside: boolean })[] {
  const groups = new Map<string, T[]>();
  for (const l of lines) groups.set(l.product ?? l.name, [...(groups.get(l.product ?? l.name) ?? []), l]);
  return [...groups].flatMap(([head, all]) => all.some((l) => l.kind)
    ? [{ head, size: all.length }, ...all.map((line) => ({ line, label: line.kind ?? "بدون موديل", inside: true }))]
    : all.map((line) => ({ line, label: line.name, inside: false })));
}
