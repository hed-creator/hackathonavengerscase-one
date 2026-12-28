import type { ChatSession, StoredOrder } from "./types";
type MemoryState = { sessions: Map<string,ChatSession>; orders: StoredOrder[] };
const globalMemory = globalThis as typeof globalThis & { __mkFamilyMemory?: MemoryState };
function memory(): MemoryState {
  if(!globalMemory.__mkFamilyMemory)globalMemory.__mkFamilyMemory={sessions:new Map(),orders:[]};
  return globalMemory.__mkFamilyMemory;
}
function config():{url:string;key:string}|null {
  const url=process.env.SUPABASE_URL?.replace(/\/$/,""),key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url&&key?{url,key}:null;
}
async function request(path:string,init:RequestInit={}):Promise<Response> {
  const c=config();if(!c)throw new Error("Supabase is not configured");
  return fetch(c.url+"/rest/v1/"+path,{
    ...init,headers:{apikey:c.key,Authorization:"Bearer "+c.key,"Content-Type":"application/json",...(init.headers??{})},
    cache:"no-store"
  });
}
export async function saveSession(session:ChatSession):Promise<void> {
  if(!config()){memory().sessions.set(session.id,session);return;}
  const response=await request("chat_sessions?on_conflict=id",{
    method:"POST",headers:{Prefer:"resolution=merge-duplicates"},
    body:JSON.stringify({id:session.id,state:session,updated_at:new Date().toISOString()})
  });
  if(!response.ok)throw new Error("Unable to persist chat session");
}
export async function loadSession(id:string):Promise<ChatSession|null> {
  if(!config())return memory().sessions.get(id)??null;
  const response=await request("chat_sessions?id=eq."+encodeURIComponent(id)+"&select=state&limit=1");
  if(!response.ok)throw new Error("Unable to load chat session");
  const rows=await response.json() as Array<{state:ChatSession}>;
  return rows[0]?.state??null;
}
export async function saveOrder(order:StoredOrder):Promise<void> {
  if(!config()){memory().orders.unshift(order);memory().orders=memory().orders.slice(0,200);return;}
  const response=await request("demo_orders",{
    method:"POST",headers:{Prefer:"return=minimal"},
    body:JSON.stringify({id:order.id,created_at:order.createdAt,status:order.status,payload:order})
  });
  if(!response.ok)throw new Error("Unable to persist demo order");
}
export async function listOrders():Promise<StoredOrder[]> {
  if(!config())return memory().orders;
  const response=await request("demo_orders?select=payload&order=created_at.desc&limit=200");
  if(!response.ok)throw new Error("Unable to load demo orders");
  const rows=await response.json() as Array<{payload:StoredOrder}>;
  return rows.map((row)=>row.payload);
}
export function hasDurableStorage():boolean{return Boolean(config());}
