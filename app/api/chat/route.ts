import { NextRequest, NextResponse } from "next/server";
import { processMessage } from "@/lib/assistant";
import { sanitizeSession } from "@/lib/session";
import { loadSession, saveSession } from "@/lib/store";
export const runtime="nodejs";
export async function POST(request:NextRequest) {
  try {
    const body=await request.json() as {message?:string;session?:unknown;sessionId?:string};
    if(typeof body.message!=="string"||!body.message.trim())return NextResponse.json({error:"Напишите сообщение."},{status:400});
    if(body.message.length>1200)return NextResponse.json({error:"Сообщение слишком длинное. Максимум 1200 символов."},{status:413});
    const prior=body.sessionId&&/^[a-zA-Z0-9_-]{1,100}$/.test(body.sessionId)
      ?await loadSession(body.sessionId).catch(()=>null):null;
    const current=body.session ? sanitizeSession(body.session) : (prior??sanitizeSession(null));
    const result=await processMessage(body.message,current);
    await saveSession(result.session).catch(()=>undefined);
    return NextResponse.json(result);
  } catch {
    return NextResponse.json({
      reply:"Сервис рекомендаций временно не отвечает. Каталог меню по-прежнему доступен — попробуйте поиск по названию блюда.",
      recommendations:[],upsell:null,aiProvider:"rules"
    },{status:200});
  }
}
