import { randomUUID } from "node:crypto";
import type { ChatOrderDraft, ChatSession, DeliveryArea, Fulfillment, PaymentMethod } from "./types";

export function createEmptySession(id?:string):ChatSession {
  return {
    id:id??randomUUID(),language:"ru",cuisine:null,restaurant:null,query:null,peopleCount:null,budgetKzt:null,budgetPreferenceAsked:false,
    spicyPreference:"any",cart:[],upsellDeclined:false,pendingUpsellId:null,orderDraft:null,
    lastRecommendationIds:[],updatedAt:new Date().toISOString()
  };
}
function sanitizeOrderDraft(value:unknown):ChatOrderDraft|null {
  if(!value||typeof value!=="object")return null;
  const input=value as Record<string,unknown>;
  const stages=["select_items","fulfillment","branch","area","address","time","time_confirmation","payment","confirmation"];
  if(!stages.includes(String(input.stage)))return null;
  const fulfillment:Fulfillment|null=input.fulfillment==="delivery"||input.fulfillment==="pickup"?input.fulfillment:null;
  const deliveryArea:DeliveryArea|null=input.deliveryArea==="city"||input.deliveryArea==="suburb"?input.deliveryArea:null;
  const paymentMethod:PaymentMethod|null=input.paymentMethod==="cash"||input.paymentMethod==="card"||input.paymentMethod==="simulated"?input.paymentMethod:null;
  const safeDate=(value:unknown)=>typeof value==="string"&&Number.isFinite(new Date(value).getTime())?value:null;
  const branchByRestaurant:Record<string,string>={};
  if(input.branchByRestaurant&&typeof input.branchByRestaurant==="object"){
    for(const [name,address] of Object.entries(input.branchByRestaurant as Record<string,unknown>).slice(0,8)){
      if(typeof address==="string")branchByRestaurant[name.slice(0,80)]=address.slice(0,180);
    }
  }
  return {
    stage:input.stage as ChatOrderDraft["stage"],fulfillment,deliveryArea,
    address:typeof input.address==="string"?input.address.slice(0,180):null,
    requestedAt:safeDate(input.requestedAt),suggestedAt:safeDate(input.suggestedAt),paymentMethod,
    branchByRestaurant
  };
}
export function sanitizeSession(value:unknown):ChatSession {
  const fallback=createEmptySession();
  if(!value||typeof value!=="object")return fallback;
  const input=value as Partial<ChatSession>;
  return {
    id:typeof input.id==="string"&&input.id.length<100?input.id:fallback.id,
    language:input.language==="kk"||input.language==="mixed"?input.language:"ru",
    cuisine:typeof input.cuisine==="string"?input.cuisine.slice(0,60):null,
    restaurant:typeof input.restaurant==="string"?input.restaurant.slice(0,80):null,
    query:typeof input.query==="string"?input.query.slice(0,120):null,
    peopleCount:Number.isInteger(input.peopleCount)&&Number(input.peopleCount)>=1&&Number(input.peopleCount)<=50?Number(input.peopleCount):null,
    budgetKzt:Number.isInteger(input.budgetKzt)&&Number(input.budgetKzt)>0&&Number(input.budgetKzt)<=1_000_000?Number(input.budgetKzt):null,
    budgetPreferenceAsked:input.budgetPreferenceAsked===true,
    spicyPreference:input.spicyPreference==="not_spicy"||input.spicyPreference==="spicy"?input.spicyPreference:"any",
    cart:Array.isArray(input.cart)?input.cart.slice(0,100).filter((entry)=>entry&&typeof entry.id==="string"&&Number.isInteger(entry.quantity)&&entry.quantity>0&&entry.quantity<=99):[],
    upsellDeclined:input.upsellDeclined===true,
    pendingUpsellId:typeof input.pendingUpsellId==="string"?input.pendingUpsellId.slice(0,32):null,
    orderDraft:sanitizeOrderDraft(input.orderDraft),
    lastRecommendationIds:Array.isArray(input.lastRecommendationIds)?input.lastRecommendationIds.filter((id):id is string=>typeof id==="string").slice(0,10):[],
    updatedAt:new Date().toISOString()
  };
}
