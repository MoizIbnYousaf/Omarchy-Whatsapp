import QtQml

// Keyboard navigation is a small state machine instead of an accidental
// consequence of whichever text field last owned focus. The window supplies
// the focus changes; this object owns the composer -> messages -> chats ladder
// and the two independent cursors.
QtObject {
  id: root

  property string context: "composer"
  property int chatViewIndex: 0
  property int chatIndex: 0
  property int messageIndex: 0

  function boundedIndex(index, count) {
    var length = Math.max(0, Number(count) || 0)
    if (length === 0) return 0
    return Math.max(0, Math.min(length - 1, Number(index) || 0))
  }

  function enterComposer() { context = "composer" }
  function enterMessageSearch() { context = "message-search" }
  function enterChatSearch() { context = "chat-search" }

  function enterMessages(count) {
    messageIndex = boundedIndex(messageIndex, count)
    context = "messages"
  }

  function enterChatViews(count, index) {
    chatViewIndex = boundedIndex(index, count)
    context = "chat-views"
  }

  function enterChats(count, preferredIndex) {
    var preferred = Number(preferredIndex)
    if (preferred >= 0) chatIndex = preferred
    chatIndex = boundedIndex(chatIndex, count)
    context = "chats"
  }

  // Message index 0 is the newest item and the timeline renders BottomToTop.
  // Accept visual movement here so positive always means down on screen.
  function moveMessages(visualDelta, count) {
    messageIndex = boundedIndex(messageIndex - Number(visualDelta || 0), count)
    return messageIndex
  }

  function moveChats(delta, count) {
    chatIndex = boundedIndex(chatIndex + Number(delta || 0), count)
    return chatIndex
  }

  function openChat(count) {
    chatIndex = boundedIndex(chatIndex, count)
    enterComposer()
    return chatIndex
  }

  function wantsChatSearch(key, textEntryActive) {
    return (context === "chats" || context === "chat-views") && textEntryActive !== true && key === Qt.Key_Slash
  }

  function wantsMessageReply(key, modifiers, textEntryActive) {
    var plainLetter = modifiers === Qt.NoModifier
      || modifiers === Qt.ShiftModifier
    return context === "messages" && textEntryActive !== true
      && key === Qt.Key_R && plainLetter
  }

  function backTarget() {
    if (context === "composer" || context === "message-search") return "messages"
    if (context === "messages" || context === "chat-search" || context === "chat-views" || context === "rail-actions") return "chats"
    return "close"
  }
}
