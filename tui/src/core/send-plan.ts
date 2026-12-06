import type { Chat, Draft } from "./model.ts"

/**
 * The exact helper call a reviewed draft becomes: one command and only the fields that command
 * reads. Voice wins, then an edit, then files, then a first message to a new contact.
 */
export function sendPlan(chat: Chat, draft: Draft, text: string) {
  const base = { account: chat.account, jid: chat.jid }
  const reply = draft.reply ? { reply_id: draft.reply.id } : {}
  if (draft.voice) {
    return { command: "voice", payload: { ...base, path: draft.voice, ...reply } }
  }
  if (draft.edit) {
    return { command: "edit", payload: { ...base, id: draft.edit.id, text } }
  }
  if (draft.paths.length) {
    return { command: "files", payload: { ...base, paths: [...draft.paths], caption: text, ...reply } }
  }
  if (chat.new_contact) {
    return { command: "send-new", payload: { account: chat.account, target: { jid: chat.jid }, text } }
  }
  const mentions = (draft.mentions ?? []).filter((mention) => draft.text.includes("@" + mention.name)).map((mention) => mention.jid)
  return { command: "send", payload: { ...base, text, ...reply, mentions } }
}
