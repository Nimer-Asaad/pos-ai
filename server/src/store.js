// المتجر العام: الزبون بيتصفح وبيطلب بدون حساب. ممنوع يطلع منه سعر التكلفة أو الكمية.
import { createHash, timingSafeEqual } from "node:crypto";
import {couponWorks,offers,publicReviews,quote,record,review,withSale} from "./commerce.js";
import express from "express";
import { all, one, run, tx } from "./db.js";
import { config } from "./config.js";
import { repairsOf } from "./repair-news.js";
import { allInShop, enough, getCustomerOrder, parseAreas, saveCustomerOrder } from "./business/orders.js";
import { getShop } from "./business/shops.js";
import { checkBill, enterBill, payBill, undoBill } from "./business/bot-bills.js";
import { enterReturn, openReturns, settleReturn } from "./business/bot-returns.js";
import { deskDebts, deskMoves, deskPaper, deskRepairs, deskReport, deskStatement, deskWanted } from "./business/bot-desk.js";
import { decidePayment, findPeople, payPerson, reportPayment, waitingPayments, workersForBot } from "./business/bot-payments.js";
import { PLAIN } from "./business/inventory.js";
import { onlineTwins } from "./business/twins.js";
import { storeReport } from "./business/reports.js";
import { notifyOrder } from "./notifications.js";
import { forwardOrders } from "./order-webhook.js";
import { stageFromBot } from "./order-stages.js";
import { customerPhone } from "./util.js";

const MAX_LINES = 100;
const MAX_QTY = 999;
const ORDERS = 10; // لكل عنوان إنترنت
const WINDOW = 15 * 60_000;

const agorot = (price) => Math.round(price * 100);

/** المحل المنشور: رقم محدد، أو محل السيرفر، أو أول محل ناشر متجره */
export function bannerSettings(id) {
  run(`CREATE TABLE IF NOT EXISTS store_banner (
    shop_id INTEGER PRIMARY KEY REFERENCES shops(id), products TEXT NOT NULL, seconds INTEGER NOT NULL
  )`);
  run(`CREATE TABLE IF NOT EXISTS store_banner_slides (
    shop_id INTEGER NOT NULL REFERENCES shops(id), slide TEXT NOT NULL, products TEXT NOT NULL,
    PRIMARY KEY(shop_id, slide)
  )`);
  const saved = one("SELECT products, seconds FROM store_banner WHERE shop_id = ?", id);
  const slides = Object.fromEntries(all("SELECT slide, products FROM store_banner_slides WHERE shop_id=?", id)
    .map(row => [row.slide, JSON.parse(row.products)]));
  return { products: saved ? JSON.parse(saved.products) : [], seconds: saved?.seconds ?? 5, slides };
}

export function saveBanner(id, { products, seconds, slide = "intro" }) {
  const settings = bannerSettings(id);
  if (!Number.isInteger(seconds) || seconds < 3 || seconds > 20 ||
      !Array.isArray(products) || products.length > 3 || new Set(products).size !== products.length) {
    throw new Error("اختر حتى ٣ منتجات وسرعة من ٣ إلى ٢٠ ثانية");
  }
  const catalog = readCatalog(id);
  const known = slide === "intro" || (slide === "delivery" && openShop(id)?.areas.length) ||
    catalog.some(card => slide === "category-" + card.category || (card.tag && slide === card.id));
  if (!known) throw new Error("الشريحة غير موجودة");
  const allowed = new Set(catalog.filter(card => card.image).map(card => card.id));
  if (products.some((p) => !allowed.has(p))) throw new Error("اختَر منتجات ظاهرة إلها صور");
  tx(() => {
    run(`INSERT INTO store_banner VALUES (?, ?, ?) ON CONFLICT(shop_id)
      DO UPDATE SET products = excluded.products, seconds = excluded.seconds`,
      id, JSON.stringify(slide === "intro" ? products : settings.products), seconds);
    if (slide !== "intro") {
      if (!products.length) run("DELETE FROM store_banner_slides WHERE shop_id=? AND slide=?", id, slide);
      else run(`INSERT INTO store_banner_slides VALUES (?, ?, ?) ON CONFLICT(shop_id, slide)
        DO UPDATE SET products=excluded.products`, id, slide, JSON.stringify(products));
    }
  });
  return bannerSettings(id);
}

export function openShop(id) {
  const shop = one(
    `SELECT id, name, currency, COALESCE(NULLIF(store_whatsapp,''), receipt_phone) AS whatsapp, store_contact AS contact,
       store_hours AS hours, delivery_areas, meta_pixel_id, tiktok_pixel_id FROM shops
     WHERE catalog_enabled = 1 AND (? IS NULL OR id = ?) ORDER BY id = ? DESC, id LIMIT 1`,
    id ?? null, id ?? null, Number(process.env.POS_SHOP_ID || 0));
  if (!shop) return null;
  const { delivery_areas, ...rest } = shop;
  return { ...rest, areas: parseAreas(delivery_areas).map((a) => ({ name: a.name, fee: agorot(a.fee), when: a.when })) };
}

/** تتبع حالة الطلب للزبون برقم الطلب + رقم الجوال فقط (بدون كشف التكلفة أو الملاحظات الخاصة) */
export function trackOrder(shopId, body) {
  const id = Number(body?.id);
  const phone = customerPhone(typeof body?.phone === "string" ? body.phone.trim() : "");
  if (!Number.isInteger(id) || id < 1 || !phone) {
    throw Object.assign(new Error("أدخل رقم الطلب ورقم الجوال بشكل صحيح"), { status: 400 });
  }
  const order = one(
    `SELECT id, status, items, total, area, created_at, updated_at FROM customer_orders
     WHERE shop_id = ? AND id = ? AND customer_phone = ?`,
    shopId, id, phone,
  );
  if (!order) throw Object.assign(new Error("ما لقينا طلب بهالرقم والجوال"), { status: 404 });
  const items = JSON.parse(order.items || "[]").map((i) => ({ name: i.name, quantity: i.quantity }));
  const notes = all("SELECT text, created_at FROM order_notes WHERE order_id = ? AND send = 1 ORDER BY id", order.id);
  return {
    id: order.id,
    status: order.status,
    total: agorot(order.total),
    area: order.area || null,
    created_at: order.created_at,
    updated_at: order.updated_at,
    items,
    notes,
  };
}

const publicPhoto = (url) => url.replace("/api/product-photo/", "/api/public/photo/");

/** كل كرت = منتج مع ألوانه وموديلاته. الأسعار بالأغورة مشان الجمع يطلع مزبوط. */
export function readCatalog(shopId) {
  const rows = all(
    `SELECT p.id, COALESCE(g.name, p.name) AS name, p.category, p.brand, p.sell_price, p.tag, p.photos, p.video, COALESCE(g.about, p.about) AS about, p.parent_id, p.kind, p.quantity,
       CASE WHEN p.image_url LIKE '/api/product-photo/%' THEN replace(p.image_url, '/api/product-photo/', '/api/public/photo/')
         WHEN p.image_url LIKE 'https://%' OR p.image_url LIKE '/api/images/%' THEN p.image_url END AS image,
       (p.stopped = 0 AND (p.quantity > 0 OR IFNULL(s.listed AND s.available, 0))) AS available,
       s.code, s.card_id, s.card_name, s.card_image, s.category AS card_category, s.subcategory, s.options, s.choice, s.description, s.keywords
     FROM products p LEFT JOIN store_items s ON s.product_id = p.id LEFT JOIN products g ON g.id = p.parent_id
     WHERE p.shop_id = ? AND p.active = 1 AND p.online = 1 AND (s.listed IS NULL OR s.listed = 1 OR p.quantity > 0)
     ORDER BY s.position IS NOT NULL, s.position, COALESCE(p.parent_id, p.id) DESC, p.id`, shopId);
  const cards = new Map(), kinds = new Map(), { hidden: twins, prices } = onlineTwins(shopId);
  for (const r of rows) {
    // نفس المنتج عنا وعند المورد: واحد بس بيبين. اللي بالسلة من قبل بضل بينطلب.
    if (twins.has(r.id)) continue;
    const id = r.card_id || `p${r.parent_id ?? r.id}`, price = prices.get(r.id)?.price ?? r.sell_price;
    let card = cards.get(id);
    if (!card) {
      const category = r.card_category || r.category || "متنوع";
      card = {
        id, name: r.card_name || r.name, brand: r.brand, category, subcategory: r.subcategory || category,
        description: r.description || r.about || "", keywords: r.keywords || "", image: r.card_image || r.image, tag: null, options: r.options ? JSON.parse(r.options) : [], items: [],
      };
      // بضاعة Ovi كوبي ون: المتجر بيكتبها تحت الاسم، والبوت بيحكيها للزبون
      if (id.startsWith("ovi-")) card.original = false;
      cards.set(id, card);
    }
    card.tag ??= r.tag;
    if (r.video) card.video ??= r.video;
    if (r.photos) card.photos ??= JSON.parse(r.photos).map(publicPhoto);
    if (!r.card_id) kinds.set(id, [...(kinds.get(id) ?? []), r]);
    card.items.push({
      id: r.code || `p${r.id}`, price: price > 0 ? agorot(price) : null, image: r.image,
      available: !!r.available, choice: r.choice ? JSON.parse(r.choice) : [],
    });
  }
  // أصناف منتج المحل. الأصلي اللي انوزعت كل قطعه على أصنافه وما إله اسم صنف ما بيبين معهم
  for (const [id, list] of kinds) {
    if (!list.some((r) => r.parent_id)) continue;
    const card = cards.get(id), shown = card.items.map((item, i) => ({ ...item, choice: [list[i].kind ?? PLAIN] })).filter((_, i) => list[i].parent_id || list[i].kind || list[i].quantity > 0);
    Object.assign(card, { options: ["الصنف"], items: shown });
  }
  // صورة صاحب المتجر لكل الموديلات بتطلع كمان بالقائمة بدل صورة المورد
  for (const c of cards.values()) {
    const [first] = c.items;
    if (first.image?.startsWith("/api/public/photo/") && c.items.every((i) => i.image === first.image)) c.image = first.image;
  }
  return [...cards.values()];
}

const fail = (status, message) => Object.assign(new Error(message), { status });
const text = (v, max) => (typeof v === "string" && v.trim().length <= max ? v.trim() : null);

/** السعر من عنا دايماً. 409 إذا اللي شافه الزبون تغيّر. */
export function placeWebOrder(shop, body) {
  const shopId = shop.id;
  const name = text(body?.name, 100);
  const phone = customerPhone(text(body?.phone, 40));
  const address = text(body?.address, 300);
  const note = text(body?.note ?? "", 500);
  const { key, items } = body ?? {};
  const wanted = new Map();
  for (const i of Array.isArray(items) ? items.slice(0, MAX_LINES + 1) : []) {
    if (typeof i?.id !== "string" || !Number.isInteger(i.qty) || i.qty < 1 || i.qty > MAX_QTY || wanted.has(i.id)) throw fail(400, "الطلب مش مزبوط");
    wanted.set(i.id, i.qty);
  }
  if (!name || !phone || !address || note === null || !wanted.size || wanted.size > MAX_LINES ||
      typeof key !== "string" || !/^[0-9a-f-]{36}$/i.test(key)) throw fail(400, "تأكد من الاسم والعنوان ورقم التلفون");
  const again = one("SELECT id, total FROM customer_orders WHERE shop_id = ? AND client_key = ?", shopId, key);
  if (again) return { id: again.id, total: agorot(again.total) };


  for (const [id, qty] of wanted) {
    const p = one(
      `SELECT p.id, p.sell_price, p.quantity, p.stopped, IFNULL(s.listed AND s.available, 0) AS supplied
       FROM products p LEFT JOIN store_items s ON s.product_id = p.id
       WHERE p.shop_id = ? AND p.active = 1 AND p.online = 1 AND p.sell_price > 0 AND (s.code = ? OR (s.code IS NULL AND 'p' || p.id = ?))`,
      shopId, id, id);
    if (!p) throw fail(409, "منتج بالسلة ما عاد متوفر");
    if (p.stopped) throw fail(409, "منتج بالسلة صار غير متوفر");
    if (!p.supplied && !enough(shopId, p, qty)) throw fail(409, "الكمية المطلوبة مش متوفرة كلها");

  }
  const area = shop.areas.find((a) => a.name === body.area);
  if (shop.areas.length && !area) throw fail(body.area ? 409 : 400, "اختر منطقة التوصيل");
  const {total,fee,priced}=quote(shop,items,body.coupon,body.area);
  if (total !== body.total) throw fail(409, "تغيّر سعر منتج أو سعر التوصيل");
  const order = saveCustomerOrder(shopId, {
    items: priced, customer_name: name, customer_phone: phone, address, note, fulfillment: "delivery", source: "website", client_key: key,
    area: area?.name, delivery_fee: fee / 100,
  });
  return { id: order.id, total, order };
}

/** طلب أكده الزبون مع بوت الواتساب: الأسعار زي ما اتفقوا عليها، حتى لو المنتج راح من المتجر */
export function placeBotOrder(shopId, body) {
  const bad = (what) => { throw fail(400, what); };
  const { key, items, delivery, total } = body ?? {};
  const name = text(body?.name, 100) || bad("name");
  const phone = customerPhone(text(body?.phone, 40)) || bad("phone");
  const address = text(body?.address, 300) || bad("address");
  const area = text(body?.area ?? "", 100) ?? bad("area");
  const note = text(body?.note ?? "", 1000) ?? bad("note");
  const whole = (n, min) => Number.isSafeInteger(n) && n >= min;
  if (typeof key !== "string" || !/^[\w-]{1,64}$/.test(key)) bad("key");
  if (!whole(delivery, 0)) bad("delivery");
  if (!Array.isArray(items) || !items.length || items.length > MAX_LINES) bad("items");
  const lines = items.map((i) => {
    const label = text(i?.name ?? "", 300) ?? bad("items.name");
    if (typeof i?.id !== "string" || i.id.length > 64 || !whole(i.qty, 1) || i.qty > MAX_QTY || !whole(i.price, 0)) bad("items");
    const p = one(
      `SELECT p.id, p.name FROM products p LEFT JOIN store_items s ON s.product_id = p.id
       WHERE p.shop_id = ? AND (s.code = ? OR (s.code IS NULL AND 'p' || p.id = ?))`, shopId, i.id, i.id);
    return { product_id: p?.id ?? null, name: p?.name || label || i.id, quantity: i.qty, unit_price: i.price / 100 };
  });
  if (items.reduce((n, i) => n + i.qty * i.price, delivery) !== total) bad("total");
  const again = one("SELECT id FROM customer_orders WHERE shop_id = ? AND client_key = ?", shopId, key);
  return again?.id ?? saveCustomerOrder(shopId, {
    items: lines, customer_name: name, customer_phone: phone, address, area, note, delivery_fee: delivery / 100,
    fulfillment: "delivery", source: "whatsapp", client_key: key,
  }).id;
}

const digest = (s) => createHash("sha256").update(s).digest();
const isBot = (req) => !!config.storeBotKey && timingSafeEqual(digest(req.get("authorization") || ""), digest("Bearer " + config.storeBotKey));

export function storeRoutes(router) {
  const tries = new Map();
  const addressOf = (req) => String(req.headers["x-forwarded-for"] || "").split(",").at(-1).trim() || req.socket.remoteAddress;
  const closed = (res) => res.status(404).json({ error: "المتجر غير متاح" });
  const fresh = (res) => res.set("Cache-Control", "no-cache");

  // نفس الشكل اللي بيقرأه بوت الواتساب: قائمة كروت، والأسعار بالأغورة
  router.get("/catalog", (_req, res) => {
    const shop = openShop();
    if (!shop) return closed(res);
    fresh(res).json(withSale(shop.id, readCatalog(shop.id)).map(({ tag: _tag, ...card }) => card));
  });
  const catalog = (req, res) => {
    const shop = openShop(req.params.id);
    if (!shop) return closed(res);
    fresh(res).json({ shop:{...shop,offers:offers(shop.id),banner: bannerSettings(shop.id)}, cards: readCatalog(shop.id) });
  };
  router.get("/public/shop", (_req, res) => {
    const shop = openShop();
    if (!shop) return closed(res);
    const { free, best: _best, ...rest } = offers(shop.id);
    fresh(res).json({ ...shop, free_delivery_over: free || null, offers: rest });
  });
  const botOnly = (req, res, next) => (isBot(req) ? next() : res.sendStatus(401));
  // فيه أرباح المحل: البوت بيعرضه لصاحب المحل بس
  // الزبون سأل عن جهازه: بس اللي على رقمه
  router.get("/bot-repairs", botOnly, (req, res) => {
    const shop = openShop();
    if (!shop) return res.status(503).json({ error: "المتجر غير متاح" });
    if (typeof req.query.phone !== "string" || !/^\d{8,15}$/.test(req.query.phone)) return res.status(400).json({ error: "phone" });
    res.set("Cache-Control", "no-store").json({ repairs: repairsOf(shop.id, req.query.phone) });
  });

  router.get("/bot-report", botOnly, (req, res) => {
    const shop = openShop();
    if (!shop) return res.status(503).json({ error: "المتجر غير متاح" });
    try {
      res.set("Cache-Control", "no-store").json(storeReport(shop.id, req.query.from, req.query.to));
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });
  // نفس حساب سلة الموقع. ما بيحفظ إشي.
  router.post("/bot-quote", botOnly, express.json({ limit: "64kb" }), (req, res) => {
    const shop = openShop();
    if (!shop) return res.status(503).json({ error: "المتجر غير متاح" });
    const { items, area, coupon } = req.body ?? {};
    try {
      const works = coupon ? couponWorks(shop.id, coupon) : null;
      const { priced, ...sum } = quote(shop, items, works ? coupon : "", area);
      res.json({
        items: priced.map((p, n) => ({ id: items[n].id, qty: p.quantity, price: agorot(p.unit_price) })),
        ...sum, coupon: works === null ? null : works ? "ok" : "invalid",
      });
    } catch (e) {
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ error: e.status ? e.message : "server" });
    }
  });
  router.post("/bot-orders", botOnly, express.json({ limit: "64kb" }), (req, res) => {
    const shop = openShop();
    if (!shop) return res.status(503).json({ error: "المتجر غير متاح" });
    try {
      const id = placeBotOrder(shop.id, req.body);
      res.json({ id, in_shop: allInShop(shop.id, getCustomerOrder(shop.id, id)) });
    } catch (e) {
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ error: e.status ? e.message : "server" });
    }
  });
  router.post("/bot-order-stage", botOnly, express.json({ limit: "64kb" }), async (req, res) => {
    const shop = openShop();
    if (!shop) return res.status(503).json({ error: "المتجر غير متاح" });
    try {
      await stageFromBot(getShop(shop.id), req.body);
      res.json({ ok: true });
    } catch (e) {
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ error: e.status ? e.message : "server" });
    }
  });
  // صورة فاتورة أو مرتجع من صاحب المحل. فيها أسعار تكلفة وديون الموردين: البوت بيعرضها على رقمه بس
  for (const [path, work] of [["bot-bills/check", checkBill], ["bot-bills/enter", enterBill], ["bot-bills/pay", payBill], ["bot-bills/undo", (shopId, body) => undoBill(shopId, body?.key)],
    ["bot-returns/open", openReturns], ["bot-returns/enter", enterReturn], ["bot-returns/settle", settleReturn],
    ["bot-payments/workers", workersForBot], ["bot-payments/people", findPeople], ["bot-payments/pay", payPerson], ["bot-payments/report", reportPayment],
    ["bot-payments/waiting", (shopId) => ({ payments: waitingPayments(shopId) })], ["bot-payments/decide", (shopId, body) => decidePayment(shopId, body, true)],
    ["bot-desk/report", deskReport], ["bot-desk/debts", deskDebts], ["bot-desk/statement", deskStatement], ["bot-desk/wanted", deskWanted], ["bot-desk/repairs", deskRepairs], ["bot-desk/moves", deskMoves], ["bot-desk/paper", deskPaper]])
    router.post("/" + path, botOnly, express.json({ limit: "256kb" }), (req, res) => {
      const shop = openShop();
      if (!shop) return res.status(503).json({ error: "المتجر غير متاح" });
      try {
        res.set("Cache-Control", "no-store").json(work(shop.id, req.body));
      } catch (e) {
        if (!e.status) console.error(e);
        res.status(e.status || 500).json({ error: e.status ? e.message : "server", ...(e.before ? { before: e.before } : {}) });
      }
    });
  // صاحب المتجر بيعلّم المنتج غير متوفر من الواتساب: نفس العلامة اللي بصفحة الإدارة
  router.post("/bot-availability", botOnly, express.json({ limit: "64kb" }), (req, res) => {
    const shop = openShop();
    if (!shop) return res.status(503).json({ error: "المتجر غير متاح" });
    const { ids, available } = req.body ?? {};
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some((i) => typeof i !== "string") || typeof available !== "boolean") {
      return res.status(400).json({ error: "ids, available" });
    }
    const updated = ids.filter((id) => run(
      `UPDATE products SET stopped = ?, updated_at = datetime('now') WHERE id IN (
         SELECT p.id FROM products p LEFT JOIN store_items s ON s.product_id = p.id
         WHERE p.shop_id = ? AND (s.code = ? OR (s.code IS NULL AND 'p' || p.id = ?)))`,
      available ? 0 : 1, shop.id, id, id).changes > 0);
    res.json({ updated });
  });
  const hits=new Map();
  router.post("/public/extra/:id/:action",express.json({limit:"16kb"}),(req,res)=>{
    const shop=openShop(req.params.id);
    if(!shop)return closed(res);
    const key=addressOf(req), now=Date.now();
    for(const [k,v] of hits)if(v.until<now)hits.delete(k);
    const h=hits.get(key)||{until:now+60000,count:0};
    hits.set(key,h);
    if(++h.count>150)return res.status(429).json({error:"حاول بعد دقيقة"});
    const b=req.body||{};
    try{
      switch(req.params.action){
        case "quote": {const {priced,...result}=quote(shop,b.items,b.coupon,b.area);return res.json(result)}
        case "track": record(shop.id,b.kind,b.label);break;
        case "review": review(shop.id,b);break;
        case "reviews": return res.json(publicReviews(shop.id,b.card));
        case "order-status": return res.json(trackOrder(shop.id, b));
        default:return res.sendStatus(404);
      }
      res.json({ok:true});
    }catch(e){res.status(e.status||400).json({error:e.status?e.message:"تعذّر تنفيذ الطلب"})}
  });
  router.get("/public/catalog", catalog);
  router.get("/public/catalog/:id", catalog);

  router.post("/public/orders/:id", express.json({ limit: "64kb" }), (req, res) => {
    const shop = openShop(req.params.id);
    if (!shop) return closed(res);
    const now = Date.now();
    for (const [k, t] of tries) if (t.until < now) tries.delete(k);
    const address = addressOf(req);
    const seen = tries.get(address) || { count: 0, until: now + WINDOW };
    if (seen.count >= ORDERS) return res.status(429).json({ error: "طلبات كثيرة. انتظر ربع ساعة وحاول مرة ثانية." });
    try {
      const { order, ...answer } = placeWebOrder(shop, req.body);
      if (order) {
        tries.set(address, { ...seen, count: seen.count + 1 });
        void forwardOrders();
        notifyOrder(getShop(shop.id), order).catch((e) => console.error("notifyOrder:", e.message));
      }
      res.json(answer);
    } catch (e) {
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ error: e.status ? e.message : "ما انبعت الطلب، حاول مرة ثانية" });
    }
  });
}
