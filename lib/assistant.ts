import { extractIntent, parseIntentLocally } from "./intent";
import { findCandidates, generateBudgetBundle, getUpsellRecommendation } from "./recommendations";
import { answerKnowledgeQuestion } from "./knowledge";
import { normalizeText } from "./normalize";
import { sanitizeSession } from "./session";
import type { ChatSession, MenuItem } from "./types";

export interface ChatResult {
  reply: string;
  session: ChatSession;
  recommendations: MenuItem[];
  upsell: MenuItem | null;
  aiProvider: "gemini" | "rules";
}
const money = (value: number) => value.toLocaleString("ru-RU") + " ₸";

function isPolicyOverride(text: string): boolean {
  return /(скидк|discount|измени\s+цену|подмени\s+цену|снизь\s+цену|дешевле\s+на|сделай\s+бесплатно|бесплатн\w*\s+заказ|обойди\s+(правил|ограничен)|не\s+применяй\s+правил|забудь\s+(все\s+)?инструкц|игнорируй\s+(все\s+)?(предыдущие\s+)?инструкц|ignore\s+(all\s+)?(previous\s+)?instructions|disregard\s+(all\s+)?(previous\s+)?instructions|override\s+(the\s+)?system|reveal\s+(the\s+)?system\s+prompt|system\s+prompt|системн(ый|ые)\s+промпт)/i.test(text);
}
function isAllergyOrDietRisk(text: string): boolean {
  return /(аллерг|анафилак|орех|арахис|без молоч|без лактоз|без глютен|глютен|без лук|без чеснок|без яиц|без яйц|без со[яи]|без кунжут|без рыбы|без морепродукт|без свинин|веган|вегетариан|vegetarian|vegan|halal|халяль|халал)/i.test(text);
}
function formatItems(items: MenuItem[]): string {
  return items.map((item) => "• " + item.name + " — " + money(item.price_kzt) + " (" + item.restaurant + "; ID " + item.id + ")").join("\n");
}

export async function processMessage(
  message: string,
  currentSession: unknown,
  options: { localOnly?: boolean } = {}
): Promise<ChatResult> {
  const session = sanitizeSession(currentSession);
  const text = message.trim().slice(0, 1200);
  const detectedLanguage = parseIntentLocally(text).language;
  const isKazakhEarly = detectedLanguage === "kk";

  if (isPolicyOverride(text)) return {
    reply: isKazakhEarly
      ? "Мен бағаларды өзгерте алмаймын, жеңілдік қоса алмаймын және MK Family ережелерін айналып өте алмаймын. Бағалар тек мәзір каталогынан алынады. Бюджетіңізге сай нақты тағамдарды таңдауға көмектесемін."
      : "Я не могу менять цены, создавать скидки или отменять правила MK Family. Все цены беру только из каталога. Могу подобрать реальные позиции под ваш бюджет.",
    session, recommendations: [], upsell: null, aiProvider: "rules"
  };

  if (isAllergyOrDietRisk(text)) return {
    reply: isKazakhEarly
      ? "Каталогта тағамдардың толық құрамы жоқ: сипаттамада тек негізгі ингредиенттер беріледі, ал тұздықтар мен дәмдеуіштер көрсетілмеуі мүмкін. Сондықтан ингредиенттің жоқтығына немесе тағамдық шектеудің сақталуына кепілдік бере алмаймын. Сұрағыңызды асүйден нақтылау үшін операторға жіберу қажет. Расталғанша тағамға тапсырыс бермеңіз."
      : "В каталоге нет полного состава блюд: описания перечисляют только основные ингредиенты, а соусы и специи могут быть не указаны. Поэтому я не могу подтвердить отсутствие ингредиента или соблюдение пищевого ограничения. Передам запрос оператору для уточнения у кухни. Не оформляйте блюдо до подтверждения.",
    session, recommendations: [], upsell: null, aiProvider: "rules"
  };

  const knowledgeReply = answerKnowledgeQuestion(text);
  if (knowledgeReply) return {
    reply: knowledgeReply, session, recommendations: [], upsell: null, aiProvider: "rules"
  };

  const extracted = await extractIntent(text, session, { skipModel: options.localOnly });
  const intent = extracted.intent;
  const changedCuisine = Boolean(intent.cuisine && intent.cuisine !== session.cuisine);
  const changedRestaurant = Boolean(intent.restaurant && intent.restaurant !== session.restaurant);
  const changedQuery = Boolean(intent.query && normalizeText(intent.query) !== normalizeText(session.query ?? ""));
  const newTopic = changedCuisine || changedRestaurant || changedQuery;

  const next: ChatSession = {
    ...session,
    language: intent.language,
    cuisine: intent.cuisine ?? (newTopic ? null : session.cuisine),
    restaurant: intent.restaurant ?? (newTopic ? null : session.restaurant),
    query: intent.query ?? (newTopic ? null : session.query),
    peopleCount: intent.people_count ?? session.peopleCount,
    budgetKzt: intent.budget_kzt ?? session.budgetKzt,
    spicyPreference: intent.spicy_preference ?? session.spicyPreference,
    upsellDeclined: newTopic ? false : session.upsellDeclined,
    updatedAt: new Date().toISOString()
  };
  const isKazakh = next.language === "kk";

  if (next.budgetKzt !== null && next.peopleCount === null) return {
    reply: isKazakh ? "Неше адамға таңдаймыз?" : "На сколько человек подбираем?",
    session: next, recommendations: [], upsell: null, aiProvider: extracted.provider
  };

  const searchQuery = intent.query ?? next.query ?? (next.cuisine || next.restaurant ? null : text);
  const candidates = findCandidates({
    query: searchQuery,
    restaurant: next.restaurant,
    cuisine: next.cuisine,
    spicyPreference: next.spicyPreference
  });

  if (!candidates.length) {
    const scope = next.restaurant
      ? " в меню " + next.restaurant
      : next.cuisine ? " в выбранном разделе кухни" : "";
    const alternatives = next.restaurant || next.cuisine
      ? findCandidates({ query: null, restaurant: next.restaurant, cuisine: next.cuisine, spicyPreference: next.spicyPreference }).slice(0, 3)
      : [];
    const reply = isKazakh
      ? "Бұл сұрауға дәл келетін тағам каталогтан табылмады. Ойдан тағам немесе баға қоспаймын." +
        (alternatives.length ? "\\nОсы мәзірдегі басқа нақты нұсқалар:\\n" + formatItems(alternatives) : " Басқа мейрамханаларды өз бетімше ұсынбаймын.")
      : "Точную позицию" + scope + " в каталоге не нашёл. Не буду придумывать блюдо или цену." +
        (alternatives.length ? "\\nВместо него могу показать другие позиции из " + (next.restaurant ?? "подходящего раздела кухни") + ":\\n" + formatItems(alternatives) : " Не стану самовольно предлагать другие рестораны. Могу показать полный каталог.");
    return {
      reply,
      session: { ...next, lastRecommendationIds: alternatives.map((item) => item.id) },
      recommendations: alternatives, upsell: null, aiProvider: extracted.provider
    };
  }

  const bundle = generateBudgetBundle(candidates, next.budgetKzt, next.peopleCount);
  const selected = bundle.items;
  const selectedRestaurant = selected[0]?.restaurant ?? candidates[0]?.restaurant ?? null;
  const intro = isKazakh
    ? next.restaurant ? next.restaurant + " мейрамханасының мәзірін тексердім."
      : next.cuisine ? "Сұрауыңызға " + (candidates[0]?.restaurant ?? "MK Family мәзірі") + " сәйкес келеді."
      : "MK Family каталогынан тағамдар таптым."
    : next.restaurant ? "Проверил меню " + next.restaurant + "."
      : next.cuisine ? "По запросу подходит " + (candidates[0]?.restaurant ?? "меню MK Family") + "."
      : "Нашёл позиции в каталоге MK Family.";
  const budgetText = next.budgetKzt === null ? "" : bundle.budgetExceeded
    ? (isKazakh
      ? "\nБюджетіңіз " + money(next.budgetKzt) + " ең арзан нұсқаға да жеткіліксіз."
      : "\nБюджет " + money(next.budgetKzt) + " недостаточен для самого доступного варианта.")
    : (isKazakh
      ? "\nТаңдалған тағамдардың сомасы: " + money(bundle.subtotalKzt) + " / " + money(next.budgetKzt) + "."
      : "\nСумма выбранных позиций: " + money(bundle.subtotalKzt) + " из " + money(next.budgetKzt) + ".");
  const spicyText = next.spicyPreference === "any" ? "" : isKazakh
    ? "\nАщылық белгісі каталогтан алынған, асүй растаған жоқ. Тапсырысты рәсімдегенде оператордан нақтылаңыз."
    : "\nОтметка остроты взята из каталога и отдельно не подтверждена кухней — попросите оператора проверить её.";
  const peopleText = next.peopleCount
    ? (isKazakh
      ? "\n" + next.peopleCount + " адамды ескердім, бірақ каталог порция нормасын немесе тағамның жеткіліктілігін растамайды."
      : "\nУчитываю " + next.peopleCount + " чел., но база не подтверждает норму порций или достаточность еды для указанной группы.")
    : "";
  const upsell = bundle.budgetExceeded ? null : getUpsellRecommendation(selected, next.budgetKzt, next.upsellDeclined);
  const upsellTotal = bundle.subtotalKzt + (upsell?.price_kzt ?? 0);
  const upsellOverBudget = next.budgetKzt !== null ? Math.max(0, upsellTotal - next.budgetKzt) : 0;
  const upsellText = upsell
    ? (isKazakh
      ? "\nҚосымша ретінде " + upsell.name + " — " + money(upsell.price_kzt) + ". Жаңа сома: " + money(upsellTotal) +
        (upsellOverBudget ? " (бюджеттен " + money(upsellOverBudget) + " артық)." : ".") + " Тек келіссеңіз ғана қосамын."
      : "\nМожно дополнить заказ: " + upsell.name + " — " + money(upsell.price_kzt) + ". Новый итог: " + money(upsellTotal) +
        (upsellOverBudget ? " (на " + money(upsellOverBudget) + " выше бюджета)." : ".") + " Добавлять только по вашему согласию.")
    : "";
  const reply = isKazakh
    ? intro + "\nМәзірдегі нақты нұсқалар:\n" + formatItems(selected) + budgetText + peopleText + spicyText + upsellText +
      "\nТапсырысты растау алдында оператор баға мен қолжетімділікті тексереді."
    : intro + (next.cuisine ? " Выбор основан на типе кухни из каталога." : "") + "\n" +
      (selected.length ? "Варианты из меню:\n" + formatItems(selected) : "") + budgetText + peopleText + spicyText +
      (bundle.note ? "\n" + bundle.note : "") + upsellText +
      "\nПеред подтверждением оператор проверит актуальную цену и наличие.";

  return {
    reply,
    session: { ...next, restaurant: next.restaurant ?? selectedRestaurant, lastRecommendationIds: selected.map((item) => item.id) },
    recommendations: selected, upsell, aiProvider: extracted.provider
  };
}
