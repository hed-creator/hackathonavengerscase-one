import { searchMenu } from "./menu";
import { normalizeText } from "./normalize";
import type { MenuItem, RecommendationResult, SpicyPreference } from "./types";

const cuisineRestaurants:Array<{keys:string[];restaurant:string}> = [
  {keys:["asian","азиат","panasian","wok","рамен","ролл","суши"],restaurant:"Wok Point"},
  {keys:["kazakh","казах","qazaq","националь"],restaurant:"Sarqyt"},
  {keys:["uzbek","узбек","плов","лагман","манты"],restaurant:"AFSONA"},
  {keys:["turkish","турец","донер","дурум","пиде"],restaurant:"Taksim Fast Food"},
  {keys:["fastfood","халал","курица","шницел"],restaurant:"Friday"},
  {keys:["family","семейн","детск","бала"],restaurant:"Afsona Family"},
  {keys:["bakery","пекар","выпеч","завтрак"],restaurant:"NAN Cakes&Bakes"},
  {keys:["coffee","кофе","кофейн"],restaurant:"Traveler's Coffee"}
];
export function restaurantForCuisine(cuisine:string|null):string|null {
  if(!cuisine)return null;
  const target=normalizeText(cuisine);
  return cuisineRestaurants.find((entry)=>entry.keys.some((key)=>target.includes(normalizeText(key))))?.restaurant??null;
}
export function findCandidates(input:{query?:string|null;restaurant?:string|null;cuisine?:string|null;spicyPreference?:SpicyPreference}):MenuItem[] {
  // Exact dish searches span the full MK Family catalog. Cuisine routing is\n  // only a default for broad requests that do not name a specific dish.\n  const targetRestaurant=input.restaurant??(input.query?null:restaurantForCuisine(input.cuisine??null));
  const spicy=input.spicyPreference==="any"?undefined:input.spicyPreference;
  return searchMenu({query:input.query??"",restaurant:targetRestaurant??undefined,spicy});
}
export function generateBudgetBundle(candidates:MenuItem[],budgetKzt:number|null,peopleCount:number|null):RecommendationResult {
  if(!candidates.length)return {items:[],subtotalKzt:0,budgetKzt,budgetExceeded:false,note:"Подходящих позиций с таким запросом в каталоге не найдено."};
  if(budgetKzt===null){
    const items=candidates.slice(0,3);
    return {items,subtotalKzt:items.reduce((s,i)=>s+i.price_kzt,0),budgetKzt:null,budgetExceeded:false,
      note:peopleCount?"Размер порций и достаточность еды для указанного количества гостей можно подтвердить только по данным ресторана.":null};
  }
  const sorted=[...candidates].sort((a,b)=>a.price_kzt-b.price_kzt);
  const affordable=sorted.filter((item)=>item.price_kzt<=budgetKzt);
  if(!affordable.length){
    const cheapest=sorted[0];
    return {items:[cheapest],subtotalKzt:cheapest.price_kzt,budgetKzt,budgetExceeded:true,
      note:"В бюджете нет ни одной позиции. Самый доступный найденный вариант стоит "+cheapest.price_kzt.toLocaleString("ru-RU")+" ₸; сумма выше указанного бюджета."};
  }
  const selected:MenuItem[]=[];
  let total=0;
  const usedCategories=new Set<string>();
  const maxItems=peopleCount&&peopleCount>=6?4:3;
  while(selected.length<maxItems){
    const remaining=budgetKzt-total;
    const next=affordable.filter((item)=>!selected.some((chosen)=>chosen.id===item.id))
      .filter((item)=>item.price_kzt<=remaining)
      .sort((a,b)=>{
        const aNew=usedCategories.has(a.category)?0:1;
        const bNew=usedCategories.has(b.category)?0:1;
        return bNew-aNew||b.price_kzt-a.price_kzt;
      })[0];
    if(!next)break;
    selected.push(next);total+=next.price_kzt;usedCategories.add(next.category);
    if(total>=budgetKzt*0.92)break;
  }
  return {items:selected,subtotalKzt:total,budgetKzt,budgetExceeded:false,
    note:peopleCount?"Подбор укладывается в бюджет. База не подтверждает норму порций или гарантированную достаточность еды для "+peopleCount+" чел.; количество и состав заказа стоит подтвердить у оператора.":null};
}
export function getUpsellRecommendation(selected:MenuItem[],budgetKzt:number|null,declined:boolean):MenuItem|null {
  if(declined||!selected.length)return null;
  const restaurant=selected[0].restaurant;
  if(selected.some((item)=>item.restaurant!==restaurant))return null;
  const subtotal=selected.reduce((sum,item)=>sum+item.price_kzt,0);
  const candidates=searchMenu({restaurant}).filter((item)=>{
    const category=normalizeText(item.category+" "+item.name);
    return /(napit|chai|tea|desert|slad|drink|sok|kompot|coffee|kofe)/.test(category);
  }).filter((item)=>!selected.some((current)=>current.id===item.id))
    .filter((item)=>budgetKzt===null||subtotal+item.price_kzt<=budgetKzt)
    .sort((a,b)=>a.price_kzt-b.price_kzt);
  return candidates[0]??null;
}
export function getAlternatives(query:string,excludedRestaurant?:string|null):MenuItem[] {
  return searchMenu({query}).filter((item)=>!excludedRestaurant||item.restaurant!==excludedRestaurant).slice(0,3);
}
