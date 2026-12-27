export type Rules={whitelist:string[];blacklist:string[];blockedTlds:string[];denyUnknown:boolean};
export function hostGuard(input?:Rules){
 if(input===undefined)return (_host:string)=>true;
 const valid=(list:unknown)=>Array.isArray(list)&&list.every(x=>typeof x==="string"&&x.length>0&&x.length<=253);
 if(!input||!valid(input.blacklist)||!valid(input.whitelist)||!valid(input.blockedTlds)||typeof input.denyUnknown!=="boolean"||Buffer.byteLength(JSON.stringify(input))>48000)throw new Error("Invalid session rules");
 const match=(list:string[],host:string)=>list.some(x=>x.startsWith('*.')?host.endsWith(x.slice(1)):host===x);
 return (name:string)=>{
  const host=name.toLowerCase().replace(/\.+$/,'');
  if(match(input.whitelist,host))return true;
  return !input.denyUnknown&&!match(input.blacklist,host)&&!input.blockedTlds.includes(host.split('.').at(-1)!);
 };
}
export function scopedHeaders(source:string,target:string,headers:Record<string,string>){
 return new URL(source).origin===new URL(target).origin?headers:{};
}
