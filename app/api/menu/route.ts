import { NextRequest, NextResponse } from "next/server";
import { getMenuCategories, getRestaurants, searchMenu } from "@/lib/menu";
import type { SpicyPreference } from "@/lib/types";
export const runtime="nodejs";
export async function GET(request:NextRequest) {
  const params=request.nextUrl.searchParams;
  const page=Math.max(1,Math.floor(Number(params.get("page")||1)));
  const pageSize=Math.min(60,Math.max(1,Math.floor(Number(params.get("pageSize")||24))));
  const spicyValue=params.get("spicy");
  const spicy:SpicyPreference=spicyValue==="not_spicy"||spicyValue==="spicy"?spicyValue:"any";
  const items=searchMenu({
    query:params.get("query")||"",restaurant:params.get("restaurant")||undefined,
    category:params.get("category")||undefined,
    minPrice:params.has("minPrice")?Number(params.get("minPrice")):undefined,
    maxPrice:params.has("maxPrice")?Number(params.get("maxPrice")):undefined,
    spicy,sort:params.get("sort")==="price_asc"||params.get("sort")==="price_desc"||params.get("sort")==="name"
      ?params.get("sort") as "price_asc"|"price_desc"|"name":"relevance"
  });
  const start=(page-1)*pageSize;
  return NextResponse.json({
    total:items.length,page,pageSize,items:items.slice(start,start+pageSize),
    restaurants:getRestaurants(),categories:getMenuCategories(),sourceUpdated:"2026-12-27"
  },{headers:{"Cache-Control":"public, s-maxage=60, stale-while-revalidate=300"}});
}
