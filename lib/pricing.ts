import { deliveryRules } from "./data";
import { getMenuItemById } from "./menu";
import type { CartEntry, DeliveryArea, DeliveryQuote, Fulfillment, OrderLine } from "./types";

export function calculateDelivery(subtotalKzt:number, area:DeliveryArea, fulfillment:Fulfillment):DeliveryQuote {
  if (fulfillment === "pickup") return {
    feeKzt:0, feeFromKzt:0, label:"Самовывоз — бесплатно", free:true, requiresOperatorConfirmation:false
  };
  const threshold = area === "suburb" ? deliveryRules.free_from_suburb_kzt : deliveryRules.free_from_city_kzt;
  if (subtotalKzt >= threshold) return {
    feeKzt:0, feeFromKzt:0, label:"Бесплатная доставка", free:true, requiresOperatorConfirmation:false
  };
  return {
    feeKzt:null, feeFromKzt:deliveryRules.courier_from_kzt,
    label:"от " + deliveryRules.courier_from_kzt.toLocaleString("ru-RU") + " ₸; точную сумму подтвердит оператор",
    free:false, requiresOperatorConfirmation:true
  };
}
export function calculateCart(entries:CartEntry[]):{lines:OrderLine[];subtotalKzt:number;errors:string[]} {
  const errors:string[] = [];
  const lines:OrderLine[] = [];
  for (const entry of entries) {
    const item = getMenuItemById(entry.id);
    const quantity = Math.floor(Number(entry.quantity));
    if (!item) { errors.push("Позиция " + entry.id + " отсутствует в меню."); continue; }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      errors.push("Некорректное количество для позиции " + entry.id + "."); continue;
    }
    lines.push({
      id:item.id,name:item.name,restaurant:item.restaurant,category:item.category,
      unitPriceKzt:item.price_kzt,quantity,lineTotalKzt:item.price_kzt*quantity
    });
  }
  return { lines, subtotalKzt:lines.reduce((sum,line)=>sum+line.lineTotalKzt,0), errors };
}
