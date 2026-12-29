import fs from "node:fs";
import path from "node:path";

const root=process.cwd();
const ignoredDirectories=new Set([".git","node_modules",".next",".vercel","out","dist","coverage"]);
const allowedExtensions=new Set([".ts",".tsx",".js",".jsx",".mjs",".cjs",".json",".md",".yml",".yaml",".sql",".css",".html"]);
const patterns:Array<{name:string;pattern:RegExp}>= [
  {name:"Google API key",pattern:/\bAIza[0-9A-Za-z_-]{30,}\b/g},
  {name:"provider secret key",pattern:/\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g},
  {name:"Bearer token literal",pattern:/\bBearer\s+[A-Za-z0-9._~+/=-]{24,}/gi},
  {name:"server secret assigned in source",pattern:/\b(?:GEMINI_API_KEY|GOOGLE_API_KEY|OPENAI_API_KEY|WHATSAPP_ACCESS_TOKEN|WHATSAPP_APP_SECRET|SUPABASE_SERVICE_ROLE_KEY|OPERATOR_PASSWORD)[ \t]*[:=][ \t]*["']?([A-Za-z0-9._~+/=-]{20,})/gim}
];

function listFiles(directory:string):string[] {
  const result:string[]=[];
  for(const entry of fs.readdirSync(directory,{withFileTypes:true})) {
    if(entry.isDirectory()) {
      if(!ignoredDirectories.has(entry.name))result.push(...listFiles(path.join(directory,entry.name)));
      continue;
    }
    if(!entry.isFile())continue;
    if(entry.name===".env")continue;
    if(entry.name.startsWith(".env.")&&entry.name!==".env.example")continue;
    if(allowedExtensions.has(path.extname(entry.name))||entry.name===".env.example")result.push(path.join(directory,entry.name));
  }
  return result;
}

const findings:Array<{file:string;rule:string}>=[];
for(const file of listFiles(root)) {
  const source=fs.readFileSync(file,"utf8");
  for(const rule of patterns) {
    rule.pattern.lastIndex=0;
    if(rule.pattern.test(source))findings.push({file:path.relative(root,file),rule:rule.name});
  }
}
if(findings.length) {
  for(const finding of findings)process.stderr.write("Potential secret: "+finding.rule+" in "+finding.file+" (value redacted)\n");
  process.stderr.write("Remove the secret from source control and rotate it if it was exposed.\n");
  process.exitCode=1;
} else {
  process.stdout.write("Secret scan passed: no credential patterns found in source files.\n");
}
