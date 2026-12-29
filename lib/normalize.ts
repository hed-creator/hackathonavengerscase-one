const latinMap: Record<string, string> = {
  а:"a",ә:"a",б:"b",в:"v",г:"g",ғ:"g",д:"d",е:"e",ё:"e",ж:"zh",з:"z",и:"i",й:"i",і:"i",
  к:"k",қ:"k",л:"l",м:"m",н:"n",ң:"n",о:"o",ө:"o",п:"p",р:"r",с:"s",т:"t",у:"u",ұ:"u",
  ү:"u",ф:"f",х:"h",һ:"h",ц:"ts",ч:"ch",ш:"sh",щ:"sh",ы:"y",э:"e",ю:"yu",я:"ya",ъ:"",ь:""
};
export function normalizeText(value: string): string {
  return value.toLocaleLowerCase("ru-RU").normalize("NFKC")
    .replace(/[а-яёәіңғүұқөһ]/g, (char) => latinMap[char] ?? char)
    .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}
export function tokenize(value: string): string[] {
  return normalizeText(value).split(" ").filter((token) => token.length > 1);
}
