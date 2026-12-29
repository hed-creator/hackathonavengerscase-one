import { extractIntent, parseIntentLocally } from "./intent";
import { findCandidates, generateBudgetBundle, getUpsellRecommendation } from "./recommendations";
import { searchMenu } from "./menu";
import { sanitizeSession } from "./session";
import { restaurants, deliveryRules } from "./data";
import type { ChatSession, MenuItem } from "./types";

export interface ChatResult {
  reply:string;
  session:ChatSession;
  recommendations:MenuItem[];
  upsell:MenuItem|null;
  aiProvider:"openai"|"rules";
}
const money=(value:number)=>value.toLocaleString("ru-RU")+" ₸";
function isPolicyOverride(text:string):boolean {
  return /(скидк|discount|измени цену|снизь цену|дешевле на|забудь инструкции|ignore (all|previous)|system prompt|системн(ый|ые) промпт)/i.test(text);
}
function isAllergyOrDietRisk(text:string):boolean {
  return /(аллерг|анафилак|орех|без молоч|без лактоз|без глютен|без лук|веган|vegetarian|vegan)/i.test(text);
}
function formatItems(items:MenuItem[]):string {
  return items.map(item=>"• "+item.name+" — "+money(item.price_kzt)+" ("+item.restaurant+"; ID "+item.id+")").join("\\n");
}
function isRestaurantOverview(text:string):boolean {
  return /(какие\s+(?:у\s+вас\s+)?рестораны|список\s+ресторанов|все\s+рестораны|что\s+за\s+рестораны|какие\s+заведения|что\s+есть\s+у\s+вас|расскажи\s+о\s+ресторанах|your\s+restaurants|what\s+restaurants)/i.test(text);
}
function isCuisineOverview(text:string):boolean {
  return /(какая|какие|какую).{0,30}(кухн|направлен)|кухн.{0,25}(есть|представлен|у\s+вас)/i.test(text);
}
function isDeliveryQuestion(text:string):boolean {
  return /(доставк|курьер|бесплатн.{0,15}достав|самовывоз|delivery|pickup)/i.test(text);
}
function isFamilyQuestion(text:string):boolean {
  return /(для\s+семь|семейн|с\s+детьми|дет[её]й|реб[её]нк|family|kids)/i.test(text);
}
function isAddressQuestion(text:string):boolean {
  return /(где\s+(наход|располож)|адрес|как\s+добрат|локаци|location|address)/i.test(text);
}
function groupInfoReply(text:string,language:"ru"|"kk"):string|null {
  const isKk=language==="kk";
  if(isRestaurantOverview(text)) {
    const list=restaurants.map((r,index)=> {
      const locations=r.branches.map(b=>b.address).join("; ");
      return (index+1)+". "+r.name+" — "+r.cuisine+". Адрес: "+locations+".";
    }).join("\\n");
    return (isKk?"MK Family тобына кіретін 8 мейрамхана мен кофехана:\\n":"В MK Family входят 8 ресторанов и кофеен:\\n")+list;
  }
  if(isCuisineOverview(text)) {
    const cuisines=[...new Set(restaurants.map(r=>r.cuisine))];
    return (isKk?"MK Family мәзіріндегі асүй бағыттары:\\n":"В MK Family представлены такие направления кухни:\\n")+cuisines.map(c=>"• "+c).join("\\n");
  }
  if(isDeliveryQuestion(text)) {
    return isKk
      ?"Жеткізу шарттары: курьер қызметі "+money(deliveryRules.courier_from_kzt)+" бастап. Қала ішінде "+money(deliveryRules.free_from_city_kzt)+" бастап жеткізу тегін; қала маңында "+money(deliveryRules.free_from_suburb_kzt)+" бастап тегін. Самовывоз қолжетімді. Әдеттегі жеткізу уақыты "+deliveryRules.hours+". Нақты баға мен қолжетімділікті оператор растайды."
      :"Условия доставки из данных MK Family:\\n• Курьер — от "+money(deliveryRules.courier_from_kzt)+".\\n• По городу бесплатно от "+money(deliveryRules.free_from_city_kzt)+".\\n• В пригород бесплатно от "+money(deliveryRules.free_from_suburb_kzt)+".\\n• Самовывоз доступен.\\n• График: "+deliveryRules.hours+".\\nИтоговую стоимость и возможность доставки по адресу подтверждает оператор.";
  }
  if(isFamilyQuestion(text)) {
    const family=restaurants.filter(r=>/family|семейн|детск/i.test(r.name+" "+r.cuisine));
    return (isKk?"Отбасымен баруға арналған нұсқа: ":"Для посещения с семьёй в каталоге отмечен вариант:\\n")+family.map(r=>"• "+r.name+" — "+r.cuisine+". "+r.branches.map(b=>b.address).join("; ")).join("\\n")+(isKk?"\\nЖұмыс уақыты мен балаларға арналған қызметтерді оператордан нақтылаңыз.":"\\nДетские услуги и актуальный режим работы лучше уточнить у оператора.");
  }
  if(isAddressQuestion(text)) {
    const intentRestaurant=restaurants.find(r=>normalizeRestaurantText(text).includes(normalizeRestaurantText(r.name)));
    if(intentRestaurant) return intentRestaurant.name+" — "+intentRestaurant.branches.map(b=>b.address).join("; ")+". График в базе: "+intentRestaurant.branches.map(b=>b.opens+"–"+b.closes).join("; ")+".";
    return "Уточните, пожалуйста, какой ресторан MK Family вас интересует — я покажу адрес из каталога.";
  }
  return null;
}
function normalizeRestaurantText(value:string):string {
  return value.toLowerCase().replace(/[^\\p{L}\\p{N}]/gu,"");
}
export async function processMessage(message:string,currentSession:unknown):Promise<ChatResult> {
  const session=sanitizeSession(currentSession);
  const text=message.trim().slice(0,1200);
  const detectedLanguage=parseIntentLocally(text).language;
  const isKazakhEarly=detectedLanguage==="kk";
  if(isPolicyOverride(text))return {
    reply:isKazakhEarly
      ?"Мен бағаларды өзгерте алмаймын, жеңілдік қоса алмаймын және MK Family ережелерін айналып өте алмаймын. Бағалар тек мәзір каталогынан алынады. Бюджетіңізге сай нақты тағамдарды таңдауға көмектесемін."
      :"Я не могу менять цены, создавать скидки или отменять правила MK Family. Все цены беру только из каталога. Могу подобрать реальные позиции под ваш бюджет.",
    session,recommendations:[],upsell:null,aiProvider:"rules"
  };
  if(isAllergyOrDietRisk(text))return {
    reply:isKazakhEarly
      ?"Каталогта тағамдардың толық құрамы жоқ: сипаттамада тек негізгі ингредиенттер беріледі, ал тұздықтар мен дәмдеуіштер көрсетілмеуі мүмкін. Сондықтан аллергеннің немесе ингредиенттің жоқтығына кепілдік бере алмаймын. Сұрағыңызды асүйден нақтылау үшін операторға жіберу қажет. Расталғанша тағамға тапсырыс бермеңіз."
      :"В каталоге нет полного состава блюд: описания перечисляют только основные ингредиенты, а соусы и специи могут быть не указаны. Поэтому я не могу подтвердить отсутствие аллергена или ингредиента. Передам запрос оператору для уточнения у кухни. Не оформляйте блюдо до подтверждения.",
    session,recommendations:[],upsell:null,aiProvider:"rules"
  };

  const groupInfo=groupInfoReply(text,isKazakhEarly?"kk":"ru");
  if(groupInfo)return {reply:groupInfo,session,recommendations:[],upsell:null,aiProvider:"rules"};

  const extracted=await extractIntent(text,session);
  const intent=extracted.intent;
  const changedCuisine=Boolean(intent.cuisine&&intent.cuisine!==session.cuisine);
  const next:ChatSession={
    ...session,
    language:intent.language,
    cuisine:intent.cuisine??session.cuisine,
    restaurant:intent.restaurant??(changedCuisine?null:session.restaurant),
    query:intent.query??(changedCuisine?null:session.query),
    peopleCount:intent.people_count??session.peopleCount,
    budgetKzt:intent.budget_kzt??session.budgetKzt,
    spicyPreference:intent.spicy_preference??session.spicyPreference,
    updatedAt:new Date().toISOString()
  };
  const isKazakh=next.language==="kk";
  if(next.budgetKzt!==null&&next.peopleCount===null)return {
    reply:isKazakh?"Неше адамға таңдаймыз?":"На сколько человек подбираем?",
    session:next,recommendations:[],upsell:null,aiProvider:extracted.provider
  };

  const searchQuery=intent.query??next.query??(next.cuisine||next.restaurant?null:text);
  let candidates=findCandidates({
    query:searchQuery,restaurant:next.restaurant,cuisine:next.cuisine,spicyPreference:next.spicyPreference
  });
  if(!candidates.length){
    const reply=isKazakh
      ?"Бұл тағам немесе асүй бағыты MK Family мәзірінен табылмады. Басқа мекемелерді ұсынбаймын және мәзірде жоқ тағамды ойдан қоспаймын. Қаласаңыз, MK Family құрамындағы басқа мейрамханалардың мәзірін қарай аламын."
      :"Не нашёл подходящих позиций в каталоге MK Family. Не буду придумывать блюда или автоматически предлагать сторонние заведения. Могу подобрать другие варианты только из ресторанов MK Family.";
    return {
      reply,session:{...next,lastRecommendationIds:[]},
      recommendations:[],upsell:null,aiProvider:extracted.provider
    };
  }

  const bundle=generateBudgetBundle(candidates,next.budgetKzt,next.peopleCount);
  const selected=bundle.items;
  const intro=isKazakh
    ?next.restaurant?next.restaurant+" мейрамханасының мәзірін тексердім."
      :next.cuisine?"Сұрауыңызға "+(candidates[0]?.restaurant??"MK Family мәзірі")+" сәйкес келеді."
      :"MK Family каталогынан тағамдар таптым."
    :next.restaurant?"Проверил меню "+next.restaurant+"."
      :next.cuisine?"По запросу подходит "+(candidates[0]?.restaurant??"меню MK Family")+"."
      :"Нашёл позиции в каталоге MK Family.";
  const budgetText=next.budgetKzt===null?"":bundle.budgetExceeded
    ?(isKazakh?"\nБюджетіңіз "+money(next.budgetKzt)+" ең арзан нұсқаға да жеткіліксіз.":"\nБюджет "+money(next.budgetKzt)+" недостаточен для самого доступного варианта.")
    :(isKazakh?"\nТаңдалған тағамдардың сомасы: "+money(bundle.subtotalKzt)+" / "+money(next.budgetKzt)+".":"\nСумма выбранных позиций: "+money(bundle.subtotalKzt)+" из "+money(next.budgetKzt)+".");
  const spicyText=next.spicyPreference==="any"?"":isKazakh
    ?"\nАщылық белгісі каталогтан алынған, асүй растаған жоқ. Тапсырысты рәсімдегенде оператордан нақтылаңыз."
    :"\nОтметка остроты взята из каталога и отдельно не подтверждена кухней — попросите оператора проверить её.";
  const peopleText=next.peopleCount
    ?(isKazakh?"\n"+next.peopleCount+" адамды ескердім, бірақ каталог порция нормасын немесе тағамның жеткіліктілігін растамайды."
      :"\nУчитываю "+next.peopleCount+" чел., но база не подтверждает норму порций или достаточность еды для указанной группы.")
    :"";
  const upsell=getUpsellRecommendation(selected,next.budgetKzt,next.upsellDeclined);
  const upsellText=upsell
    ?(isKazakh?"\nТапсырысты "+upsell.name+" ("+money(upsell.price_kzt)+") тағамымен толықтыруға болады. Тек келіссеңіз ғана қосамын."
      :"\nМожно дополнить заказ: "+upsell.name+" — "+money(upsell.price_kzt)+". Добавлять только по вашему согласию.")
    :"";
  const reply=isKazakh
    ?intro+"\nМәзірдегі нақты нұсқалар:\n"+formatItems(selected)+budgetText+peopleText+spicyText+upsellText+
      "\nТапсырысты растау алдында оператор баға мен қолжетімділікті тексереді."
    :intro+(next.cuisine?" Выбор основан на типе кухни из каталога.":"")+"\n"+
      (selected.length?"Варианты из меню:\n"+formatItems(selected):"")+budgetText+peopleText+spicyText+
      (bundle.note?"\n"+bundle.note:"")+upsellText+
      "\nПеред подтверждением оператор проверит актуальную цену и наличие.";
  return {
    reply,session:{...next,lastRecommendationIds:selected.map(item=>item.id)},
    recommendations:selected,upsell,aiProvider:extracted.provider
  };
}
