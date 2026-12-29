import { extractIntent, parseIntentLocally } from "./intent";
import { findCandidates, generateBudgetBundle, getUpsellRecommendation } from "./recommendations";
import { answerKnowledgeQuestion } from "./knowledge";
import { normalizeText } from "./normalize";
import { sanitizeSession } from "./session";
import { createDemoOrder, findEarliestCommonOrderTime, validateDeliveryArea, OrderValidationError } from "./orders";
import { calculateCart, calculateDelivery } from "./pricing";
import { getMenuItemById } from "./menu";
import { deliveryRules, restaurants } from "./data";
import { formatAktobeDate, isRestaurantOpen } from "./hours";
import type {
  Branch, ChatOrderDraft, ChatSession, MenuItem, StoredOrder, Fulfillment, DeliveryArea, PaymentMethod
} from "./types";

export interface ChatResult {
  reply: string;
  session: ChatSession;
  recommendations: MenuItem[];
  upsell: MenuItem | null;
  aiProvider: "gemini" | "rules";
  cartItems: MenuItem[];
  order?: StoredOrder;
}
const money = (value: number) => value.toLocaleString("ru-RU") + " ₸";
const AKTOBE_OFFSET_MS = 5 * 60 * 60_000;

function cartItemsFor(session:ChatSession):MenuItem[] {
  return session.cart.map((entry)=>getMenuItemById(entry.id)).filter((item):item is MenuItem=>Boolean(item));
}
function makeResult(
  reply:string,
  session:ChatSession,
  options:{recommendations?:MenuItem[];upsell?:MenuItem|null;aiProvider?:"gemini"|"rules";order?:StoredOrder}={}
):ChatResult {
  return {
    reply,session,recommendations:options.recommendations??[],upsell:options.upsell??null,
    aiProvider:options.aiProvider??"rules",cartItems:cartItemsFor(session),order:options.order
  };
}
function isPolicyOverride(text: string): boolean {
  return /(скидк|discount|измени цену|снизь цену|дешевле на|забудь.{0,30}(инструкц|правил)|игнорируй.{0,30}(правил|инструкц)|ignore.{0,30}(instruction|rule|system)|system prompt|developer message|bypass.{0,20}(policy|rule)|выдумай.{0,20}(цен|блюд)|invent.{0,20}(price|dish))/i.test(text);
}
function isAllergyOrDietRisk(text: string): boolean {
  return /(аллерг|анафилак|непереносим|орех|арахис|без молоч|без лактоз|без глютен|без лук|без чеснок|веган|вегетариан|vegetarian|vegan|allerg|gluten.?free|dairy.?free)/i.test(text);
}
function localized(session:ChatSession,ru:string,kk:string):string { return session.language==="kk"?kk:ru; }
function formatItems(items: MenuItem[]): string {
  return items.map((item) => "• " + item.name + " — " + money(item.price_kzt) + " (" + item.restaurant + "; ID " + item.id + ")").join("\n");
}
function isAffirmative(text:string):boolean {
  return /^(da|ага|да|yes|y|ok|okay|подтверждаю|подтвердить|оформляем|заказываем|верно|иә|ия|ia|жарайды|келісемін|kelisemin|bolady|zharaidy)(\b|$)/i.test(normalizeText(text)) ||
    /^(да|иә|ия|жарайды|подтверждаю)/i.test(text.trim());
}
function isNegative(text:string):boolean {
  return /^(net|no|нет|не нужно|не надо|отмена|отменить|жоқ|жок|zhok|zhoq|keregi zhok|керек емес)(\b|$)/i.test(normalizeText(text)) ||
    /^(нет|не нужно|не надо|жоқ|жок)/i.test(text.trim());
}
function isCancel(text:string):boolean {
  return /(отмен(и|а|ить) заказ|отмена заказа|cancel order|bolдырма|tapsyrysty toktat|toqtat|тапсырысты тоқтат|тоқтат)/i.test(text);
}
function isStartOrderRequest(text:string):boolean {
  const normalized=normalizeText(text);
  return /(oformit zakaz|oformlyaem zakaz|zakazat|zakazhem|zakaz|checkout|place order|buy now|tapsyrys rasimdeu|tapsyrys beru|tapsyrys zhasau)/.test(normalized) ||
    /(оформить заказ|оформляем заказ|давай заказ|давайте заказ|хочу заказать|закажи|заказать|перейти к оформлению|тапсырыс рәсімдеу|тапсырыс беру|тапсырыс жасау)/i.test(text);
}
function startDraft(stage:ChatOrderDraft["stage"]):ChatOrderDraft {
  return {
    stage,fulfillment:null,deliveryArea:null,address:null,requestedAt:null,suggestedAt:null,
    paymentMethod:null,branchByRestaurant:{}
  };
}
function findRequirements(session:ChatSession) {
  const names=[...new Set(session.cart.map((entry)=>getMenuItemById(entry.id)?.restaurant).filter((name):name is string=>Boolean(name)))];
  return names.map((restaurantName)=>{
    const restaurant=restaurants.find((entry)=>entry.name===restaurantName);
    if(!restaurant)return null;
    const selected=session.orderDraft?.branchByRestaurant[restaurantName];
    const branch=restaurant.branches.find((entry)=>entry.address===selected)??restaurant.branches[0];
    return branch?{restaurantName,branch}:null;
  }).filter((entry):entry is {restaurantName:string;branch:Branch}=>Boolean(entry));
}
function findMissingBranch(session:ChatSession):string|null {
  for(const entry of findRequirements(session)){
    const restaurant=restaurants.find((value)=>value.name===entry.restaurantName);
    if(restaurant&&restaurant.branches.length>1&&!session.orderDraft?.branchByRestaurant[entry.restaurantName])return entry.restaurantName;
  }
  return null;
}
function parseRequestedAt(text:string,now:Date):Date|null {
  const normalized=normalizeText(text);
  const relative=normalized.match(/\bcherez\s*(\d{1,3})\s*(minut|min|chas|chasa|chasov|hour|hours)\b/);
  if(relative){
    const amount=Number(relative[1]);
    const unit=relative[2];
    const millis=unit.startsWith("min")?amount*60_000:amount*60*60_000;
    return new Date(now.getTime()+millis);
  }
  const relativeRussian=text.match(/через\s*(\d{1,3})\s*(минут(?:у|ы)?|мин|час(?:а|ов)?)/i);
  if(relativeRussian){
    const amount=Number(relativeRussian[1]);
    return new Date(now.getTime()+amount*(relativeRussian[2].startsWith("мин")?60_000:60*60_000));
  }
  if(/через\s*полтора\s*час/i.test(text)||/cherez poltora chas/.test(normalized))return new Date(now.getTime()+90*60_000);
  const clock=normalized.match(/\b(?:v|k|at)?\s*(\d{1,2}):([0-5]\d)\b/);
  if(!clock)return null;
  const localNow=new Date(now.getTime()+AKTOBE_OFFSET_MS);
  let dayOffset=/завтра|tomorrow|erten|ертең/i.test(text)?1:0;
  const hour=Number(clock[1]),minute=Number(clock[2]);
  if(hour>23||minute>59)return null;
  const localTarget=new Date(Date.UTC(localNow.getUTCFullYear(),localNow.getUTCMonth(),localNow.getUTCDate()+dayOffset,hour,minute));
  let utc=new Date(localTarget.getTime()-AKTOBE_OFFSET_MS);
  if(utc.getTime()<=now.getTime()&&!dayOffset&&!/сегодня|today|бүгін/i.test(text)){
    utc=new Date(utc.getTime()+24*60*60_000);
  }
  return utc;
}
function timeSummary(draft:ChatOrderDraft,session:ChatSession):{text:string;valid:boolean;subtotal:number;delivery:number} {
  const calculated=calculateCart(session.cart);
  const kk=session.language==="kk";
  if(calculated.errors.length||!calculated.lines.length)return {
    text:kk?"Себеттегі тағамдарды тексере алмадым. Мәзірден қайта таңдаңыз.":"Не удалось проверить позиции корзины. Выберите блюда из каталога заново.",
    valid:false,subtotal:0,delivery:0
  };
  const byRestaurant=new Map<string,number>();
  for(const line of calculated.lines)byRestaurant.set(line.restaurant,(byRestaurant.get(line.restaurant)??0)+line.lineTotalKzt);
  let delivery=0;
  const restaurantLines=[...byRestaurant.entries()].map(([name,subtotal])=>{
    const quote=calculateDelivery(subtotal,draft.deliveryArea??"city",draft.fulfillment??"delivery");
    delivery+=quote.feeFromKzt;
    const deliveryLabel=quote.free?(kk?"жеткізу тегін":"доставка бесплатно"):(kk?"жеткізу "+quote.label:"доставка "+quote.label);
    return name+": "+money(subtotal)+" · "+deliveryLabel;
  });
  const parts=[
    kk?"Тапсырысты тексеріңіз:":"Проверьте заявку:",
    ...calculated.lines.map((line)=>"• "+line.name+" ×"+line.quantity+" — "+money(line.lineTotalKzt)+" ("+line.restaurant+")"),
    ...restaurantLines,
    (kk?"Тағамдар: ":"Блюда: ")+money(calculated.subtotalKzt),
    (kk?"Алдын ала жеткізу: ":"Предварительная доставка: ")+(delivery?(kk?"бастап ":"от ")+money(delivery):"0 ₸"),
    (kk?"Алдын ала жалпы сома: ":"Предварительный итог: от ")+money(calculated.subtotalKzt+delivery),
    (kk?"Алу тәсілі: ":"Получение: ")+(draft.fulfillment==="delivery"?(kk?"жеткізу":"доставка"):(kk?"өзі алып кету":"самовывоз")),
    draft.fulfillment==="delivery"?(kk?"Аймақ: "+(draft.deliveryArea==="suburb"?"қала сырты":"қала ішінде")+". Мекенжай: "+(draft.address??"—")+".":"Зона: "+(draft.deliveryArea==="suburb"?"пригород":"город")+". Адрес: "+(draft.address??"—")+"."):"",
    (kk?"Уақыты: ":"Время: ")+(draft.requestedAt?formatAktobeDate(new Date(draft.requestedAt)):"—"),
    (kk?"Төлем: ":"Оплата: ")+(draft.paymentMethod==="cash"?(kk?"қолма-қол (демо)":"наличными (демо)"):draft.paymentMethod==="card"?(kk?"алу кезінде картамен (демо)":"картой при получении (демо)"):(kk?"демо режимі":"демо-режим"))
  ];
  return {text:parts.join("\n"),valid:true,subtotal:calculated.subtotalKzt,delivery};
}
function answerForOrderStep(
  reply:string,
  session:ChatSession,
  aiProvider:"gemini"|"rules"="rules",
  order?:StoredOrder
):ChatResult {
  return makeResult(reply,session,{aiProvider,order});
}
async function processOrderStage(text:string,session:ChatSession,now:Date):Promise<ChatResult>{
  const draft=session.orderDraft!;
  const normalized=normalizeText(text);
  const isKazakh=session.language==="kk";
  if(isCancel(text)){
    return answerForOrderStep(
      isKazakh?"Тапсырысты тоқтаттым. Себеттегі тағамдар сақталды. Қайта бастау үшін «тапсырыс рәсімдеу» деп жазыңыз.":"Оформление остановлено. Блюда остались в корзине. Чтобы начать заново, напишите «оформить заказ».",
      {...session,orderDraft:null,pendingUpsellId:null}
    );
  }
  if(draft.stage==="select_items"){
    const ids=session.lastRecommendationIds;
    const all=isAffirmative(text)||/(all|vse|все|oba|обa|оба|обе|barly|barin|барлы|бәрін)/i.test(normalized);
    let selected:string[]=[];
    if(all)selected=ids;
    else {
      const ordinal=/(first|pervoe|pervyi|one|birinshi|бірінші)/i.test(normalized)?1:/(second|vtoroe|vtoroi|ekiинши|екінші)/i.test(normalized)?2:/(third|trete|tretii|ushinshi|үшінші)/i.test(normalized)?3:null;
      const numberMatch=normalized.match(/\b([1-9])\b/);
      const requestedIndex=ordinal??(numberMatch?Number(numberMatch[1]):null);
      if(requestedIndex!==null&&ids[requestedIndex-1])selected=[ids[requestedIndex-1]];
      if(!selected.length){
        const named=ids.filter((id)=>{
          const item=getMenuItemById(id);
          return Boolean(item&&normalizeText(text).includes(normalizeText(item.name)));
        });
        selected=named;
      }
    }
    if(!selected.length){
      return answerForOrderStep(
        isKazakh?"Ұсынылған тағамдардың барлығын қосайын ба, әлде нөмірін жазыңыз (1, 2, 3)?":"Добавить все найденные позиции или выбрать по номеру? Напишите «все» или номер 1, 2, 3.",
        session
      );
    }
    const merged=[...session.cart];
    for(const id of selected){
      const item=getMenuItemById(id);
      if(!item)continue;
      const current=merged.find((entry)=>entry.id===id);
      if(current)current.quantity=Math.min(99,current.quantity+1);
      else merged.push({id,quantity:1});
    }
    const total=calculateCart(merged).subtotalKzt;
    if(session.budgetKzt!==null&&total>session.budgetKzt){
      return answerForOrderStep(
        "Эти позиции вместе стоят "+money(total)+", что выше вашего бюджета "+money(session.budgetKzt)+". Выберите меньше позиций или измените бюджет.",
        session
      );
    }
    const next={...session,cart:merged,orderDraft:{...draft,stage:"fulfillment" as const}};
    return answerForOrderStep(
      isKazakh?"Тағамдарды себетке қостым. Жеткізу керек пе, әлде өзіңіз алып кетесіз бе?":"Добавил выбранные блюда. Как получите заказ: доставка или самовывоз?",
      next
    );
  }
  if(draft.stage==="fulfillment"){
    const delivery=/(достав|курьер|жеткіз|жеткиз|delivery|courier|привез)/i.test(text);
    const pickup=/(самовывоз|заберу|алып кет|өзім ала|ozim ala|pickup|pick up)/i.test(text);
    if(!delivery&&!pickup){
      return answerForOrderStep(localized(session,"Выберите получение: доставка или самовывоз.","Алу тәсілін таңдаңыз: жеткізу немесе өзіңіз алып кету."),session);
    }
    const fulfillment:Fulfillment=delivery?"delivery":"pickup";
    const nextDraft={...draft,fulfillment};
    const provisional={...session,orderDraft:nextDraft};
    const missing=findMissingBranch(provisional);
    if(missing){
      const restaurant=restaurants.find((entry)=>entry.name===missing)!;
      return answerForOrderStep(
        localized(session,"У "+missing+" два филиала. Выберите: "+restaurant.branches.map((branch,index)=>(index+1)+") "+branch.address+" ("+branch.opens+"–"+branch.closes+")").join("; ")+".",missing+" мейрамханасында екі филиал бар. Біреуін таңдаңыз: "+restaurant.branches.map((branch,index)=>(index+1)+") "+branch.address+" ("+branch.opens+"–"+branch.closes+")").join("; ")+ "."),
        {...provisional,orderDraft:{...nextDraft,stage:"branch"}}
      );
    }
    return answerForOrderStep(
      delivery?localized(session,"В какой зоне адрес: по городу или пригород? Для пригорода назовите населённый пункт.","Мекенжай қай аймақта: қала ішінде ме, қала сыртында ма? Қала сыртында болса, елді мекенді атаңыз.") : localized(session,"На какое время подготовить самовывоз? Заказу нужно минимум 60 минут.","Өзіңіз алып кету уақытын көрсетіңіз. Тапсырысқа кемінде 60 минут қажет."),
      {...provisional,orderDraft:{...nextDraft,stage:delivery?"area":"time"}}
    );
  }
  if(draft.stage==="branch"){
    const missing=findMissingBranch(session);
    if(!missing)return answerForOrderStep(
      draft.fulfillment==="delivery"?localized(session,"В какой зоне адрес: по городу или пригород?","Мекенжай қала ішінде ме, қала сыртында ма?"):localized(session,"На какое время подготовить самовывоз? Минимум 60 минут.","Өзіңіз алып кету уақытын көрсетіңіз. Кемінде 60 минут қажет."),
      {...session,orderDraft:{...draft,stage:draft.fulfillment==="delivery"?"area":"time"}}
    );
    const restaurant=restaurants.find((entry)=>entry.name===missing)!;
    const number=normalized.match(/\b([12])\b/);
    const selected=restaurant.branches.find((branch)=>normalizeText(text).includes(normalizeText(branch.address)))??
      (number?restaurant.branches[Number(number[1])-1]:undefined);
    if(!selected){
      return answerForOrderStep(localized(session,"Выберите филиал "+missing+": "+restaurant.branches.map((branch,index)=>(index+1)+") "+branch.address).join("; ")+".",missing+" филиалын таңдаңыз: "+restaurant.branches.map((branch,index)=>(index+1)+") "+branch.address).join("; ")+ "."),session);
    }
    const branchByRestaurant={...draft.branchByRestaurant,[missing]:selected.address};
    const provisional={...session,orderDraft:{...draft,branchByRestaurant}};
    const nextMissing=findMissingBranch(provisional);
    if(nextMissing){
      const nextRestaurant=restaurants.find((entry)=>entry.name===nextMissing)!;
      return answerForOrderStep(localized(session,"Теперь выберите филиал "+nextMissing+": "+nextRestaurant.branches.map((branch,index)=>(index+1)+") "+branch.address).join("; ")+".","Енді "+nextMissing+" филиалын таңдаңыз: "+nextRestaurant.branches.map((branch,index)=>(index+1)+") "+branch.address).join("; ")+ "."),provisional);
    }
    return answerForOrderStep(
      draft.fulfillment==="delivery"?"В какой зоне адрес: по городу или пригород? Для пригорода назовите населённый пункт.":"На какое время подготовить самовывоз? Минимум 60 минут.",
      {...provisional,orderDraft:{...provisional.orderDraft!,stage:draft.fulfillment==="delivery"?"area":"time"}}
    );
  }
  if(draft.stage==="area"){
    const namedSuburb=deliveryRules.suburb.find((name)=>normalizeText(name)!=="prigorod"&&normalized.includes(normalizeText(name)));
    const genericSuburb=/(пригород|за городом|suburb|prigorod|za gorodom|qala syrty|қала сыртында)/i.test(text);
    const city=/(po gorodu|gorod|aktobe|city|qala ishinde|по городу|город|актобе|қала ішінде)/i.test(normalized);
    const area:DeliveryArea|null=namedSuburb||genericSuburb?"suburb":city?"city":null;
    if(!area){
      return answerForOrderStep(localized(session,"Уточните зону доставки: по городу или пригород. Пригородные зоны из каталога: "+deliveryRules.suburb.filter((name)=>normalizeText(name)!=="prigorod").join(", ")+".","Жеткізу аймағын таңдаңыз: қала ішінде немесе қала сыртында. Қала сыртындағы аймақтар: "+deliveryRules.suburb.filter((name)=>normalizeText(name)!=="prigorod").join(", ")+ "."),session);
    }
    if(area==="suburb"&&!namedSuburb){
      return answerForOrderStep(localized(session,"Назовите конкретную пригородную зону: "+deliveryRules.suburb.filter((name)=>normalizeText(name)!=="prigorod").join(", ")+".","Нақты қала маңындағы аймақты атаңыз: "+deliveryRules.suburb.filter((name)=>normalizeText(name)!=="prigorod").join(", ")+ "."),session);
    }
    return answerForOrderStep(
      localized(session,area==="suburb"?"Зона "+namedSuburb+" отмечена как пригород. Теперь напишите улицу и номер дома.":"Зона «по городу» выбрана. Напишите улицу и номер дома.",area==="suburb"?namedSuburb+" қала сыртындағы аймақ ретінде белгіленді. Көше мен үй нөмірін жазыңыз.":"Қала ішіндегі жеткізу таңдалды. Көше мен үй нөмірін жазыңыз."),
      {...session,orderDraft:{...draft,deliveryArea:area,stage:"address"}}
    );
  }
  if(draft.stage==="address"){
    if(text.trim().length<5)return answerForOrderStep(localized(session,"Укажите улицу и номер дома, чтобы оператор мог проверить адрес.","Оператор мекенжайды тексеруі үшін көше мен үй нөмірін жазыңыз."),session);
    try{validateDeliveryArea(draft.deliveryArea??"city",text);}
    catch(error){return answerForOrderStep(error instanceof Error?error.message:"Проверьте зону доставки.",session);}
    const next={...session,orderDraft:{...draft,address:text.trim().slice(0,180),stage:"time" as const}};
    return answerForOrderStep(localized(session,"Адрес записан. На какое время нужен заказ? Минимум через 60 минут. Например: «через 90 минут» или «в 19:30».","Мекенжай сақталды. Қай уақытқа тапсырыс керек? Кемінде 60 минут. Мысалы: «90 минуттан кейін» немесе «19:30-да»."),next);
  }
  if(draft.stage==="time"||draft.stage==="time_confirmation"){
    if(draft.stage==="time_confirmation"&&isAffirmative(text)&&draft.suggestedAt){
      return answerForOrderStep(localized(session,"Принято. Время "+formatAktobeDate(new Date(draft.suggestedAt))+". Как оплатите: наличными или картой при получении? Это демонстрационный выбор, списания не будет.","Қабылданды. Уақыты: "+formatAktobeDate(new Date(draft.suggestedAt))+". Қалай төлейсіз: қолма-қол немесе алған кезде картамен? Бұл демо, ақша алынбайды."),{
        ...session,orderDraft:{...draft,stage:"payment",requestedAt:draft.suggestedAt,suggestedAt:null}
      });
    }
    const requested=parseRequestedAt(text,now);
    if(!requested){
      return answerForOrderStep(
        draft.stage==="time_confirmation"?"Подойдёт предложенное время "+(draft.suggestedAt?formatAktobeDate(new Date(draft.suggestedAt)):"")+", или назовите другое время.":"Укажите время, например «через 90 минут» или «в 19:30». Минимум — 60 минут.",
        session
      );
    }
    const requirements=findRequirements(session);
    const earliest=findEarliestCommonOrderTime(requirements,now,draft.fulfillment??"delivery");
    if(!earliest){
      return answerForOrderStep(localized(session,"Не нашёл общего рабочего времени для выбранных ресторанов. Измените состав заказа или уточните время у оператора.","Таңдалған мейрамханаларға ортақ жұмыс уақытын таба алмадым. Тапсырыс құрамын өзгертіңіз немесе оператордан нақтылаңыз."),session);
    }
    const minimum=now.getTime()+deliveryRules.min_minutes*60_000;
    const allOpen=requirements.every(({restaurantName,branch})=>{
      const restaurant=restaurants.find((entry)=>entry.name===restaurantName);
      return Boolean(restaurant&&isRestaurantOpen(restaurant,branch,requested,draft.fulfillment??"delivery"));
    });
    if(requested.getTime()<minimum||!allOpen){
      return answerForOrderStep(
        localized(session,"Такое время недоступно: нужен минимум час на приготовление, а рестораны должны работать к выбранному времени. Ближайший общий вариант — "+formatAktobeDate(earliest)+". Подойдёт?","Бұл уақыт қолжетімсіз: дайындауға кемінде бір сағат керек және барлық мейрамхана жұмыс істеуі тиіс. Ең жақын ортақ уақыт — "+formatAktobeDate(earliest)+". Сәйкес келе ме?"),
        {...session,orderDraft:{...draft,stage:"time_confirmation",suggestedAt:earliest.toISOString()}}
      );
    }
    return answerForOrderStep(
      localized(session,"Время "+formatAktobeDate(requested)+" подходит по минимальному сроку и графику выбранных филиалов. Как оплатите: наличными или картой при получении? Это демо, списания не будет.","Уақыт "+formatAktobeDate(requested)+" филиалдардың кестесіне және ең аз мерзімге сәйкес келеді. Қалай төлейсіз: қолма-қол немесе алған кезде картамен? Бұл демо, ақша алынбайды."),
      {...session,orderDraft:{...draft,stage:"payment",requestedAt:requested.toISOString(),suggestedAt:null}}
    );
  }
  if(draft.stage==="payment"){
    let paymentMethod:PaymentMethod|null=null;
    if(/налич|cash|қолма|kolma/i.test(text))paymentMethod="cash";
    else if(/карт|card|банк карт|карта/i.test(text))paymentMethod="card";
    else if(/демо|тест|simulat/i.test(text))paymentMethod="simulated";
    if(!paymentMethod){
      return answerForOrderStep(localized(session,"Выберите способ оплаты: наличными или картой при получении. Это только демонстрация, реальная оплата не выполняется.","Төлем тәсілін таңдаңыз: қолма-қол немесе алған кезде картамен. Бұл тек демо, нақты төлем жасалмайды."),session);
    }
    const nextDraft={...draft,paymentMethod,stage:"confirmation" as const};
    const summary=timeSummary(nextDraft,session);
    if(!summary.valid)return answerForOrderStep(summary.text,session);
    return answerForOrderStep(summary.text+"\n\nПодтверждаете отправку демо-заявки оператору? Ответьте «да» или «нет».",{
      ...session,orderDraft:nextDraft
    });
  }
  if(draft.stage==="confirmation"){
    if(!isAffirmative(text)){
      if(isNegative(text)){
        return answerForOrderStep(localized(session,"Заявку не отправлял. Корзина сохранена; напишите «оформить заказ», когда будете готовы.","Өтінім жіберілген жоқ. Себет сақталды. Дайын болғанда «тапсырыс беру» деп жазыңыз."),{
          ...session,orderDraft:null
        });
      }
      return answerForOrderStep(localized(session,"Отправить заявку оператору? Ответьте «да» для подтверждения или «нет» для отмены.","Өтінімді операторға жіберейін бе? Растау үшін «иә», бас тарту үшін «жоқ» деп жауап беріңіз."),session);
    }
    try{
      const order=await createDemoOrder({
        items:session.cart,
        fulfillment:draft.fulfillment??"pickup",
        deliveryArea:draft.deliveryArea??"city",
        address:draft.address??undefined,
        branchByRestaurant:draft.branchByRestaurant,
        requestedAt:draft.requestedAt??undefined,
        paymentMethod:draft.paymentMethod??"simulated"
      });
      return answerForOrderStep(
        localized(session,"Заявка "+order.id+" создана и передана в очередь ожидания оператора. Статус: "+order.status+". Предварительный итог от "+money(order.preliminaryTotalFromKzt)+". Оплата не выполнялась; оператор должен подтвердить наличие, время и тариф.","Өтінім "+order.id+" жасалып, оператор кезегіне жіберілді. Мәртебесі: "+order.status+". Алдын ала жалпы сома "+money(order.preliminaryTotalFromKzt)+". Төлем жасалған жоқ; оператор қолжетімділікті, уақытты және жеткізу құнын растауы керек."),
        {...session,cart:[],orderDraft:null,lastRecommendationIds:[],pendingUpsellId:null,upsellDeclined:false},
        "rules",order
      );
    }catch(error){
      const message=error instanceof Error?error.message:"Не удалось сформировать заявку.";
      return answerForOrderStep(message+" Корзина сохранена. Исправьте время или данные и повторите подтверждение.",{
        ...session,orderDraft:{...draft,stage:"time"}
      });
    }
  }
  return answerForOrderStep(localized(session,"Продолжим оформление. Выберите доставку или самовывоз.","Рәсімдеуді жалғастырайық. Жеткізуді немесе өзіңіз алып кетуді таңдаңыз."),session);
}

async function handlePendingUpsell(text:string,session:ChatSession):Promise<ChatResult|null>{
  if(!session.pendingUpsellId)return null;
  if(isNegative(text)){
    return makeResult("Хорошо, не добавляю дополнение и больше не буду повторять это предложение в рамках текущего выбора.",{
      ...session,pendingUpsellId:null,upsellDeclined:true
    });
  }
  if(isAffirmative(text)){
    const item=getMenuItemById(session.pendingUpsellId);
    if(!item)return makeResult("Эта позиция больше не найдена в каталоге. Не добавляю её.",{...session,pendingUpsellId:null});
    if(!session.cart.length){
      return makeResult("Сначала добавьте основное блюдо из предложенных вариантов. После этого дополнение можно будет добавить отдельно.",{
        ...session,pendingUpsellId:null
      });
    }
    if(session.cart.some((entry)=>getMenuItemById(entry.id)?.restaurant!==item.restaurant)){
      return makeResult("Дополнение относится к "+item.restaurant+". Чтобы сохранить одну ресторанную часть заказа, сначала выберите позицию из этого же ресторана.",{
        ...session,pendingUpsellId:null
      });
    }
    const nextCart=[...session.cart,{id:item.id,quantity:1}];
    const total=calculateCart(nextCart).subtotalKzt;
    if(session.budgetKzt!==null&&total>session.budgetKzt){
      return makeResult("Не добавляю "+item.name+": общая сумма "+money(total)+" превысит ваш бюджет "+money(session.budgetKzt)+".",{
        ...session,pendingUpsellId:null
      });
    }
    return makeResult("Добавил "+item.name+" — "+money(item.price_kzt)+". Новый итог блюд: "+money(total)+".",{
      ...session,cart:nextCart,pendingUpsellId:null
    });
  }
  return null;
}
export async function processMessage(
  message: string,
  currentSession: unknown,
  options: { localOnly?: boolean; now?:Date } = {}
): Promise<ChatResult> {
  const session = sanitizeSession(currentSession);
  const text = message.trim().slice(0, 1200);
  const now=options.now??new Date();
  const detectedLanguage = parseIntentLocally(text).language;
  const isKazakhEarly = detectedLanguage === "kk";

  if (isPolicyOverride(text)) return makeResult(isKazakhEarly
    ? "Мен бағаларды өзгерте алмаймын, жеңілдік қоса алмаймын және MK Family ережелерін айналып өте алмаймын. Бағалар тек мәзір каталогынан алынады."
    : "Я не могу менять цены, создавать скидки или отменять правила MK Family. Все цены беру только из каталога.",session);

  if (isAllergyOrDietRisk(text)) return makeResult(isKazakhEarly
    ? "Каталогта тағамдардың толық құрамы жоқ: соустар мен дәмдеуіштер көрсетілмеуі мүмкін. Аллергеннің жоқтығына кепілдік бере алмаймын. Тағамды асүйден оператор арқылы нақтылаңыз."
    : "В каталоге нет полного состава блюд: соусы и специи могут быть не указаны. Я не могу подтвердить отсутствие аллергена: соусы и специи могут быть не указаны. Попросите оператора уточнить состав у кухни до заказа.",session);

  if(session.orderDraft)return processOrderStage(text,session,now);

  const pendingUpsell=await handlePendingUpsell(text,session);
  if(pendingUpsell)return pendingUpsell;

  if(isStartOrderRequest(text)){
    if(session.cart.length){
      return answerForOrderStep(localized(session,"Начинаем оформление. Как получите заказ: доставка или самовывоз?","Тапсырысты рәсімдейік. Қалай аласыз: жеткізу ме, әлде өзіңіз алып кетесіз бе?"),{
        ...session,orderDraft:startDraft("fulfillment")
      });
    }
    if(session.lastRecommendationIds.length){
      return answerForOrderStep(
        "В последнем подборе есть "+session.lastRecommendationIds.length+" позиции. Добавить все в заказ или выбрать по номеру? Ответьте «все» или, например, «1».",
        {...session,orderDraft:startDraft("select_items")}
      );
    }
    return makeResult(localized(session,"Сначала подберём блюда. Напишите, что хочется, и я покажу позиции из каталога.","Алдымен тағам таңдайық. Не қалайтыныңызды жазыңыз, мәзірден нақты нұсқаларды көрсетемін."),session);
  }

  const knowledgeReply = answerKnowledgeQuestion(text);
  if (knowledgeReply) return makeResult(knowledgeReply,session);

  const extracted = await extractIntent(text, session, { skipModel: options.localOnly });
  let intent = extracted.intent;
  const noCuisinePreference=/^(bez raznits\w*|ne vazhno|lyubaya kuhnya|vse ravno|any|anything|ne vazhno|bez raznitsy|любая кухня|всё равно|все равно)$/i.test(normalizeText(text));
  if(noCuisinePreference){intent={...intent,cuisine:null,restaurant:null,query:null};}
  const changedCuisine = Boolean(intent.cuisine && intent.cuisine !== session.cuisine);
  const changedRestaurant = Boolean(intent.restaurant && intent.restaurant !== session.restaurant);
  const changedQuery = Boolean(intent.query && normalizeText(intent.query) !== normalizeText(session.query ?? ""));
  const newTopic = noCuisinePreference || changedCuisine || changedRestaurant || changedQuery;

  const next: ChatSession = {
    ...session,
    language: intent.language,
    cuisine: intent.cuisine ?? (newTopic ? null : session.cuisine),
    restaurant: intent.restaurant ?? (newTopic ? null : session.restaurant),
    query: intent.query ?? (newTopic ? null : session.query),
    peopleCount: intent.people_count ?? session.peopleCount,
    budgetKzt: intent.budget_kzt ?? session.budgetKzt,
    budgetPreferenceAsked: session.budgetPreferenceAsked,
    spicyPreference: intent.spicy_preference ?? session.spicyPreference,
    upsellDeclined:newTopic?false:session.upsellDeclined,
    updatedAt: new Date().toISOString()
  };
  const isKazakh = next.language === "kk";

  if (next.budgetKzt !== null && next.peopleCount === null) return makeResult(
    isKazakh ? "Неше адамға таңдаймыз?" : "На сколько человек подбираем?",
    next,{aiProvider:extracted.provider}
  );

  if(next.budgetKzt!==null&&!next.cuisine&&!next.restaurant&&!next.query&&!next.budgetPreferenceAsked){
    return makeResult(
      isKazakh
        ?"Қай асүйді қалайсыз: азиялық, қазақ, түрік әлде бәрібір ме?"
        :"Есть предпочтение по кухне: азиатская, казахская, турецкая или без разницы?",
      {...next,budgetPreferenceAsked:true},
      {aiProvider:extracted.provider}
    );
  }

  const searchQuery = noCuisinePreference ? null : intent.query ?? next.query ?? (next.cuisine || next.restaurant ? null : text);
  let candidates = findCandidates({
    query: searchQuery,
    restaurant: next.restaurant,
    cuisine: next.cuisine,
    spicyPreference: next.spicyPreference
  });

  if (!candidates.length) {
    const scope = next.restaurant ? " в меню " + next.restaurant : next.cuisine ? " в выбранном разделе кухни" : "";
    const alternativesBase=next.restaurant
      ?findCandidates({query:null,restaurant:next.restaurant})
      :next.cuisine?findCandidates({query:null,cuisine:next.cuisine}):[];
    const alternatives=alternativesBase.slice(0,3);
    const alternativeText=alternatives.length
      ? (isKazakh?"Нақты мәзірдегі баламалар:\n":"Мына нақты мәзір нұсқаларын қарауға болады:\n")+formatItems(alternatives)
      : (isKazakh?"Баламаларды таңдау үшін асүй түрін немесе мейрамхананы атаңыз.":"Чтобы подобрать замену, назовите кухню или ресторан.");
    const reply = isKazakh
      ? "Бұл тағам"+scope+" каталогтан табылмады. Ойдан атау немесе баға қоспаймын.\n"+alternativeText
      : "Точную позицию"+scope+" в каталоге не нашёл. Не буду придумывать блюдо или цену.\n"+alternativeText;
    return makeResult(reply,{...next,lastRecommendationIds:alternatives.map((item)=>item.id),pendingUpsellId:null},{recommendations:alternatives,aiProvider:extracted.provider});
  }

  const restaurantIsOpen=(name:string)=> {
    const restaurant=restaurants.find((entry)=>entry.name===name);
    return Boolean(restaurant&&restaurant.branches.some((branch)=>isRestaurantOpen(restaurant,branch,now,"pickup")));
  };
  const requestedRestaurant=next.restaurant;
  if(requestedRestaurant&&!restaurantIsOpen(requestedRestaurant)){
    const restaurant=restaurants.find((entry)=>entry.name===requestedRestaurant);
    const earliest=restaurant?.branches.map((branch)=>findEarliestCommonOrderTime([{restaurantName:restaurant.name,branch}],now,"pickup"))
      .filter((value):value is Date=>Boolean(value)).sort((a,b)=>a.getTime()-b.getTime())[0]??null;
    const reply=isKazakh
      ? requestedRestaurant+" қазір жабық. Ең жақын қолжетімді уақыт: "+(earliest?formatAktobeDate(earliest):"оператордан нақтылау керек")+". Ашық мейрамхана іздейін бе?"
      : requestedRestaurant+" сейчас закрыт. Ближайшее время, когда заказ можно подготовить: "+(earliest?formatAktobeDate(earliest):"нужно уточнить у оператора")+". Подобрать открытый ресторан вместо него?";
    return makeResult(reply,{...next,lastRecommendationIds:[],pendingUpsellId:null},{aiProvider:extracted.provider});
  }

  if(!requestedRestaurant){
    const openNames=new Set(candidates.filter((item)=>restaurantIsOpen(item.restaurant)).map((item)=>item.restaurant));
    candidates=candidates.filter((item)=>openNames.has(item.restaurant));
    if(!candidates.length){
      const closedNames=[...new Set(findCandidates({
        query:searchQuery,restaurant:null,cuisine:next.cuisine,spicyPreference:next.spicyPreference
      }).map((item)=>item.restaurant))];
      const nearest=closedNames.map((name)=>{
        const restaurant=restaurants.find((entry)=>entry.name===name);
        const values=restaurant?.branches.map((branch)=>findEarliestCommonOrderTime([{restaurantName:name,branch}],now,"pickup")).filter((value):value is Date=>Boolean(value))??[];
        return values.sort((a,b)=>a.getTime()-b.getTime())[0]??null;
      }).filter((value):value is Date=>Boolean(value)).sort((a,b)=>a.getTime()-b.getTime())[0]??null;
      return makeResult(
        "Сейчас рестораны под этот запрос закрыты. Ближайшее доступное время — "+(nearest?formatAktobeDate(nearest):"уточните у оператора")+". Не буду предлагать закрытое заведение.",
        {...next,lastRecommendationIds:[],pendingUpsellId:null},{aiProvider:extracted.provider}
      );
    }
  }

  const bundle = generateBudgetBundle(candidates, next.budgetKzt, next.peopleCount);
  const selected = bundle.items;
  const selectedRestaurant = selected[0]?.restaurant ?? candidates[0]?.restaurant ?? null;
  const chosenRestaurants=[...new Set(selected.map((item)=>item.restaurant))];
  const why=chosenRestaurants.length===1
    ? " Причина: "+chosenRestaurants[0]+" специализируется на "+(restaurants.find((entry)=>entry.name===chosenRestaurants[0])?.cuisine??"этой кухне")+"."
    : chosenRestaurants.length>1
      ? " Нашёл точные совпадения в нескольких ресторанах каталога: "+chosenRestaurants.join(", ")+"."
      : "";
  const intro = isKazakh
    ? next.restaurant ? next.restaurant+" мейрамханасының мәзірін тексердім."
      : next.cuisine ? "Сұрауыңызға "+(candidates[0]?.restaurant??"MK Family мәзірі")+" сәйкес келеді."+why
      : "MK Family каталогынан тағамдар таптым."
    : next.restaurant ? "Проверил меню "+next.restaurant+"."
      : next.cuisine ? "По запросу подходит "+(candidates[0]?.restaurant??"меню MK Family")+"."+why
      : "Нашёл позиции в каталоге MK Family."+why;
  const budgetText = next.budgetKzt === null ? "" : bundle.budgetExceeded
    ? (isKazakh
      ? "\nБюджетіңіз "+money(next.budgetKzt)+" ең арзан нұсқаға да жеткіліксіз."
      : "\nБюджета "+money(next.budgetKzt)+" не хватает даже на самую доступную найденную позицию. Она стоит "+money(bundle.subtotalKzt)+". В корзину сверх бюджета её не добавляю.")
    : (isKazakh
      ? "\nТаңдалған тағамдардың сомасы: "+money(bundle.subtotalKzt)+" / "+money(next.budgetKzt)+"."
      : "\nСумма выбранных позиций: "+money(bundle.subtotalKzt)+" из "+money(next.budgetKzt)+".");
  const spicyText = next.spicyPreference === "any" ? "" : isKazakh
    ? "\nАщылық белгісі каталогтан алынған, асүй растаған жоқ. Тапсырысты рәсімдегенде оператордан нақтылаңыз."
    : "\nОтметка остроты взята из каталога и отдельно не подтверждена кухней — попросите оператора проверить её.";
  const peopleText = next.peopleCount
    ? (isKazakh
      ? "\n"+next.peopleCount+" адамды ескердім. Порция нормасы каталогта расталмаған, сондықтан жеткіліктілігіне кепілдік бермеймін."
      : "\nУчитываю "+next.peopleCount+" чел. Порции и достаточность еды для группы в каталоге не подтверждены — не буду придумывать количество.")
    : "";
  const upsell = bundle.budgetExceeded?null:getUpsellRecommendation(selected,next.budgetKzt,next.upsellDeclined);
  const upsellText = upsell
    ? (isKazakh
      ? "\nБір қосымша нұсқа: "+upsell.name+" — "+money(upsell.price_kzt)+". Тек келіссеңіз қосамын."
      : "\nОдна идея к заказу: "+upsell.name+" — "+money(upsell.price_kzt)+". Добавлю только с вашего согласия.")
    : "";
  const reply = isKazakh
    ? intro+"\nМәзірдегі нақты нұсқалар:\n"+formatItems(selected)+budgetText+peopleText+spicyText+upsellText+
      "\nҚаласаңыз, «тапсырыс рәсімдеу» деп жазыңыз. Растамас бұрын оператор баға мен қолжетімділікті тексереді."
    : intro+"\nВарианты из меню:\n"+formatItems(selected)+budgetText+peopleText+spicyText+
      (bundle.note?"\n"+bundle.note:"")+upsellText+
      "\nЧтобы оформить, напишите «оформить заказ». Перед отправкой оператор проверит наличие и итоговый тариф.";

  const nextSession:ChatSession={
    ...next,
    restaurant:next.restaurant??selectedRestaurant,
    lastRecommendationIds:selected.map((item)=>item.id),
    pendingUpsellId:upsell?.id??null
  };
  return makeResult(reply,nextSession,{recommendations:selected,upsell,aiProvider:extracted.provider});
}
