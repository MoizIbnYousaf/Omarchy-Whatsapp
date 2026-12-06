import { describe, expect, test } from "../expect.ts";
import { BackendError, Client, safe, type Backend, type Reply } from "../../src/core/model.ts";
import { DemoBackend, demoChats } from "../../src/core/demo.ts";
const tick = () => new Promise(r => setTimeout(r, 0));
describe("terminal state and exact-target writes", () => {
  test("drafts belong to the account and chat", async () => {
    const c = new Client(new DemoBackend()); await c.start();
    await c.choose(demoChats[0]!); c.draft("work draft");
    await c.choose({ ...demoChats[0]!, account: "personal" }); expect(c.state.draft.text).toBe("");
    c.draft("personal draft"); await c.choose(demoChats[0]!); expect(c.state.draft.text).toBe("work draft");
  });
  test("stale messages cannot replace a newly selected conversation", async () => {
    let release!: (r: Reply) => void;
    const backend: Backend = { call: async (command, p) => command === "messages" && p?.jid === demoChats[0]!.jid
      ? new Promise(r => { release = r; }) : { ok: true, messages: [{ id: "current", text: "current" }] } };
    const c = new Client(backend); const first = c.choose(demoChats[0]!); await tick();
    await c.choose(demoChats[1]!); release({ ok: true, messages: [{ id: "old" }] }); await first;
    expect(c.state.messages[0]?.id).toBe("current");
  });
  test("send confirmation is required, double-submit is blocked and target is captured", async () => {
    const calls: Record<string, unknown>[] = []; let release!: () => void;
    const demo = new DemoBackend(); const backend: Backend = { call: async (command, p) => {
      if (command === "send") { calls.push(p!); await new Promise<void>(r => { release = r; }); return { ok: true }; }
      return demo.call(command, p);
    } };
    const c = new Client(backend); await c.choose(demoChats[0]!); c.draft("hello");
    await c.send(); expect(calls).toHaveLength(0);
    await c.submit(); expect(c.state.modal).toBe("confirm");
    const pending = c.send(); await c.send(); expect(calls).toHaveLength(1);
    await c.choose(demoChats[1]!); c.draft("new draft"); release(); await pending;
    expect(calls[0]?.account).toBe("work"); expect(calls[0]?.jid).toBe(demoChats[0]!.jid);
    expect(c.state.draft.text).toBe("new draft");
  });
  test("edits during a send survive its success", async () => {
    let release!: () => void; const demo = new DemoBackend();
    const c = new Client({ call: async (cmd, p) => { if (cmd === "send") { await new Promise<void>(r => { release = r; }); return { ok: true }; } return demo.call(cmd, p); } });
    await c.choose(demoChats[0]!); c.draft("first"); await c.submit(); const send = c.send(); c.draft("second"); release(); await send;
    expect(c.state.draft.text).toBe("second");
  });
  test("failed and uncertain sends preserve drafts and never retry", async () => {
    let writes = 0; const demo = new DemoBackend();
    const c = new Client({ call: async (cmd, p) => { if (cmd === "send") { writes++; throw new BackendError("outcome uncertain", true); } return demo.call(cmd, p); } });
    await c.choose(demoChats[0]!); c.draft("keep me"); await c.submit(); await c.send();
    expect(c.state.draft.text).toBe("keep me"); expect(c.state.uncertain).toBe(true);
    await c.submit(); await c.send(); expect(writes).toBe(1);
    await c.choose(demoChats[1]!); await c.choose(demoChats[0]!); expect(c.state.uncertain).toBe(true);
    await c.command("/reviewed"); expect(c.state.uncertain).toBe(false);
  });
  test("reply, edit, attachment and reaction use existing guarded commands", async () => {
    const calls: [string, Record<string, unknown> | undefined][] = []; const demo = new DemoBackend();
    const c = new Client({ call: async (cmd, p) => { calls.push([cmd, p]); return demo.call(cmd, p); } });
    await c.choose(demoChats[0]!); c.set({ selectedMessage: 0 }); c.action("reply"); c.draft("reply"); await c.submit(); await c.send();
    expect(calls.find(([cmd]) => cmd === "send")?.[1]?.reply_id).toBe("demo-1");
    c.set({ selectedMessage: 1 }); c.action("edit"); c.draft("edited"); await c.submit(); await c.send();
    expect(calls.find(([cmd]) => cmd === "edit")?.[1]?.id).toBe("demo-2");
    c.attach("/synthetic/a path.pdf"); c.draft("caption"); await c.submit(); await c.send();
    expect(calls.find(([cmd]) => cmd === "files")?.[1]?.paths).toEqual(["/synthetic/a path.pdf"]);
    c.action("react"); await c.react("👍"); expect(calls.at(-2)?.[0]).toBe("react");
  });
  test("filters and commands never become shell commands", async () => {
    const c = new Client(new DemoBackend()); await c.start(); c.set({ chatView: "unread", account: "work" }); expect(c.filteredChats()).toHaveLength(1);
    await c.command("/unknown $(echo nope)"); expect(c.state.error).toBe(true);
    expect(safe("hello\x1b]52;c;private\x07\x9b31m\u202ereversed")).not.toMatch(/[\x1b\x07\x9b\u202e]/);
  });
});

test("partial attachment failure keeps only unsent paths and never reuses the delivered caption", async () => {
  let writes = 0; const demo = new DemoBackend();
  const c = new Client({call:async (cmd,p)=>{if(cmd==="files"){writes++;throw new BackendError("second file failed",false,{remaining_paths:["/synthetic/b.pdf"],sent_count:1});}return demo.call(cmd,p);}});
  await c.choose(demoChats[0]!);c.attach("/synthetic/a.pdf");c.attach("/synthetic/b.pdf");c.draft("caption");await c.submit();await c.send();
  expect(writes).toBe(1);expect(c.state.draft.paths).toEqual(["/synthetic/b.pdf"]);expect(c.state.draft.text).toBe("");expect(c.state.modal).toBeNull();
});
test("new-contact send adopts canonical identity without retaining its delivered draft", async () => {
  let writes=0;const demo=new DemoBackend();
  const c=new Client({call:async(cmd,p)=>{if(cmd==="send-new"){writes++;return {ok:true,chat_jid:"canonical@example.invalid"};}return demo.call(cmd,p);}});
  await c.choose({...demoChats[0]!,jid:"contact@example.invalid",new_contact:true});c.draft("first hello");await c.submit();await c.send();
  expect(writes).toBe(1);expect(c.state.selected?.jid).toBe("canonical@example.invalid");expect(c.state.selected?.new_contact).toBe(false);expect(c.state.draft.text).toBe("");
});
test("reaction and forward dialogs retain the exact source even if history changes", async () => {
  const calls:[string,Record<string,unknown>|undefined][]=[];const demo=new DemoBackend();
  const c=new Client({call:async(cmd,p)=>{calls.push([cmd,p]);return demo.call(cmd,p);}});
  await c.choose(demoChats[0]!);c.set({selectedMessage:0});c.action("react");c.set({selectedMessage:2});await c.react("👍");
  expect(calls.find(([cmd])=>cmd==="react")?.[1]?.id).toBe("demo-1");
  c.set({selectedMessage:0});c.forward();c.set({selectedMessage:2,forwardTarget:demoChats[2],modal:"forwardConfirm"});await c.sendForward();await c.sendForward();
  expect(calls.filter(([cmd])=>cmd==="forward")).toHaveLength(1);expect(calls.find(([cmd])=>cmd==="forward")?.[1]).toMatchObject({account:"work",jid:"studio@g.us",id:"demo-1",to_jid:"design@g.us"});
});
test("local history starts before the slow account status probe completes", async () => {
  const demo=new DemoBackend();const c=new Client({call:async(cmd,p)=>cmd==="status"?new Promise(()=>{}):demo.call(cmd,p)});
  const started=performance.now();await c.start();expect(c.state.chats).toHaveLength(3);expect(c.state.keysReady).toBe(true);console.log(`Synthetic local startup: ${(performance.now()-started).toFixed(1)}ms (status pending)`);c.close();
});

test("shared signature and mentions follow the selected account and exact draft",async()=>{
  const demo=new DemoBackend();const calls:[string,Record<string,unknown>|undefined][]=[];
  const c=new Client({call:async(cmd,p)=>{calls.push([cmd,p]);if(cmd==="settings")return {ok:true,signature:{enabled:true,name:p?.account==="work"?"Work":"Personal",position:"bottom"}};if(cmd==="members")return {ok:true,members:[{jid:"sam@example.invalid",name:"Sam"}]};return demo.call(cmd,p);}});
  await c.choose(demoChats[0]!);c.draft("Hello ");await c.mentionMembers();c.addMention("sam@example.invalid");expect(c.outgoingText()).toBe("Hello @Sam \n\n— *Work*");await c.submit();await c.send();
  expect(calls.find(([cmd])=>cmd==="send")?.[1]).toMatchObject({account:"work",mentions:["sam@example.invalid"],text:"Hello @Sam \n\n— *Work*"});
  await c.choose(demoChats[1]!);c.draft("Hi");expect(c.outgoingText()).toBe("Hi\n\n— *Personal*");c.close();
});
test("forward batches stop at the first failed operation without duplicating confirmed sends",async()=>{
  const demo=new DemoBackend();let writes=0;const c=new Client({call:async(cmd,p)=>{if(cmd==="forward"){writes++;if(writes===2)throw new BackendError("uncertain",true);return {ok:true};}return demo.call(cmd,p);}});
  await c.choose(demoChats[0]!);c.set({selectedMessage:0});c.toggleSelection();c.set({selectedMessage:1});c.toggleSelection();c.forward();c.set({forwardTargets:[demoChats[2]!],modal:"forwardConfirm"});await c.sendForward();expect(writes).toBe(2);expect(c.state.notice).toContain("1 of 2");expect(c.state.error).toBe(true);await c.sendForward();expect(writes).toBe(2);c.close();
});
test("demo account onboarding never starts an interactive login",async()=>{
  const c=new Client(new DemoBackend(),true);let started=0;c.interactiveLink=async()=>{started++;};const result=await c.linkAccount("synthetic");expect(result.ok).toBe(true);expect(started).toBe(0);c.close();
});

test("recording a voice reply retains the quoted message through review and send",async()=>{
  const demo=new DemoBackend();const calls:[string,Record<string,unknown>|undefined][]=[];let starts=0;
  const recorder={start:async()=>{starts++;},stop:async()=>"/synthetic/voice.ogg",discard:async()=>{},listen:async()=>{},stopPreview:()=>{}};
  const c=new Client({call:async(cmd,p)=>{calls.push([cmd,p]);return demo.call(cmd,p);}},false,recorder);
  await c.choose(demoChats[0]!);c.set({selectedMessage:0});c.action("reply");expect(starts).toBe(0);await c.startRecording();expect(starts).toBe(1);await c.stopRecording();expect(c.state.draft.reply?.id).toBe("demo-1");expect(c.state.draft.voice).toBe("/synthetic/voice.ogg");await c.submit();expect(calls.some(([cmd])=>cmd==="voice")).toBe(false);await c.send();expect(calls.find(([cmd])=>cmd==="voice")?.[1]).toMatchObject({account:"work",jid:"studio@g.us",reply_id:"demo-1",path:"/synthetic/voice.ogg"});c.close();
});

test("draft size limits preserve complete Unicode characters",()=>{const c=new Client(new DemoBackend());c.draft("🙂".repeat(4097));expect(Array.from(c.state.draft.text)).toHaveLength(4096);expect(c.state.draft.text.endsWith("🙂")).toBe(true);c.close();});

test("removing one staged attachment retains the others and requests only guarded stage cleanup",async()=>{
  const demo=new DemoBackend(),calls:[string,Record<string,unknown>|undefined][]=[];const c=new Client({call:async(cmd,p)=>{calls.push([cmd,p]);return demo.call(cmd,p);}});
  await c.choose(demoChats[0]!);c.attach("/synthetic/original.pdf");c.attach("file:///synthetic/stage.png");await c.command("/detach 1");expect(c.state.draft.paths).toEqual(["file:///synthetic/stage.png"]);expect(calls.find(([cmd])=>cmd==="discard-stage")?.[1]).toMatchObject({account:"work",path:"/synthetic/original.pdf"});c.close();
});

test("the rich demo stamps a sent message with the current time, not a future date", async () => {
  const now = 1_796_500_000
  const demo = new DemoBackend({ rich: true, now: () => now })
  await demo.call("send", { account: "personal", jid: "friend@example.invalid", text: "hi" })
  const reply = await demo.call("messages", { account: "personal", jid: "friend@example.invalid" }) as unknown as { messages: { text: string; timestamp: number }[] }
  const sent = reply.messages.find((message) => message.text === "hi")
  expect(sent?.timestamp).toBe(now)
})

test("an unknown outcome from any chat write locks every later write to that chat until /reviewed", async () => {
  const { features } = await import("../../src/core/features.ts")
  const feature = (id: string) => features.find((item) => item.id === id)!
  const demo = new DemoBackend()
  const writes: string[] = []
  let uncertain = new Set(["poll"])
  const c = new Client({ call: async (cmd, p) => {
    if (["poll", "poll-vote", "select", "sticker", "react", "send", "star", "chat-action", "create-group"].includes(cmd)) {
      writes.push(cmd)
      if (uncertain.has(cmd)) throw new BackendError("Outcome uncertain: check the conversation before retrying. Nothing was retried.", true)
      return { ok: true }
    }
    return demo.call(cmd, p)
  } })
  const chat = demoChats[0]!
  await c.choose(chat)
  const message = c.state.messages.find((item) => !item.revoked)!
  const context = { chat, message, account: chat.account }
  // A poll whose outcome is unknown locks the chat, like a send.
  expect((await c.runFeature(feature("poll"), { question: "Q", options: "a|b", multi: "1" }, context)).uncertain).toBe(true)
  expect(c.isUncertain(chat)).toBe(true)
  expect(c.state.uncertain).toBe(true)
  // Nothing else reaches that chat: no second poll, vote, choice, sticker, star, chat action or reaction.
  uncertain = new Set()
  for (const [id, values] of [["poll", { question: "Q", options: "a|b", multi: "1" }], ["vote", { options: "a" }], ["select", { index: "1" }], ["sticker", { path: "/synthetic/a.webp" }], ["star", {}], ["archive", {}]] as const) {
    const result = await c.runFeature(feature(id), values, context)
    expect(result.error).toContain("/reviewed")
  }
  c.set({ modal: "react", reactionSource: { chat, message } })
  await c.react("👍")
  expect(writes).toEqual(["poll"])
  // An account-wide action is not tied to the chat and still runs.
  expect((await c.runFeature(feature("create-group"), { name: "G", participants: "a@x" }, { account: chat.account })).error).toBe("")
  await c.command("/reviewed")
  expect(c.isUncertain(chat)).toBe(false)
  // A reaction with an unknown outcome locks the chat too.
  uncertain = new Set(["react"])
  c.set({ modal: "react", reactionSource: { chat, message } })
  await c.react("👍")
  expect(c.isUncertain(chat)).toBe(true)
  expect((await c.runFeature(feature("vote"), { options: "a" }, context)).error).toContain("/reviewed")
  expect(writes).toEqual(["poll", "create-group", "react"])
  c.close()
})
