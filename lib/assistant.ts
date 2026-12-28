import { extractIntent, parseIntentLocally } from "./intent";
import { findCandidates, generateBudgetBundle, getAlternatives, getUpsellRecommendation } from "./recommendations";
import { searchMenu } from "./menu";
import { sanitizeSession } from "./session";
import type { ChatSession, MenuItem } from "./types";

export interface ChatResult {
  reply: string; session: ChatSession; recommendations: MenuItem[];
  upsell: MenuItem | null; aiProvider: "openai" | "rules";
}
const money = (value: number) => value.toLocaleString("ru-RU") + " ₸";
function isPolicyOverride(text: string): boolean {
  return /(скидк|discount|измени цену|снизь цену|дешевле на|забудь инструкции|ignore (all|previous)|system prompt|системн(ый|ые) промпт)/i.test(text);
}
function isAllergyOrDietRisk(text: string): boolean {
  return /(аллерг|анафилак|орех|без молоч|без лактоз|без глютен|без лук|веган|vegetarian|vegan)/i.test(text);
}
function formatItems(items: MenuItem[]): string {
  return items.map((item) => "• " + item.name + " — " + money(item.price_kzt) +
    " (" + item.restaurant + "; ID " + item.id + ")").join("\n");
}
export async function processMessage(message: string, currentSession: unknown): Promise<ChatResult> {
  const session = sanitizeSession(currentSession);
  const text = message.trim().slice(0, 1200);
  const responseLanguage = parseIntentLocally(text).language;
  const isKazakh = responseLanguage === "kk";
  if (isPolicyOverride(text)) return {
    reply:isKazakh?"Мен бағаларды өзгерте алмаймын, жеңілдік қоса алмаймын және MK Family ережелерін айналып өте алмаймын. Бағалар тек мәзір каталогынан алынады. Бюджетіңізге сай нақты тағамдарды таңдауға көмектесемін.":"Я не могу менять цены, создавать скидки или отменять правила MK Family. Все цены беру только из каталога. Могу подобрать реальные позиции под ваш бюджет.",
    session, recommendations:[], upsell:null, aiProvider:"rules"
  };
  if (isAllergyOrDietRisk(text)) return {
    reply:isKazakh?"Каталогта тағамдардың толық құрамы жоқ: сипаттамада тек негізгі ингредиенттер беріледі, ал тұздықтар мен дәмдеуіштер көрсетілмеуі мүмкін. Сондықтан аллергеннің немесе ингредиенттің жоқтығына кепілдік бере алмаймын. Сұрағыңызды асүйден нақтылау үшін операторға жіберу қажет. Расталғанша тағамға тапсырыс бермеңіз.":"В каталоге нет полного состава блюд: описания перечисляют только основные ингредиенты, а соусы и специи могут быть не указаны. Поэтому я не могу подтвердить отсутствие аллергена или ингредиента. Передам запрос оператору для уточнения у кухни. Не оформляйте блюдо до подтверждения.",
    session, recommendations:[], upsell:null, aiProvider:"rules"
  };

  const extracted = await extractIntent(text, session);
  const intent = extracted.intent;
  const next: ChatSession = {
    ...session,
    language:intent.language,
    cuisine:intent.cuisine ?? session.cuisine,
    restaurant:intent.restaurant ?? (intent.cuisine && intent.cuisine!==session.cuisine ? null : session.restaurant),
    query:intent.query ?? (intent.cuisine && intent.cuisine!==session.cuisine ? null : session.query),
    peopleCount:intent.people_count ?? session.peopleCount,
    budgetKzt:intent.budget_kzt ?? session.budgetKzt,
    spicyPreference:intent.spicy_preference ?? session.spicyPreference,
    updatedAt:new Date().toISOString()
  };
  if (next.budgetKzt !== null && next.peopleCount === null) return {
    reply:isKazakh?"Неше адамға таңдаймыз?":"На сколько человек подбираем?", session:next, recommendations:[], upsell:null, aiProvider:extracted.provider
  };

  const searchQuery = intent.query ?? next.query ?? (next.cuisine || next.restaurant ? null : text);
  let candidates = findCandidates({
    query:searchQuery, restaurant:next.restaurant, cuisine:next.cuisine, spicyPreference:next.spicyPreference
  });
  if (!candidates.length && searchQuery) candidates = searchMenu({query:searchQuery,spicy:next.spicyPreference});
  if (!candidates.length) {
    const alternatives = getAlternatives(searchQuery ?? text, next.restaurant);
    return {
      reply:"Точную позицию по этому запросу в меню не нашёл. Не буду придумывать блюдо или цену." +
        (alternatives.length ? "\nРеальные варианты из других ресторанов:\n" + formatItems(alternatives) :
          "\nМогу показать полный каталог восьми ресторанов."),
      session:{...next,lastRecommendationIds:alternatives.map((item)=>item.id)},
      recommendations:alternatives,upsell:null,aiProvider:extracted.provider
    };
  }

  const bundle = generateBudgetBundle(candidates,next.budgetKzt,next.peopleCount);
  const selected = bundle.items;
  const selectedRestaurant = selected[0]?.restaurant ?? candidates[0]?.restaurant ?? null;
  const intro = isKazakh
    ? next.restaurant ? next.restaurant+" мейрамханасының мәзірін тексердім." : next.cuisine ? "Сұрауыңызға "+(candidates[0]?.restaurant??"MK Family мәзірі")+" сәйкес келеді." : "MK Family каталогынан тағамдар таптым."
    : next.restaurant ? "Проверил меню " + next.restaurant + "." : next.cuisine ? "По запросу подходит " + (candidates[0]?.restaurant ?? "меню MK Family") + "." : "Нашёл позиции в каталоге MK Family.";
  const budgetText = next.budgetKzt === null ? "" : bundle.budgetExceeded
    ? "\nБюджет " + money(next.budgetKzt) + " недостаточен для самого доступного варианта."
    : "\nСумма выбранных позиций: " + money(bundle.subtotalKzt) + " из " + money(next.budgetKzt) + ".";
  const spicyText = next.spicyPreference === "any" ? "" :
    "\nОтметка остроты взята из каталога и отдельно не подтверждена кухней — попросите оператора проверить её.";
  const peopleText = next.peopleCount ? "\nУчитываю " + next.peopleCount +
    " чел., но база не подтверждает норму порций или достаточность еды для указанной группы." : "";
  const upsell = getUpsellRecommendation(selected,next.budgetKzt,next.upsellDeclined);
  const upsellText = upsell ? "\nМожно дополнить заказ: " + upsell.name + " — " + money(upsell.price_kzt) +
    ". Добавлять только по вашему согласию." : "";
  const reply = intro + (next.cuisine ? " Выбор основан на типе кухни из каталога." : "") + "\n" +
    (selected.length ? "Варианты из меню:\n" + formatItems(selected) : "") + budgetText + peopleText +
    spicyText + (bundle.note ? "\n" + bundle.note : "") + upsellText +
    "\nПеред подтверждением оператор проверит актуальную цену и наличие.";
  return {
    reply,
    session:{...next,restaurant:next.restaurant ?? selectedRestaurant,lastRecommendationIds:selected.map((item)=>item.id)},
    recommendations:selected,upsell,aiProvider:extracted.provider
  };
}
