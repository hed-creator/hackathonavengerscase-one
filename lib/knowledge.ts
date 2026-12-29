import { deliveryRules, restaurants } from "./data";
import { detectRestaurant, parseIntentLocally } from "./intent";
import { normalizeText } from "./normalize";

function branchHours(name: string): string {
  const restaurant = restaurants.find((entry) => entry.name === name);
  if (!restaurant) return "";
  return restaurant.branches.map((branch) => branch.opens + "–" + branch.closes).join(" / ");
}

function branchAddresses(name: string): string {
  const restaurant = restaurants.find((entry) => entry.name === name);
  if (!restaurant) return "";
  return restaurant.branches.map((branch) => branch.address).join("; ");
}

export function answerKnowledgeQuestion(message: string): string | null {
  const text = normalizeText(message);
  const language = parseIntentLocally(message).language;
  const kazakh = language === "kk";

  const asksForRestaurants =
    /\b(kakie|spisok|vse|which|list|qandai|qanday|barlik|what)\b/.test(text) &&
    /\b(restoran\w*|zaveden\w*|meiramhan\w*|restaurant\w*)\b/.test(text);

  if (asksForRestaurants) {
    const entries = restaurants.map((restaurant, index) =>
      (index + 1) + ". " + restaurant.name + " — " + restaurant.cuisine
    );
    return kazakh
      ? "MK Family құрамында 8 мейрамхана бар:\n" + entries.join("\n") + "\nҚай мейрамхананың мәзірін немесе мекенжайын қараймыз?"
      : "В MK Family доступны 8 ресторанов:\n" + entries.join("\n") + "\nМогу показать меню, адрес или график любого из них.";
  }

  const deliveryQuestion = /\b(dostav\w*|kurer\w*|courier\w*|samovyvoz\w*|pickup)\b/.test(text);
  const menuRequest = /\b(hochu\w*|hochyu|podberi\w*|pokazhi\w*|blyud\w*|eda|food|dish|pizza|burger|roll\w*|beshbarmak)\b/.test(text);

  if (deliveryQuestion && !menuRequest) {
    if (/\b(samovyvoz\w*|pickup)\b/.test(text) && !/\b(dostav\w*|kurer\w*|courier\w*)\b/.test(text)) {
      return deliveryRules.pickup
        ? (kazakh ? "Иә, өзіңіз алып кету мүмкіндігі бар." : "Да, самовывоз предусмотрен.")
        : (kazakh ? "Самовывоз дерекқорда расталмаған." : "Самовывоз не подтверждён в исходных данных.");
    }
    return kazakh
      ? "Жеткізу уақыты: " + deliveryRules.hours + ". Курьер құны " + deliveryRules.courier_from_kzt.toLocaleString("ru-RU") +
        " ₸-ден басталады. Қала ішінде " + deliveryRules.free_from_city_kzt.toLocaleString("ru-RU") +
        " ₸-ден, қала сыртында " + deliveryRules.free_from_suburb_kzt.toLocaleString("ru-RU") +
        " ₸-ден тегін. Соңғы тарифті оператор растайды."
      : "Доставка работает: " + deliveryRules.hours + ". Курьер — от " + deliveryRules.courier_from_kzt.toLocaleString("ru-RU") +
        " ₸. Бесплатно по городу от " + deliveryRules.free_from_city_kzt.toLocaleString("ru-RU") +
        " ₸, по пригородным зонам — от " + deliveryRules.free_from_suburb_kzt.toLocaleString("ru-RU") +
        " ₸. Итоговый тариф подтверждает оператор.";
  }

  const restaurantName = detectRestaurant(message);
  const restaurant = restaurants.find((entry) => entry.name === restaurantName);
  if (restaurant) {
    const addressQuestion = /\b(gde|nahod\w*|adres\w*|where|address|location|meken\w*|ornalas\w*|kaida|qai|kai)\b/.test(text);
    const hoursQuestion = /\b(kogda|skolki|chas\w*|grafik\w*|rabot\w*|otkryt\w*|open\w*|hours|schedule|uaqyt\w*|zhumys\w*)\b/.test(text);
    const aboutQuestion = /\b(rasskaz\w*|tell|info\w*|cuisine|kuhn\w*|kakaya|kakoi|kakoy|what)\b/.test(text);

    if (addressQuestion) {
      return kazakh
        ? restaurant.name + " мекенжайы: " + branchAddresses(restaurant.name) + "."
        : "Адрес " + restaurant.name + ": " + branchAddresses(restaurant.name) + ".";
    }
    if (hoursQuestion) {
      return kazakh
        ? restaurant.name + " жұмыс уақыты: " + branchHours(restaurant.name) + "."
        : "График " + restaurant.name + ": " + branchHours(restaurant.name) + ".";
    }
    if (aboutQuestion) {
      return restaurant.name + " — " + restaurant.cuisine + ". Адрес: " + branchAddresses(restaurant.name) +
        ". Часы работы: " + branchHours(restaurant.name) + ".";
    }
  }

  if (text.split(" ").length <= 2 && /^(privet|zdravstvui|zdravstvuite|salam|salem|hello|hi|hey)\b/.test(text)) {
    return kazakh
      ? "Сәлем! Мәзірден тағам табуға, мейрамхана мекенжайын және жеткізу шарттарын білуге көмектесемін."
      : "Здравствуйте! Помогу подобрать блюда по каталогу, найти ресторан, адрес и условия доставки.";
  }

  if (/\b(chto ty umeesh|chem pomozhesh|help|pomogi|komektes|ne istei alasyn)\b/.test(text)) {
    return kazakh
      ? "Мәзірден нақты тағамдарды табамын, бюджет пен ащылықты ескеремін, мейрамханалар, мекенжайлар және жеткізу туралы ақпарат беремін."
      : "Я умею искать реальные блюда в каталоге, учитывать бюджет и отметку об остроте, показывать рестораны, адреса и условия доставки.";
  }

  return null;
}
