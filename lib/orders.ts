import { randomUUID } from "node:crypto";
import { deliveryRules, restaurants } from "./data";
import { isRestaurantOpen, formatAktobeDate } from "./hours";
import { calculateCart, calculateDelivery } from "./pricing";
import { saveOrder } from "./store";
import { normalizeText } from "./normalize";
import type { Branch, DeliveryArea, Fulfillment, PaymentMethod, StoredOrder } from "./types";

export interface CreateOrderInput {
  items:Array<{id:string;quantity:number}>; fulfillment:Fulfillment; deliveryArea?:DeliveryArea;
  address?:string; branchByRestaurant?:Record<string,string>; requestedAt?:string; paymentMethod:PaymentMethod;
}
export class OrderValidationError extends Error {
  constructor(message:string){super(message);this.name="OrderValidationError";}
}

export interface OrderScheduleRequirement {
  restaurantName:string;
  branch:Branch;
}

export function findEarliestCommonOrderTime(
  requirements:OrderScheduleRequirement[],
  from:Date=new Date(),
  fulfillment:Fulfillment="delivery"
):Date|null {
  if(!requirements.length)return null;
  const minimum=from.getTime()+deliveryRules.min_minutes*60_000;
  const step=5*60_000;
  const first=Math.ceil(minimum/step)*step;
  for(let timestamp=first;timestamp<=first+72*60*60_000;timestamp+=step){
    const candidate=new Date(timestamp);
    const allAvailable=requirements.every(({restaurantName,branch})=>{
      const restaurant=restaurants.find((entry)=>entry.name===restaurantName);
      return Boolean(restaurant&&isRestaurantOpen(restaurant,branch,candidate,fulfillment));
    });
    if(allAvailable)return candidate;
  }
  return null;
}

export function validateDeliveryArea(area:DeliveryArea,address:string):void {
  const normalizedAddress=normalizeText(address);
  const namedSuburbs=deliveryRules.suburb
    .filter((name)=>normalizeText(name)!=="prigorod")
    .filter((name)=>normalizedAddress.includes(normalizeText(name)));
  if(area==="suburb"&&!namedSuburbs.length){
    throw new OrderValidationError(
      "Для пригородного тарифа укажите конкретную пригородную зону из списка: "+
      deliveryRules.suburb.filter((name)=>normalizeText(name)!=="prigorod").join(", ")+"."
    );
  }
  if(area==="city"&&namedSuburbs.length){
    throw new OrderValidationError(
      "Адрес относится к пригородной зоне ("+namedSuburbs[0]+"). Выберите «Пригород», чтобы применить порог 15 000 ₸."
    );
  }
}

export async function createDemoOrder(input:CreateOrderInput):Promise<StoredOrder> {
  if(!Array.isArray(input.items)||input.items.length===0)throw new OrderValidationError("Корзина пуста. Добавьте хотя бы одну позицию.");
  if(input.fulfillment!=="delivery"&&input.fulfillment!=="pickup")throw new OrderValidationError("Выберите доставку или самовывоз.");
  if(input.fulfillment==="delivery"&&!input.address?.trim())throw new OrderValidationError("Для доставки нужен адрес.");
  if(input.fulfillment==="delivery"&&!(["city","suburb"] as string[]).includes(input.deliveryArea??""))throw new OrderValidationError("Уточните зону доставки.");
  if(!["cash","card","simulated"].includes(input.paymentMethod))throw new OrderValidationError("Укажите демонстрационный способ оплаты.");
  const normalizedAddress=input.address?.trim().slice(0,180)??"";
  if(input.fulfillment==="delivery")validateDeliveryArea(input.deliveryArea??"city",normalizedAddress);

  const calculated=calculateCart(input.items);
  if(calculated.errors.length)throw new OrderValidationError(calculated.errors.join(" "));
  if(!calculated.lines.length)throw new OrderValidationError("Не удалось проверить корзину.");

  const requested=input.requestedAt?new Date(input.requestedAt):new Date(Date.now()+deliveryRules.min_minutes*60_000);
  if(!Number.isFinite(requested.getTime()))throw new OrderValidationError("Некорректное время заказа.");

  const grouped=new Map<string,typeof calculated.lines>();
  for(const line of calculated.lines){const list=grouped.get(line.restaurant)??[];list.push(line);grouped.set(line.restaurant,list);}
  const restaurantSubtotals:StoredOrder["restaurantSubtotals"]=[];
  const scheduleRequirements:OrderScheduleRequirement[]=[];
  for(const [restaurantName] of grouped.entries()){
    const restaurant=restaurants.find((entry)=>entry.name===restaurantName);
    if(!restaurant)throw new OrderValidationError("Ресторан для позиции меню не найден.");
    const branchAddress=input.branchByRestaurant?.[restaurantName]??restaurant.branches[0]?.address;
    const branch=restaurant.branches.find((item:Branch)=>item.address===branchAddress);
    if(!branch)throw new OrderValidationError("Выберите филиал ресторана "+restaurantName+".");
    scheduleRequirements.push({restaurantName,branch});
  }

  const earliestCommon=findEarliestCommonOrderTime(scheduleRequirements,new Date(),input.fulfillment);
  if(!earliestCommon){
    throw new OrderValidationError("Не нашёл общего времени, когда все выбранные рестораны смогут выполнить заказ. Выберите другой состав заказа или уточните время у оператора.");
  }
  const minimumAllowed=new Date(Date.now()+deliveryRules.min_minutes*60_000);
  const allOpenAtRequested=scheduleRequirements.every(({restaurantName,branch})=>{
    const restaurant=restaurants.find((entry)=>entry.name===restaurantName);
    return Boolean(restaurant&&isRestaurantOpen(restaurant,branch,requested,input.fulfillment));
  });
  if(requested.getTime()<minimumAllowed.getTime()||!allOpenAtRequested){
    throw new OrderValidationError(
      "Заказу нужно не меньше "+deliveryRules.min_minutes+" минут, а выбранный филиал должен работать к этому времени. Ближайшее общее доступное время: "+
      formatAktobeDate(earliestCommon)+"."
    );
  }

  let deliveryFromKzt=0;
  for(const [restaurantName,lines] of grouped.entries()){
    const requirement=scheduleRequirements.find((entry)=>entry.restaurantName===restaurantName)!;
    const subtotal=lines.reduce((sum,line)=>sum+line.lineTotalKzt,0);
    const delivery=calculateDelivery(subtotal,input.deliveryArea??"city",input.fulfillment);
    deliveryFromKzt+=delivery.feeFromKzt;
    restaurantSubtotals.push({
      restaurant:restaurantName,subtotalKzt:subtotal,delivery,
      branchAddress:requirement.branch.address,readyAt:formatAktobeDate(requested)
    });
  }
  const itemsSubtotalKzt=calculated.subtotalKzt;
  const order:StoredOrder={
    id:"MK-"+randomUUID().slice(0,8).toUpperCase(),createdAt:new Date().toISOString(),
    status:"Ожидает подтверждения оператора",lines:calculated.lines,restaurantSubtotals,
    fulfillment:input.fulfillment,deliveryArea:input.deliveryArea??"city",
    address:input.fulfillment==="delivery"?normalizedAddress:null,
    paymentMethod:input.paymentMethod,itemsSubtotalKzt,deliveryFromKzt,
    preliminaryTotalFromKzt:itemsSubtotalKzt+deliveryFromKzt,
    note:"Демонстрационная заявка. Оператор должен подтвердить наличие, точное время и итоговую доставку. Оплата не выполнялась; заказ ещё не принят рестораном."
  };
  await saveOrder(order);return order;
}
