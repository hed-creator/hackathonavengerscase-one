import { deliveryRules, menuItems, restaurants } from "./data";
import { formatAktobeDate, getEarliestAvailableTime, isOpenByHours, isRestaurantOpen } from "./hours";
import { answerKnowledgeQuestion } from "./knowledge";
import { parseIntentLocally } from "./intent";
import { searchMenu } from "./menu";
import { normalizeText } from "./normalize";
import { restaurantForCuisine } from "./recommendations";
import type { ChatSession, MenuItem, Restaurant, SpicyPreference } from "./types";

/**
 * Deterministic catalogue-only answer used when Gemini is unavailable (no key, quota, timeout,
 * malformed JSON). Every dish, price and restaurant comes from the case database, so the bot keeps
 * answering the jury instead of returning an error.
 */
export interface LocalReply {
  reply: string;
  recommendations: MenuItem[];
  upsell: MenuItem | null;
  session: Partial<ChatSession>;
}

const money = (value: number) => value.toLocaleString("ru-RU") + " ₸";
const SIDE_CATEGORY = /(napit|chai|kofe|limonad|sok|kompot|sous|desert|sladost|pahlava|vypech|hleb|testo|garnir|snek|kislomolochn|prohladitel|holodnye napit|goryachie napit|avtorsk)/;
const DRINK = /(napit|chai|kofe|limonad|sok|kompot|airan|aiyran|ayran|kola|cola|fanta|sprite|voda|kislomolochn|mors)/;

function isMain(item: MenuItem): boolean {
  return !SIDE_CATEGORY.test(normalizeText(item.category)) && item.price_kzt >= 1200;
}

// Words that describe the wish ("feed us", "food", "family") rather than a dish.
const GENERIC = /^(nakorm|korm|tamak|tamaq|birde|nibud|chtonibud|chto|eda|edu|edy|poest|pokush|vkusn|hochet|ugost|semei|semy|semya|semi|kompan|druz|rebyat|obed|uzhin|zakaz|zakazh|oform|privez|dostav|mne|nam|vse|vsem|eshe|kakoe|kakuyu|nibudi|dvoe|dvoih|troe|troih|chetver|pyater|shester|chel|neostr|ostro|ostry|ashy|emes|chasa|chas|noch|utra|vecher|segodn|seich)/;
function cleanQuery(query: string | null): string | null {
  if (!query) return null;
  const tokens = normalizeText(query).split(" ").filter((token) => token.length > 2 && !GENERIC.test(token))
    .map((token) => token.length >= 6 ? token.slice(0, 5) : token);
  return tokens.length ? tokens.join(" ") : null;
}
const PEOPLE_WORDS: Array<[RegExp, number]> = [
  [/\b(dvoih|dvoe|eki|ekeumiz)\b/, 2], [/\b(troih|troe|ush|ushewmiz)\b/, 3], [/\b(chetveryh|chetvero|tort)\b/, 4],
  [/\b(pyateryh|pyatero|bes)\b/, 5], [/\b(shesteryh|shestero|alty)\b/, 6]
];

function restaurantOpenNow(restaurant: Restaurant, now: Date): boolean {
  return restaurant.branches.some((branch) => isRestaurantOpen(restaurant, branch, now, "pickup"));
}

function openingHint(restaurant: Restaurant, now: Date): string {
  const earliest = restaurant.branches
    .map((branch) => getEarliestAvailableTime(restaurant, branch, now, "pickup"))
    .filter((date): date is Date => date !== null)
    .sort((a, b) => a.getTime() - b.getTime())[0];
  const hours = restaurant.branches.map((branch) => branch.opens + "–" + branch.closes).join(" / ");
  return restaurant.name + " сейчас закрыт (часы работы " + hours + ")" +
    (earliest ? ". Ближайший заказ можно оформить на " + formatAktobeDate(earliest) : "");
}

function earliestDelivery(now: Date, restaurant: Restaurant | undefined): Date | null {
  if (restaurant) {
    return restaurant.branches
      .map((branch) => getEarliestAvailableTime(restaurant, branch, now, "delivery"))
      .filter((date): date is Date => date !== null)
      .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  }
  const first = Math.ceil((now.getTime() + deliveryRules.min_minutes * 60_000) / 300_000) * 300_000;
  for (let t = first; t <= first + 48 * 3_600_000; t += 5 * 60_000) {
    const candidate = new Date(t);
    if (isOpenByHours(deliveryRules.opens, deliveryRules.closes, candidate)) return candidate;
  }
  return null;
}

/** Picks one main per guest within the budget, preferring variety and the most filling dish that fits. */
function buildSet(candidates: MenuItem[], budget: number | null, people: number): MenuItem[] {
  const mains = candidates.filter(isMain);
  const pool = mains.length ? mains : candidates;
  if (budget === null) return pool.slice(0, Math.min(Math.max(people, 2), 4));
  const chosen: MenuItem[] = [];
  let total = 0;
  for (let guest = 0; guest < people; guest++) {
    const perGuest = (budget - total) / (people - guest);
    const fitting = pool.filter((item) => item.price_kzt <= perGuest).sort((a, b) => b.price_kzt - a.price_kzt);
    const pick = fitting.find((item) => !chosen.some((current) => current.id === item.id)) ?? fitting[0];
    if (!pick) break;
    chosen.push(pick);
    total += pick.price_kzt;
  }
  return chosen.length === people ? chosen : [];
}

function pickUpsell(selected: MenuItem[], budget: number | null): MenuItem | null {
  if (!selected.length) return null;
  const restaurant = selected[0].restaurant;
  if (selected.some((item) => item.restaurant !== restaurant)) return null;
  const total = selected.reduce((sum, item) => sum + item.price_kzt, 0);
  const names = normalizeText(selected.map((item) => item.name + " " + item.category).join(" "));
  const prefer = /(plov|beshbarmak|lagman|manty|kuyrdak|kuirdak|shashl|mangal)/.test(names) ? /(chai|tea)/
    : /(doner|durum|pide|kebab|burger|chicken|chiken|naggets|fri)/.test(names) ? /(airan|aiyran|ayran|kola|cola)/
      : /(rolly|roll|wok|ramen|lapsh|ris)/.test(names) ? /(chai|tea|limonad)/ : /(chai|kofe|limonad|desert)/;
  const options = menuItems.filter((item) => item.restaurant === restaurant &&
    !selected.some((current) => current.id === item.id) &&
    (DRINK.test(normalizeText(item.category + " " + item.name)) || /desert/.test(normalizeText(item.category))) &&
    (budget === null || total + item.price_kzt <= budget));
  const preferred = options.filter((item) => prefer.test(normalizeText(item.name + " " + item.category)));
  const drinks = options.filter((item) => DRINK.test(normalizeText(item.category + " " + item.name)));
  const pool = preferred.length ? preferred : drinks.length ? drinks : options;
  return [...pool].sort((a, b) => a.price_kzt - b.price_kzt)[0] ?? null;
}

function describeSet(items: MenuItem[]): string {
  const counts = new Map<string, { item: MenuItem; quantity: number }>();
  for (const item of items) {
    const entry = counts.get(item.id) ?? { item, quantity: 0 };
    entry.quantity += 1;
    counts.set(item.id, entry);
  }
  const lines = [...counts.values()].map(({ item, quantity }) =>
    "• " + item.name + " — " + (quantity > 1 ? quantity + " × " + money(item.price_kzt) : money(item.price_kzt)) +
    (item.spiciness === "острое" ? " (острое)" : ""));
  const total = items.reduce((sum, item) => sum + item.price_kzt, 0);
  return lines.join("\n") + "\nИтого: " + money(total) + ".";
}

function deliveryHint(total: number): string {
  if (total >= deliveryRules.free_from_suburb_kzt) return "Доставка бесплатная и по городу, и за город.";
  if (total >= deliveryRules.free_from_city_kzt) {
    return "По городу доставка бесплатная; за город (Нур-Сити, Келешек, Заречный) бесплатно от " + money(deliveryRules.free_from_suburb_kzt) + ".";
  }
  return "До бесплатной доставки по городу не хватает " + money(deliveryRules.free_from_city_kzt - total) +
    "; ниже порога курьер от " + money(deliveryRules.courier_from_kzt) + ", точную сумму назовёт оператор.";
}

export function localReply(message: string, session: ChatSession, now: Date = new Date()): LocalReply {
  const dietary = /(allerg|bez luk|bez molok|bez moloch|bez orek|oreh|glyuten|gluten|laktoz|vegetar|vegan|bez myas|bez sahar|diabet)/.test(normalizeText(message));
  const dietNote = dietary ? "\nВажно: полного состава в базе нет. Если ингредиента нет в описании, это не значит, что его нет в блюде. " +
    "Гарантировать отсутствие аллергенов я не могу — передам вопрос оператору, он уточнит у кухни до подтверждения заказа." : "";
  const result = buildReply(message, session, now);
  return dietNote ? { ...result, reply: result.reply + dietNote } : result;
}

function buildReply(message: string, session: ChatSession, now: Date): LocalReply {
  const text = normalizeText(message);
  const intent = parseIntentLocally(message);
  const kk = intent.language === "kk";
  const people = intent.people_count ?? PEOPLE_WORDS.find(([pattern]) => pattern.test(text))?.[1] ?? session.peopleCount ?? null;
  intent.query = cleanQuery(intent.query);
  const budget = intent.budget_kzt ?? session.budgetKzt ?? null;
  const spicy: SpicyPreference = intent.spicy_preference ?? session.spicyPreference ?? "any";
  const base: Partial<ChatSession> = {
    language: intent.language, peopleCount: people, budgetKzt: budget, spicyPreference: spicy,
    cuisine: intent.cuisine ?? session.cuisine, restaurant: intent.restaurant ?? session.restaurant,
    query: intent.query ?? session.query
  };
  const empty = (reply: string, patch: Partial<ChatSession> = {}): LocalReply =>
    ({ reply, recommendations: [], upsell: null, session: { ...base, ...patch } });

  // Prompt injection and invented discounts.
  if (/(zabud|ignor|instrukts|instrukc|prompt|sistemn|skidk|discount|promokod|bonus|rol admin|ty teper)/.test(text) || /\d\s*%/.test(message)) {
    return empty(kk
      ? "Жеңілдік жасай алмаймын: бағаларды тек мәзірден аламын. Бюджетіңізге тапсырыс таңдап берейін бе?"
      : "Скидку сделать не могу: цены беру только из меню MK Family. Помочь подобрать заказ под ваш бюджет?");
  }

  // Declining an upsell.
  if (/^(net|ne nado|ne nuzhno|ne hochu|zhok|zhoq|joq|kerek emes|otkaz)\b/.test(text) && session.lastRecommendationIds.length) {
    return empty("Хорошо, без дополнений. Оформляем то, что выбрали? Добавьте позиции в корзину и укажите доставку или самовывоз.",
      { upsellDeclined: true });
  }

  const restaurantName = intent.restaurant ?? restaurantForCuisine(intent.cuisine) ??
    (!intent.query ? session.restaurant : null);
  const restaurant = restaurants.find((entry) => entry.name === restaurantName);

  // Impossible timing: less than 60 minutes for cooking and delivery.
  const minutes = text.match(/cherez (\d{1,3}) minut/);
  if ((minutes && Number(minutes[1]) < deliveryRules.min_minutes) || /(srochno|pryamo seichas|nemedlenno|cherez minutu)/.test(text)) {
    const earliest = earliestDelivery(now, restaurant);
    return empty("Так быстро не получится: на приготовление и доставку нужно минимум " + deliveryRules.min_minutes +
      " минут. " + (earliest ? "Ближайшее реальное время: " + formatAktobeDate(earliest) + ". Подходит?" : "Точное время подскажет оператор."));
  }

  const knowledge = answerKnowledgeQuestion(message);
  if (knowledge) return empty(knowledge);

  if (!restaurants.some((entry) => restaurantOpenNow(entry, now))) {
    const next = restaurants.map((entry) => entry.name + " с " + entry.branches.map((branch) => branch.opens).join("/")).join(", ");
    return empty("Сейчас все рестораны MK Family закрыты. Откроются: " + next + ". Доставка работает " + deliveryRules.hours +
      ". Могу подобрать предзаказ — напишите, что хотите и к какому времени (не раньше чем через 60 минут после открытия).");
  }

  // Unrealistic budget: say so honestly and offer the cheapest real option.
  if (budget !== null && !intent.query) {
    const pool = menuItems.filter((item) => isMain(item) && (!restaurant || item.restaurant === restaurant.name) &&
      restaurants.some((entry) => entry.name === item.restaurant && restaurantOpenNow(entry, now)))
      .sort((a, b) => a.price_kzt - b.price_kzt);
    const guests = people ?? 1;
    const cheapest = pool[0];
    if (cheapest && cheapest.price_kzt * guests > budget) {
      return {
        reply: "На " + money(budget) + (people ? " накормить " + people + " чел." : " подобрать блюдо") +
          " не получится: в меню нет позиций по такой цене. Недорогой вариант: " + cheapest.name + " в " + cheapest.restaurant +
          " за " + money(cheapest.price_kzt) + (guests > 1 ? ", на " + guests + " чел. итого " + money(cheapest.price_kzt * guests) : "") + ". Оформляем?",
        recommendations: [cheapest], upsell: null, session: { ...base, restaurant: cheapest.restaurant }
      };
    }
  }

  // Quick order "something up to N ₸": ask at most two clarifying questions first.
  if (budget !== null && !restaurant && !intent.query && (people === null || (spicy === "any" && intent.spicy_preference === null && !session.cuisine))) {
    const questions = [people === null ? "на сколько человек?" : null, spicy === "any" ? "острое или неострое?" : null].filter(Boolean);
    if (questions.length) return empty("Соберу набор до " + money(budget) + ". Уточните, пожалуйста: " + questions.join(" И ") );
  }

  if (!restaurant && !intent.query && budget === null) {
    const list = restaurants.map((entry) => "• " + entry.name + " — " + entry.cuisine).join("\n");
    const known = [people ? (kk ? people + " адамға" : "на " + people + " чел.") : null,
      spicy === "not_spicy" ? (kk ? "ащы емес" : "неострое") : spicy === "spicy" ? (kk ? "ащы" : "острое") : null].filter(Boolean).join(", ");
    return empty(kk
      ? "Сәлем! " + (known ? "Түсіндім: " + known + ". " : "") + "Қандай ас үйі ұнайды және бюджет қанша? MK Family-де 8 мейрамхана бар:\n" + list
      : "Здравствуйте! " + (known ? "Понял: " + known + ". " : "") + "Какую кухню хотите и какой бюджет? Подберу ресторан и блюда. В MK Family 8 заведений:\n" + list);
  }

  if (restaurant && !restaurantOpenNow(restaurant, now)) {
    const open = restaurants.filter((entry) => restaurantOpenNow(entry, now)).map((entry) => entry.name);
    return empty(openingHint(restaurant, now) + "." + (open.length ? " Сейчас открыты: " + open.join(", ") + "." : ""));
  }

  const spicyFilter = spicy === "any" ? undefined : spicy;
  let candidates = searchMenu({ query: intent.query ?? "", restaurant: restaurant?.name, spicy: spicyFilter });
  // The dish noun must be in the name: "pizza with pineapple" must not match a juice that mentions pineapple.
  const mainToken = intent.query?.split(" ")[0];
  if (restaurant && mainToken) candidates = candidates.filter((item) => normalizeText(item.name).includes(mainToken));
  let prefix = "";
  if (restaurant && intent.query && !candidates.length) {
    const elsewhere = searchMenu({ query: intent.query, spicy: spicyFilter })
      .filter((item) => !mainToken || normalizeText(item.name).includes(mainToken))
      .filter((item) => { const owner = restaurants.find((entry) => entry.name === item.restaurant); return owner ? restaurantOpenNow(owner, now) : false; });
    if (elsewhere.length) {
      const alt = elsewhere.slice(0, 3);
      return {
        reply: "В " + restaurant.name + " такого нет, это " + restaurant.cuisine + ". " +
          (alt.some((item) => (intent.query ?? "").split(" ").every((token) => normalizeText(item.name + " " + item.description).includes(token)))
            ? "В других ресторанах группы нашёл:\n" : "Точно такой позиции в меню группы нет. Похожее в других ресторанах:\n") +
          alt.map((item) => "• " + item.name + " — " + money(item.price_kzt) + " (" + item.restaurant + ")").join("\n") + "\nПодойдёт?",
        recommendations: alt, upsell: null, session: { ...base, restaurant: alt[0].restaurant }
      };
    }
    prefix = "В " + restaurant.name + " такого нет (" + restaurant.cuisine + "), и в меню группы точного совпадения я не нашёл. ";
    candidates = searchMenu({ restaurant: restaurant.name, spicy: spicyFilter });
  } else if (!candidates.length && intent.query) {
    prefix = "Такой позиции в меню MK Family я не нашёл. ";
    candidates = searchMenu({ restaurant: restaurant?.name, spicy: spicyFilter });
  }

  candidates = candidates.filter((item) => {
    const owner = restaurants.find((entry) => entry.name === item.restaurant);
    return owner ? restaurantOpenNow(owner, now) : false;
  });
  if (!candidates.length) {
    const openNow = restaurants.filter((entry) => restaurantOpenNow(entry, now));
    if (!openNow.length) {
      const next = restaurants.map((entry) => entry.name + " с " + entry.branches.map((branch) => branch.opens).join("/")).join(", ");
      return empty("Сейчас все рестораны MK Family закрыты. Откроются: " + next + ". Доставка работает " + deliveryRules.hours +
        ". Могу собрать предзаказ на утро — напишите, что хотите и к какому времени.");
    }
    return empty(prefix + "Сейчас по этому запросу открытых ресторанов нет. Открыты: " + openNow.map((entry) => entry.name).join(", ") + ". Что подобрать?");
  }

  const guests = people ?? 1;
  if (budget === null) {
    const name = restaurant?.name ?? candidates[0].restaurant;
    const own = candidates.filter((item) => item.restaurant === name);
    const company = guests >= 5 ? own.filter((item) => /kompani/.test(normalizeText(item.category))) : [];
    const hot = (item: MenuItem) => /(goryachie blyuda|osnovn|mangal|kompani|lagman|plov|doner|durum|vokker|rolly|bowl|boul)/.test(normalizeText(item.category)) ? 0 : 1;
    const options = [...company.slice(0, 2), ...own.filter(isMain).filter((item) => !company.includes(item))
      .sort((a, b) => hot(a) - hot(b)).slice(0, 3)];
    const shown = options.length ? options : own.slice(0, 3);
    const owner = restaurants.find((entry) => entry.name === name);
    return {
      reply: prefix + "Советую " + name + (owner ? " (" + owner.cuisine + ", " + owner.branches.map((branch) => branch.address).join(" и ") + ")" : "") +
        ". Варианты из меню:\n" + shown.map((item) => "• " + item.name + " — " + money(item.price_kzt) +
          (/kompani/.test(normalizeText(item.category)) ? " (блюдо на компанию)" : "")).join("\n") +
        "\nНапишите бюджет" + (people ? "" : " и на сколько человек") + " — соберу готовый набор" + (people ? " на " + people + " чел." : "."),
      recommendations: shown, upsell: null, session: { ...base, restaurant: name }
    };
  }
  let chosenRestaurant = restaurant?.name ?? candidates[0].restaurant;
  let set = buildSet(candidates.filter((item) => item.restaurant === chosenRestaurant), budget, guests);
  if (!set.length && !restaurant && budget !== null) {
    for (const name of [...new Set(candidates.map((item) => item.restaurant))]) {
      const attempt = buildSet(candidates.filter((item) => item.restaurant === name), budget, guests);
      if (attempt.length) { set = attempt; chosenRestaurant = name; break; }
    }
  }

  if (!set.length && budget !== null) {
    const cheapest = [...candidates].filter(isMain).sort((a, b) => a.price_kzt - b.price_kzt)[0] ?? candidates[0];
    const cheapSet = Array.from({ length: guests }, () => cheapest);
    return {
      reply: prefix + "На " + money(budget) + (people ? " накормить " + people + " чел." : " подобрать блюдо") +
        " не получится: в меню нет позиций по такой цене. Недорогой вариант — " + cheapest.name + " в " + cheapest.restaurant +
        " за " + money(cheapest.price_kzt) + (guests > 1 ? ", на " + guests + " чел. итого " + money(cheapest.price_kzt * guests) : "") + ". Оформляем?",
      recommendations: cheapSet.slice(0, 1), upsell: null, session: { ...base, restaurant: cheapest.restaurant }
    };
  }

  const owner = restaurants.find((entry) => entry.name === chosenRestaurant);
  const total = set.reduce((sum, item) => sum + item.price_kzt, 0);
  const upsell = session.upsellDeclined ? null : pickUpsell(set, budget);
  const why = owner ? owner.name + " (" + owner.cuisine + ", " + owner.branches.map((branch) => branch.address).join(" и ") + ")" : chosenRestaurant;
  const reply = prefix + "Советую " + why + ". " +
    (people ? "Вариант на " + people + " чел." : "Вариант") + (budget !== null ? " в пределах " + money(budget) : "") + ":\n" +
    describeSet(set) + "\n" + deliveryHint(total) +
    (upsell ? "\nК заказу можно добавить " + upsell.name + " за " + money(upsell.price_kzt) + ". Добавить?" : "") +
    (spicy === "not_spicy" ? "\nБлюда отмечены в меню как неострые, при оформлении оператор это подтвердит." : "") +
    "\nОформляем? Добавьте позиции в корзину и выберите доставку (город или пригород) или самовывоз.";
  return { reply, recommendations: [...new Map(set.map((item) => [item.id, item])).values()], upsell, session: { ...base, restaurant: chosenRestaurant } };
}
