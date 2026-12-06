import { describe, expect, test } from "../expect.ts";
import { features,featurePayload,resultLines } from "../../src/core/features.ts";
import { DemoBackend,demoChats } from "../../src/core/demo.ts";
import { Client } from "../../src/core/model.ts";
test("feature contracts preserve exact account, chat and message scopes",()=>{
  const context={account:"work",chat:demoChats[0],message:{id:"synthetic-message",text:"fixture",sender:"Sam",timestamp:1,from_me:true}};
  expect(new Set(features.map(f=>f.id)).size).toBe(features.length);
  for(const f of features){const values=Object.fromEntries((f.fields||[]).map(field=>[field.key,field.type==="boolean"?"no":field.type==="number"?"2":(field.choices?.[0]||(field.type==="list"?"first | second":"synthetic"))]));
    const p=featurePayload(f,values,context);expect(p.account).toBe("work");if(f.scope!=="account")expect(p.jid).toBe(demoChats[0]!.jid);if(f.scope==="message")expect(p.id).toBe("synthetic-message");
  }
  const poll=features.find(f=>f.id==="poll")!;expect(featurePayload(poll,{question:"Tea?",options:"Yes | No",multi:"1"},context)).toMatchObject({question:"Tea?",options:["Yes","No"],multi:1});
  expect(()=>featurePayload(poll,{},context)).toThrow("Complete");expect(()=>featurePayload(poll,{question:"?",options:"x|y",multi:"NaN"},context)).toThrow("whole number");
  expect(()=>featurePayload(features.find(f=>f.id==="group-leave")!,{}, {...context,chat:demoChats[1]})).toThrow("group");
  expect(resultLines({ok:true,kind:"test",items:[{name:"Sam"}]}).join("\n")).toContain("name: Sam");
});
test("chat views and media searches remain local reads",async()=>{
  const demo=new DemoBackend(),calls:string[]=[];const c=new Client({call:async(cmd,p)=>{calls.push(cmd);return demo.call(cmd,p);}});
  await c.start();await c.choose(demoChats[0]!);await c.command("/view archived");expect(c.filteredChats()).toHaveLength(0);await c.command("/view all");expect(c.filteredChats()).toHaveLength(3);await c.command("/media docs");expect(c.state.messageKind).toBe("docs");expect(calls.every(cmd=>["settings","chats","status","messages","app-lock"].includes(cmd))).toBe(true);expect(calls.filter(cmd=>cmd==="app-lock")).toHaveLength(1);c.close();
});
test("account filtering cannot redirect a chat or message action to another account",()=>{
  const f=features.find(f=>f.id==="delete-me")!;expect(featurePayload(f,{}, {account:"personal",chat:demoChats[0],message:{id:"fixture",text:"",sender:"",timestamp:1,from_me:true}}).account).toBe("work");
});

test("notification preferences send the content level, never the legacy preview flag", () => {
  const f = features.find(x => x.id === "notifications")!;
  const lower = featurePayload(f, { enabled: "yes", content: "generic", sound: "no" }, { account: "a" });
  expect(lower).toMatchObject({ enabled: true, content: "generic", sound: false, confirmed: false });
  expect("preview" in lower).toBe(false);
  expect(featurePayload(f, { enabled: "yes", content: "preview", sound: "no", confirmed: "yes" }, { account: "a" }).confirmed).toBe(true);
  expect(() => featurePayload(f, { enabled: "yes", content: "everything", sound: "no" }, { account: "a" })).toThrow();
});
