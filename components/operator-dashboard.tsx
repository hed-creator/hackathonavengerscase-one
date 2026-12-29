"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { StoredOrder } from "@/lib/types";

const money=(value:number)=>value.toLocaleString("ru-RU")+" ₸";

export default function OperatorDashboard(){
  const [password,setPassword]=useState("");
  const [orders,setOrders]=useState<StoredOrder[]>([]);
  const [loggedIn,setLoggedIn]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [loaded,setLoaded]=useState(false);

  async function loadOrders(){
    setBusy(true);
    setError("");
    try{
      const response=await fetch("/api/orders",{cache:"no-store"});
      const data=await response.json() as {orders?:StoredOrder[];error?:string};
      if(!response.ok)throw new Error(data.error||"Не удалось открыть очередь заявок.");
      setOrders(data.orders??[]);
      setLoggedIn(true);
      setLoaded(true);
    }catch(e){
      setLoggedIn(false);
      setError(e instanceof Error?e.message:"Не удалось загрузить заявки.");
      setLoaded(true);
    }finally{setBusy(false);}
  }

  async function login(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    setBusy(true);
    setError("");
    try{
      const response=await fetch("/api/operator/login",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({password})
      });
      const data=await response.json() as {error?:string};
      if(!response.ok)throw new Error(data.error||"Не удалось войти.");
      setPassword("");
      await loadOrders();
    }catch(e){
      setError(e instanceof Error?e.message:"Ошибка входа.");
      setBusy(false);
    }
  }

  useEffect(()=>{void loadOrders();},[]);

  const totalAmount=useMemo(()=>orders.reduce((sum,order)=>sum+order.itemsSubtotalKzt,0),[orders]);
  const restaurantCount=useMemo(()=>new Set(orders.flatMap((order)=>order.restaurantSubtotals.map((entry)=>entry.restaurant))).size,[orders]);
  const pendingCount=orders.filter((order)=>order.status==="Ожидает подтверждения оператора").length;

  return <main className="operator-page">
    <header className="operator-head">
      <div>
        <div className="mk-kicker">MK FAMILY · OPERATOR DESK</div>
        <h1>Очередь <em>заказов.</em></h1>
        <p>Только демонстрационные заявки. Проверьте состав, филиал, время и предварительную сумму перед подтверждением в реальном процессе.</p>
      </div>
      <a className="mk-button-secondary" href="/">← На сайт</a>
    </header>

    {!loggedIn?(
      <form className="operator-login" onSubmit={login}>
        <b>Вход оператора</b>
        <label>Пароль панели
          <input type="password" required autoComplete="current-password" value={password} onChange={(event)=>setPassword(event.target.value)} placeholder="Задаётся через OPERATOR_PASSWORD"/>
        </label>
        <button type="submit" disabled={busy}>{busy?"Проверяем доступ…":"Войти в очередь"}</button>
        {error&&<span className="operator-error" role="alert">{error}</span>}
        {loaded&&!error&&<span className="operator-helper">Введите пароль, настроенный в серверных переменных окружения.</span>}
      </form>
    ):(
      <>
        <section className="operator-stats" aria-label="Сводка">
          <div className="operator-stat"><small>ЗАЯВОК В ОЧЕРЕДИ</small><b>{orders.length}</b></div>
          <div className="operator-stat"><small>ОЖИДАЮТ ПРОВЕРКИ</small><b>{pendingCount}</b></div>
          <div className="operator-stat"><small>СУММА БЛЮД · ДЕМО</small><b>{money(totalAmount)}</b></div>
        </section>
        <section className="operator-orders">
          <div className="operator-toolbar">
            <div><p className="mk-kicker">Последние обращения</p><h2>Заявки гостей</h2><small>{restaurantCount} ресторанов встречается в текущем списке</small></div>
            <button type="button" onClick={()=>void loadOrders()} disabled={busy}>{busy?"Обновляем…":"Обновить очередь ↻"}</button>
          </div>
          {error&&<p className="operator-error" role="alert">{error}</p>}
          {orders.length===0?(
            <div className="operator-empty"><h3>Пока нет заявок</h3><p>Создайте демо-заказ на сайте через AI-консьерж или корзину — он появится здесь после отправки.</p><a href="/">Перейти на сайт ↗</a></div>
          ):(
            <div className="operator-order-list">
              {orders.map((order)=>(
                <article className="operator-order-card" key={order.id}>
                  <div className="operator-order-top">
                    <div><small>{order.id} · {new Date(order.createdAt).toLocaleString("ru-RU")}</small><h3>{order.fulfillment==="delivery"?"Доставка":"Самовывоз"} · {order.restaurantSubtotals.map((entry)=>entry.restaurant).join(", ")}</h3></div>
                    <span className="status-pill">{order.status}</span>
                  </div>
                  <div className="operator-order-content">
                    <div className="operator-lines">
                      {order.lines.map((line)=>(
                        <div key={line.id}><span>{line.name} × {line.quantity} <small>{line.restaurant} · {line.id}</small></span><b>{money(line.lineTotalKzt)}</b></div>
                      ))}
                    </div>
                    <aside className="operator-order-total">
                      <small>ПРЕДВАРИТЕЛЬНЫЙ ИТОГ ОТ</small>
                      <strong>{money(order.preliminaryTotalFromKzt)}</strong>
                      <span>Блюда: {money(order.itemsSubtotalKzt)}</span>
                      <span>Доставка от: {money(order.deliveryFromKzt)}</span>
                    </aside>
                  </div>
                  <div className="operator-order-meta">
                    <span><b>Адрес</b>{order.address??"Самовывоз · "+order.restaurantSubtotals.map((entry)=>entry.branchAddress).join("; ")}</span>
                    <span><b>Зона</b>{order.fulfillment==="delivery"?(order.deliveryArea==="suburb"?"Пригород":"Город"):"Не требуется"}</span>
                    <span><b>Оплата</b>{order.paymentMethod==="cash"?"Наличными · демо":order.paymentMethod==="card"?"Картой при получении · демо":"Без оплаты · демо"}</span>
                  </div>
                  <div className="operator-order-branches">
                    {order.restaurantSubtotals.map((entry)=>(
                      <div key={entry.restaurant}><strong>{entry.restaurant}</strong><span>{entry.branchAddress}</span><span>К выбранному времени: {entry.readyAt}</span><span>{entry.delivery.label}</span></div>
                    ))}
                  </div>
                  <p className="operator-order-note">{order.note}</p>
                </article>
              ))}
            </div>
          )}
        </section>
      </>
    )}
  </main>;
}
