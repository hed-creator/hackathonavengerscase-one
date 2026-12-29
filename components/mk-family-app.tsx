"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { ChatSession, MenuItem, Restaurant, StoredOrder } from "@/lib/types";

type CartLine = { item: MenuItem; quantity: number };
type Message = { role: "assistant" | "user"; text: string };
type MenuResponse = { total: number; items: MenuItem[]; restaurants: Restaurant[]; categories: string[] };
type ChatResponse = {
  reply: string;
  session?: ChatSession;
  recommendations?: MenuItem[];
  upsell?: MenuItem | null;
  cartItems?: MenuItem[];
  order?: StoredOrder;
  aiProvider?: "gemini" | "rules";
  error?: string;
};

const money = (value: number) => value.toLocaleString("ru-RU") + " ₸";
const suburbOptions = ["Нур-Сити", "Келешек", "Заречный"];

function localDateTimeValue(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) +
    "T" + pad(date.getHours()) + ":" + pad(date.getMinutes());
}

function createSession(cart: CartLine[] = []): ChatSession {
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "mk-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  return {
    id, language: "ru", cuisine: null, restaurant: null, query: null,
    peopleCount: null, budgetKzt: null, budgetPreferenceAsked: false, spicyPreference: "any",
    cart: cart.map((line) => ({ id: line.item.id, quantity: line.quantity })),
    upsellDeclined: false, pendingUpsellId: null, orderDraft: null,
    lastRecommendationIds: [], updatedAt: new Date().toISOString()
  };
}

const initialMessages: Message[] = [{
  role: "assistant",
  text: "Сәлем! Я помогу выбрать блюда из восьми ресторанов MK Family. Напишите, что хочется, для скольких человек и какой бюджет. Все блюда и цены сверяю с меню."
}];

export default function MkFamilyApp() {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [restaurantFilter, setRestaurantFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [spicyFilter, setSpicyFilter] = useState("any");
  const [sort, setSort] = useState("relevance");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [fulfillment, setFulfillment] = useState<"delivery" | "pickup">("delivery");
  const [area, setArea] = useState<"city" | "suburb">("city");
  const [suburbName, setSuburbName] = useState("Нур-Сити");
  const [address, setAddress] = useState("");
  const [payment, setPayment] = useState<"cash" | "card" | "simulated">("simulated");
  const [requestedAt, setRequestedAt] = useState(() => localDateTimeValue(new Date(Date.now() + 90 * 60_000)));
  const [branchByRestaurant, setBranchByRestaurant] = useState<Record<string, string>>({});
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState<Message[]>(initialMessages);
  const [session, setSession] = useState<ChatSession | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatProvider, setChatProvider] = useState<"gemini" | "rules" | null>(null);
  const [chatRecommendations, setChatRecommendations] = useState<MenuItem[]>([]);
  const [upsell, setUpsell] = useState<MenuItem | null>(null);
  const [orderBusy, setOrderBusy] = useState(false);
  const [orderResult, setOrderResult] = useState<StoredOrder | null>(null);
  const [notice, setNotice] = useState("");
  const [activeTab, setActiveTab] = useState("home");

  useEffect(() => {
    try {
      const savedCart = localStorage.getItem("mk-family-cart");
      if (savedCart) {
        const parsed = JSON.parse(savedCart) as CartLine[];
        if (Array.isArray(parsed)) setCart(parsed.filter((line) =>
          line?.item?.id && Number.isInteger(line.quantity) && line.quantity > 0
        ));
      }
      const savedSession = localStorage.getItem("mk-family-session");
      if (savedSession) setSession(JSON.parse(savedSession) as ChatSession);
      const savedMessages = localStorage.getItem("mk-family-messages");
      if (savedMessages) {
        const parsed = JSON.parse(savedMessages) as Message[];
        if (Array.isArray(parsed) && parsed.length) setChatMessages(parsed.slice(-40));
      }
    } catch {
      // Invalid browser cache is ignored; source catalogue remains available.
    }
  }, []);

  useEffect(() => {
    try { localStorage.setItem("mk-family-cart", JSON.stringify(cart)); } catch { /* Optional storage. */ }
  }, [cart]);

  useEffect(() => {
    try {
      if (session) localStorage.setItem("mk-family-session", JSON.stringify(session));
      localStorage.setItem("mk-family-messages", JSON.stringify(chatMessages.slice(-40)));
    } catch {
      // The chat remains usable when browser storage is unavailable.
    }
  }, [session, chatMessages]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setCatalogLoading(true);
      const params = new URLSearchParams({
        page: String(page), pageSize: "24", query, restaurant: restaurantFilter,
        category: categoryFilter, spicy: spicyFilter, sort
      });
      if (minPrice) params.set("minPrice", minPrice);
      if (maxPrice) params.set("maxPrice", maxPrice);
      try {
        const response = await fetch("/api/menu?" + params.toString(), { signal: controller.signal });
        if (!response.ok) throw new Error("Menu request failed");
        const data = await response.json() as MenuResponse;
        setItems(data.items);
        setTotal(data.total);
        setRestaurants(data.restaurants);
        setCategories(data.categories);
      } catch (error) {
        if (error instanceof Error && error.name !== "AbortError") setNotice("Не удалось обновить меню. Проверьте соединение и повторите поиск.");
      } finally {
        if (!controller.signal.aborted) setCatalogLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [page, query, restaurantFilter, categoryFilter, spicyFilter, sort, minPrice, maxPrice]);

  const subtotal = useMemo(
    () => cart.reduce((sum, line) => sum + line.item.price_kzt * line.quantity, 0),
    [cart]
  );
  const restaurantTotals = useMemo(() => {
    const values = new Map<string, number>();
    for (const line of cart) values.set(
      line.item.restaurant,
      (values.get(line.item.restaurant) ?? 0) + line.item.price_kzt * line.quantity
    );
    return [...values.entries()];
  }, [cart]);
  const estimatedDelivery = useMemo(() => {
    if (fulfillment === "pickup") return 0;
    return restaurantTotals.reduce((sum, [, amount]) => {
      const threshold = area === "suburb" ? 15_000 : 7_000;
      return sum + (amount >= threshold ? 0 : 600);
    }, 0);
  }, [area, fulfillment, restaurantTotals]);
  const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  const activeOrderStage = session?.orderDraft?.stage ?? null;

  function syncSessionCart(current: ChatSession | null, nextCart: CartLine[]): ChatSession {
    return {
      ...(current ?? createSession(nextCart)),
      cart: nextCart.map((line) => ({ id: line.item.id, quantity: line.quantity })),
      updatedAt: new Date().toISOString()
    };
  }

  function addToCart(item: MenuItem) {
    const currentTotal = cart.reduce((sum, line) => sum + line.item.price_kzt * line.quantity, 0);
    const budget = session?.budgetKzt ?? null;
    const existing = cart.find((line) => line.item.id === item.id);
    const projected = currentTotal + item.price_kzt;
    if (budget !== null && projected > budget) {
      setNotice("Не добавил позицию: сумма " + money(projected) + " превысит ваш бюджет " + money(budget) + ".");
      return;
    }
    const next = existing
      ? cart.map((line) => line.item.id === item.id ? { ...line, quantity: Math.min(99, line.quantity + 1) } : line)
      : [...cart, { item, quantity: 1 }];
    setCart(next);
    setSession((current) => syncSessionCart(current, next));
    setNotice(item.name + " добавлено в корзину.");
  }

  function changeQuantity(id: string, quantity: number) {
    const next = quantity <= 0
      ? cart.filter((line) => line.item.id !== id)
      : cart.map((line) => line.item.id === id ? { ...line, quantity: Math.min(99, quantity) } : line);
    const budget = session?.budgetKzt ?? null;
    const nextTotal = next.reduce((sum, line) => sum + line.item.price_kzt * line.quantity, 0);
    if (budget !== null && nextTotal > budget) {
      setNotice("Эта корзина выше бюджета " + money(budget) + ". Уменьшите количество или уточните бюджет в чате.");
      return;
    }
    setCart(next);
    setSession((current) => current ? syncSessionCart(current, next) : current);
  }

  function setFilter(setter: (value: string) => void, value: string) {
    setter(value);
    setPage(1);
  }

  async function sendChat(overrideMessage?: string) {
    const message = (overrideMessage ?? chatInput).trim();
    if (!message || chatBusy) return;
    setChatInput("");
    setChatMessages((current) => [...current, { role: "user", text: message }]);
    setChatBusy(true);
    const outgoingSession = syncSessionCart(session, cart);
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, session: outgoingSession, sessionId: outgoingSession.id })
      });
      const data = await response.json() as ChatResponse;
      if (!response.ok) throw new Error(data.error || "Не удалось получить ответ.");
      if (data.session) {
        setSession(data.session);
        if (data.cartItems) {
          const itemsById = new Map(data.cartItems.map((item) => [item.id, item]));
          setCart(data.session.cart.flatMap((entry) => {
            const item = itemsById.get(entry.id);
            return item ? [{ item, quantity: entry.quantity }] : [];
          }));
        }
      }
      setChatProvider(data.aiProvider ?? "rules");
      setChatRecommendations(data.recommendations ?? []);
      setUpsell(data.upsell ?? null);
      setChatMessages((current) => [...current, { role: "assistant", text: data.reply }]);
      if (data.order) {
        setOrderResult(data.order);
        setCart([]);
        setChatRecommendations([]);
        setUpsell(null);
        setCartOpen(false);
        setCheckoutOpen(false);
      }
    } catch (error) {
      setChatMessages((current) => [...current, {
        role: "assistant",
        text: error instanceof Error ? error.message : "Сервис временно недоступен. Повторите запрос."
      }]);
    } finally {
      setChatBusy(false);
    }
  }

  async function declineUpsell() {
    setUpsell(null);
    await sendChat("Нет, не нужно");
  }

  function acceptUpsell() {
    if (!upsell) return;
    addToCart(upsell);
    setSession((current) => current ? { ...current, pendingUpsellId: null } : current);
    setUpsell(null);
  }

  async function submitOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cart.length) {
      setNotice("Корзина пуста. Добавьте блюда перед оформлением.");
      return;
    }
    setOrderBusy(true);
    setOrderResult(null);
    const branchMap: Record<string, string> = { ...branchByRestaurant };
    for (const [name] of restaurantTotals) {
      if (!branchMap[name]) {
        const restaurant = restaurants.find((entry) => entry.name === name);
        if (restaurant?.branches[0]) branchMap[name] = restaurant.branches[0].address;
      }
    }
    const fullAddress = fulfillment === "delivery" && area === "suburb"
      ? suburbName + ", " + address
      : address;
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: cart.map((line) => ({ id: line.item.id, quantity: line.quantity })),
          fulfillment, deliveryArea: area, address: fullAddress,
          branchByRestaurant: branchMap,
          requestedAt: new Date(requestedAt).toISOString(), paymentMethod: payment
        })
      });
      const data = await response.json() as { order?: StoredOrder; error?: string };
      if (!response.ok) throw new Error(data.error || "Не удалось сформировать заявку.");
      if (data.order) {
        setOrderResult(data.order);
        setCart([]);
        setSession((current) => current ? { ...current, cart: [], orderDraft: null } : current);
        setCheckoutOpen(false);
        setCartOpen(false);
        setNotice("Заявка подготовлена и ожидает подтверждения оператора.");
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Не удалось отправить заявку.");
    } finally {
      setOrderBusy(false);
    }
  }

  const canPaginate = total > 24;
  const deliveryLabel = fulfillment === "pickup"
    ? "0 ₸ · самовывоз"
    : estimatedDelivery === 0 ? "0 ₸ · порог бесплатной доставки" : "от " + money(estimatedDelivery);
  const starters = [
    "Хочу азиатское на двоих до 7000 ₸",
    "Нас пятеро, хотим бешбармак",
    "Какие рестораны сейчас работают?",
    "Нужно неострое без догадок о составе"
  ];

  return (
    <main className="mk-app" id="top">
      <header className="mk-header">
        <a className="mk-brand" href="#top" aria-label="MK Family на главную">
          <span className="mk-brand-symbol">mk<span>.</span></span>
          <span className="mk-brand-copy"><strong>MK FAMILY</strong><small>AKTOBE · FOOD COLLECTIVE</small></span>
        </a>
        <nav className="mk-nav" aria-label="Основная навигация">
          <a href="#restaurants" onClick={() => setActiveTab("restaurants")}>Рестораны</a>
          <a href="#menu" onClick={() => setActiveTab("menu")}>Меню</a>
          <a href="#process">Как заказать</a>
        </nav>
        <div className="mk-header-actions">
          <button className="mk-header-ai" onClick={() => setChatOpen(true)}>AI-консьерж <span aria-hidden="true">↗</span></button>
          <button className="mk-cart-trigger" onClick={() => setCartOpen(true)} aria-label={"Открыть корзину, позиций: " + cartCount}>
            Корзина <b>{cartCount}</b>
          </button>
        </div>
      </header>

      <section className="mk-hero">
        <div className="mk-hero-main">
          <p className="mk-kicker"><span className="mk-live-dot"/> Рестораны MK Family · Актобе</p>
          <h1>Хороший вечер<br/><em>начинается</em><br/>с выбора.</h1>
          <p className="mk-hero-description">
            Восемь кухонь, единое меню и помощник, который собирает заказ под ваши пожелания.
            Без придуманных блюд, цен и обещаний.
          </p>
          <div className="mk-hero-actions">
            <button className="mk-button-primary" onClick={() => { setChatOpen(true); setChatInput("Хочу подобрать еду под мой бюджет"); }}>
              Подобрать заказ <span aria-hidden="true">↗</span>
            </button>
            <a className="mk-button-text" href="#menu">Посмотреть меню <span aria-hidden="true">↓</span></a>
          </div>
          <div className="mk-proofline">
            <span><b>08</b> ресторанов</span>
            <span><b>763</b> позиции в меню</span>
            <span><b>RU / KZ</b> диалог</span>
          </div>
        </div>
        <div className="mk-hero-side">
          <div className="mk-orbit-art" aria-hidden="true">
            <div className="mk-orbit mk-orbit-a"/><div className="mk-orbit mk-orbit-b"/>
            <div className="mk-orbit-core"><span>MK</span><small>SHARED<br/>TABLE</small></div>
            <div className="mk-orbit-label mk-orbit-label-a">ONE CITY<br/>EIGHT KITCHENS</div>
            <div className="mk-orbit-label mk-orbit-label-b">FRESH<br/>CHOICES</div>
          </div>
          <div className="mk-hero-side-note"><span>01 / 08</span><p>Один разговор —<br/>и весь выбор рядом.</p></div>
        </div>
      </section>

      <section className="mk-facts" aria-label="Параметры сервиса">
        <div><strong>8</strong><span>отдельных ресторанов</span></div>
        <div><strong>763</strong><span>реальные позиции меню</span></div>
        <div><strong>60 мин</strong><span>минимум на подготовку</span></div>
        <div><strong>7k / 15k</strong><span>пороги бесплатной доставки</span></div>
      </section>

      <section className="mk-concierge" aria-labelledby="mk-concierge-title">
        <div className="mk-concierge-intro">
          <p className="mk-kicker">Начните с желания</p>
          <h2 id="mk-concierge-title">Что сегодня<br/><em>по вкусу?</em></h2>
          <p>Не нужно знать названия блюд. Напишите обычной фразой: кухня, бюджет, число гостей или ограничение.</p>
          <div className="mk-concierge-tags">
            <span>Опора на каталог</span><span>Цены по ID</span><span>Безопасный подбор</span>
          </div>
        </div>
        <div className="mk-concierge-launch">
          <div className="mk-launch-top">
            <span className="mk-launch-brand">mk<span>.</span> concierge</span>
            <span className="mk-status"><i/> готов к диалогу</span>
          </div>
          <button className="mk-launch-message" onClick={() => setChatOpen(true)}>
            <span>Спросите, что заказать…</span><b aria-hidden="true">↗</b>
          </button>
          <div className="mk-suggestions">
            {starters.map((starter) => (
              <button key={starter} onClick={() => { setChatOpen(true); void sendChat(starter); }}>{starter}</button>
            ))}
          </div>
          <p className="mk-launch-foot">Gemini 3.8 Flash · каталог проверяет каждую позицию и сумму</p>
        </div>
      </section>

      <section className="mk-section mk-restaurant-section" id="restaurants">
        <div className="mk-section-head">
          <div><p className="mk-kicker">Выберите направление</p><h2>Восемь кухонь.<br/><em>Своя атмосфера.</em></h2></div>
          <p>Если знаете любимое место — откройте его меню. Если ещё выбираете, консьерж сравнит подходящие варианты.</p>
        </div>
        <div className="mk-restaurant-grid">
          {restaurants.map((restaurant, index) => (
            <article className={"mk-restaurant mk-restaurant-" + (index % 4)} key={restaurant.name}>
              <div className="mk-restaurant-index">{String(index + 1).padStart(2, "0")}</div>
              <div className="mk-restaurant-monogram" aria-hidden="true">{restaurant.name.split(/[\s&]/)[0].slice(0, 2).toUpperCase()}</div>
              <div className="mk-restaurant-details">
                <span className="mk-restaurant-cuisine">{restaurant.cuisine}</span>
                <h3>{restaurant.name}</h3>
                <p>{restaurant.positions} позиций в каталоге</p>
                <div className="mk-restaurant-hours">
                  {restaurant.branches.map((branch) => <span key={branch.address}>{branch.opens}–{branch.closes}</span>)}
                </div>
                <button onClick={() => { setFilter(setRestaurantFilter, restaurant.name); document.getElementById("menu")?.scrollIntoView({ behavior: "smooth" }); }}>
                  Открыть меню <span aria-hidden="true">↗</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="mk-section mk-menu-section" id="menu">
        <div className="mk-section-head mk-menu-head">
          <div><p className="mk-kicker">Каталог · источник данных 27.12.2026</p><h2>Меню, которому<br/><em>можно доверять.</em></h2></div>
          <p>Названия, цены и доступные описания загружаются из исходной базы. Если состава или данных нет, интерфейс не заполняет пробелы догадками.</p>
        </div>
        <div className="mk-filter-panel">
          <label className="mk-search"><span aria-hidden="true">⌕</span><span className="sr-only">Поиск по меню</span><input value={query} onChange={(event) => setFilter(setQuery, event.target.value)} placeholder="Название, ингредиент или кухня"/></label>
          <label><span className="sr-only">Ресторан</span><select value={restaurantFilter} onChange={(event) => setFilter(setRestaurantFilter, event.target.value)}><option value="">Все рестораны</option>{restaurants.map((restaurant) => <option key={restaurant.name} value={restaurant.name}>{restaurant.name}</option>)}</select></label>
          <label><span className="sr-only">Категория</span><select value={categoryFilter} onChange={(event) => setFilter(setCategoryFilter, event.target.value)}><option value="">Все категории</option>{categories.map((category) => <option key={category} value={category}>{category}</option>)}</select></label>
          <label><span className="sr-only">Острота</span><select value={spicyFilter} onChange={(event) => setFilter(setSpicyFilter, event.target.value)}><option value="any">Любая острота</option><option value="not_spicy">Неострое по каталогу</option><option value="spicy">Острое по каталогу</option></select></label>
          <label><span className="sr-only">Сортировка</span><select value={sort} onChange={(event) => setFilter(setSort, event.target.value)}><option value="relevance">По совпадению</option><option value="price_asc">Сначала дешевле</option><option value="price_desc">Сначала дороже</option><option value="name">По названию</option></select></label>
        </div>
        <div className="mk-price-filter">
          <span>Цена, ₸</span>
          <input type="number" min="0" placeholder="От" value={minPrice} onChange={(event) => setFilter(setMinPrice, event.target.value)} aria-label="Минимальная цена"/>
          <span className="mk-filter-dash">—</span>
          <input type="number" min="0" placeholder="До" value={maxPrice} onChange={(event) => setFilter(setMaxPrice, event.target.value)} aria-label="Максимальная цена"/>
          <button onClick={() => { setQuery(""); setRestaurantFilter(""); setCategoryFilter(""); setSpicyFilter("any"); setSort("relevance"); setMinPrice(""); setMaxPrice(""); setPage(1); }}>Сбросить</button>
          <small aria-live="polite">{catalogLoading ? "Обновляем…" : total.toLocaleString("ru-RU") + " позиций"}</small>
        </div>
        <div className="mk-menu-grid">
          {catalogLoading && items.length === 0
            ? Array.from({ length: 8 }, (_, index) => <div className="mk-menu-skeleton" key={index}/>)
            : items.map((item, index) => (
              <article className="mk-menu-item" key={item.id}>
                <div className={"mk-menu-art mk-menu-art-" + (index % 4)} aria-hidden="true"><span>{String(index + 1).padStart(2, "0")}</span><b>{item.restaurant.slice(0, 1)}</b></div>
                <div className="mk-menu-item-content">
                  <div className="mk-menu-meta"><span>{item.restaurant}</span><span>{item.id}</span></div>
                  <h3>{item.name}</h3>
                  <p>{item.description || item.composition || "Состав и описание в источнике не указаны."}</p>
                  <div className="mk-menu-item-bottom">
                    <div><strong>{money(item.price_kzt)}</strong>{item.portion && <small>{item.portion}</small>}</div>
                    <button onClick={() => addToCart(item)} aria-label={"Добавить " + item.name + " в корзину"}>+</button>
                  </div>
                  <small className="mk-spice-note">{item.spiciness === "острое" ? "Острое по отметке каталога" : item.spiciness === "неострое" ? "Неострое по отметке каталога" : "Острота не указана"} · проверьте у кухни</small>
                </div>
              </article>
            ))}
        </div>
        {!catalogLoading && items.length === 0 && <div className="mk-empty"><h3>Ничего не найдено</h3><p>Измените поисковую фразу или снимите один из фильтров.</p></div>}
        {canPaginate && <div className="mk-pagination"><button disabled={page === 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>← Назад</button><span>{page} / {Math.ceil(total / 24)}</span><button disabled={page >= Math.ceil(total / 24)} onClick={() => setPage((value) => value + 1)}>Вперёд →</button></div>}
      </section>

      <section className="mk-order-process" id="process">
        <div><p className="mk-kicker">От запроса до оператора</p><h2>Ничего важного<br/><em>не теряется.</em></h2></div>
        <ol>
          <li><b>01</b><div><strong>Подбор</strong><span>Кухня, гости, бюджет и реальные блюда.</span></div></li>
          <li><b>02</b><div><strong>Получение</strong><span>Доставка, зона, адрес или самовывоз.</span></div></li>
          <li><b>03</b><div><strong>Время и оплата</strong><span>Минимум 60 минут, доступность филиала, способ оплаты.</span></div></li>
          <li><b>04</b><div><strong>Подтверждение</strong><span>Сумма повторно проверяется и заявка ждёт оператора.</span></div></li>
        </ol>
      </section>

      <footer className="mk-footer">
        <a className="mk-brand mk-footer-brand" href="#top"><span className="mk-brand-symbol">mk<span>.</span></span><span className="mk-brand-copy"><strong>MK FAMILY</strong><small>AKTOBE · FOOD COLLECTIVE</small></span></a>
        <p>Демонстрационный сервис. Оплата не выполняется, наличие и итоговый тариф подтверждает оператор.</p>
        <a href="/operator">Панель оператора ↗</a>
      </footer>

      <nav className="mk-mobile-nav" aria-label="Быстрая навигация">
        <a href="#top" aria-current={activeTab === "home" ? "page" : undefined} onClick={() => setActiveTab("home")}><span>⌂</span>Главная</a>
        <a href="#restaurants" aria-current={activeTab === "restaurants" ? "page" : undefined} onClick={() => setActiveTab("restaurants")}><span>▦</span>Рестораны</a>
        <a href="#menu" aria-current={activeTab === "menu" ? "page" : undefined} onClick={() => setActiveTab("menu")}><span>≋</span>Меню</a>
        <button onClick={() => setChatOpen(true)}><span>✳</span>AI</button>
        <button onClick={() => setCartOpen(true)}><span>＋</span>Корзина{cartCount > 0 ? " (" + cartCount + ")" : ""}</button>
      </nav>

      {notice && <div className="mk-toast" role="status" aria-live="polite"><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Закрыть уведомление">×</button></div>}

      {chatOpen && (
        <div className="mk-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setChatOpen(false); }}>
          <section className="mk-chat-panel" role="dialog" aria-modal="true" aria-labelledby="mk-chat-title">
            <header className="mk-chat-header">
              <div><span className="mk-chat-mark">mk<span>.</span></span><div><h2 id="mk-chat-title">AI-консьерж</h2><p><i/> помощь по меню · RU / KZ</p></div></div>
              <button onClick={() => setChatOpen(false)} aria-label="Закрыть чат">×</button>
            </header>
            <div className="mk-chat-guard">Ответы строятся по базе из 763 позиций. Полный состав блюд и аллергены в источнике не всегда указаны.</div>
            {activeOrderStage && (
              <div className="mk-order-progress" aria-label="Этап оформления">
                {["select_items", "fulfillment", "area", "address", "time", "payment", "confirmation"].map((stage, index) => {
                  const labels = ["Блюда", "Получение", "Зона", "Адрес", "Время", "Оплата", "Финал"];
                  const active = stage === activeOrderStage;
                  const passed = ["fulfillment", "branch", "area", "address", "time", "time_confirmation", "payment", "confirmation"].indexOf(activeOrderStage) >= index + 1;
                  return <span key={stage} className={active ? "active" : passed ? "passed" : ""}>{labels[index]}</span>;
                })}
              </div>
            )}
            <div className="mk-chat-thread" aria-live="polite" aria-relevant="additions">
              {chatMessages.map((message, index) => (
                <div className={"mk-chat-message " + message.role} key={index}>
                  <small>{message.role === "assistant" ? "MK CONCIERGE" : "ВЫ"}</small>
                  <p>{message.text}</p>
                </div>
              ))}
              {chatBusy && <div className="mk-chat-message assistant"><small>MK CONCIERGE</small><p className="mk-typing">Проверяю меню и условия <i/><i/><i/></p></div>}
              {chatRecommendations.length > 0 && (
                <div className="mk-chat-products">
                  {chatRecommendations.map((item, index) => (
                    <article key={item.id}>
                      <span>{String(index + 1).padStart(2, "0")} · {item.restaurant} · {item.id}</span>
                      <strong>{item.name}</strong>
                      <b>{money(item.price_kzt)}</b>
                      <button onClick={() => addToCart(item)}>Добавить в корзину</button>
                    </article>
                  ))}
                </div>
              )}
              {upsell && (
                <div className="mk-upsell">
                  <div><span>ОДНО ДОПОЛНЕНИЕ · {upsell.restaurant}</span><strong>{upsell.name}</strong><b>{money(upsell.price_kzt)}</b></div>
                  <button onClick={acceptUpsell}>Добавить</button>
                  <button className="mk-upsell-no" onClick={() => void declineUpsell()}>Не нужно</button>
                </div>
              )}
              {chatRecommendations.length > 0 && !session?.orderDraft && (
                <button className="mk-chat-order-cta" onClick={() => void sendChat("Оформить заказ")}>Перейти к оформлению →</button>
              )}
            </div>
            <div className="mk-chat-shortcuts">
              <button onClick={() => setChatInput("Хочу что-нибудь азиатское, нас двое, до 7000 ₸")}>Азиатское · 7 000 ₸</button>
              <button onClick={() => setChatInput("Подбери неострое")}>Неострое</button>
              <button onClick={() => setChatInput("Какие рестораны есть?")}>Рестораны</button>
            </div>
            <form className="mk-chat-compose" onSubmit={(event) => { event.preventDefault(); void sendChat(); }}>
              <label className="sr-only" htmlFor="mk-chat-input">Сообщение консьержу</label>
              <input id="mk-chat-input" value={chatInput} onChange={(event) => setChatInput(event.target.value)} placeholder="Напишите, что хочется…" autoComplete="off"/>
              <button type="submit" disabled={!chatInput.trim() || chatBusy} aria-label="Отправить сообщение">↑</button>
            </form>
            <div className="mk-chat-footer">AI: {chatProvider === "gemini" ? "Gemini 3.8 Flash" : "локальный резерв"} · цены и суммы проверяет код</div>
          </section>
        </div>
      )}

      {cartOpen && (
        <div className="mk-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setCartOpen(false); }}>
          <aside className="mk-side-panel" role="dialog" aria-modal="true" aria-labelledby="mk-cart-title">
            <header className="mk-panel-header"><div><p className="mk-kicker">Ваш выбор</p><h2 id="mk-cart-title">Корзина <em>{cartCount}</em></h2></div><button onClick={() => setCartOpen(false)} aria-label="Закрыть корзину">×</button></header>
            {!cart.length ? (
              <div className="mk-empty"><h3>Пока ничего нет</h3><p>Добавьте позицию из меню или попросите AI-консьержа собрать набор.</p><button className="mk-button-primary" onClick={() => { setCartOpen(false); document.getElementById("menu")?.scrollIntoView({ behavior: "smooth" }); }}>Открыть меню</button></div>
            ) : (
              <>
                <div className="mk-cart-lines">
                  {cart.map((line) => (
                    <div className="mk-cart-line" key={line.item.id}>
                      <div><small>{line.item.restaurant} · {line.item.id}</small><strong>{line.item.name}</strong><b>{money(line.item.price_kzt * line.quantity)}</b></div>
                      <div className="mk-quantity"><button onClick={() => changeQuantity(line.item.id, line.quantity - 1)} aria-label={"Уменьшить " + line.item.name}>−</button><span>{line.quantity}</span><button onClick={() => changeQuantity(line.item.id, line.quantity + 1)} aria-label={"Увеличить " + line.item.name}>+</button></div>
                    </div>
                  ))}
                </div>
                <div className="mk-cart-summary">
                  <div><span>Блюда</span><b>{money(subtotal)}</b></div>
                  <div><span>Доставка (предварительно)</span><b>{fulfillment === "pickup" ? "0 ₸" : estimatedDelivery ? "от " + money(estimatedDelivery) : "0 ₸"}</b></div>
                  <div className="grand"><span>Итого, предварительно</span><b>{money(subtotal + estimatedDelivery)}{estimatedDelivery ? " +" : ""}</b></div>
                  <small>Порог бесплатной доставки рассчитывается отдельно по каждой ресторанной части корзины. Точный тариф подтверждает оператор.</small>
                </div>
                <div className="mk-cart-actions">
                  <button className="mk-button-primary" onClick={() => { setCartOpen(false); setChatOpen(true); void sendChat("Оформить заказ"); }}>Оформить в чате <span aria-hidden="true">↗</span></button>
                  <button className="mk-button-secondary" onClick={() => { setCartOpen(false); setCheckoutOpen(true); }}>Быстрая демо-заявка</button>
                </div>
              </>
            )}
          </aside>
        </div>
      )}

      {checkoutOpen && (
        <div className="mk-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setCheckoutOpen(false); }}>
          <section className="mk-checkout-panel" role="dialog" aria-modal="true" aria-labelledby="mk-checkout-title">
            <header className="mk-panel-header"><div><p className="mk-kicker">Быстрое оформление</p><h2 id="mk-checkout-title">Детали <em>заявки</em></h2></div><button onClick={() => setCheckoutOpen(false)} aria-label="Закрыть оформление">×</button></header>
            <p className="mk-demo-note">Демо-режим: реальные платежи не выполняются, заказ не поступает в ресторан автоматически.</p>
            <form className="mk-checkout-form" onSubmit={submitOrder}>
              <fieldset><legend>Способ получения</legend><div className="mk-choice-row">
                <button type="button" className={fulfillment === "delivery" ? "selected" : ""} onClick={() => setFulfillment("delivery")}>Доставка</button>
                <button type="button" className={fulfillment === "pickup" ? "selected" : ""} onClick={() => setFulfillment("pickup")}>Самовывоз</button>
              </div></fieldset>
              {fulfillment === "delivery" && <>
                <label>Зона доставки<select value={area} onChange={(event) => setArea(event.target.value as "city" | "suburb")}><option value="city">По городу · бесплатно от 7 000 ₸</option><option value="suburb">Пригород · бесплатно от 15 000 ₸</option></select></label>
                {area === "suburb" && <label>Пригородная зона<select value={suburbName} onChange={(event) => setSuburbName(event.target.value)}>{suburbOptions.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>}
                <label>Адрес<input required value={address} onChange={(event) => setAddress(event.target.value)} placeholder="Улица и номер дома"/></label>
              </>}
              {restaurantTotals.map(([name]) => {
                const restaurant = restaurants.find((entry) => entry.name === name);
                if (!restaurant || restaurant.branches.length < 2) return null;
                return <label key={name}>Филиал · {name}<select value={branchByRestaurant[name] || restaurant.branches[0].address} onChange={(event) => setBranchByRestaurant((current) => ({ ...current, [name]: event.target.value }))}>{restaurant.branches.map((branch) => <option key={branch.address} value={branch.address}>{branch.address} · {branch.opens}–{branch.closes}</option>)}</select></label>;
              })}
              <label>Желаемое время · минимум через 60 минут<input type="datetime-local" required min={localDateTimeValue(new Date(Date.now() + 60 * 60_000))} value={requestedAt} onChange={(event) => setRequestedAt(event.target.value)}/></label>
              <label>Оплата · демонстрация<select value={payment} onChange={(event) => setPayment(event.target.value as "cash" | "card" | "simulated")}><option value="simulated">Без оплаты · демонстрация</option><option value="cash">Наличными при получении</option><option value="card">Картой при получении</option></select></label>
              <div className="mk-checkout-totals"><div><span>Блюда</span><b>{money(subtotal)}</b></div>{restaurantTotals.map(([name, amount]) => <div key={name}><span>{name}</span><b>{money(amount)}</b></div>)}<div><span>Доставка</span><b>{deliveryLabel}</b></div><div className="grand"><span>Предварительно</span><b>{money(subtotal + estimatedDelivery)}{estimatedDelivery ? " +" : ""}</b></div></div>
              <button className="mk-button-primary mk-submit" type="submit" disabled={orderBusy || !cart.length}>{orderBusy ? "Проверяем заказ…" : "Сформировать демо-заявку"}</button>
            </form>
          </section>
        </div>
      )}

      {orderResult && (
        <div className="mk-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setOrderResult(null); }}>
          <section className="mk-order-success" role="dialog" aria-modal="true" aria-labelledby="mk-order-success-title">
            <div className="mk-success-icon">✓</div><p className="mk-kicker">Заявка создана</p><h2 id="mk-order-success-title">Передано<br/><em>оператору.</em></h2>
            <strong className="mk-order-number">{orderResult.id}</strong><span className="mk-order-status">{orderResult.status}</span>
            <div className="mk-checkout-totals"><div><span>Блюда</span><b>{money(orderResult.itemsSubtotalKzt)}</b></div><div><span>Доставка от</span><b>{money(orderResult.deliveryFromKzt)}</b></div><div className="grand"><span>Предварительно от</span><b>{money(orderResult.preliminaryTotalFromKzt)}</b></div></div>
            <p>{orderResult.note}</p><button className="mk-button-primary" onClick={() => setOrderResult(null)}>Готово</button>
          </section>
        </div>
      )}
    </main>
  );
}
