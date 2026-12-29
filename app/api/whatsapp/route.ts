import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { processMessage } from "@/lib/assistant";
import { createEmptySession } from "@/lib/session";
import { loadSession, saveSession } from "@/lib/store";
export const runtime="nodejs";
function signatureIsValid(raw:string,provided:string|null):boolean {
  const secret=process.env.WHATSAPP_APP_SECRET;
  if(!secret||!provided?.startsWith("sha256="))return false;
  const expected="sha256="+createHmac("sha256",secret).update(raw).digest("hex");
  const a=Buffer.from(provided),b=Buffer.from(expected);
  return a.length===b.length&&timingSafeEqual(a,b);
}
export async function GET(request:NextRequest) {
  const mode=request.nextUrl.searchParams.get("hub.mode");
  const token=request.nextUrl.searchParams.get("hub.verify_token");
  const challenge=request.nextUrl.searchParams.get("hub.challenge");
  if(mode==="subscribe"&&token&&token===process.env.WHATSAPP_VERIFY_TOKEN&&challenge)return new Response(challenge,{status:200});
  return NextResponse.json({error:"Webhook verification failed."},{status:403});
}
async function sendWhatsAppText(to:string,message:string):Promise<void> {
  const token=process.env.WHATSAPP_ACCESS_TOKEN,phoneNumberId=process.env.WHATSAPP_PHONE_NUMBER_ID;
  if(!token||!phoneNumberId)throw new Error("WhatsApp Cloud API credentials are not configured");
  const version=process.env.WHATSAPP_GRAPH_VERSION||"v27.0";
  const response=await fetch("https://graph.facebook.com/"+version+"/"+phoneNumberId+"/messages",{
    method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
    body:JSON.stringify({messaging_product:"whatsapp",recipient_type:"individual",to,type:"text",text:{preview_url:false,body:message.slice(0,4000)}})
  });
  if(!response.ok)throw new Error("WhatsApp API status "+response.status);
}
export async function POST(request:NextRequest) {
  const raw=await request.text();
  if(!signatureIsValid(raw,request.headers.get("x-hub-signature-256")))return NextResponse.json({error:"Invalid webhook signature."},{status:401});
  try {
    const payload=JSON.parse(raw) as {entry?:Array<{changes?:Array<{value?:{messages?:Array<{from?:string;type?:string;text?:{body?:string}}>}}>}>};
    for(const entry of payload.entry??[])for(const change of entry.changes??[])for(const message of change.value?.messages??[]){
      const from=message.from,text=message.type==="text"?message.text?.body:undefined;
      if(!from||!text?.trim())continue;
      const sessionId="wa_"+createHash("sha256").update(from).digest("hex").slice(0,24);
      const session=await loadSession(sessionId).catch(()=>null)??createEmptySession(sessionId);
      const result=await processMessage(text,session);
      await saveSession(result.session).catch(()=>undefined);
      await sendWhatsAppText(from,result.reply);
    }
    return NextResponse.json({received:true});
  } catch{return NextResponse.json({error:"Webhook message processing failed."},{status:500});}
}
