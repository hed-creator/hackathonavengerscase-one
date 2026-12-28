import { NextRequest, NextResponse } from "next/server";
import { createOperatorToken, operatorCookieName } from "@/lib/auth";
export const runtime="nodejs";
export async function POST(request:NextRequest) {
  const secret=process.env.OPERATOR_PASSWORD;
  if(!secret)return NextResponse.json({error:"Панель оператора не настроена. Добавьте OPERATOR_PASSWORD в окружение."},{status:503});
  let password="";
  try{const body=await request.json() as {password?:string};password=typeof body.password==="string"?body.password:"";}
  catch{return NextResponse.json({error:"Некорректный запрос."},{status:400});}
  if(password.length!==secret.length||password!==secret)return NextResponse.json({error:"Неверный пароль."},{status:401});
  const response=NextResponse.json({ok:true});
  response.cookies.set(operatorCookieName(),createOperatorToken(secret),{
    httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"strict",path:"/",maxAge:12*60*60
  });
  return response;
}
