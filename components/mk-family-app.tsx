"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { ChatSession, MenuItem, Restaurant, StoredOrder } from "@/lib/types";

type CartLine={item:MenuItem;quantity:number};
type Message={role:"assistant"|"user";text:string};
type MenuResponse={total:number;items:MenuItem[];restaurants:Restaurant[];categories:string[]};

const money=(value:number)=>value.toLocaleString("ru-RU")+" ₸";
function localDateTimeValue(date:Date){
  const pad=(n:number)=>String(n).padStart(2,"0");
  return date.getFullYear()+"-"+pad(date.getMonth()+1)+"-"+pad(date.getDate())+"T"+pad(date.getHours())+":"+pad(date.getMinutes());
}
const starterMessages:Message[]=[{
  role:"assistant",
  text:"Сәлем! Я помогу с выбором и заказом во всех восьми ресторанах MK Family. Можете написать одним сообщением сразу всё: блюдо/кухню, число гостей, бюджет, ограничения, доставку или самовывоз, район, адрес и время. Я учту условия вместе и использую только каталог."
}];

export default function MkFamilyApp(){
  const [restaurants,setRestaurants]=useState<Restaurant[]>([]);
  const [categories,setCategories]=useState<string[]>([]);
  const [items,setItems]=useState<MenuItem[]>([]);
  const [total,setTotal]=useState(0);
  const [page,setPage]=useState(1);
  const [query,setQuery]=useState("");
  const [restaurantFilter,setRestaurantFilter]=useState("");
  const [categoryFilter,setCategoryFilter]=useState("");
  const [spicyFilter,setSpicyFilter]=useState("any");
  const [sort,setSort]=useState("relevance");
  const [minPrice,setMinPrice]=useState("");
  const [maxPrice,setMaxPrice]=useState("");
  const [catalogLoading,setCatalogLoading]=useState(true);
  const [cart,setCart]=useState<CartLine[]>([]);
  const [cartOpen,setCartOpen]=useState(false);
  const [checkoutOpen,setCheckoutOpen]=useState(false);
  const [fulfillment,setFulfillment]=useState<"delivery"|"pickup">("delivery");
  const [area,setArea]=useState<"city"|"suburb">("city");
  const [address,setAddress]=useState("");
  const [payment,setPayment]=useState<"cash"|"card"|"simulated">("simulated");
  const [requestedAt,setRequestedAt]=useState(()=>localDateTimeValue(new Date(Date.now()+90*60_000)));
  const [branchByRestaurant,setBranchByRestaurant]=useState<Record<string,string>>({});
  const [chatOpen,setChatOpen]=useState(false);
  const [chatInput,setChatInput]=useState("");
  const [chatMessages,setChatMessages]=useState<Message[]>(starterMessages);
  const [session,setSession]=useState<ChatSession|null>(null);
  const [chatBusy,setChatBusy]=useState(false);
  const [chatProvider,setChatProvider]=useState<"gemini"|"rules"|null>(null);
  const [chatRecommendations,setChatRecommendations]=useState<MenuItem[]>([]);
  const [upsell,setUpsell]=useState<MenuItem|null>(null);
  const [orderBusy,setOrderBusy]=useState(false);
  const [orderResult,setOrderResult]=useState<StoredOrder|null>(null);
  const [notice,setNotice]=useState("");

  useEffect(()=>{
    try{
      const savedCart=localStorage.getItem("mk-family-cart");
      if(savedCart){
        const parsed=JSON.parse(savedCart) as CartLine[];
        if(Array.isArray(parsed))setCart(parsed.filter((line)=>line?.item?.id&&Number.isInteger(line.quantity)&&line.quantity>0));
      }
      const savedSession=localStorage.getItem("mk-family-session");
      if(savedSession){
        const parsed=JSON.parse(savedSession) as ChatSession;
        setSession(parsed);
      }
      const savedMessages=localStorage.getItem("mk-family-messages");
      if(savedMessages){
        const parsed=JSON.parse(savedMessages) as Message[];
        if(Array.isArray(parsed)&&parsed.length)setChatMessages(parsed.slice(-40));
      }
    }catch{/* Ignore invalid browser cache and start a clean demo session. */}
  },[]);

  useEffect(()=>{
    try{localStorage.setItem("mk-family-cart",JSON.stringify(cart));}catch{/* Storage can be disabled. */}
  },[cart]);

  useEffect(()=>{
    try{
      if(session)localStorage.setItem("mk-family-session",JSON.stringify(session));
      localStorage.setItem("mk-family-messages",JSON.stringify(chatMessages.slice(-40)));
    }catch{/* Browser storage is optional. */}
  },[session,chatMessages]);

  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      setCatalogLoading(true);
      const params=new URLSearchParams({
        page:String(page),pageSize:"24",query,restaurant:restaurantFilter,category:categoryFilter,
        spicy:spicyFilter,sort
      });
      if(minPrice)params.set("minPrice",minPrice);
      if(maxPrice)params.set("maxPrice",maxPrice);
      try{
        const response=await fetch("/api/menu?"+params.toString(),{signal:controller.signal});
        if(!response.ok)throw new Error("Menu request failed");
        const data=await response.json() as MenuResponse;
        setItems(data.items);setTotal(data.total);setRestaurants(data.restaurants);setCategories(data.categories);
      }catch(error){
        if(error instanceof Error&&error.name!=="AbortError")setNotice("Не удалось обновить каталог. Перезагрузите страницу.");
      }finally{if(!controller.signal.aborted)setCatalogLoading(false);}
    }
    void load();
    return ()=>controller.abort();
  },[page,query,restaurantFilter,categoryFilter,spicyFilter,sort,minPrice,maxPrice]);

  const subtotal=useMemo(()=>cart.reduce((sum,line)=>sum+line.item.price_kzt*line.quantity,0),[cart]);
  const restaurantTotals=useMemo(()=>{
    const values=new Map<string,number>();
    for(const line of cart)values.set(line.item.restaurant,(values.get(line.item.restaurant)||0)+line.item.price_kzt*line.quantity);
    return [...values.entries()];
  },[cart]);
  const estimatedDelivery=useMemo(()=>{
    if(fulfillment==="pickup")return 0;
    return restaurantTotals.reduce((sum,[,amount])=>{
      const threshold=area==="suburb"?15000:7000;
      return sum+(amount>=threshold?0:600);
    },0);
  },[area,fulfillment,restaurantTotals]);

  function addToCart(item:MenuItem){
    setCart((current)=>{
      const found=current.find((line)=>line.item.id===item.id);
      return found?current.map((line)=>line.item.id===item.id?{...line,quantity:Math.min(99,line.quantity+1)}:line):[...current,{item,quantity:1}];
    });
    setNotice(item.name+" добавлено в корзину.");
  }
  function changeQuantity(id:string,quantity:number){
    setCart((current)=>quantity<=0?current.filter((line)=>line.item.id!==id):current.map((line)=>line.item.id===id?{...line,quantity:Math.min(99,quantity)}:line));
  }
  function setFilter(setter:(value:string)=>void,value:string){setter(value);setPage(1);}

  async function sendChat(){
    const message=chatInput.trim();
    if(!message||chatBusy)return;
    setChatInput("");
    setChatMessages((current)=>[...current,{role:"user",text:message}]);
    setChatBusy(true);
    try{
      const response=await fetch("/api/chat",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({
          message,
          session,
          sessionId:session?.id,
          history:[...chatMessages.slice(-11),{role:"user" as const,text:message}]
        })
      });
      const data=await response.json() as {reply:string;session?:ChatSession;recommendations?:MenuItem[];upsell?:MenuItem|null;aiProvider?:"gemini"|"rules";error?:string};
      if(!response.ok)throw new Error(data.error||"Не удалось получить ответ.");
      if(data.session)setSession(data.session);
      setChatProvider(data.aiProvider??"gemini");
      setChatRecommendations(data.recommendations??[]);
      setUpsell(data.upsell??null);
      setChatMessages((current)=>[...current,{role:"assistant",text:data.reply}]);
    }catch(error){
      setChatMessages((current)=>[...current,{role:"assistant",text:error instanceof Error?error.message:"Сервис временно недоступен."}]);
    }finally{setChatBusy(false);}
  }

  function declineUpsell(){
    setUpsell(null);
    setSession((current)=>current?{...current,upsellDeclined:true}:current);
    setChatMessages((current)=>[...current,{role:"assistant",text:"Хорошо, не буду предлагать дополнение к этому заказу."}]);
  }

  async function submitOrder(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!cart.length){setNotice("Корзина пуста.");return;}
    setOrderBusy(true);setOrderResult(null);
    const branchMap:Record<string,string>={...branchByRestaurant};
    for(const [name] of restaurantTotals){
      if(!branchMap[name]){
        const found=restaurants.find((restaurant)=>restaurant.name===name);
        if(found?.branches[0])branchMap[name]=found.branches[0].address;
      }
    }
    try{
      const response=await fetch("/api/orders",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({
          items:cart.map((line)=>({id:line.item.id,quantity:line.quantity})),
          fulfillment,deliveryArea:area,address,branchByRestaurant:branchMap,
          requestedAt:new Date(requestedAt).toISOString(),paymentMethod:payment
        })
      });
      const data=await response.json() as {order?:StoredOrder;error?:string};
      if(!response.ok)throw new Error(data.error||"Не удалось сформировать заявку.");
      if(data.order){setOrderResult(data.order);setCart([]);setCheckoutOpen(false);setCartOpen(false);setNotice("Демонстрационная заявка сформирована.");}
    }catch(error){setNotice(error instanceof Error?error.message:"Не удалось отправить заявку.");}
    finally{setOrderBusy(false);}
  }

  const canPaginate=total>24;
  const groupedBranchNames=restaurantTotals.map(([name])=>name);
  const deliveryEstimateLabel=fulfillment==="pickup"?"Бесплатно":estimatedDelivery===0?"Бесплатно по порогу":"от "+money(estimatedDelivery);

  return <main>
    <header className="site-header">
      <a className="brand" href="#top" aria-label="MK Family — на главную">
        <span className="brand-mark">MK</span><span><strong>MK FAMILY</strong><small>RESTAURANT COLLECTION</small></span>
      </a>
      <nav className="main-nav"><a href="#restaurants">Рестораны</a><a href="#menu">Меню</a><a href="#how">Как работает</a></nav>
      <div className="header-actions">
        <button className="button button-ghost button-small" onClick={()=>setChatOpen(true)}>AI-помощник</button>
        <button className="cart-button" onClick={()=>setCartOpen(true)} aria-label="Открыть корзину">
          Корзина <span>{cart.reduce((sum,line)=>sum+line.quantity,0)}</span>
        </button>
      </div>
    </header>

    <section className="hero-section" id="top">
      <div className="hero-copy">
        <div className="eyebrow"><span className="eyebrow-dot"/> ЕДИНЫЙ ГИД ПО 8 РЕСТОРАНАМ АКТОБЕ</div>
        <h1>Ваш вкус.<br/><em>Наш маршрут.</em></h1>
        <p className="hero-lead">Один помощник для всей коллекции MK Family. Найдём нужную кухню, подберём блюда под бюджет и подготовим заявку — без долгого поиска по разным меню.</p>
        <div className="hero-actions">
          <a className="button button-primary" href="#menu">Открыть меню <span>↗</span></a>
          <button className="button button-outline" onClick={()=>setChatOpen(true)}><span className="sparkle">✳</span> Подобрать с AI</button>
        </div>
        <div className="hero-footnote"><span>AKTOBE · KZ</span><span>763 ПОЗИЦИИ В КАТАЛОГЕ</span><span>RU / KZ</span></div>
      </div>
      <div className="hero-art" aria-label="Абстрактная графика фирменной коллекции ресторанов">
        <div className="hero-orbit orbit-one"/><div className="hero-orbit orbit-two"/>
        <div className="hero-disc"><div className="disc-inner"><span>MK</span><small>FAMILY<br/>TABLE</small></div></div>
        <div className="floating-tag tag-top"><span>01 — 08</span> ONE COLLECTION</div>
        <div className="floating-tag tag-bottom"><span>763</span> MENU ITEMS</div>
        <div className="hero-art-caption">GOOD FOOD<br/>SHARED MOMENTS</div>
        <span className="hero-star star-a">✳</span><span className="hero-star star-b">✳</span>
      </div>
    </section>

    <section className="trust-strip">
      <div><span className="trust-number">08</span><span><b>Ресторанов</b><small>одна точка входа</small></span></div>
      <div><span className="trust-number">763</span><span><b>Позиций меню</b><small>из исходной базы</small></span></div>
      <div><span className="trust-number">60′</span><span><b>Минимальный срок</b><small>ориентир по правилам доставки</small></span></div>
      <div><span className="trust-number">RU/KZ</span><span><b>Два языка</b><small>понимает смешанные запросы</small></span></div>
    </section>

    <section className="section restaurants-section" id="restaurants">
      <div className="section-heading">
        <div><div className="eyebrow">THE COLLECTION</div><h2>Восемь характеров.<br/><em>Одна семья.</em></h2></div>
        <p>От паназиатского вокa до казахской национальной кухни — выбирайте направление, а помощник подскажет, где искать.</p>
      </div>
      <div className="restaurant-grid">
        {restaurants.map((restaurant,index)=><article className="restaurant-card" key={restaurant.name+"-"+index}>
          <div className={"restaurant-art art-"+index}><span>{String(index+1).padStart(2,"0")}</span><b>{restaurant.name.split(/\s|&/)[0].slice(0,2).toUpperCase()}</b></div>
          <div className="restaurant-card-body">
            <div className="restaurant-card-top"><span className="restaurant-kind">{restaurant.cuisine}</span><span className="restaurant-count">{restaurant.positions} поз.</span></div>
            <h3>{restaurant.name}</h3>
            <p>{restaurant.branches.map((branch)=>branch.address).join(" · ")}</p>
            <div className="restaurant-meta"><span>◷ {restaurant.branches.map((branch)=>branch.opens+"–"+branch.closes).join(" / ")}</span><button onClick={()=>{setFilter(setRestaurantFilter,restaurant.name);document.getElementById("menu")?.scrollIntoView({behavior:"smooth"});}}>Меню <span>↗</span></button></div>
          </div>
        </article>)}
      </div>
    </section>

    <section className="section menu-section" id="menu">
      <div className="section-heading menu-heading">
        <div><div className="eyebrow">THE MENU</div><h2>Найдите своё<br/><em>любимое.</em></h2></div>
        <p>Полный каталог из исходной базы. Поиск учитывает названия, категории и заполненные описания — цены не генерируются AI.</p>
      </div>
      <div className="catalog-tools">
        <label className="search-field"><span>⌕</span><input value={query} onChange={(event)=>setFilter(setQuery,event.target.value)} placeholder="Блюдо, ингредиент или кухня…"/></label>
        <select value={restaurantFilter} onChange={(event)=>setFilter(setRestaurantFilter,event.target.value)}><option value="">Все рестораны</option>{restaurants.map((r)=><option key={r.name} value={r.name}>{r.name}</option>)}</select>
        <select value={categoryFilter} onChange={(event)=>setFilter(setCategoryFilter,event.target.value)}><option value="">Все категории</option>{categories.map((c)=><option key={c} value={c}>{c}</option>)}</select>
        <select value={spicyFilter} onChange={(event)=>setFilter(setSpicyFilter,event.target.value)}><option value="any">Любая острота</option><option value="not_spicy">Неострое по каталогу</option><option value="spicy">Острое по каталогу</option></select>
        <select value={sort} onChange={(event)=>setFilter(setSort,event.target.value)}><option value="relevance">По релевантности</option><option value="price_asc">Сначала дешевле</option><option value="price_desc">Сначала дороже</option><option value="name">По названию</option></select>
      </div>
      <div className="quick-categories" aria-label="Популярные категории">
        <button type="button" className={categoryFilter===""?"active":""} onClick={()=>setFilter(setCategoryFilter,"")}>Все категории</button>
        {categories.slice(0,6).map((category)=><button type="button" key={category} className={categoryFilter===category?"active":""} onClick={()=>setFilter(setCategoryFilter,category)}>{category}</button>)}
      </div>
      <div className="price-tools">
        <span>Цена, ₸</span><input type="number" min="0" placeholder="От" value={minPrice} onChange={(event)=>setFilter(setMinPrice,event.target.value)}/><span>—</span><input type="number" min="0" placeholder="До" value={maxPrice} onChange={(event)=>setFilter(setMaxPrice,event.target.value)}/>
        <button onClick={()=>{setQuery("");setRestaurantFilter("");setCategoryFilter("");setSpicyFilter("any");setSort("relevance");setMinPrice("");setMaxPrice("");setPage(1);}}>Сбросить фильтры</button>
      </div>
      <div className="catalog-resultline"><span>{catalogLoading?"Обновляем каталог…":total.toLocaleString("ru-RU")+" позиций найдено"}</span><span>Источник меню: aktobefood.kz · обновлено 27.12.2026</span></div>
      <div className="menu-grid">
        {catalogLoading&&items.length===0?Array.from({length:8},(_,i)=><div className="menu-skeleton" key={i}/>):items.map((item)=><article className="menu-card" key={item.id}>
          <div className="menu-card-top"><span className="menu-category">{item.category}</span><span className="menu-id">{item.id}</span></div>
          <div className="menu-symbol"><span>{item.restaurant.slice(0,1)}</span><i>✳</i></div>
          <div className="menu-card-copy"><small>{item.restaurant}</small><h3>{item.name}</h3><p>{item.description||item.composition||"Описание и полный состав в источнике не указаны."}</p></div>
          <div className="menu-card-bottom"><div><strong>{money(item.price_kzt)}</strong>{item.portion&&<small>{item.portion}</small>}</div><button onClick={()=>addToCart(item)} aria-label={"Добавить "+item.name}>+</button></div>
          <div className="menu-disclaimer">{item.spiciness==="острое"?"Острое по отметке каталога":item.spiciness==="неострое"?"Неострое по отметке каталога":"Острота не указана"} · требуется подтверждение кухни</div>
        </article>)}
      </div>
      {!catalogLoading&&items.length===0&&<div className="empty-state"><span>⌕</span><h3>Ничего не найдено</h3><p>Попробуйте изменить запрос или убрать часть фильтров.</p></div>}
      {canPaginate&&<div className="pagination"><button disabled={page===1} onClick={()=>setPage((value)=>Math.max(1,value-1))}>← Назад</button><span>Страница {page} из {Math.ceil(total/24)}</span><button disabled={page>=Math.ceil(total/24)} onClick={()=>setPage((value)=>value+1)}>Далее →</button></div>}
    </section>

    <section className="assistant-banner" id="how">
      <div className="assistant-banner-symbol"><span>MK</span><i>✳</i></div>
      <div><div className="eyebrow">YOUR TABLE, YOUR WAY</div><h2>Не знаете, что выбрать?<br/><em>Спросите помощника.</em></h2><p>Расскажите, чего хочется, на сколько человек и какой бюджет. Он проверит каталог и предложит реальные позиции с ценами.</p></div>
      <button className="button button-light" onClick={()=>setChatOpen(true)}>Начать диалог <span>↗</span></button>
    </section>

    <nav className="mobile-dock" aria-label="Быстрая навигация">
      <a href="#top"><span>⌂</span><small>Главная</small></a>
      <a href="#restaurants"><span>◇</span><small>Рестораны</small></a>
      <a href="#menu"><span>▦</span><small>Меню</small></a>
      <button type="button" onClick={()=>setChatOpen(true)}><span>✳</span><small>AI-гид</small></button>
      <button type="button" onClick={()=>setCartOpen(true)}><span>♧{cart.reduce((sum,line)=>sum+line.quantity,0)>0&&<i>{cart.reduce((sum,line)=>sum+line.quantity,0)}</i>}</span><small>Корзина</small></button>
    </nav>

    <footer className="site-footer">
      <a className="brand footer-brand" href="#top"><span className="brand-mark">MK</span><span><strong>MK FAMILY</strong><small>RESTAURANT COLLECTION</small></span></a>
      <p>Демонстрационный AI-гид по ресторанам MK Family.<br/>Не является системой приёма реальных заказов или оплаты.</p>
      <div><a href="#restaurants">Рестораны</a><a href="#menu">Меню</a><a href="/operator">Панель оператора ↗</a></div>
      <small className="copyright">© 2026 · QUATATHON DEMO</small>
    </footer>

    {notice&&<div className="toast" role="status"><span>{notice}</span><button onClick={()=>setNotice("")}>×</button></div>}

    {chatOpen&&<div className="overlay" onMouseDown={(event)=>{if(event.target===event.currentTarget)setChatOpen(false);}}>
      <section className="chat-panel" aria-label="AI-помощник">
        <div className="panel-header"><div className="assistant-avatar">MK<span>✳</span></div><div><b>MK AI CONCIERGE</b><small><span className="online-dot"/> Помощник по меню · RU / KZ</small></div><button className="close-button" onClick={()=>setChatOpen(false)}>×</button></div>
        <div className="chat-context-note">Можно указать все условия сразу — кухня, гости, бюджет, ограничения, зона доставки и время. Проверяем меню и цены по каталогу.</div>
        <div className="chat-thread">
          {chatMessages.map((message,index)=><div className={"chat-bubble "+message.role} key={index}><small>{message.role==="assistant"?"MK AI":"ВЫ"}</small><p>{message.text}</p></div>)}
          {chatBusy&&<div className="chat-bubble assistant"><small>MK AI</small><p className="typing">Подбираю по каталогу <i/><i/><i/></p></div>}
          {chatRecommendations.length>0&&<div className="chat-recommendations">{chatRecommendations.map((item)=><div key={item.id}><span>{item.restaurant} · {item.id}</span><b>{item.name}</b><strong>{money(item.price_kzt)}</strong><button onClick={()=>addToCart(item)}>Добавить в корзину +</button></div>)}</div>}
          {upsell&&<div className="upsell-card"><div><small>ИДЕЯ К ЗАКАЗУ</small><b>{upsell.name}</b><strong>{money(upsell.price_kzt)}</strong></div><button onClick={()=>{addToCart(upsell);setUpsell(null);}}>Добавить</button><button className="text-button" onClick={declineUpsell}>Не нужно</button></div>}
        </div>
        <div className="chat-shortcuts"><button onClick={()=>setChatInput("Нас трое, хотим неострое из Sarqyt, до 8 000 ₸, доставка в Келешек к 20:00")}>Все условия сразу</button><button onClick={()=>setChatInput("Подбери что-нибудь неострое до 5 000 ₸")}>Неострое до бюджета</button><button onClick={()=>setChatInput("Сәлем! Екі адамға 7000 ₸ дейін бірдеңе ұсыныңыз")}>Қазақша · 2 адам</button></div>
        <form className="chat-compose" onSubmit={(event)=>{event.preventDefault();void sendChat();}}>
          <input value={chatInput} onChange={(event)=>setChatInput(event.target.value)} placeholder="Напишите все условия одним сообщением: блюдо, бюджет, гости, ограничения, адрес и время…"/>
          <button type="submit" disabled={!chatInput.trim()||chatBusy}>↑</button>
        </form>
        <div className="chat-footer">AI: {chatProvider==="gemini"?"Gemini подключён":chatProvider==="rules"?"ответ по базе меню":"ожидание ответа"} · цены проверяются по базе</div>
      </section>
    </div>}

    {cartOpen&&<div className="overlay" onMouseDown={(event)=>{if(event.target===event.currentTarget)setCartOpen(false);}}>
      <aside className="cart-panel">
        <div className="panel-header"><div><small>YOUR SELECTION</small><h2>Корзина <em>({cart.length})</em></h2></div><button className="close-button" onClick={()=>setCartOpen(false)}>×</button></div>
        {cart.length===0?<div className="empty-state"><span>＋</span><h3>Пока пусто</h3><p>Добавьте блюда из каталога или попросите AI подобрать набор.</p><button className="button button-primary" onClick={()=>{setCartOpen(false);document.getElementById("menu")?.scrollIntoView({behavior:"smooth"});}}>Перейти к меню</button></div>:
          <><div className="cart-lines">{cart.map((line)=><div className="cart-line" key={line.item.id}><div><small>{line.item.restaurant} · {line.item.id}</small><b>{line.item.name}</b><strong>{money(line.item.price_kzt*line.quantity)}</strong></div><div className="quantity-control"><button onClick={()=>changeQuantity(line.item.id,line.quantity-1)}>−</button><span>{line.quantity}</span><button onClick={()=>changeQuantity(line.item.id,line.quantity+1)}>+</button></div></div>)}</div>
          <div className="cart-totals"><div><span>Блюда</span><b>{money(subtotal)}</b></div><div><span>Доставка</span><b>{deliveryEstimateLabel}</b></div><div className="total-line"><span>Предварительно</span><b>{money(subtotal+estimatedDelivery)}{fulfillment==="delivery"&&estimatedDelivery>0?" +":""}</b></div><small>Точный тариф курьера подтверждает оператор. Для нескольких ресторанов порог бесплатной доставки считается отдельно.</small></div>
          <button className="button button-primary full-button" onClick={()=>{setCartOpen(false);setCheckoutOpen(true);}}>Перейти к оформлению <span>↗</span></button></>}
      </aside>
    </div>}

    {checkoutOpen&&<div className="overlay" onMouseDown={(event)=>{if(event.target===event.currentTarget)setCheckoutOpen(false);}}>
      <section className="checkout-panel">
        <div className="panel-header"><div><small>DEMO ORDER</small><h2>Подготовить <em>заявку</em></h2></div><button className="close-button" onClick={()=>setCheckoutOpen(false)}>×</button></div>
        <div className="demo-alert">Демонстрационный режим. Не вводите реальные персональные данные. Заявка не поступает в ресторан автоматически; статус — ожидание подтверждения оператора.</div>
        <form onSubmit={submitOrder} className="checkout-form">
          <div className="form-label">Способ получения</div><div className="choice-row"><button type="button" className={fulfillment==="delivery"?"choice active":"choice"} onClick={()=>setFulfillment("delivery")}>Доставка</button><button type="button" className={fulfillment==="pickup"?"choice active":"choice"} onClick={()=>setFulfillment("pickup")}>Самовывоз</button></div>
          {fulfillment==="delivery"&&<><label>Зона доставки<select value={area} onChange={(event)=>setArea(event.target.value as "city"|"suburb")}><option value="city">По городу</option><option value="suburb">Пригород (Нур-Сити, Келешек, Заречный…)</option></select></label><label>Тестовый адрес<input required value={address} onChange={(event)=>setAddress(event.target.value)} placeholder="Например: ТЕСТ, пр. Абая, 10"/></label></>}
          {groupedBranchNames.map((name)=>{
            const restaurant=restaurants.find((r)=>r.name===name);
            if(!restaurant||restaurant.branches.length<2)return null;
            return <label key={name}>Филиал — {name}<select value={branchByRestaurant[name]||restaurant.branches[0].address} onChange={(event)=>setBranchByRestaurant((current)=>({...current,[name]:event.target.value}))}>{restaurant.branches.map((branch)=><option key={branch.address} value={branch.address}>{branch.address} · {branch.opens}–{branch.closes}</option>)}</select></label>;
          })}
          <label>Желаемое время (минимум через 60 минут)<input type="datetime-local" required value={requestedAt} min={localDateTimeValue(new Date(Date.now()+60*60_000))} onChange={(event)=>setRequestedAt(event.target.value)}/></label>
          <label>Способ оплаты (симуляция)<select value={payment} onChange={(event)=>setPayment(event.target.value as "cash"|"card"|"simulated")}><option value="simulated">Только демонстрация</option><option value="cash">Наличными при получении (демо)</option><option value="card">Картой при получении (демо)</option></select></label>
          <div className="checkout-summary"><div><span>Стоимость блюд</span><b>{money(subtotal)}</b></div>{restaurantTotals.map(([name,amount])=><div key={name}><span>{name}</span><b>{money(amount)}</b></div>)}<div><span>Доставка по каждому ресторану</span><b>{deliveryEstimateLabel}</b></div><div className="total-line"><span>Предварительно</span><b>{money(subtotal+estimatedDelivery)}</b></div></div>
          <button className="button button-primary full-button" type="submit" disabled={orderBusy||!cart.length}>{orderBusy?"Формируем заявку…":"Сформировать демо-заявку →"}</button>
        </form>
      </section>
    </div>}

    {orderResult&&<div className="overlay" onMouseDown={(event)=>{if(event.target===event.currentTarget)setOrderResult(null);}}>
      <section className="order-success"><div className="success-mark">✓</div><div className="eyebrow">REQUEST CREATED</div><h2>Заявка <em>подготовлена.</em></h2><p className="order-number">{orderResult.id}</p><span className="status-pill">{orderResult.status}</span><div className="order-result-details"><div><span>Блюда</span><b>{money(orderResult.itemsSubtotalKzt)}</b></div><div><span>Доставка от</span><b>{orderResult.deliveryFromKzt?money(orderResult.deliveryFromKzt):"0 ₸"}</b></div><div><span>Предварительно от</span><b>{money(orderResult.preliminaryTotalFromKzt)}</b></div></div><p>{orderResult.note}</p><button className="button button-primary full-button" onClick={()=>setOrderResult(null)}>Понятно</button></section>
    </div>}
  </main>;
}
