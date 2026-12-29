import { randomUUID } from "node:crypto";
import type { ChatSession } from "./types";
export function createEmptySession(id?:string):ChatSession {
  return {
    id:id??randomUUID(),language:"ru",cuisine:null,restaurant:null,query:null,peopleCount:null,budgetKzt:null,
    spicyPreference:"any",cart:[],upsellDeclined:false,lastRecommendationIds:[],updatedAt:new Date().toISOString(),awaitingClarification:false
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
    spicyPreference:input.spicyPreference==="not_spicy"||input.spicyPreference==="spicy"?input.spicyPreference:"any",
    cart:Array.isArray(input.cart)?input.cart.slice(0,100).filter((entry)=>entry&&typeof entry.id==="string"&&Number.isInteger(entry.quantity)&&entry.quantity>0&&entry.quantity<=99):[],
    upsellDeclined:input.upsellDeclined===true,
    lastRecommendationIds:Array.isArray(input.lastRecommendationIds)?input.lastRecommendationIds.filter((id):id is string=>typeof id==="string").slice(0,10):[],
    updatedAt:typeof input.updatedAt==="string"&&Number.isFinite(Date.parse(input.updatedAt))?input.updatedAt:fallback.updatedAt,
    awaitingClarification:input.awaitingClarification===true
  };
}
