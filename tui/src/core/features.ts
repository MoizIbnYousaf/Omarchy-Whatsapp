import type { Chat, Message } from "./model.ts"
export type Field = { key: string; label: string; hint?: string; type?: "text" | "list" | "number" | "boolean"; optional?: boolean; choices?: string[] };
export type Feature = { id: string; title: string; group: string; command: string; scope: "account" | "chat" | "message"; effect: "local-read" | "local-change" | "remote-read" | "whatsapp-write" | "destructive" | "interactive"; fields?: Field[]; fixed?: Record<string, unknown>; setting?: string };
const field = (key: string, label: string, type: Field["type"] = "text", optional = false): Field => ({key,label,type,optional});
const feature = (id:string,title:string,group:string,command:string,scope:Feature["scope"],effect:Feature["effect"],fields:Field[]=[],fixed:Record<string,unknown>={}):Feature => ({id,title,group,command,scope,effect,fields,fixed});
export const features: Feature[] = [
  feature("details","Chat details","Chat","chat-details","chat","local-read"),
  feature("members","Find group members / mention names","Chat","members","chat","local-read",[field("query","Find a member","text",true)]),
  feature("attachments","Browse attachments","Media","attachments","chat","local-read"),
  feature("stickers","Browse local stickers","Media","stickers","account","local-read"),
  feature("statuses","Recent status updates","Status","statuses","account","local-read"),
  feature("my-statuses","My status updates","Status","statuses","account","local-read",[],{mine_only:true}),
  ...["read","unread","pin","unpin","mute","unmute","archive","unarchive"].map(action=>feature(action,({read:"Mark read",unread:"Mark unread",pin:"Pin chat",unpin:"Unpin chat",mute:"Mute chat",unmute:"Unmute chat",archive:"Archive chat",unarchive:"Unarchive chat"} as Record<string,string>)[action]!,"Chat","chat-action","chat","whatsapp-write",[],{action})),
  feature("remove-local","Remove chat from local history","Chat","chat-action","chat","destructive",[],{action:"remove-local"}),
  feature("star","Star selected message","Message","star","message","whatsapp-write",[],{starred:true}),
  feature("unstar","Unstar selected message","Message","star","message","whatsapp-write",[],{starred:false}),
  feature("delete-me","Delete selected message for me","Message","delete","message","destructive",[],{for_me:true}),
  feature("delete-everyone","Delete selected message for everyone","Message","delete","message","destructive",[],{for_me:false}),
  feature("poll","Create a poll","Writing","poll","chat","whatsapp-write",[field("question","Question"),{...field("options","Choices","list"),hint:"Separate 2–12 choices with |"},field("multi","Maximum choices per person","number")]),
  feature("vote","Vote in selected poll","Message","poll-vote","message","whatsapp-write",[{...field("options","Chosen option texts","list"),hint:"Use the exact option text; separate choices with |"}]),
  feature("select","Choose a button / list option","Message","select","message","whatsapp-write",[field("index","Option number, starting at 1","number")]),
  feature("sticker","Send a WebP sticker","Writing","sticker","chat","whatsapp-write",[field("path","Absolute local .webp file path")]),
  feature("download","Download selected attachment","Media","media","message","remote-read"),
  feature("save","Save selected attachment as…","Media","save-media","message","local-change",[field("destination","Absolute destination file path"),field("replace","Replace an existing file?","boolean")]),
  feature("export","Export this conversation as text","Chat","export-chat","chat","local-change",[field("destination","Absolute destination .txt path"),field("replace","Replace an existing file?","boolean")]),
  feature("pending","Download missing chat attachments","Media","download-pending","chat","remote-read",[field("limit","Maximum attachments, 1–50","number")]),
  feature("fetch-stickers","Fetch available sticker packs","Media","fetch-stickers","account","remote-read"),
  feature("check-number","Check a new contact number","Contacts","check-number","account","remote-read",[field("phone","Phone number including country code")],{authorization:"remote-read"}),
  feature("new-number","Message a checked contact number","Contacts","send-new","account","whatsapp-write",[field("phone","Previously checked phone number including country code"),field("text","First message")]),
  feature("tags","Contact tags","Contacts","contact-tags","account","local-read"),
  feature("alias","Set a local contact name","Contacts","contact-alias","account","local-change",[field("person","Contact identity from the local contact list"),field("alias","Your name for this person (empty clears)","text",true)]),
  feature("tag","Add a contact tag","Contacts","contact-tag","account","local-change",[field("person","Contact identity from the local contact list"),field("tag","Tag")]),
  feature("untag","Remove a contact tag","Contacts","contact-tag","account","local-change",[field("person","Contact identity from the local contact list"),field("tag","Tag")],{remove:true}),
  feature("profile","Fetch a contact profile","Contacts","contact-profile","account","remote-read",[field("person","Contact identity from the local contact list")],{authorization:"remote-read"}),
  feature("group-info","Refresh group information","Groups","group-info","chat","remote-read",[],{authorization:"remote-read"}),
  ...["rename","description","announce","locked","add","remove","promote","demote","invite-get","invite-revoke","requests","approve","reject","leave"].map(action=>feature(`group-${action}`,({rename:"Rename group",description:"Change group description",announce:"Only admins can send",locked:"Only admins can edit group",add:"Add group participants",remove:"Remove a participant",promote:"Make a participant an admin",demote:"Remove admin role",'invite-get':"Get group invite link",'invite-revoke':"Revoke group invite link",requests:"Pending join requests",approve:"Approve a join request",reject:"Reject a join request",leave:"Leave this group"} as Record<string,string>)[action]!,"Groups","group-action","chat",["invite-get","requests"].includes(action)?"remote-read":["leave","remove","invite-revoke","demote"].includes(action)?"destructive":"whatsapp-write",["invite-get","invite-revoke","requests","leave"].includes(action)?[]:[field("value",["add","remove","promote","demote","approve","reject"].includes(action)?"Participant identity (Members lists known identities)":"New value",action==="add"?"list":["announce","locked"].includes(action)?"boolean":"text",action==="description")],{action,...(["invite-get","requests"].includes(action)?{authorization:"remote-read"}:{})})),
  feature("create-group","Create a group","Groups","create-group","account","whatsapp-write",[field("name","Group name"),{...field("participants","Known contact identities","list"),hint:"Separate identities with |"}]),
  feature("join-group","Join a group by invite","Groups","join-group","account","whatsapp-write",[field("invite","WhatsApp group invite link")]),
  feature("delete-status","Delete one of my status updates","Status","delete-status","account","destructive",[field("id","Status identity from My status updates")]),
  feature("settings","View shared app settings","Settings","settings","account","local-read"),
  feature("link","Link an account in this terminal","Accounts","prepare-link","account","interactive",[field("name","Account name (letters, numbers, dashes)")],{authorization:"interactive"}),
  feature("unlink","Unlink an account","Accounts","unlink-account","account","destructive",[field("name","Exact account name"),field("confirm","Type the same account name to confirm")]),
  feature("status","Account and sync status","Accounts","status","account","local-read"),
  feature("online","Resume account sync","Accounts","sync-mode","account","local-change",[],{online:true}),
  feature("offline","Pause account sync","Accounts","sync-mode","account","local-change",[],{online:false}),
  feature("notifications","Notification preferences","Settings","notify-mode","account","local-change",[field("enabled","Enable notifications?","boolean"),{...field("content","Popups show"),choices:["generic","sender","preview"],hint:"generic hides everything private; sender names who wrote; preview shows the message"},{...field("confirmed","Confirm showing who wrote or what they wrote?","boolean"),optional:true},field("sound","Play a sound?","boolean")]),
  feature("media-mode","Automatic media downloads","Settings","media-mode","account","local-change",[field("auto_download_media","Download media automatically?","boolean")]),
  feature("about","About and dependency versions","Settings","about","account","local-read"),
  feature("updates","Check for app updates","Settings","update-check","account","remote-read"),
  ...["send_read_receipts","sender_read_receipts","account_notifications","show_unread_count","check_updates_on_launch","start_at_login","enter_sends","read_on_reply","show_online","notify_reply","show_avatars","auto_refresh_avatars"].map(setting=>({...feature(`setting-${setting}`,({send_read_receipts:"Automatic sender receipts",sender_read_receipts:"Send receipts when explicitly marking read",account_notifications:"This account's notifications",show_unread_count:"Unread badge",check_updates_on_launch:"Check updates on startup",start_at_login:"Start desktop app at login",enter_sends:"Enter sends",read_on_reply:"Mark read when replying in desktop app",show_online:"Show online in desktop app",notify_reply:"Reply to notifications in mini client",show_avatars:"Show avatars in desktop app",auto_refresh_avatars:"Automatically refresh avatars"} as Record<string,string>)[setting]!,"Settings","settings","account","local-change",[field("value","Enable?","boolean")]),setting})),
  ...[{key:"dropdown_rows",label:"Mini-client rows",choices:["5","7","9"]},{key:"composer_max_lines",label:"Desktop composer lines",choices:["4","6","8","10"]},{key:"time_format",label:"Time format",choices:["auto","12h","24h"]},{key:"rail_density",label:"Desktop chat-list density",choices:["comfortable","compact"]}].map(item=>({...feature(`setting-${item.key}`,item.label,"Settings","settings","account","local-change",[{key:"value",label:item.label,choices:item.choices,type:["dropdown_rows","composer_max_lines"].includes(item.key)?"number":"text"}]),setting:item.key})),
  {...feature("signature","Message signature","Settings","settings","account","local-change",[field("enabled","Enable signature?","boolean"),field("name","Name","text",true),{...field("position","Position"),choices:["top","bottom"]}]),setting:"signature"},
];
export type FeatureContext={chat?:Chat;message?:Message;messages?:Message[];account:string};
export function featurePayload(f:Feature, values:Record<string,string>, context:FeatureContext):Record<string,unknown>{
  if(f.scope!=="account"&&!context.chat)throw new Error("Choose a chat first.");
  if(f.scope==="message"&&!context.message)throw new Error("Choose a message first.");
  if(f.group==="Groups"&&f.scope==="chat"&&context.chat?.kind!=="group"&&!context.chat?.jid.endsWith("@g.us"))throw new Error("Choose a group conversation first.");
  const body:Record<string,unknown>={account:f.scope==="account"?context.account:context.chat!.account,...(f.scope!=="account"?{jid:context.chat!.jid}:{}),...(f.scope==="message"?{id:context.message!.id}:{}),...f.fixed};
  const parsed:Record<string,unknown>={};
  for(const field of f.fields||[]){const raw=(values[field.key]||"").trim();if(!raw&&!field.optional)throw new Error(`Complete ${field.label}.`);
    if(field.type==="boolean"&&!raw)continue;
    if(field.type==="boolean"){if(!["yes","no"].includes(raw))throw new Error(`Choose yes or no for ${field.label}.`);parsed[field.key]=raw==="yes";}
    else if(field.type==="number"){if(!/^\d+$/.test(raw))throw new Error(`Enter a whole number for ${field.label}.`);parsed[field.key]=Number(raw);}
    else if(field.type==="list")parsed[field.key]=raw.split("|").map(s=>s.trim()).filter(Boolean);
    else{if(field.choices&&!field.choices.includes(raw))throw new Error(`Choose ${field.choices.join(" or ")}.`);parsed[field.key]=raw;}
  }
  if(f.id==="notifications")parsed.confirmed=parsed.confirmed===true;
  if(f.setting)body.settings=f.setting==="signature"?{signature:parsed}:{[f.setting]:parsed.value};else Object.assign(body,parsed);
  if(f.id==="new-number"){body.target={phone:body.phone};delete body.phone;}
  return body;
}
export function resultLines(value:unknown,depth=0):string[]{
  if(depth>5)return ["…"];
  if(Array.isArray(value))return value.length?value.slice(0,500).flatMap((v,i)=>[`${i+1}.`,...resultLines(v,depth+1).map(l=>`  ${l}`)]):["None"];
  if(value&&typeof value==="object"&&depth===0&&typeof (value as Record<string,unknown>).summary==="string")return [String((value as Record<string,unknown>).summary)];
  if(value&&typeof value==="object")return Object.entries(value).filter(([k])=>!["ok","kind"].includes(k)).flatMap(([k,v])=>typeof v==="object"?[`${k.replaceAll("_"," ")}:`,...resultLines(v,depth+1).map(l=>`  ${l}`)]:[`${k.replaceAll("_"," ")}: ${String(v??"—")}`]);
  return [String(value??"Complete")];
}

/** What running a feature does, as words with a tone: never colour alone. */
export function effectBadge(effect: Feature["effect"]) {
  switch (effect) {
    case "local-read":
      return { label: "local", tone: "muted" as const }
    case "remote-read":
      return { label: "read", tone: "info" as const }
    case "local-change":
      return { label: "setting", tone: "accent" as const }
    case "whatsapp-write":
      return { label: "● write", tone: "warning" as const }
    case "destructive":
      return { label: "✕ destroys", tone: "danger" as const }
    default:
      return { label: "native", tone: "accent" as const }
  }
}

/**
 * Why a feature would change nothing here, or "": the chat is already pinned, the message
 * already starred. The F6 list hides these; the other half of each pair shows instead.
 */
export function stateReason(f: Feature, context: FeatureContext) {
  const chat = context.chat
  const message = context.message
  const batch = (context.messages?.length ?? 0) > 1
  if (f.command === "chat-action" && chat) {
    const action = String(f.fixed?.action ?? "")
    if (action === "pin" && chat.pinned) return "is already pinned"
    if (action === "unpin" && !chat.pinned) return "is not pinned"
    if (action === "mute" && chat.muted) return "is already muted"
    if (action === "unmute" && !chat.muted) return "is not muted"
    if (action === "archive" && chat.archived) return "is already archived"
    if (action === "unarchive" && !chat.archived) return "is not archived"
    if (action === "read" && chat.unread <= 0) return "has no unread messages"
    if (action === "unread" && chat.unread > 0) return "is already unread"
  }
  if (message && !batch) {
    if (f.id === "star" && message.starred) return "is already starred"
    if (f.id === "unstar" && !message.starred) return "is not starred"
  }
  if (message && f.id === "delete-everyone" && (!message.from_me || message.revoked)) return "only works on your own messages"
  if (message && f.id === "vote" && !message.poll) return "needs a poll"
  if (message && f.id === "select" && !message.buttons?.length) return "needs a message with options"
  if (message && (f.id === "download" || f.id === "save") && !message.media_type) return "needs an attachment"
  return ""
}

/** Why a feature can't run in this context, or "". */
export function unavailableReason(f: Feature, context: FeatureContext) {
  if (f.scope !== "account" && !context.chat) {
    return "needs a chat"
  }
  if (f.scope === "message" && !context.message) {
    return "needs a message"
  }
  if (f.group === "Groups" && f.scope === "chat" && context.chat?.kind !== "group" && !context.chat?.jid.endsWith("@g.us")) {
    return "needs a group chat"
  }
  return ""
}
