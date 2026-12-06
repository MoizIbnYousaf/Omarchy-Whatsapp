import { describe, expect, test } from "../expect.ts";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {actions,bindings,conflict,captureError} from "../../shared/ShortcutModel.js";
import {signedText} from "../../shared/ComposerModel.js";
import {filterChats,chatKey,previewParts} from "../../shared/AccountModel.js";
import {wrap} from "../../shared/FormatModel.js";
import {Client} from "../../src/core/model.ts";import {DemoBackend,demoChats} from "../../src/core/demo.ts";
test("terminal executes the desktop catalog and shared override/conflict rules",()=>{
  expect(actions).toEqual(JSON.parse(readFileSync(join(import.meta.dirname,"../../catalog.json"),"utf8")));
  expect(bindings("send",{send:[]},true)).toEqual([]);
  expect(captureError("send","A")).toContain("typing stays safe");
  expect(conflict("send",["Ctrl+F"],{},true)).toContain("Find in conversation");
});
test("shared account views and chat identity stay aligned in the terminal",()=>{
  const c=new Client(new DemoBackend());const chats=[...demoChats,{...demoChats[0]!,jid:"archived@g.us",name:"Archived studio",archived:true}];c.set({chats});
  expect(c.filteredChats()).toEqual(filterChats(chats,"","",500,"all"));expect(c.filteredChats()).toHaveLength(3);
  c.set({chatView:"archived"});expect(c.filteredChats()).toHaveLength(1);c.set({chatView:"all",query:"archived"});expect(c.filteredChats()).toHaveLength(1);
  expect(chatKey("work","same@example.invalid")).not.toBe(chatKey("personal","same@example.invalid"));c.close();
});
test("formatting and signatures use the original desktop model behavior",()=>{
  expect(wrap(" word ",0,6,"bold").text).toBe(" *word* ");expect(wrap("*word*",1,5,"bold").text).toBe("word");
  expect(signedText("Hello",{enabled:true,name:"Sam",position:"top"})).toBe("*Sam:*\nHello");
  expect(signedText("*Sam:*\nHello",{enabled:true,name:"Sam",position:"top"})).toBe("*Sam:*\nHello");
});
