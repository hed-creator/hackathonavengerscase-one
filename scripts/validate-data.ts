import fs from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import source from "../MK_Family_menu_database.json";

type Row=Record<string,unknown>;
const root=process.cwd();
const json=source as {updated:string;menu:Row[];restaurants:Array<Record<string,unknown>>;delivery:Record<string,unknown>;notes:string[]};
function normalize(value:unknown,key:string):string|number {
  if(value===null||value===undefined||value==="")return "";
  if(["price_kzt","old_price_kzt","weight_g","volume_ml","positions"].includes(key)){
    const n=Number(value);return Number.isFinite(n)?n:"";
  }
  return String(value).trim();
}
function compareRows(reference:Row[],candidate:Row[],label:string):string[] {
  const errors:string[]=[];
  const refMap=new Map(reference.map((row)=>[String(row.id),row]));
  const sourceMap=new Map(candidate.map((row)=>[String(row.id),row]));
  for(const [id,ref] of refMap){
    const actual=sourceMap.get(id);
    if(!actual){errors.push(label+": missing ID "+id);continue;}
    for(const key of Object.keys(ref)){
      if(normalize(ref[key],key)!==normalize(actual[key],key))errors.push(label+": "+id+" field "+key+" differs");
    }
  }
  for(const id of sourceMap.keys())if(!refMap.has(id))errors.push(label+": unexpected ID "+id);
  return errors;
}
function readRows(filePath:string,sheetName?:string):Row[] {
  const workbook=filePath.endsWith(".csv")
    ?XLSX.read(fs.readFileSync(filePath),{type:"buffer"})
    :XLSX.readFile(filePath);
  const sheet=sheetName?workbook.Sheets[sheetName]:workbook.Sheets[workbook.SheetNames[0]];
  if(!sheet)throw new Error("Missing worksheet "+(sheetName??"first sheet")+" in "+filePath);
  return XLSX.utils.sheet_to_json<Row>(sheet,{defval:"",raw:true});
}
const csvRows=readRows(path.join(root,"MK_Family_menu_database.csv"));
const workbook=XLSX.readFile(path.join(root,"MK_Family_menu_database.xlsx"));
const requiredSheets=["menu","restaurants","delivery","notes"];
const missingSheets=requiredSheets.filter((name)=>!workbook.Sheets[name]);
const excelRows=readRows(path.join(root,"MK_Family_menu_database.xlsx"),"menu");
const errors=[
  ...compareRows(json.menu,csvRows,"CSV"),
  ...compareRows(json.menu,excelRows,"XLSX menu")
];
const ids=json.menu.map((row)=>String(row.id));
const duplicates=ids.filter((id,index)=>ids.indexOf(id)!==index);
const restaurantCounts=json.restaurants.map((restaurant)=>{
  const name=String(restaurant.name);
  const actual=json.menu.filter((item)=>item.restaurant===name).length;
  return {name,declared:restaurant.positions,actual};
});
const spiciness=json.menu.reduce((counts,item)=>{
  const value=String(item.spiciness||"unknown");
  counts[value]=(counts[value]??0)+1;
  return counts;
},{} as Record<string,number>);
const branchRows=readRows(path.join(root,"MK_Family_menu_database.xlsx"),"restaurants");
const report={
  updated:json.updated,menuCount:json.menu.length,csvCount:csvRows.length,xlsxMenuCount:excelRows.length,
  restaurantCount:json.restaurants.length,xlsxSheets:workbook.SheetNames,missingSheets,
  duplicateIds:duplicates,restaurantCounts,branchRows:branchRows.length-1,spiciness,
  mismatchCount:errors.length,mismatchExamples:errors.slice(0,25),
  result:errors.length===0&&duplicates.length===0&&missingSheets.length===0?"PASS":"FAIL"
};
console.log(JSON.stringify(report,null,2));
if(report.result!=="PASS")process.exitCode=1;
