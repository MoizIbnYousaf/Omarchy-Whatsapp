import QtQuick
import QtTest
import ContractFixtures
import "../plugins/omawhatsapp" as Oma

// The desktop against what the real helper answers about a synthetic store (ContractFixtures, made
// by tests/write_contract_fixtures.py from the same store the terminal's contract tests read).
// The desktop's timeline is bottom-to-top: messages[0] is the newest, at the bottom. The terminal
// keeps the same page oldest first and shows its last message at the bottom. Both are held to one
// truth: each chat's newest message, as the store and the rail know it.
TestCase {
  id: testCase
  name: "ContractAlignment"

  Component { id: serviceComponent; Oma.Service {} }

  function createService() {
    var service = createTemporaryObject(serviceComponent, testCase)
    verify(service !== null)
    service.ready = true
    service.statusReady = true
    service.statusAccount = "primary"
    service.offlineMode = false
    return service
  }

  // Answers the Service's process `name` with the helper's own reply, as if it had just run.
  function answer(service, name, text, prepare) {
    var process = findChild(service, name)
    verify(process !== null, name)
    process.running = false
    if (prepare) prepare(process)
    process.stdout.text = text
    process.exited(0)
  }

  function openChat(service, jid, reply) {
    var chat = service.chats.filter(function(item) { return item.jid === jid })[0]
    verify(chat !== undefined, "the rail lists " + jid)
    service.selectChat(chat)
    answer(service, "messagesProcess", reply, function(process) {
      process.chatRef = service.selectedChatRef()
      process.requestedQuery = service.query
    })
    return chat
  }

  function newestFirst(messages) {
    for (var at = 1; at < messages.length; at++)
      if (Number(messages[at].timestamp) > Number(messages[at - 1].timestamp)) return false
    return true
  }

  function test_the_rail_and_the_open_chat_show_the_same_newest_message() {
    var truth = JSON.parse(ContractFixtures.truth)
    var service = createService()
    answer(service, "chatsProcess", ContractFixtures.chats)
    compare(service.chats.length, 3)
    compare(service.chats[0].jid, "alex@s.whatsapp.net", "the rail is newest first")
    var replies = { "studio@g.us": ContractFixtures.studio, "alex@s.whatsapp.net": ContractFixtures.alex }
    for (var jid in replies) {
      var chat = openChat(service, jid, replies[jid])
      compare(chat.last_message_id, truth[jid].newest_id, "the rail agrees with the store")
      verify(service.messages.length > 0)
      compare(service.messages[0].id, chat.last_message_id, jid + ": the bottom of the timeline is the rail's newest")
      verify(newestFirst(service.messages), jid + ": the page runs back in time from the bottom")
    }
    // Two messages in one second: the later row is the newer, here as in the terminal.
    compare(service.messages.map(function(m) { return m.id }).join(","), "a0003,a0002,a0001")
  }

  function test_older_pages_continue_back_in_time_without_a_gap_or_repeat() {
    var truth = JSON.parse(ContractFixtures.truth)["studio@g.us"]
    var service = createService()
    answer(service, "chatsProcess", ContractFixtures.chats)
    openChat(service, "studio@g.us", ContractFixtures.studio)
    verify(service.hasOlderMessages)
    verify(service.loadOlderMessages())
    answer(service, "olderProcess", ContractFixtures.studioOlder, function(process) {
      process.chatRef = service.selectedChatRef()
    })
    var all = service.messages.concat(service.olderMessages)
    var ids = all.map(function(m) { return m.id })
    compare(all.length, truth.count)
    compare(ids[0], truth.newest_id)
    compare(ids[ids.length - 1], truth.oldest_id)
    var seen = {}
    ids.forEach(function(id) { verify(!seen[id], "no repeat: " + id); seen[id] = true })
    verify(newestFirst(all))
    verify(!service.hasOlderMessages, "the whole history is loaded")
  }

  function test_a_store_write_reaches_the_rail_and_the_open_chat() {
    var service = createService()
    answer(service, "chatsProcess", ContractFixtures.chats)
    openChat(service, "studio@g.us", ContractFixtures.studio)
    compare(service.messages[0].id, "s0259")
    // The sync wrote a message: the next answers carry it.
    answer(service, "chatsProcess", ContractFixtures.chatsAfter)
    compare(service.chats[0].jid, "studio@g.us", "the chat moves to the top of the rail")
    compare(service.chats[0].last_message_id, "s9999")
    verify(String(service.chats[0].preview).indexOf("just landed") >= 0)
    answer(service, "messagesProcess", ContractFixtures.studioAfter, function(process) {
      process.chatRef = service.selectedChatRef()
      process.requestedQuery = service.query
    })
    compare(service.messages[0].id, "s9999", "and shows at the bottom of the open chat")
    compare(service.messages[0].id, service.chats[0].last_message_id)
  }
}
