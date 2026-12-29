import { randomUUID } from "node:crypto";
import { restaurants } from "./data";
import { getEarliestAvailableTime, isRestaurantOpen, formatAktobeDate } from "./hours";
import { calculateCart, calculateDelivery } from "./pricing";
import { saveOrder } from "./store";
import type { Branch, DeliveryArea, Fulfillment, PaymentMethod, StoredOrder } from "./types";

export interface CreateOrderInput {
  items:Array<{id:string;quantity:number}>; fulfillment:Fulfillment; deliveryArea?:DeliveryArea;
  address?:string; branchByRestaurant?:Record<string,string>; requestedAt?:string; paymentMethod:PaymentMethod;
}
export class OrderValidationError extends Error {
  constructor(message:string){super(message);this.name="OrderValidationError";}
}
export async function createDemoOrder(input:CreateOrderInput):Promise<StoredOrder> {
  if(!Array.isArray(input.items)||input.items.length===0)throw new OrderValidationError("Корзина пуста. Добавьте хотя бы одну позицию.");
  if(input.fulfillment!=="delivery"&&input.fulfillment!=="pickup")throw new OrderValidationError("Выберите доставку или самовывоз.");
  if(input.fulfillment==="delivery"&&!input.address?.trim())throw new OrderValidationError("Для доставки нужен тестовый адрес.");
  if(input.fulfillment==="delivery"&&!["city","suburb"].includes(input.deliveryArea??""))throw new OrderValidationError("Уточните зону доставки.");
  if(!["cash","card","simulated"].includes(input.paymentMethod))throw new OrderValidationError("Укажите демонстрационный способ оплаты.");
  const calculated=calculateCart(input.items);
  if(calculated.errors.length)throw new OrderValidationError(calculated.errors.join(" "));
  if(!calculated.lines.length)throw new OrderValidationError("Не удалось проверить корзину.");

  const requested=input.requestedAt?new Date(input.requestedAt):new Date(Date.now()+60*60_000);
  if(!Number.isFinite(requested.getTime()))throw new OrderValidationError("Некорректное время заказа.");
  const earliestAllowed=new Date(Date.now()+60*60_000);
  if(requested.getTime()<earliestAllowed.getTime()) {
    throw new OrderValidationError("Минимальное время приготовления и доставки — 60 минут. Ближайший ориентир: "+formatAktobeDate(earliestAllowed)+".");
  }

  const grouped=new Map<string,typeof calculated.lines>();
  for(const line of calculated.lines){const list=grouped.get(line.restaurant)??[];list.push(line);grouped.set(line.restaurant,list);}
  const restaurantSubtotals:StoredOrder["restaurantSubtotals"]=[];
  let deliveryFromKzt=0;
  for(const [restaurantName,lines] of grouped.entries()){
    const restaurant=restaurants.find((entry)=>entry.name===restaurantName);
    if(!restaurant)throw new OrderValidationError("Ресторан для позиции меню не найден.");
    const branchAddress=input.branchByRestaurant?.[restaurantName]??restaurant.branches[0]?.address;
    const branch=restaurant.branches.find((item:Branch)=>item.address===branchAddress);
    if(!branch)throw new OrderValidationError("Выберите филиал ресторана "+restaurantName+".");
    if(!isRestaurantOpen(restaurant,branch,requested,input.fulfillment)){
      const earliest=getEarliestAvailableTime(restaurant,branch,new Date(),input.fulfillment);
      throw new OrderValidationError(restaurantName+" не сможет выполнить заказ на выбранное время. Ближайший допустимый ориентир: "+(earliest?formatAktobeDate(earliest):"уточните у оператора")+".");
    }
    const subtotal=lines.reduce((sum,line)=>sum+line.lineTotalKzt,0);
    const delivery=calculateDelivery(subtotal,input.deliveryArea??"city",input.fulfillment);
    deliveryFromKzt+=delivery.feeFromKzt;
    restaurantSubtotals.push({restaurant:restaurantName,subtotalKzt:subtotal,delivery,branchAddress,readyAt:formatAktobeDate(requested)});
  }
  const itemsSubtotalKzt=calculated.subtotalKzt;
  const order:StoredOrder={
    id:"MK-"+randomUUID().slice(0,8).toUpperCase(),createdAt:new Date().toISOString(),
    status:"Ожидает подтверждения оператора",lines:calculated.lines,restaurantSubtotals,
    fulfillment:input.fulfillment,deliveryArea:input.deliveryArea??"city",
    address:input.fulfillment==="delivery"?input.address!.trim().slice(0,180):null,
    paymentMethod:input.paymentMethod,itemsSubtotalKzt,deliveryFromKzt,
    preliminaryTotalFromKzt:itemsSubtotalKzt+deliveryFromKzt,
    note:"Демонстрационная заявка. Реальный заказ, наличие, точное время и доставка не подтверждены; требуется оператор MK Family. Оплата не выполнялась."
  };
  await saveOrder(order);return order;
}
