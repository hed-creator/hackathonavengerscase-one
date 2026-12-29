import { createHmac, timingSafeEqual } from "node:crypto";
const COOKIE_NAME="mk_operator";
const TOKEN_TTL_SECONDS=12*60*60;
function signature(payload:string,secret:string):string {
  return createHmac("sha256",secret).update(payload).digest("hex");
}
export function operatorCookieName():string{return COOKIE_NAME;}
export function createOperatorToken(secret:string,now=Date.now()):string {
  const payload=String(Math.floor(now/1000)+TOKEN_TTL_SECONDS);
  return payload+"."+signature(payload,secret);
}
export function verifyOperatorToken(token:string|undefined,secret:string,now=Date.now()):boolean {
  if(!token||!secret)return false;
  const [expiresText,provided]=token.split(".");
  const expires=Number(expiresText);
  if(!Number.isFinite(expires)||expires<=Math.floor(now/1000)||!provided)return false;
  const a=Buffer.from(provided,"hex"),b=Buffer.from(signature(expiresText,secret),"hex");
  return a.length===b.length&&timingSafeEqual(a,b);
}
