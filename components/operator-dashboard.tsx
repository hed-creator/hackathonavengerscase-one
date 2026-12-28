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
  async function loadOrders(){
    setBusy(true);setError("");
    try{
      const response=await fetch("/api/orders",{cache:"no-store"});
      const data=await response.json() as {orders?:StoredOrder[];error?:string};
      if(!response.ok)throw new Error(data.error||"Нет доступа.");
      setOrders(data.orders??[]);setLoggedIn(true);
    }catch(e){setError(e instanceof Error?e.message:"Не удалось загрузить заявки.");}
    finally{setBusy(false);}
  }
  async function login(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setBusy(true);setError("");
    try{
      const response=await fetch("/api/operator/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password})});
      const data=await response.json() as {error?:string};
      if(!response.ok)throw new Error(data.error||"Ошибка входа.");
      setPassword("");await loadOrders();
    }catch(e){setError(e instanceof Error?e.message:"Не удалось войти.");setBusy(false);}
  }
  useEffect(()=>{void loadOrders();},[]);
  const totalAmount=useMemo(()=>orders.reduce((sum,order)=>sum+order.itemsSubtotalKzt,0),[orders]);
  const restaurantCount=useMemo(()=>new Set(orders.flatMap((order)=>order.restaurantSubtotals.map((r)=>r.restaurant))).size,[orders]);
  return <main className="operator-page">
    <div className="operator-head"><div><div className="eyebrow">MK FAMILY · INTERNAL DEMO</div><h1>Панель <em>оператора.</em></h1><p>Тестовые заявки и агрегированная статистика. Данные не являются настоящими заказами клиентов и не содержат номера телефона.</p></div><a className="button button-outline" href="/">← На сайт</a></div>
    {!loggedIn?<form className="operator-login" onSubmit={login}><b>Вход для оператора</b><label>Пароль панели<input type="password" required value={password} onChange={(event)=>setPassword(event.target.value)} placeholder="Задаётся через OPERATOR_PASSWORD"/></label><button disabled={busy}>{busy?"Проверяем…":"Войти"}</button>{error&&<span className="operator-error">{error}</span>}</form>:
      <><div className="operator-stats"><div className="operator-stat"><small>ДЕМО-ЗАЯВКИ</small><b>{orders.length}</b></div><div className="operator-stat"><small>СУММА ПОЗИЦИЙ</small><b>{money(totalAmount)}</b></div><div className="operator-stat"><small>РЕСТОРАНОВ В ЗАЯВКАХ</small><b>{restaurantCount}</b></div></div>
      <section className="operator-orders"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:15}}><h2>Последние заявки</h2><button className="button button-outline button-small" onClick={()=>void loadOrders()} disabled={busy}>Обновить ↻</button></div>
      {orders.length===0?<p style={{fontSize:11,color:"#858c81"}}>Пока нет демонстрационных заявок. Создайте заявку через корзину на главной странице.</p>:
        orders.map((order)=><article className="operator-order" key={order.id}><div><small>{order.id} · {new Date(order.createdAt).toLocaleString("ru-RU")}</small><b>{order.lines.map((line)=>line.name+" ×"+line.quantity).join(", ")}</b><p>{order.restaurantSubtotals.map((r)=>r.restaurant+" — "+money(r.subtotalKzt)+" (доставка "+r.delivery.label+")").join(" · ")}</p><span className="status-pill">{order.status}</span></div><div><strong>{money(order.preliminaryTotalFromKzt)}+</strong></div></article>)}
      </section></>}
  </main>;
}
