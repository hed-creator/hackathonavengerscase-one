import { NextRequest, NextResponse } from "next/server";
import { createDemoOrder, OrderValidationError } from "@/lib/orders";
import { operatorCookieName, verifyOperatorToken } from "@/lib/auth";
import { listOrders } from "@/lib/store";
export const runtime="nodejs";
export async function POST(request:NextRequest) {
  try {
    const body=await request.json();
    const order=await createDemoOrder(body);
    return NextResponse.json({order},{status:201});
  } catch(error) {
    const message=error instanceof Error?error.message:"Не удалось создать заявку.";
    return NextResponse.json({error:message},{status:error instanceof OrderValidationError?400:500});
  }
}
export async function GET(request:NextRequest) {
  const secret=process.env.OPERATOR_PASSWORD,token=request.cookies.get(operatorCookieName())?.value;
  if(!secret||!verifyOperatorToken(token,secret))return NextResponse.json({error:"Требуется вход оператора."},{status:401});
  try{return NextResponse.json({orders:await listOrders()});}
  catch{return NextResponse.json({error:"Не удалось загрузить заявки."},{status:503});}
}
