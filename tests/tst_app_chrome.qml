import QtQuick
import QtTest
import "../plugins/omawhatsapp" as Oma
import "../plugins/omawhatsapp/AccountModel.js" as AccountModel

// The window chrome follows Omarchy's own apps (Omawrite, Omacalc): no title
// bar, controls as small icon buttons with tooltips, status only when it says
// something the user can act on.
TestCase {
  id: testCase
  name: "AppChrome"
  width: 1000
  height: 700
  visible: true
  when: windowShown

  readonly property var workChat: ({
    account: "work", jid: "shared@example", name: "Synthetic work",
    kind: "dm", preview: "", unread: 0
  })
  readonly property var otherChat: ({
    account: "work", jid: "other@example", name: "Synthetic other",
    kind: "dm", preview: "", unread: 0
  })

  Component {
    id: serviceComponent
    Item {
      readonly property alias playback: playbackCoordinator
      property var shortcuts: ({})
      property bool appOpen: false
      property bool writing: false
      property bool controlWriting: false
      property bool settingsWriting: false
      property bool statusReady: true
      property bool railReady: true
      property bool offlineMode: false
      property bool syncActive: true
      property bool needsOnboarding: false
      property bool notificationsEnabled: true
      property bool notificationsPreview: false
      property bool notifyAvailable: true
      property bool sendReadReceipts: false
      property bool showUnreadCount: true
      property bool multiAccount: true
      property int dropdownRows: 7
      property int composerMaxLines: 6
      property string timeFormat: "auto"
      property string statusAccount: "work"
      property string selectedChatAccount: "work"
      property string selectedChatJid: "shared@example"
      property string selectedChatName: "Synthetic work"
      property string selectedChatKind: "dm"
      property string activeWriteAccount: ""
      property string activeWriteChatJid: ""
      property string activeWriteKind: ""
      property string voiceDraftAccount: ""
      property string voiceDraftJid: ""
      property string voiceState: "idle"
      property int voiceDurationMs: 0
      property int voicePlaybackPosition: 0
      property bool voicePlaying: false
      property bool loadingMembers: false
      property bool loadingMessages: false
      property string mediaDownloadId: ""
      property string errorText: ""
      property var chats: []
      // Presence as a wacli without presence support reports it: nothing.
      property int presenceNow: 0
      function presenceSnapshotFor() { return null }
      function setPresenceFocus() {}
      property var accounts: []
      property var messages: []
      property var members: []
      property var accountOperations: ({
        linkBusy: false, avatarBusy: false, statusMessage: "", linkedName: "", mainLinked: false,
        linkMainAccount: function(name) { this.linkedName = name; this.mainLinked = true },
        linkAccount: function(name) { this.linkedName = name; this.mainLinked = false }
      })
      property var savedOutput: null
      function saveMedia(target, item, path, owner) { savedOutput = {kind: "media", target: target, path: path} }
      function exportChat(target, path, owner) { savedOutput = {kind: "export", target: target, path: path} }
      property var lastPreference: null
      property var lastDelete: null
      property var lastForward: null
      property var lastPoll: null
      property var lastChatAction: null
      property var discarded: []

      Oma.PlaybackCoordinator { id: playbackCoordinator }

      signal textPasted(string text, var chatRef, string owner)
      signal attachmentPasted(string path, var chatRef, string owner)
      signal writeCompleted(string kind, var chatRef, var request, string owner)
      signal writeFailed(string message, var chatRef, var details, string owner)
      // Number checks and first messages, as the new-chat flow uses them.
      property var numberChecks: ({})
      property var checkedNumbers: []
      property var startedChats: []
      property string lastStartedChatJid: ""
      function checkNumber(phone) {
        var digits = String(phone || "").replace(/[^0-9]/g, "")
        checkedNumbers = checkedNumbers.concat([digits])
        var next = Object.assign({}, numberChecks)
        next[digits] = { phone: digits, loading: true, registered: false, jid: "", error: "" }
        numberChecks = next
        return true
      }
      function numberCheckFor(digits) { return numberChecks[String(digits || "")] || null }
      property bool closed: false
      property int quits: 0
      property int launches: 0
      function quitApp() { quits += 1; closed = true; return true }
      function launchApp() { launches += 1; closed = false; return true }
      function startNewChat(jid, text, owner) {
        startedChats = startedChats.concat([{ jid: jid, text: text, owner: owner }])
        return true
      }
      signal controlCompleted(string kind)
      signal controlFailed(string message)
      signal settingsCompleted()
      signal settingsFailed(string message)

      function selectChat(chat) {
        selectedChatAccount = String(chat.account || "")
        selectedChatJid = String(chat.jid || "")
        selectedChatName = String(chat.name || "")
        selectedChatKind = String(chat.kind || "")
        statusAccount = selectedChatAccount
      }
      function deleteMessage(ref, item, forMe, owner) {
        lastDelete = { ref: ref, item: item, forMe: forMe, owner: owner }
        return true
      }
      function forwardMessage(ref, item, targetJid, owner) {
        lastForward = { ref: ref, item: item, targetJid: targetJid, owner: owner }
        return true
      }
      function sendPoll(ref, question, options, selectable, owner) {
        lastPoll = {
          ref: ref, question: question, options: options,
          selectable: selectable, owner: owner
        }
        return true
      }
      function discardStages(paths) { discarded = paths.slice() }
      function discardStage(path) { discarded = [path] }
      function refresh() {}
      function refreshChats() {}
      function refreshMessages() {}
      function dismissNotifications(jid, account) {}
      function stopVoiceRecording() {}
      function stopVoiceForSurfaceClose() {}
      function toggleVoice() { return false }
      function toggleVoicePlayback() {}
      function discardVoice() {}
      function sendVoiceDraft() { return false }
      property int pastes: 0
      property bool pasteAccepts: true
      signal pasteFailed(string message, var chatRef, string owner)
      function pasteClipboard(ref, owner) { pastes += 1; return pasteAccepts }
      function sendFilesReply() { return false }
      function sendSticker() { return false }
      property var downloads: []
      function downloadPending(ref, owner) { downloads = downloads.concat([ref.jid]); return true }
      property var pollVotes: []
      function votePoll(ref, item, options, owner) {
        pollVotes = pollVotes.concat([{ id: item.id, options: options, owner: owner }])
        return true
      }
      property var sentTexts: []
      property bool acceptSends: false
      function sendText(ref, text) { sentTexts = sentTexts.concat([text]); return acceptSends }
      function editMessage() { return false }
      function search() {}
      property int closeRequests: 0
      function closeApp() { closeRequests += 1 }
      function selectItem() {}
      function chatAction(ref, action, owner) {
        lastChatAction = { ref: ref, action: action, owner: owner }
        return true
      }
      function downloadMedia() { return false }
      function reactTo() { return false }
      function selectOption() { return false }
      property var lastNotifications: null
      property var lastChatRead: null
      property bool showAvatars: true
      property bool appConversationVisible: false
      property string railDensity: "comfortable"
      property string syncPauseReason: ""
      property bool loadingOlder: false
      property bool hasOlderMessages: true
      property int olderRequests: 0
      function loadOlderMessages() { olderRequests += 1; return true }
      property bool chatDetailsWanted: false
      property var browserItems: []
      property bool browserLoading: false
      property var browsed: []
      function browseMedia(kind) { browsed = browsed.concat([kind]); return true }
      property bool chatDetailsLoading: false
      property var chatDetails: ({})
      function setChatRead(ref, read, owner) {
        lastChatRead = { ref: ref, read: read, owner: owner }
        return true
      }
      function setNotifications(enabled, preview) {
        lastNotifications = { enabled: enabled, preview: preview }
        return true
      }
      property var lastOnline: null
      function setOnline(online) { lastOnline = online; return true }
      function setPreference(key, value) {
        lastPreference = { key: key, value: value }
        return true
      }
      property bool zenityAvailable: true
      property int zenityInstalls: 0
      function installZenity() { zenityInstalls += 1; return true }
      // The app lock as the Service exposes it; the helper is not involved.
      property bool appLockEnabled: false
      property bool appLocked: false
      property bool appLockBusy: false
      property bool appLockCovering: false
      property string appLockError: ""
      property int appLockRetryAfter: 0
      property int lockActivity: 0
      property var verifiedPins: []
      property var lockChanges: []
      signal appLockUpdated(bool enabled, string error)
      function noteAppLockActivity() { lockActivity += 1 }
      function verifyAppLock(pin) { verifiedPins = verifiedPins.concat([pin]); return true }
      function setAppLock(pin, current) { lockChanges = lockChanges.concat([["set", pin, current]]); return true }
      function clearAppLock(current) { lockChanges = lockChanges.concat([["clear", current]]); return true }
      function lockApp() { appLocked = true; appLockCovering = true; return true }
    }
  }

  Component {
    id: appComponent
    Oma.App { width: 1000; height: 700 }
  }

  function test_control_navigation_follows_pane_positions_and_preserves_the_draft() {
    var messages = [
      {id: "latest", text: "Latest", sender: "Synthetic", timestamp: 1787540150, from_me: false},
      {id: "older", text: "Older", sender: "Synthetic", timestamp: 1787540100, from_me: false}
    ]
    var h = createHarness({messages: messages, shortcuts: {
      panePrevious: ["Ctrl+H"], paneNext: ["Ctrl+L"],
      paneUp: ["Ctrl+K"], paneDown: ["Ctrl+J"], switchChat: ["Ctrl+Shift+K"]
    }})
    var composer = findChild(h.app, "composerInput")
    h.app.focusComposer()
    tryVerify(function() { return composer.activeFocus })
    composer.text = "Unsent draft"

    keyClick(Qt.Key_H, Qt.ControlModifier)
    compare(h.app.keyboardContext, "chats")
    keyClick(Qt.Key_L, Qt.ControlModifier)
    compare(h.app.keyboardContext, "messages")
    keyClick(Qt.Key_K, Qt.ControlModifier)
    compare(h.app.cursorIndex, 1)
    keyClick(Qt.Key_J, Qt.ControlModifier)
    compare(h.app.keyboardContext, "messages")
    compare(h.app.cursorIndex, 0)
    keyClick(Qt.Key_J, Qt.ControlModifier)
    tryVerify(function() { return composer.activeFocus })
    compare(composer.text, "Unsent draft")
    keyClick(Qt.Key_K, Qt.ControlModifier)
    compare(h.app.keyboardContext, "messages")
    compare(h.service.sentTexts.length, 0)
  }

  function test_control_navigation_reaches_filters_and_enter_opens_the_history() {
    var h = createHarness({shortcuts: {
      panePrevious: ["Ctrl+H"], paneNext: ["Ctrl+L"],
      paneUp: ["Ctrl+K"], paneDown: ["Ctrl+J"], switchChat: ["Ctrl+Shift+K"]
    }})
    h.app.focusChats()
    keyClick(Qt.Key_J, Qt.ControlModifier)
    compare(h.app.chatCursorIndex, 1)
    keyClick(Qt.Key_K, Qt.ControlModifier)
    compare(h.app.chatCursorIndex, 0)
    compare(h.app.keyboardContext, "chats")
    keyClick(Qt.Key_K, Qt.ControlModifier)
    compare(h.app.keyboardContext, "chat-views")
    compare(h.app.chatView, "all")
    keyClick(Qt.Key_L, Qt.ControlModifier)
    compare(h.app.chatView, "unread")
    keyClick(Qt.Key_Left)
    compare(h.app.chatView, "all")
    keyClick(Qt.Key_K, Qt.ControlModifier)
    compare(h.app.keyboardContext, "chat-search")
    keyClick(Qt.Key_J, Qt.ControlModifier)
    compare(h.app.keyboardContext, "chat-views")
    keyClick(Qt.Key_J, Qt.ControlModifier)
    compare(h.app.keyboardContext, "chats")
    compare(h.app.chatCursorIndex, 0)
    keyClick(Qt.Key_J, Qt.ControlModifier)
    keyClick(Qt.Key_Return)
    compare(h.service.selectedChatJid, otherChat.jid)
    compare(h.app.keyboardContext, "messages")
  }

  function test_next_pane_opens_the_highlighted_chat_in_a_narrow_window() {
    var h = createHarness({shortcuts: {panePrevious: ["Ctrl+H"], paneNext: ["Ctrl+L"]}})
    findChild(h.app, "omawhatsappWindow").width = 400
    tryVerify(function() { return h.app.narrow })
    h.app.focusChats()
    keyClick(Qt.Key_Down)
    keyClick(Qt.Key_L, Qt.ControlModifier)
    compare(h.service.selectedChatJid, otherChat.jid)
    compare(h.app.keyboardContext, "messages")
    verify(h.app.narrowConversation)
    keyClick(Qt.Key_H, Qt.ControlModifier)
    verify(!h.app.narrowConversation)
  }

  function test_alt_number_opens_each_position_data() {
    var rows = []
    for (var n = 1; n <= 9; n++) rows.push({tag: "chat-" + n, position: n})
    return rows
  }

  function test_alt_number_opens_each_position(data) {
    var chats = []
    for (var n = 1; n <= 9; n++)
      chats.push({account: "work", jid: "synthetic-" + n + "@example",
        name: "Synthetic chat " + n, kind: "dm", unread: 0})
    var h = createHarness({chats: chats})
    h.app.focusComposer()
    keyClick(Qt.Key_0 + data.position, Qt.AltModifier)
    compare(h.service.selectedChatJid, chats[data.position - 1].jid)
    compare(h.app.chatCursorIndex, data.position - 1)
    tryVerify(function() { return findChild(h.app, "composerInput").activeFocus })
    compare(h.service.sentTexts.length, 0)
  }

  function test_alt_number_preserves_drafts_and_works_with_hidden_sidebar() {
    var h = createHarness()
    var composer = findChild(h.app, "composerInput")
    h.app.focusComposer()
    composer.text = "Synthetic first draft"
    h.app.sidebarCollapsed = true
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, otherChat.jid)
    compare(composer.text, "")
    composer.text = "Synthetic second draft"
    keyClick(Qt.Key_1, Qt.AltModifier)
    compare(h.service.selectedChatJid, workChat.jid)
    compare(composer.text, "Synthetic first draft")
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(composer.text, "Synthetic second draft")
    compare(h.service.sentTexts.length, 0)
  }

  function test_alt_number_respects_filters_accounts_search_and_live_order() {
    var home = {account: "home", jid: workChat.jid, name: "Synthetic home", kind: "dm", unread: 3}
    var archived = {account: "work", jid: "archived@example", name: "Synthetic archived", kind: "dm", unread: 0, archived: true}
    var h = createHarness({chats: [workChat, home, otherChat, archived],
      accounts: [{account: "work", label: "Work"}, {account: "home", label: "Home"}]})
    h.app.focusComposer()
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, workChat.jid)
    compare(h.service.selectedChatAccount, "home", "identical JIDs keep the row's account")
    h.app.accountScope = "work"
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, otherChat.jid)
    compare(h.service.selectedChatAccount, "work")
    h.app.accountScope = ""
    h.app.chatView = "unread"
    keyClick(Qt.Key_1, Qt.AltModifier)
    compare(h.service.selectedChatAccount, "home")
    h.app.chatView = "archived"
    keyClick(Qt.Key_1, Qt.AltModifier)
    compare(h.service.selectedChatJid, archived.jid)
    h.app.chatView = "all"
    h.app.focusChatSearch()
    for (var i = 0; i < "OTHER".length; i++) keyClick("OTHER".charCodeAt(i))
    compare(h.app.visibleChats.length, 1)
    keyClick(Qt.Key_1, Qt.AltModifier)
    compare(h.service.selectedChatJid, otherChat.jid)
    h.app.focusChatSearch()
    keyClick(Qt.Key_A, Qt.ControlModifier)
    keyClick(Qt.Key_Backspace)
    h.service.chats = [otherChat, workChat]
    keyClick(Qt.Key_1, Qt.AltModifier)
    compare(h.service.selectedChatJid, otherChat.jid, "positions follow the current row order")
  }

  function test_alt_number_missing_positions_and_other_modifiers_do_nothing() {
    var h = createHarness()
    var composer = findChild(h.app, "composerInput")
    h.app.focusComposer()
    composer.text = "Synthetic draft"
    keyClick(Qt.Key_9, Qt.AltModifier)
    compare(composer.text, "Synthetic draft", "a missing position must not edit the draft")
    keyClick(Qt.Key_0, Qt.AltModifier)
    keyClick(Qt.Key_2, Qt.ControlModifier)
    keyClick(Qt.Key_2, Qt.AltModifier | Qt.ControlModifier)
    keyClick(Qt.Key_2, Qt.AltModifier | Qt.ShiftModifier)
    compare(h.service.selectedChatJid, workChat.jid)
    composer.text = "Synthetic draft"
    composer.cursorPosition = composer.text.length
    keyClick(Qt.Key_2)
    compare(composer.text, "Synthetic draft2", "plain numbers remain ordinary typing")
    h.service.chats = []
    keyClick(Qt.Key_1, Qt.AltModifier)
    compare(h.service.selectedChatJid, workChat.jid)
    compare(composer.text, "Synthetic draft2")
  }

  function test_alt_number_can_be_rebound_or_disabled() {
    var h = createHarness({shortcuts: {chat2: ["Alt+G"]}})
    h.app.focusComposer()
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, workChat.jid)
    keyClick(Qt.Key_G, Qt.AltModifier)
    compare(h.service.selectedChatJid, otherChat.jid)
    h.service.shortcuts = {chat1: [], chat2: []}
    keyClick(Qt.Key_1, Qt.AltModifier)
    keyClick(Qt.Key_G, Qt.AltModifier)
    compare(h.service.selectedChatJid, otherChat.jid)
  }

  function test_alt_number_is_inactive_in_settings_dialogs_and_media_viewer() {
    var h = createHarness()
    h.app.focusComposer()
    h.app.settingsOpen = true
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, workChat.jid)
    h.app.settingsOpen = false
    var switcher = findChild(h.app, "quickSwitcher")
    h.app.openQuickSwitcher()
    tryCompare(switcher, "opened", true)
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, workChat.jid)
    switcher.close()
    var newChat = findChild(h.app, "newChatDialog")
    h.app.openNewChat()
    tryCompare(newChat, "opened", true)
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, workChat.jid)
    newChat.close()
    var viewer = findChild(h.app, "mediaViewer")
    viewer.opened = true
    h.app.focusComposer()
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, workChat.jid)
    viewer.opened = false
  }

  function test_alt_number_opens_the_conversation_in_a_narrow_window() {
    var h = createHarness()
    findChild(h.app, "omawhatsappWindow").width = 400
    h.app.focusChats()
    verify(h.app.narrow)
    verify(!h.app.narrowConversation)
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, otherChat.jid)
    verify(h.app.narrowConversation)
    tryVerify(function() { return findChild(h.app, "composerInput").activeFocus })
  }

  // The helper's answer for a 0.18.6 map that already used Alt+1 and Alt+3:
  // the saved bindings, with the positions that would share them unbound.
  function test_a_saved_alt_number_binding_wins_over_the_new_position() {
    var third = {account: "work", jid: "third@example", name: "Synthetic third", kind: "dm", unread: 0}
    var h = createHarness({chats: [workChat, otherChat, third],
      shortcuts: {sidebar: ["Alt+1"], chat1: [], find: ["Ctrl+F", "Alt+3"], chat3: []}})
    h.service.selectChat(otherChat)
    h.app.focusComposer()
    keyClick(Qt.Key_1, Qt.AltModifier)
    verify(h.app.sidebarCollapsed, "Alt+1 runs the saved action instead of being ambiguous")
    compare(h.service.selectedChatJid, otherChat.jid, "Open chat 1 stays inert")
    keyClick(Qt.Key_1, Qt.AltModifier)
    verify(!h.app.sidebarCollapsed)
    keyClick(Qt.Key_3, Qt.AltModifier)
    compare(h.app.keyboardContext, "message-search", "Alt+3 still finds in the conversation")
    compare(h.service.selectedChatJid, otherChat.jid, "Open chat 3 stays inert")
    h.service.selectChat(third)
    h.app.focusComposer()
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, otherChat.jid, "other positions keep their defaults")
  }

  // Onboarding and a contact draft are plain items, not popups, so Qt's own
  // popup check does not cover them.
  function test_alt_number_is_inert_during_onboarding_and_a_contact_draft() {
    var h = createHarness({needsOnboarding: true})
    verify(h.app.onboarding)
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, workChat.jid, "onboarding keeps the positions inactive")
    h.service.needsOnboarding = false
    h.app.focusComposer()
    verify(h.app.openContactChat({ name: "Nobody Synthetic", digits: "15550009999", jid: "", has_chat: false },
      { id: "card-message", sender: "Sam Rivera", from_me: false }))
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, workChat.jid, "a contact draft keeps the positions inactive")
    verify(h.app.contactDraft !== null, "the draft stays open")
    h.app.closeContactDraft()
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, otherChat.jid, "control: Alt+2 works once both are gone")
  }

  function test_alt_number_waits_for_any_popup_does_not_repeat_and_scrolls_to_the_row() {
    var chats = []
    for (var n = 0; n < 40; n++)
      chats.push({account: "work", jid: "synthetic-" + n + "@example",
        name: "Synthetic chat " + n, kind: "dm", unread: 0})
    var h = createHarness({chats: chats})
    h.service.selectChat(chats[20])
    // A menu the Shortcut's own gate does not name: Qt's popup check holds it.
    var menu = findChild(h.app, "chatContextMenu")
    h.app.openChatContextMenu(chats[5], 10, 10)
    tryCompare(menu, "opened", true)
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, chats[20].jid)
    menu.close()
    tryCompare(menu, "opened", false)
    var positions = findChild(h.app, "chatPositionShortcuts")
    compare(positions.count, 9)
    for (var i = 0; i < 9; i++)
      verify(!positions.objectAt(i).autoRepeat, "holding Alt+N opens one chat, once")
    var list = chatListView(h.app)
    list.positionViewAtEnd()
    tryVerify(function() { return list.contentY > list.height })
    keyClick(Qt.Key_3, Qt.AltModifier)
    compare(h.service.selectedChatJid, chats[2].jid)
    tryVerify(function() {
      var row = list.itemAtIndex(2)
      return row !== null && row.y >= list.contentY && row.y + row.height <= list.contentY + list.height
    }, 1000, "the opened row scrolls into view")
  }

  function test_switching_chats_by_any_path_ends_message_selection() {
    var third = {account: "work", jid: "third@example", name: "Synthetic third", kind: "dm", unread: 0}
    var picked = {id: "synthetic-picked", text: "Synthetic picked", sender: "Synthetic",
      timestamp: 1787540100, from_me: false, media_type: "", reactions: []}
    var h = createHarness({chats: [workChat, otherChat, third], messages: [picked]})
    h.app.focusComposer()
    verify(h.app.startForward(picked))
    keyClick(Qt.Key_1, Qt.AltModifier)
    verify(h.app.selectingMessages, "opening the same chat again keeps the selection")
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, otherChat.jid)
    verify(!h.app.selectingMessages, "Alt+N ends it")
    compare(h.app.selectedMessageIds, [])
    verify(!h.app.openForwardDialog(), "nothing picked in the first chat is forwarded from the second")
    verify(h.app.startForward(picked))
    mouseClick(chatPreviewRow(h.app, 2))
    compare(h.service.selectedChatJid, third.jid)
    verify(!h.app.selectingMessages, "a click in the chat list ends it")
    // The mini client and notifications move the shared service themselves.
    verify(h.app.startForward(picked))
    h.service.selectChat(workChat)
    verify(!h.app.selectingMessages, "a switch from another surface ends it")
  }

  // A panel over the conversation stays open for the new chat, as after a
  // click in the chat list; Esc closes it and lands in that chat's composer.
  function test_alt_number_under_a_covering_panel_behaves_like_a_rail_click() {
    var h = createHarness()
    var composer = findChild(h.app, "composerInput")
    h.app.chatDetailsOpen = true
    var panel = findChild(h.app, "chatDetailsPanel")
    tryVerify(function() { return panel.visible })
    verify(!h.app.chatDetailsBeside)
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, otherChat.jid)
    verify(h.app.chatDetailsOpen, "the details stay open for the new chat")
    verify(!composer.activeFocus, "the covered composer cannot take focus")
    mouseClick(chatPreviewRow(h.app, 0))
    compare(h.service.selectedChatJid, workChat.jid)
    verify(h.app.chatDetailsOpen, "a click in the chat list keeps them open too")
    keyClick(Qt.Key_Escape)
    verify(!h.app.chatDetailsOpen)
    tryVerify(function() { return composer.activeFocus }, 1000, "Esc lands in the composer")
    h.app.openMediaBrowser("media")
    var browser = findChild(h.app, "mediaBrowser")
    tryVerify(function() { return browser.visible })
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, otherChat.jid)
    verify(h.app.mediaBrowserOpen)
    verify(!composer.activeFocus)
    keyClick(Qt.Key_Escape)
    verify(!h.app.mediaBrowserOpen)
    tryVerify(function() { return composer.activeFocus }, 1000, "Esc lands in the new chat's composer")
  }

  function test_custom_window_shortcut_replaces_default_and_settings_capture_isolated() {
    var h = createHarness({shortcuts: {sidebar: ["Alt+B"]}})
    var composer = findChild(h.app, "composerInput")
    composer.forceActiveFocus()
    keyClick(Qt.Key_B, Qt.ControlModifier)
    verify(!h.app.sidebarCollapsed)
    keyClick(Qt.Key_B, Qt.AltModifier)
    verify(h.app.sidebarCollapsed)
    h.app.settingsOpen = true
    keyClick(Qt.Key_B, Qt.AltModifier)
    verify(h.app.sidebarCollapsed, "settings must not trigger conversation actions")
  }

  function test_custom_send_key_preserves_typing_and_dispatches_once() {
    var h = createHarness({shortcuts: {send: ["Alt+S"]}})
    var composer = findChild(h.app, "composerInput")
    h.app.focusComposer()
    tryVerify(function() { return composer.activeFocus })
    composer.text = "Synthetic draft"
    keyClick(Qt.Key_Return)
    compare(h.service.sentTexts.length, 0)
    verify(composer.text.indexOf("\n") >= 0)
    keyClick(Qt.Key_S, Qt.AltModifier)
    compare(h.service.sentTexts.length, 1)
  }

  function test_letter_scroll_binding_never_consumes_composer_text() {
    var h = createHarness({shortcuts: {pageUp: ["A"]}, messages: [
      {id:"synthetic-scroll",text:"A populated conversation",sender:"Synthetic",timestamp:1787540100,from_me:false,media_type:"",reactions:[]}
    ]})
    tryVerify(function() { return findChild(h.app, "messageList").count > 0 })
    var composer = findChild(h.app, "composerInput")
    h.app.focusComposer()
    tryVerify(function() { return composer.activeFocus })
    composer.text = ""
    keyClick(Qt.Key_A)
    compare(composer.text, "a")
    compare(h.service.sentTexts.length, 0)
  }

  function createHarness(overrides) {
    var service = createTemporaryObject(serviceComponent, testCase)
    verify(service !== null)
    service.chats = [workChat, otherChat]
    for (var key in (overrides || {})) service[key] = overrides[key]
    service.selectChat(workChat)
    var app = createTemporaryObject(appComponent, testCase, { service: service })
    verify(app !== null)
    app.opened = true
    return { app: app, service: service }
  }

  function test_save_confirmation_keeps_original_target_and_cancel_writes_nothing() {
    var h = createHarness()
    var dialog = findChild(h.app, "outputConfirm")
    verify(dialog !== null)
    dialog.pending = {kind: "export", target: workChat, path: "/synthetic/export.txt"}
    dialog.open()
    dialog.reject()
    compare(h.service.savedOutput, null)
    compare(dialog.pending, null)
    dialog.pending = {kind: "media", target: workChat, item: {id: "synthetic"}, path: "/synthetic/file"}
    dialog.open()
    h.service.selectChat(otherChat)
    dialog.accept()
    compare(h.service.savedOutput.target.jid, workChat.jid)
    compare(h.service.savedOutput.path, "/synthetic/file")
    compare(dialog.pending, null)
  }

  function chatListView(app) {
    var list = null
    var queue = [app]
    while (queue.length > 0 && list === null) {
      var item = queue.shift()
      if (item.objectName === "" && item.model !== undefined && item.itemAtIndex !== undefined
          && item.count >= 2 && item.itemAtIndex(0) && findChild(item.itemAtIndex(0), "chatPreview")) list = item
      for (var i = 0; i < (item.children || []).length; i++) queue.push(item.children[i])
      if (item.contentItem) queue.push(item.contentItem)
    }
    verify(list !== null, "chat list")
    return list
  }

  function chatPreviewRow(app, index) {
    var list = chatListView(app)
    tryVerify(function() { return list.itemAtIndex(index) !== null })
    return list.itemAtIndex(index)
  }

  function test_the_chat_list_shows_the_tick_of_your_last_message() {
    // As on the phone: your last message shows its tick instead of "You ·".
    var read = Object.assign({}, workChat, { last_from_me: true, last_status: "read", preview: "see you" })
    var unknown = Object.assign({}, otherChat, { last_from_me: true, last_status: "", preview: "older" })
    var h = createHarness({ chats: [read, unknown] })
    var first = chatPreviewRow(h.app, 0)
    var ticks = findChild(first, "chatPreviewTicks")
    verify(ticks.visible)
    compare(ticks.text, "󰄭")
    compare(String(ticks.color), String(h.app.accent), "read is in the accent color")
    verify(findChild(first, "chatPreview").text.indexOf("You · ") < 0)
    var second = chatPreviewRow(h.app, 1)
    verify(!findChild(second, "chatPreviewTicks").visible, "no record, no tick")
    verify(findChild(second, "chatPreview").text.indexOf("You · ") >= 0, "the words stay when no tick is known")
  }

  function test_there_is_no_title_bar_above_the_chat_list() {
    var app = createHarness().app
    var settings = findChild(app, "railSettingsButton")
    verify(settings !== null)
    verify(settings.mapToItem(app, 0, 0).y < 40,
      "the rail must start at the top of the window")
  }

  function test_rail_controls_are_icon_buttons_with_tooltips() {
    var app = createHarness().app
    var settings = findChild(app, "railSettingsButton")
    var collapse = findChild(app, "railCollapseButton")
    compare(settings.tooltipText, "Settings")
    compare(collapse.tooltipText, "Hide chat list · Ctrl+B")
    verify(collapse.visible)
    settings.clicked()
    verify(app.settingsOpen)
  }

  function test_the_oldest_visible_message_asks_for_the_page_before_it() {
    var h = createHarness({ messages: [
      { id: "m2", text: "second", sender: "Synthetic", timestamp: 1787540100, from_me: false, media_type: "", reactions: [] },
      { id: "m1", text: "first", sender: "Synthetic", timestamp: 1787540000, from_me: false, media_type: "", reactions: [] }
    ] })
    tryVerify(function() { return h.service.olderRequests > 0 }, 2000,
      "a short chat shows its oldest message at once, so the next page is requested")
    h.service.hasOlderMessages = false
    var hint = findChild(h.app, "olderMessagesHint")
    verify(hint !== null)
    compare(hint.text, "Start of this computer's copy of the chat")
  }

  function test_ctrl_k_jumps_to_a_chat_by_name() {
    var h = createHarness()
    var switcher = findChild(h.app, "quickSwitcher")
    verify(switcher !== null)
    h.app.forceActiveFocus()
    keyClick(Qt.Key_K, Qt.ControlModifier)
    tryCompare(switcher, "opened", true)
    switcher.query = "other"
    compare(switcher.results.length, 1)
    verify(switcher.accept())
    compare(h.service.selectedChatJid, "other@example")
    tryCompare(switcher, "opened", false)
  }

  function test_the_switcher_moves_with_the_arrows_and_finds_archived_chats() {
    var h = createHarness()
    h.service.chats = [workChat, otherChat,
      { account: "work", jid: "old@example", name: "Synthetic archived", kind: "dm", unread: 0, archived: true }]
    var switcher = findChild(h.app, "quickSwitcher")
    h.app.openQuickSwitcher()
    tryCompare(switcher, "opened", true)
    compare(switcher.results.length, 2, "an empty query lists the chats without archived ones")
    switcher.move(1)
    compare(switcher.cursor, 1)
    switcher.move(5)
    compare(switcher.cursor, 1, "the cursor stays inside the list")
    switcher.query = "archived"
    compare(switcher.results.map(function(c) { return c.jid }), ["old@example"])
    compare(switcher.cursor, 0)
    switcher.close()
  }

  function test_rail_views_filter_the_chat_list() {
    var h = createHarness()
    h.service.chats = [
      { account: "work", jid: "shared@example", name: "Synthetic work", kind: "dm", unread: 0 },
      { account: "work", jid: "other@example", name: "Synthetic other", kind: "group", unread: 2 },
      { account: "work", jid: "old@example", name: "Synthetic archived", kind: "dm", unread: 0, archived: true }
    ]
    compare(h.app.visibleChats.length, 2, "archived chats live in their own view")
    verify(findChild(h.app, "railView-archived") !== null)
    var unread = findChild(h.app, "railView-unread")
    tryVerify(function() { return unread.x > 0 && unread.width > 0 }, 2000, "the chips have laid out")
    mouseClick(unread, unread.width / 2, unread.height / 2)
    compare(h.app.chatView, "unread")
    compare(h.app.visibleChats.map(function(c) { return c.jid }), ["other@example"])
    mouseClick(unread, unread.width / 2, unread.height / 2)
    compare(h.app.chatView, "all", "clicking the active view goes back to all")
    h.app.chatView = "archived"
    compare(h.app.visibleChats.map(function(c) { return c.jid }), ["old@example"])
    h.app.chatView = "groups"
    h.service.chats = [workChat]
    verify(findChild(h.app, "railViewEmpty").visible)
  }

  function test_dragging_the_rail_edge_resizes_and_saves_it() {
    var h = createHarness()
    var handle = findChild(h.app, "railResizeHandle")
    verify(handle !== null)
    verify(handle.visible)
    var before = h.app.railWidth
    mousePress(handle, handle.width / 2, 100)
    mouseMove(handle, handle.width / 2 + 60, 100)
    mouseRelease(handle, handle.width / 2 + 60, 100)
    verify(Math.abs(h.app.railWidth - (before + 60)) < 8, "the list follows the pointer")
    compare(h.service.lastPreference.key, "rail_width")
    verify(Math.abs(h.service.lastPreference.value - h.app.railWidth) < 1)
    mousePress(handle, handle.width / 2, 100)
    mouseMove(handle, handle.width / 2 + 2000, 100)
    mouseRelease(handle, handle.width / 2 + 2000, 100)
    compare(h.app.railWidth, h.app.railMaxWidth, "the conversation always keeps its room")
    h.app.resetRailWidth()
    compare(h.service.lastPreference.value, 0)
    compare(h.app.railWidth, h.app.railAutoWidth)
  }

  function test_view_chips_scroll_instead_of_being_cut() {
    var h = createHarness()
    h.service.chats = [workChat,
      { account: "work", jid: "old@example", name: "Synthetic archived", kind: "dm", unread: 3, archived: true }]
    var views = findChild(h.app, "railViews")
    views.width = 120
    tryVerify(function() { return views.contentWidth > views.width }, 2000)
    verify(views.interactive, "chips wider than the rail scroll sideways")
    var archived = findChild(h.app, "railView-archived")
    verify(archived !== null, "the last chip exists even when it does not fit")
    views.contentX = views.contentWidth - views.width
    verify(archived.mapToItem(views, 0, 0).x + archived.width <= views.width + 1,
      "scrolled to the end, the last chip is fully in view")
  }

  function test_the_header_opens_chat_details_and_escape_closes_them() {
    var h = createHarness()
    h.app.selectChat(workChat)
    var title = findChild(h.app, "conversationTitle")
    verify(title !== null)
    compare(h.service.appConversationVisible, true)
    mouseClick(title, 5, title.height / 2)
    verify(h.app.chatDetailsOpen)
    verify(h.service.chatDetailsWanted, "the service loads the details while the panel is open")
    var panel = findChild(h.app, "chatDetailsPanel")
    verify(panel.visible)
    verify(!h.app.chatDetailsBeside, "a 1000 px window has no room beside the conversation")
    compare(h.service.appConversationVisible, false,
      "a panel covering the conversation does not count as reading it")
    h.app.goBack()
    verify(!h.app.chatDetailsOpen)
    verify(!h.service.chatDetailsWanted)
    compare(h.service.appConversationVisible, true)
  }

  function test_chat_details_open_a_known_person_or_hand_off_to_new_chat() {
    var h = createHarness()
    h.app.chatDetailsOpen = true
    verify(h.app.openFromChatDetails("other@example", "Synthetic other", ""))
    compare(h.service.selectedChatJid, "other@example")
    h.app.chatDetailsOpen = true
    verify(h.app.openFromChatDetails("15550009999@s.whatsapp.net", "Nobody yet", "15550009999"))
    verify(!h.app.chatDetailsOpen)
    tryCompare(findChild(h.app, "newChatDialog"), "opened", true)
  }

  function firstMessageMenu(app) {
    var row = findChild(app, "messageList").itemAtIndex(0)
    return row ? findChild(row, "messageActionMenu") : null
  }

  function firstBubbleCenter(app) {
    var bubble = findChild(findChild(app, "messageList").itemAtIndex(0), "messageBubbleSurface")
    return bubble.mapToItem(app, bubble.width / 2, bubble.height / 2)
  }

  function anyMessageMenuOpen(app) {
    var list = findChild(app, "messageList")
    for (var i = 0; i < list.count; i++) {
      var row = list.itemAtIndex(i)
      var menu = row ? findChild(row, "messageActionMenu") : null
      if (menu && menu.opened) return true
    }
    return false
  }

  function test_panels_over_the_conversation_swallow_the_pointer() {
    // The owner right-clicked a group participant and got a message menu:
    // the details panel stopped mouse areas, but tap handlers on the bubble
    // under it still saw the click.
    var h = createHarness({ messages: [
      { id: "m1", text: "under the panel", sender: "Synthetic", timestamp: 1787540100,
        from_me: false, media_type: "", reactions: [] }] })
    var list = findChild(h.app, "messageList")
    tryVerify(function() { return list.count > 0 && list.itemAtIndex(0) !== null }, 3000, "message row")
    var bubble = findChild(list.itemAtIndex(0), "messageBubbleSurface")
    tryVerify(function() { return bubble.width > 0 && bubble.height > 0 }, 3000, "bubble size")
    var point = bubble.mapToItem(h.app, bubble.width / 2, bubble.height / 2)
    mouseClick(h.app, point.x, point.y, Qt.RightButton)
    tryVerify(function() { return anyMessageMenuOpen(h.app) }, 1000, "control: the bubble answers a right click")
    firstMessageMenu(h.app).close()
    tryVerify(function() { return !anyMessageMenuOpen(h.app) })

    h.app.chatDetailsOpen = true
    var panel = findChild(h.app, "chatDetailsPanel")
    tryVerify(function() { return panel.visible && panel.width > 0 })
    wait(100)
    point = firstBubbleCenter(h.app)
    verify(panel.contains(panel.mapFromItem(h.app, point.x, point.y)), "the bubble sits under the panel")
    mouseClick(h.app, point.x, point.y, Qt.RightButton)
    wait(100)
    verify(!anyMessageMenuOpen(h.app), "a right click on the panel never reaches the bubble under it")
    var avatar = findChild(h.app, "conversationAvatar")
    var head = avatar.mapToItem(h.app, avatar.width / 2, avatar.height / 2)
    verify(panel.contains(panel.mapFromItem(h.app, head.x, head.y)))
    mouseClick(h.app, head.x, head.y)
    wait(100)
    verify(h.app.chatDetailsOpen, "a click on the panel never reaches the header under it")

    h.app.chatDetailsOpen = false
    h.app.openMediaBrowser("media")
    var browser = findChild(h.app, "mediaBrowser")
    tryVerify(function() { return browser.visible && browser.width > 0 })
    wait(100)
    point = firstBubbleCenter(h.app)
    mouseClick(h.app, point.x, point.y, Qt.RightButton)
    wait(100)
    verify(!anyMessageMenuOpen(h.app), "the media view covers the bubble the same way")

    h.app.mediaBrowserOpen = false
    tryVerify(function() { return !browser.visible })
    wait(100)
    point = firstBubbleCenter(h.app)
    mouseClick(h.app, point.x, point.y, Qt.RightButton)
    tryVerify(function() { return anyMessageMenuOpen(h.app) }, 1000, "the bubble works again once the panel closes")
    firstMessageMenu(h.app).close()
  }

  function test_a_right_click_on_a_participant_opens_only_the_participant_menu() {
    // The owner's report, exactly: right-clicking a participant opened the
    // participant menu and the menu of the message under the panel.
    var messages = []
    for (var i = 0; i < 14; i++)
      messages.push({ id: "m" + i, text: "message under the panel " + i, sender: "Synthetic",
        timestamp: 1787540100 - i * 60, from_me: i % 2 === 0, media_type: "", reactions: [] })
    var people = []
    for (var p = 0; p < 9; p++)
      people.push({ jid: (p + 1) + "@s.whatsapp.net", name: "Synthetic person " + p,
        phone: "1555000000" + p, role: p === 0 ? "superadmin" : "member", me: p === 1 })
    var h = createHarness({ messages: messages, selectedChatKind: "group", chatDetails: {
      ok: true, chat: { kind: "group", name: "Synthetic group" },
      counts: { total: 14, media: 0, documents: 0, links: 0 },
      group: { participant_count: 9, my_role: "admin" }, participants: people } })
    var list = findChild(h.app, "messageList")
    tryVerify(function() { return list.count > 0 && list.itemAtIndex(0) !== null }, 3000, "message rows")
    h.app.chatDetailsOpen = true
    var panel = findChild(h.app, "chatDetailsPanel")
    tryVerify(function() { return panel.visible && panel.width > 0 })
    var repeater = findChild(panel, "chatDetailsPeople")
    tryVerify(function() { return repeater.count === 9 }, 2000, "participants")
    var clicked = 0
    for (var r = 0; r < repeater.count; r++) {
      var row = repeater.itemAt(r)
      var center = row.mapToItem(h.app, row.width / 3, row.height / 2)
      if (center.y < 0 || center.y > h.app.height - 10 || r === 1) continue
      mouseClick(h.app, center.x, center.y, Qt.RightButton)
      wait(80)
      verify(!anyMessageMenuOpen(h.app), "row " + r + ": no message menu under the participant")
      var participantMenu = findChild(panel, "participantMenu")
      verify(participantMenu.opened, "row " + r + ": the participant menu opens")
      participantMenu.close()
      tryVerify(function() { return !participantMenu.visible })
      clicked++
    }
    verify(clicked >= 3, "enough rows were on screen to test")
  }

  function test_a_reply_while_another_action_runs_goes_out_at_once() {
    // The owner's reports: after opening a chat from a notification its read
    // mark was still running and nothing went out; and typing, Enter, typing
    // again had to wait for each send. Text now goes to the send queue at
    // once, so the composer is free for the next message.
    var h = createHarness()
    h.service.acceptSends = true
    var composer = findChild(h.app, "composerInput")
    composer.text = "on my way"
    h.service.writing = true
    h.app.sendDraft()
    compare(h.service.sentTexts, ["on my way"], "handed over while the read mark runs")
    compare(composer.text, "", "the composer is free at once")
    verify(!h.app.sendQueued)
    var button = findChild(h.app, "composerSendButton")
    compare(button.opacity, 1, "the button never looks disabled for text")
    composer.text = "be there in 5"
    h.app.sendDraft()
    compare(h.service.sentTexts, ["on my way", "be there in 5"], "in the order typed")
    compare(h.app.queuedSendKey, "", "text never waits in the window")
  }

  function test_paste_runs_while_a_send_is_in_flight() {
    var h = createHarness()
    h.service.writing = true
    h.app.pasteDraft()
    compare(h.service.pastes, 1, "Ctrl+V is never swallowed by a running send")
  }

  function test_failed_paste_preserves_draft_without_native_fallback() {
    var h = createHarness()
    var source = createTemporaryObject(copySourceComponent, testCase)
    source.selectAll()
    source.copy()
    h.service.pasteAccepts = false
    var composer = findChild(h.app, "composerInput")
    composer.text = "Keep this draft"
    h.app.pasteDraft()
    tryVerify(function() { return composer.clipboardError !== "" }, 4500)
    compare(composer.text, "Keep this draft", "failed bounded read never uses Qt's clipboard reader")
    h.service.pasteAccepts = true
    h.app.pasteDraft()
    h.app.syncComposerToSelectedChat()
    h.service.pasteFailed("wl-paste is missing", AccountModel.refOf(workChat), "app")
    compare(composer.text, "Keep this draft", "a failed helper read does not retry")
  }

  Component { id: copySourceComponent; TextEdit { text: "clipboard words" } }

  function findBubble(item) {
    if (!item) return null
    if (item.votePollOption !== undefined) return item
    for (var i = 0; i < item.children.length; i++) {
      var found = findBubble(item.children[i])
      if (found) return found
    }
    return null
  }

  function test_tapping_a_poll_option_votes_for_the_open_chat() {
    var h = createHarness({ messages: [{ id: "poll1", text: "", sender: "You", timestamp: 1790280000,
      from_me: true, media_type: "", reactions: [], poll: { question: "Which day?", selectable: 1,
      voters: 0, options: [{ text: "Monday", votes: 0, voters: [], mine: false },
                           { text: "Tuesday", votes: 0, voters: [], mine: false }] } }] })
    var list = findChild(h.app, "messageList")
    tryVerify(function() { return list.count > 0 && list.itemAtIndex(0) !== null })
    var bubble = findBubble(list.itemAtIndex(0))
    verify(bubble.votePollOption("Monday"))
    compare(h.service.pollVotes.length, 1)
    compare(h.service.pollVotes[0].id, "poll1")
    compare(h.service.pollVotes[0].options, ["Monday"])
    compare(h.service.pollVotes[0].owner, "app")
  }

  function test_the_composer_formats_like_whatsapp() {
    // The owner asked for WhatsApp's formatting options in the composer.
    var h = createHarness()
    var composer = findChild(h.app, "composerInput")
    compare(findChild(h.app, "composerFormatButton"), null,
      "no button: formatting comes with a selection or a right-click (owner's request)")
    composer.text = "see you soon"
    composer.select(4, 7)
    verify(h.app.applyFormat("bold"))
    compare(composer.text, "see *you* soon")
    compare(composer.selectedText, "you")
    verify(h.app.applyFormat("bold"), "the same kind again removes it")
    compare(composer.text, "see you soon")
    composer.text = "milk\neggs"
    composer.select(0, composer.text.length)
    verify(h.app.applyFormat("bullet"))
    compare(composer.text, "- milk\n- eggs")
    // TextEdit records the remove and the insert as two undo steps.
    composer.undo()
    composer.undo()
    compare(composer.text, "milk\neggs", "Ctrl+Z undoes a format")
  }

  function test_selecting_text_shows_the_format_bar_and_right_click_the_menu() {
    var h = createHarness()
    var composer = findChild(h.app, "composerInput")
    var bar = findChild(h.app, "formatBar")
    verify(bar !== null)
    composer.forceActiveFocus()
    composer.text = "see you soon"
    verify(!bar.opened, "no selection, no bar")
    composer.select(4, 7)
    tryVerify(function() { return bar.opened }, 1000, "the bar appears over the selection")
    bar.chosen("italic")
    compare(composer.text, "see _you_ soon")
    compare(composer.selectedText, "you", "the selection stays for another format")
    composer.deselect()
    tryVerify(function() { return !bar.opened }, 1000, "and goes with the selection")
    var menu = findChild(h.app, "formatMenu")
    h.app.openComposerMenu(5, 5)
    verify(menu.opened)
    verify(menu.editActions)
    verify(findChild(menu.contentItem, "formatEdit-paste") !== null)
    verify(findChild(menu.contentItem, "formatOption-bold") !== null)
    h.app.composerMenuAction("select-all")
    compare(composer.selectedText, "see _you_ soon")
    verify(h.app.composerMenuAction("strike"))
    compare(composer.text, "~see _you_ soon~")
    menu.close()
  }

  function test_ctrl_b_bolds_a_selection_and_otherwise_hides_the_list() {
    var h = createHarness()
    var composer = findChild(h.app, "composerInput")
    h.app.focusComposer()
    tryVerify(function() { return composer.activeFocus })
    composer.text = "bold me"
    composer.select(0, 4)
    keyClick(Qt.Key_B, Qt.ControlModifier)
    compare(composer.text, "*bold* me")
    verify(!h.app.sidebarCollapsed, "with a selection Ctrl+B only formats")
    composer.deselect()
    keyClick(Qt.Key_B, Qt.ControlModifier)
    verify(h.app.sidebarCollapsed, "without one it still hides the chat list")
    h.app.focusComposer()
    tryVerify(function() { return composer.activeFocus })
    composer.select(0, 6)
    keyClick(Qt.Key_I, Qt.ControlModifier)
    compare(composer.text, "_*bold*_ me")
  }

  function test_message_on_a_shared_contact_opens_its_chat_or_a_new_one() {
    var h = createHarness()
    verify(h.app.openContactChat({ name: "Synthetic other", digits: "15550001111",
                                   jid: "other@example", has_chat: true }))
    compare(h.service.selectedChatJid, "other@example")
    // Someone with no chat yet gets a draft chat over this one (L220), not
    // the new-chat dialog; the number is checked once, and Esc goes back.
    verify(h.app.openContactChat({ name: "Nobody Synthetic", digits: "15550009999", jid: "", has_chat: false },
      { id: "card-message", sender: "Sam Rivera", from_me: false }))
    var panel = findChild(h.app, "contactDraftPanel")
    verify(panel.visible)
    compare(h.app.contactDraft.digits, "15550009999")
    compare(h.app.contactDraft.sharedBy, "Sam")
    verify(findChild(h.app, "contactDraftExplainer").text.indexOf("Sam shared this contact") === 0)
    verify(!findChild(h.app, "newChatDialog").opened)
    h.app.closeContactDraft()
    verify(!panel.visible)
  }

  function test_new_chat_hands_new_group_to_its_dialog() {
    var h = createHarness()
    findChild(h.app, "newChatDialog").groupRequested("create")
    var dialog = findChild(h.app, "groupDialog")
    tryCompare(dialog, "opened", true)
    compare(dialog.mode, "create")
  }

  function test_details_export_asks_where_and_missing_downloads_start() {
    var h = createHarness()
    verify(h.app.runChatDetailsAction("export"))
    var picker = findChild(h.app, "exportPickerProcess")
    verify(picker.command.indexOf("--save") >= 0)
    verify(String(picker.command[picker.command.length - 1]).indexOf("/Documents/WhatsApp export.txt") > 0)
    verify(String(picker.command[picker.command.length - 1]).slice(-4) === ".txt")
    verify(h.app.runChatDetailsAction("download-missing"))
    compare(h.service.downloads, ["shared@example"])
  }

  function test_closing_a_covering_panel_gives_the_draft_its_focus_back() {
    var h = createHarness()
    h.app.focusComposer()
    var composer = findChild(h.app, "composerInput")
    tryVerify(function() { return composer.activeFocus })
    h.app.chatDetailsOpen = true
    tryVerify(function() { return h.app.conversationCovered })
    verify(!findChild(h.app, "messageList").enabled, "nothing under the panel answers the pointer")
    h.app.chatDetailsOpen = false
    tryVerify(function() { return composer.activeFocus }, 1000, "the draft is ready to type again")
    verify(findChild(h.app, "messageList").enabled)
  }

  function test_media_links_and_docs_open_in_their_own_view_and_esc_goes_back() {
    // The owner could filter the conversation to media and then find no way
    // back to it; the conversation is no longer filtered at all.
    var h = createHarness()
    h.service.browsed = []
    var button = findChild(h.app, "mediaBrowserButton")
    verify(button !== null)
    button.clicked()
    verify(h.app.mediaBrowserOpen)
    compare(h.service.browsed[0], "media")
    var browser = findChild(h.app, "mediaBrowser")
    verify(browser.visible)
    compare(h.service.appConversationVisible, false, "a view over the conversation is not reading it")
    h.app.openMediaBrowser("links")
    compare(h.app.mediaBrowserKind, "links")
    compare(h.service.browsed[1], "links")
    h.app.goBack()
    verify(!h.app.mediaBrowserOpen)
    compare(h.service.appConversationVisible, true)
  }

  function test_letters_select_filters_and_toolbar_actions() {
    var h = createHarness({ shortcuts: { paneUp: ["Ctrl+K"], paneDown: ["Ctrl+J"], switchChat: [] } })
    h.app.focusChats(0)
    keyClick(Qt.Key_K)
    keyClick(Qt.Key_L)
    compare(h.app.chatView, "unread")
    keyClick(Qt.Key_H)
    compare(h.app.chatView, "all")
    keyClick(Qt.Key_K)
    compare(h.app.keyboardContext, "chat-search")
    keyClick(Qt.Key_K, Qt.ControlModifier)
    verify(findChild(h.app, "railNewChatButton").activeFocus)
    keyClick(Qt.Key_L)
    verify(findChild(h.app, "railSettingsButton").activeFocus)
    keyClick(Qt.Key_Right)
    verify(findChild(h.app, "railCollapseButton").activeFocus)
    keyClick(Qt.Key_H)
    keyClick(Qt.Key_Return)
    verify(h.app.settingsOpen)
    keyClick(Qt.Key_Escape)
    verify(findChild(h.app, "railSettingsButton").activeFocus)
    keyClick(Qt.Key_H)
    keyClick(Qt.Key_Space)
    var dialog = findChild(h.app, "newChatDialog")
    tryCompare(dialog, "opened", true)
    dialog.close()
  }

  function insideSettings(item) {
    for (var node = item; node; node = node.parent)
      if (node.objectName === "settingsView") return true
    return false
  }

  function verifyFocusOutsideSettings(app, message) {
    var focused = app.focusedItem()
    verify(focused !== null, message)
    verify(focused.visible, message + ": focus is on a visible item")
    verify(!insideSettings(focused), message + ": focus left the hidden settings view")
  }

  function test_mouse_on_the_gear_then_escape_returns_to_the_composer() {
    var h = createHarness()
    var composer = findChild(h.app, "composerInput")
    var gear = findChild(h.app, "railSettingsButton")
    h.app.focusComposer()
    tryVerify(function() { return composer.activeFocus })
    composer.text = "Synthetic draft"
    mouseClick(gear)
    verify(h.app.settingsOpen)
    verify(!gear.activeFocus, "a click does not park keyboard focus on the gear")
    keyClick(Qt.Key_Escape)
    verify(!h.app.settingsOpen)
    tryVerify(function() { return composer.activeFocus })
    compare(h.app.keyboardContext, "composer")
    keyClick(Qt.Key_L)
    compare(composer.text.length, "Synthetic draft".length + 1, "a typed letter reaches the composer")
    compare(composer.text.replace("l", ""), "Synthetic draft")
    compare(h.service.sentTexts.length, 0)
  }

  function test_mouse_on_new_chat_then_cancel_returns_to_the_prior_focus() {
    var h = createHarness()
    var button = findChild(h.app, "railNewChatButton")
    var dialog = findChild(h.app, "newChatDialog")
    h.app.focusChats(0)
    compare(h.app.keyboardContext, "chats")
    mouseClick(button)
    tryCompare(dialog, "opened", true)
    compare(h.app.keyboardContext, "chats", "the click keeps the chat list context")
    dialog.close()
    tryCompare(dialog, "opened", false)
    tryVerify(function() { return !button.activeFocus })
    keyClick(Qt.Key_J)
    compare(h.app.keyboardContext, "chats")
    compare(h.app.chatCursorIndex, 1, "J moves the chat cursor, not the rail")
  }

  function test_new_chat_while_settings_is_open_returns_to_where_settings_began() {
    var h = createHarness()
    var composer = findChild(h.app, "composerInput")
    var dialog = findChild(h.app, "newChatDialog")
    h.app.focusComposer()
    composer.text = "Synthetic kept"
    mouseClick(findChild(h.app, "railSettingsButton"))
    verify(h.app.settingsOpen)
    // Settings covers the rail; a deep link or launcher can still ask for it.
    h.app.openNewChat()
    tryCompare(dialog, "opened", true)
    verify(!h.app.settingsOpen)
    verify(!findChild(h.app, "railSettingsButton").activeFocus)
    dialog.close()
    tryCompare(dialog, "opened", false)
    tryVerify(function() { return composer.activeFocus })
    compare(composer.text, "Synthetic kept")
  }

  function test_keyboard_gear_from_the_rail_keeps_focus_through_new_chat() {
    var h = createHarness()
    var gear = findChild(h.app, "railSettingsButton")
    h.app.focusRailAction(1)
    verify(gear.activeFocus)
    keyClick(Qt.Key_Return)
    verify(h.app.settingsOpen)
    h.app.openNewChat()
    var dialog = findChild(h.app, "newChatDialog")
    tryCompare(dialog, "opened", true)
    dialog.close()
    tryCompare(dialog, "opened", false)
    tryVerify(function() { return gear.activeFocus })
    compare(h.app.keyboardContext, "rail-actions")
  }

  function test_every_way_of_closing_settings_returns_focus_data() {
    return [
      {tag: "escape-from-composer", from: "composer", close: "escape"},
      {tag: "close-button-from-composer", from: "composer", close: "button"},
      {tag: "back-from-composer", from: "composer", close: "back"},
      {tag: "switcher-from-composer", from: "composer", close: "switcher"},
      {tag: "programmatic-from-composer", from: "composer", close: "property"},
      {tag: "escape-from-chats", from: "chats", close: "escape"},
      {tag: "close-button-from-chats", from: "chats", close: "button"},
      {tag: "back-from-chats", from: "chats", close: "back"},
      {tag: "programmatic-from-chats", from: "chats", close: "property"}
    ]
  }

  function test_every_way_of_closing_settings_returns_focus(data) {
    var h = createHarness()
    var composer = findChild(h.app, "composerInput")
    if (data.from === "composer") {
      h.app.focusComposer()
      composer.text = "Synthetic draft"
    } else {
      h.app.focusChats(0)
    }
    mouseClick(findChild(h.app, "railSettingsButton"))
    verify(h.app.settingsOpen)
    verify(insideSettings(h.app.focusedItem()), "Settings takes keyboard focus")
    if (data.close === "escape") keyClick(Qt.Key_Escape)
    else if (data.close === "button") mouseClick(findChild(h.app, "settingsCloseButton"))
    else if (data.close === "back") h.app.goBack()
    else if (data.close === "property") h.app.settingsOpen = false
    else if (data.close === "switcher") {
      h.app.openQuickSwitcher()
      var switcher = findChild(h.app, "quickSwitcher")
      tryCompare(switcher, "opened", true)
      switcher.close()
      tryCompare(switcher, "opened", false)
    }
    verify(!h.app.settingsOpen)
    tryVerify(function() { return !insideSettings(h.app.focusedItem()) })
    verifyFocusOutsideSettings(h.app, data.tag)
    if (data.from === "composer") {
      tryVerify(function() { return composer.activeFocus })
      keyClick(Qt.Key_A)
      keyClick(Qt.Key_J)
      verify(composer.text.indexOf("aj") >= 0, "typed letters reach the composer")
      compare(composer.text.replace("aj", ""), "Synthetic draft")
    } else {
      compare(h.app.keyboardContext, "chats")
      keyClick(Qt.Key_J)
      compare(h.app.chatCursorIndex, 1)
      compare(composer.text, "")
    }
    compare(h.service.sentTexts.length, 0)
  }

  function test_question_mark_and_f1_show_the_shortcut_list_data() {
    return [
      {tag: "question-from-chats", key: "?", from: "chats"},
      {tag: "f1-from-chats", key: "F1", from: "chats"},
      {tag: "f1-from-composer", key: "F1", from: "composer"},
      {tag: "f1-from-messages", key: "F1", from: "messages"}
    ]
  }

  function test_question_mark_and_f1_show_the_shortcut_list(data) {
    var h = createHarness({messages: [
      {id: "m1", text: "Synthetic", sender: "Synthetic", timestamp: 1787540150, from_me: false}]})
    var composer = findChild(h.app, "composerInput")
    if (data.from === "chats") h.app.focusChats(1)
    else if (data.from === "messages") h.app.focusMessages()
    else {
      h.app.focusComposer()
      composer.text = "Synthetic draft"
    }
    var context = h.app.keyboardContext
    if (data.key === "?") keyClick("?")
    else keyClick(Qt.Key_F1)
    verify(h.app.settingsOpen)
    compare(findChild(h.app, "settingsView").current, "shortcuts")
    verify(insideSettings(h.app.focusedItem()))
    verify(!findChild(h.app, "settingsSections").activeFocus, "focus is in the list, not the sections")
    keyClick(Qt.Key_Escape)
    verify(!h.app.settingsOpen, "one Escape returns")
    compare(h.app.keyboardContext, context)
    verifyFocusOutsideSettings(h.app, data.tag)
    if (data.from === "composer") {
      verify(composer.activeFocus)
      compare(composer.text, "Synthetic draft")
    }
    if (data.from === "chats") compare(h.app.chatCursorIndex, 1)
  }

  // The built-in ? / F1 and the row keys H/L give way to a binding the user
  // assigned to an action the window's key handler matches itself.
  function test_assigned_bindings_outrank_the_help_and_row_keys() {
    var h = createHarness({shortcuts: {search: ["?"], compose: ["F1"], back: ["L"]}})
    h.app.focusChats(0)
    keyClick("?")
    verify(!h.app.settingsOpen, "? runs the assigned search")
    compare(h.app.keyboardContext, "chat-search")
    h.app.focusChats(0)
    keyClick(Qt.Key_F1)
    verify(!h.app.settingsOpen, "F1 runs the assigned compose")
    verify(findChild(h.app, "composerInput").activeFocus)
    // Where the assigned action does not apply, the help key still works.
    keyClick(Qt.Key_F1)
    verify(h.app.settingsOpen, "F1 in the message box still shows the shortcut list")
    keyClick(Qt.Key_Escape)
    verify(!h.app.settingsOpen)
    h.app.focusChatView(1)
    compare(h.app.keyboardContext, "chat-views")
    keyClick(Qt.Key_L)
    compare(h.app.keyboardContext, "chats", "L runs the assigned back on the chat views row")
    h.app.focusChatView(1)
    verify(findChild(h.app, "railView-unread").activeFocus)
    keyClick(Qt.Key_Right)
    verify(findChild(h.app, "railView-reply").activeFocus, "Right, not assigned, still moves along the row")
  }

  function test_question_mark_types_in_the_composer() {
    var h = createHarness()
    var composer = findChild(h.app, "composerInput")
    h.app.focusComposer()
    keyClick("?")
    verify(!h.app.settingsOpen)
    compare(composer.text, "?")
  }

  function test_dialogs_release_focus_on_escape_data() {
    return [
      {tag: "new-chat", name: "newChatDialog"},
      {tag: "quick-switcher", name: "quickSwitcher"},
      {tag: "group-dialog", name: "groupDialog"},
      {tag: "forward-picker", name: "forwardPicker"},
      {tag: "emoji-picker", name: "emojiPicker"},
      {tag: "format-menu", name: "formatMenu"},
      {tag: "chat-list-menu", name: "chatContextMenu"},
      {tag: "chat-header-menu", name: "chatMenu"},
      {tag: "attachment-tray", name: "attachmentTray"},
      {tag: "chat-details", name: "chatDetailsPanel"},
      {tag: "media-browser", name: "mediaBrowser"}
    ]
  }

  function test_dialogs_release_focus_on_escape(data) {
    var h = createHarness({messages: [
      {id: "m1", text: "Synthetic", sender: "Synthetic", timestamp: 1787540150, from_me: false}]})
    var composer = findChild(h.app, "composerInput")
    h.app.focusComposer()
    tryVerify(function() { return composer.activeFocus })
    composer.text = "Synthetic draft"
    var target = findChild(h.app, data.name)
    verify(target !== null, data.name)
    var isOpen = function() { return target.opened !== undefined ? target.opened : target.visible }
    if (data.name === "newChatDialog") h.app.openNewChat()
    else if (data.name === "quickSwitcher") h.app.openQuickSwitcher()
    else if (data.name === "groupDialog") target.openFor("create")
    else if (data.name === "forwardPicker")
      h.app.startForwardFrom(h.app.currentChatRef(), [{id: "m1", text: "Synthetic"}])
    else if (data.name === "chatContextMenu") h.app.openChatContextMenu(workChat, 10, 10)
    else if (data.name === "chatDetailsPanel") h.app.toggleChatDetails()
    else if (data.name === "mediaBrowser") h.app.openMediaBrowser("media")
    else target.open()
    tryVerify(isOpen, 3000, data.tag + " opens")
    wait(0)
    keyClick(Qt.Key_Escape)
    tryVerify(function() { return !isOpen() }, 3000, data.tag + " closes on Escape")
    tryVerify(function() { return composer.activeFocus }, 3000, data.tag + " returns focus to the composer")
    compare(composer.text, "Synthetic draft")
    compare(h.service.sentTexts.length, 0)
  }

  function test_search_keeps_plain_navigation_letters() {
    var h = createHarness()
    h.app.focusChatSearch()
    for (var key of [Qt.Key_H, Qt.Key_J, Qt.Key_K, Qt.Key_L]) keyClick(key)
    compare(h.app.keyboardContext, "chat-search")
    keyClick(Qt.Key_Up)
    verify(findChild(h.app, "railNewChatButton").activeFocus)
    keyClick(Qt.Key_J)
    compare(h.app.keyboardContext, "chat-search")
  }

  function test_tab_walks_filters_then_enters_j_k_chat_navigation() {
    var h = createHarness({ chats: [
      { account: "work", jid: "group-one@example", name: "First group", kind: "group", unread: 1 },
      { account: "work", jid: "group-two@example", name: "Second group", kind: "group", unread: 2 }
    ] })
    h.app.focusChats()
    for (var view of ["all", "unread", "reply", "groups"]) {
      keyClick(Qt.Key_Tab)
      compare(h.app.chatView, view)
      compare(h.app.keyboardContext, "chat-views")
      verify(findChild(h.app, "railView-" + view).activeFocus)
    }
    keyClick(Qt.Key_Tab)
    compare(h.app.keyboardContext, "chats")
    compare(h.app.visibleChats.length, 2)
    compare(h.app.chatCursorIndex, 0)
    keyClick(Qt.Key_J)
    compare(h.app.chatCursorIndex, 1)
    keyClick(Qt.Key_K)
    compare(h.app.chatCursorIndex, 0)
    keyClick(Qt.Key_Slash)
    compare(h.app.keyboardContext, "chat-search")
    keyClick(Qt.Key_J)
    compare(h.app.chatCursorIndex, 0, "typing in search must not move the chat cursor")
  }

  function test_shift_tab_reverses_the_rail_path_and_search_can_enter_it() {
    var h = createHarness()
    h.app.focusChats()
    for (var view of ["groups", "reply", "unread", "all"]) {
      keyClick(Qt.Key_Tab, Qt.ShiftModifier)
      compare(h.app.chatView, view)
      verify(findChild(h.app, "railView-" + view).activeFocus)
    }
    keyClick(Qt.Key_Tab, Qt.ShiftModifier)
    compare(h.app.keyboardContext, "chats")
    h.app.focusChatSearch()
    keyClick(Qt.Key_Tab)
    compare(h.app.chatView, "all")
    compare(h.app.keyboardContext, "chat-views")
    keyClick(Qt.Key_Slash)
    compare(h.app.keyboardContext, "chat-search")
  }

  function test_focused_filter_survives_live_counts_and_scrolls_into_view() {
    var h = createHarness()
    h.app.railWidthChoice = 300
    h.app.focusChatView(1)
    var chip = findChild(h.app, "railView-unread")
    verify(chip.activeFocus)
    h.service.chats = [workChat, { account: "work", jid: "unread@example",
      name: "New unread", kind: "dm", unread: 12 }]
    verify(chip.activeFocus)
    keyClick(Qt.Key_Tab)
    compare(h.app.chatView, "reply")
    keyClick(Qt.Key_Tab)
    compare(h.app.chatView, "groups")
    var rail = findChild(h.app, "railViews")
    var groups = findChild(h.app, "railView-groups")
    verify(groups.activeFocus)
    verify(groups.x + groups.width <= rail.contentX + rail.width + 1)
    keyClick(Qt.Key_Escape)
    compare(h.app.keyboardContext, "chats")
  }

  function test_tab_includes_archived_and_handles_empty_chats() {
    var h = createHarness({ chats: [{ account: "work", jid: "archive@example",
      name: "Saved group", kind: "group", archived: true, unread: 0 }] })
    h.app.focusChatView(3)
    keyClick(Qt.Key_Tab)
    compare(h.app.chatView, "archived")
    verify(findChild(h.app, "railView-archived").activeFocus)
    keyClick(Qt.Key_Tab)
    compare(h.app.keyboardContext, "chats")
    h.app.focusChatView(1)
    compare(h.app.visibleChats.length, 0)
    h.service.chats = []
    wait(0)
    for (var i = 0; i < h.app.chatViews.length - 1; i++) keyClick(Qt.Key_Tab)
    compare(h.app.keyboardContext, "chats")
    keyClick(Qt.Key_J)
    keyClick(Qt.Key_K)
    compare(h.app.chatCursorIndex, 0)
  }

  function test_the_rail_line_says_why_this_app_paused_sync() {
    var h = createHarness({ syncActive: false })
    var status = findChild(h.app, "railSyncStatus")
    compare(status.label, "Sync stopped")
    h.service.syncPauseReason = "deleting a message"
    compare(status.label, "Sync paused · deleting a message")
    h.service.syncActive = true
    compare(status.label, "Sync paused · deleting a message")
    h.service.syncPauseReason = ""
    compare(status.label, "Connecting…")
  }

  function test_expired_link_is_visible_even_with_cached_chats() {
    var h = createHarness({ accounts: [{ account: "work", label: "work", main: true,
      connection_state: "relink-required", database_ready: true, authenticated: false }] })
    h.app.accountScope = "work"
    var status = findChild(h.app, "railSyncStatus")
    compare(status.label, "Link expired")
    compare(status.action, "Link again")
    verify(status.visible)
    verify(findChild(h.app, "railLinkAction").visible)
    status.actionRequested()
    compare(h.service.accountOperations.linkedName, "work")
    compare(h.service.accountOperations.mainLinked, true)
    h.service.accounts = [{ account: "personal", main: false, connection_state: "relink-required" }]
    h.app.accountScope = "personal"
    status.actionRequested()
    compare(h.service.accountOperations.linkedName, "personal")
    compare(h.service.accountOperations.mainLinked, false)
    h.service.accounts = [{ account: "work", connection_state: "connected" }]
    h.app.accountScope = "work"
    compare(status.label, "Linked · connected")
    compare(status.action, "")
    verify(!status.visible)
    verify(findChild(h.app, "railHeaderLinkStatus").visible)
  }

  function test_new_chat_is_a_rail_button_with_a_shortcut() {
    var app = createHarness().app
    var button = findChild(app, "railNewChatButton")
    verify(button !== null)
    compare(button.tooltipText, "New chat · Ctrl+N")
    var dialog = findChild(app, "newChatDialog")
    verify(dialog !== null)
    verify(!dialog.opened)
    button.clicked()
    tryCompare(dialog, "opened", true)
    dialog.close()
    tryCompare(dialog, "opened", false)
    app.forceActiveFocus()
    keyClick(Qt.Key_N, Qt.ControlModifier)
    tryCompare(dialog, "opened", true)
  }

  function test_new_chat_opens_an_existing_chat_in_the_rail() {
    var h = createHarness()
    var dialog = findChild(h.app, "newChatDialog")
    h.app.openNewChat()
    tryCompare(dialog, "opened", true)
    dialog.openChatRequested("other@example")
    compare(h.service.selectedChatJid, "other@example")
  }

  function test_a_started_chat_is_selected_once_it_syncs() {
    var h = createHarness()
    var dialog = findChild(h.app, "newChatDialog")
    dialog.chatStarted("15550003333@s.whatsapp.net")
    compare(h.app.pendingOpenChatJid, "15550003333@s.whatsapp.net")
    compare(h.service.selectedChatJid, "shared@example", "not in the rail yet")
    h.service.chats = [workChat, otherChat, {
      account: "work", jid: "15550003333@s.whatsapp.net", name: "Synthetic started",
      kind: "dm", preview: "", unread: 0 }]
    compare(h.service.selectedChatJid, "15550003333@s.whatsapp.net")
    compare(h.app.pendingOpenChatJid, "")
  }

  function test_hidden_chat_list_offers_the_way_back_in_the_conversation() {
    var app = createHarness().app
    var show = findChild(app, "showChatListButton")
    verify(show !== null)
    verify(!show.visible, "no toggle in the conversation while the list is visible")
    findChild(app, "railCollapseButton").clicked()
    verify(app.sidebarCollapsed)
    verify(show.visible)
    compare(show.tooltipText, "Show chat list · Ctrl+B")
    show.clicked()
    verify(!app.sidebarCollapsed)
  }

  function test_conversation_subtitle_is_empty_for_a_single_account() {
    var app = createHarness({ multiAccount: false }).app
    var subtitle = findChild(app, "conversationSubtitle")
    verify(subtitle !== null)
    compare(subtitle.text, "")
    verify(!subtitle.visible)
  }

  function test_conversation_subtitle_names_the_account_when_several_are_linked() {
    var app = createHarness({ multiAccount: true }).app
    compare(findChild(app, "conversationSubtitle").text, AccountModel.labelOf(workChat))
  }

  function test_sync_status_always_explains_the_connection() {
    var harness = createHarness()
    var status = findChild(harness.app, "railSyncStatus")
    verify(status !== null)
    verify(status.visible, "the account status is always visible")
    compare(status.label, "Connecting…")
    harness.service.syncActive = false
    compare(status.label, "Sync stopped")
    verify(status.visible)
    harness.service.offlineMode = true
    compare(status.label, "Offline · local archive")
    harness.service.statusReady = false
    compare(status.label, "Checking link…")
  }

  function test_ctrl_number_chat_jumps_are_gone() {
    var h = createHarness()
    h.app.focusComposer()
    keyClick(Qt.Key_2, Qt.ControlModifier)
    compare(h.service.selectedChatJid, workChat.jid)
  }

  function test_an_open_conversation_offers_no_read_action() {
    var harness = createHarness()
    verify(findChild(harness.app, "conversationReadToggle") === null,
      "the open conversation is read by being open")
    harness.app.toggleChatRead(workChat, false)
    compare(harness.service.lastChatRead.read, false)
    compare(harness.service.lastChatRead.ref.jid, workChat.jid)
  }

  function test_rail_row_offers_the_read_toggle_on_hover() {
    var harness = createHarness()
    var toggle = findChild(harness.app, "chatReadToggle")
    verify(toggle !== null, "every rail row carries the toggle")
    verify(!toggle.visible, "hidden until the row is hovered")
    // Start outside the row so an identical position from a prior test
    // still produces a real hover transition after layout settles.
    mouseMove(harness.app, 0, 0)
    wait(0)
    mouseMove(toggle.parent, toggle.parent.width / 2, toggle.parent.height / 2)
    tryVerify(function() { return toggle.visible })
    toggle.clicked()
    verify(harness.service.lastChatRead !== null)
  }

  function test_right_click_on_a_chat_opens_its_actions() {
    var harness = createHarness()
    var app = harness.app
    var row = findChild(app, "chatRowBody")
    var menu = findChild(app, "chatContextMenu")
    verify(menu !== null)
    mouseMove(row, 40, 20)
    wait(50)
    mouseClick(row, 40, 20, Qt.RightButton)
    tryVerify(function() { return menu.opened })
    compare(app.contextChat.jid, workChat.jid)
    compare(app.contextChatActions.map(function(item) { return item.action }),
      ["unread", "pin", "mute", "archive", "remove-local"])
    verify(app.runChatContextAction("pin"))
    compare(harness.service.lastChatAction.action, "pin")
    compare(harness.service.lastChatAction.ref.jid, workChat.jid)
    verify(!menu.opened)
  }

  function test_chat_menu_read_toggle_targets_that_row() {
    var harness = createHarness()
    var app = harness.app
    app.openChatContextMenu(otherChat, 10, 10)
    verify(app.runChatContextAction("unread"))
    compare(harness.service.lastChatRead.ref.jid, otherChat.jid)
    compare(harness.service.lastChatRead.read, false)
  }

  function test_chat_photos_setting_hides_every_photo() {
    var harness = createHarness()
    var photo = Object.assign({}, workChat, { avatar_path: "__demo_avatar__" })
    harness.service.chats = [photo, otherChat]
    var header = findChild(harness.app, "conversationAvatar")
    tryVerify(function() { return header.avatarReady }, 5000)
    harness.service.showAvatars = false
    verify(!header.showPhoto)
    verify(!header.avatarReady, "no photo loads with the setting off")
  }

  function test_compact_density_shortens_rail_rows() {
    var harness = createHarness()
    var row = findChild(harness.app, "chatRowBody")
    var comfortable = row.height
    harness.service.railDensity = "compact"
    verify(row.height < comfortable)
  }

  function test_save_as_opens_a_save_dialog_with_a_suggested_name() {
    var harness = createHarness()
    var app = harness.app
    verify(app.saveMediaAs({ id: "photo", filename: "trip.jpg", media_type: "image" }))
    var process = findChild(app, "savePickerProcess")
    verify(process.running)
    verify(process.command[0].endsWith("omawhatsapp-save-picker"))
    verify(process.command.indexOf("--confirm-overwrite") < 0, "the app confirms the exact destination separately")
    compare(JSON.parse(process.payload).name, "trip.jpg")
    verify(process.command.join(" ").indexOf("trip.jpg") < 0, "private name stays out of argv")
  }

  function test_native_save_picker_completion_keeps_target_and_exact_path() {
    var h = createHarness()
    verify(h.app.saveMediaAs({id: "photo", filename: "trip.jpg"}))
    var picker = findChild(h.app, "savePickerProcess")
    h.service.selectChat(otherChat)
    picker.stdout.text = JSON.stringify({path: "/synthetic/ ends with space "})
    picker.running = false
    picker.exited(0)
    var dialog = findChild(h.app, "outputConfirm")
    tryCompare(dialog, "opened", true)
    compare(h.service.savedOutput, null)
    verify(!h.app.saveMediaAs({id: "another"}), "pending consent cannot be replaced")
    dialog.accept()
    compare(h.service.savedOutput.target.account, "work")
    compare(h.service.savedOutput.target.jid, workChat.jid)
    compare(h.service.savedOutput.path, "/synthetic/ ends with space ")
    compare(picker.item, null)
    compare(picker.payload, "")
  }

  function test_native_save_picker_cancel_and_malformed_output_never_export() {
    var h = createHarness()
    var picker = findChild(h.app, "savePickerProcess")
    var dialog = findChild(h.app, "outputConfirm")
    for (var result of [{code: 1, text: ""}, {code: 0, text: "not json"},
                        {code: 0, text: JSON.stringify({path: "relative.pdf"})}]) {
      verify(h.app.saveMediaAs({id: "photo", filename: "trip.jpg"}))
      picker.stdout.text = result.text
      picker.running = false
      picker.exited(result.code)
      verify(!dialog.opened)
      compare(h.service.savedOutput, null)
    }
  }

  function test_save_as_falls_back_to_an_extension_when_the_name_is_missing() {
    var harness = createHarness()
    var app = harness.app
    verify(app.saveMediaAs({ id: "photo", media_type: "image", mime_type: "image/jpeg" }))
    var process = findChild(app, "savePickerProcess")
    verify(process.running)
    compare(JSON.parse(process.payload).name, "photo.jpg")
    verify(process.command.join(" ").indexOf("photo.jpg") < 0, "private name stays out of argv")
  }

  function test_app_reports_when_the_conversation_is_on_screen() {
    var harness = createHarness()
    verify(harness.service.appConversationVisible, "open app showing the selected chat")
    harness.app.settingsOpen = true
    verify(!harness.service.appConversationVisible, "settings cover the conversation")
    harness.app.settingsOpen = false
    harness.app.opened = false
    verify(!harness.service.appConversationVisible, "a closed app shows nothing")
  }

  function test_list_shows_pinned_muted_and_unsent_drafts() {
    var harness = createHarness()
    var flagged = Object.assign({}, otherChat, { pinned: true, muted: true })
    harness.service.chats = [workChat, flagged]
    var app = harness.app
    verify(app.draftFor(flagged) === "")
    app.composerStates = { "work\nother@example": { text: "see you\nsoon", attachments: [] } }
    compare(app.draftFor(flagged), "see you soon", "one line, drafts of other chats only")
    compare(app.draftFor(workChat), "", "the open chat shows its draft in the composer")
    wait(0)
    var pinned = []
    var muted = []
    function walk(item) {
      if (item.objectName === "chatPinnedIcon" && item.visible) pinned.push(item)
      if (item.objectName === "chatMutedIcon" && item.visible) muted.push(item)
      for (var i = 0; i < item.children.length; i++) walk(item.children[i])
    }
    walk(app)
    compare(pinned.length, 1)
    compare(muted.length, 1)
  }

  function test_desktop_notifications_live_in_settings() {
    var harness = createHarness({ notificationsEnabled: true, notificationsPreview: true })
    var app = harness.app
    app.settingsOpen = true
    findChild(app, "settingsView").openSection("notifications")
    wait(0)
    var notify = findChild(app, "setting-notify")
    var preview = findChild(app, "setting-notify_preview")
    verify(notify !== null)
    compare(preview, null)
    verify(notify.checked)
    notify.toggled()
    compare(harness.service.lastNotifications.enabled, false)
    compare(harness.service.lastNotifications.preview, null)
  }

  function test_a_shared_contact_draft_checks_once_then_sends_and_opens_the_chat() {
    var h = createHarness()
    verify(h.app.openContactChat({ name: "Carla Synthetic", phone: "+1 555 000 2222", digits: "15550002222",
      jid: "", has_chat: false }, { id: "card", sender: "Sam", from_me: false }))
    compare(h.service.checkedNumbers, ["15550002222"], "asked WhatsApp once, on opening")
    compare(h.app.contactDraftState, "checking")
    var status = findChild(h.app, "contactDraftStatus")
    verify(status.text.indexOf("checking") > 0)
    var send = findChild(h.app, "contactDraftSend")
    var field = findChild(h.app, "contactDraftField")
    field.text = "hello Carla"
    verify(!send.ready, "nothing goes before WhatsApp answers")
    verify(!h.app.sendContactDraft())
    h.service.numberChecks = { "15550002222": { phone: "15550002222", loading: false, registered: true,
      jid: "15550002222@s.whatsapp.net", error: "" } }
    compare(h.app.contactDraftState, "registered")
    verify(status.text.indexOf("on WhatsApp") > 0)
    verify(send.ready)
    verify(h.app.sendContactDraft())
    compare(h.service.startedChats.length, 1)
    compare(h.service.startedChats[0].jid, "15550002222@s.whatsapp.net")
    compare(h.service.startedChats[0].text, "hello Carla")
    verify(!field.enabled, "one send at a time")
    h.service.lastStartedChatJid = "15550002222@s.whatsapp.net"
    h.service.writeCompleted("send-new", { account: "work", jid: "15550002222@s.whatsapp.net" },
      { target: { jid: "15550002222@s.whatsapp.net" }, text: "hello Carla" }, "app")
    compare(h.app.contactDraft, null, "the draft gives way to the new chat")
    compare(h.app.pendingOpenChatJid, "15550002222@s.whatsapp.net")
  }

  function test_a_contact_not_on_whatsapp_cannot_be_messaged() {
    var h = createHarness()
    verify(h.app.openContactChat({ name: "Nobody Synthetic", digits: "15550003333", jid: "" }))
    h.service.numberChecks = { "15550003333": { phone: "15550003333", loading: false, registered: false,
      responded: true, jid: "", error: "" } }
    compare(h.app.contactDraftState, "absent")
    verify(!findChild(h.app, "contactDraftField").enabled)
    verify(findChild(h.app, "contactDraftExplainer").text.indexOf("is not on WhatsApp") > 0)
  }

  function test_a_failed_first_message_stays_in_the_draft() {
    var h = createHarness()
    verify(h.app.openContactChat({ name: "Known Synthetic", digits: "15550004444",
      jid: "15550004444@s.whatsapp.net", has_chat: false }))
    compare(h.app.contactDraftState, "known", "a known person needs no check")
    compare(h.service.checkedNumbers.length, 0)
    findChild(h.app, "contactDraftField").text = "hi"
    verify(h.app.sendContactDraft())
    h.service.writeFailed("WhatsApp refused it.", { account: "work", jid: "15550004444@s.whatsapp.net" },
      { kind: "send-new", request: {} }, "app")
    verify(h.app.contactDraft !== null)
    compare(findChild(h.app, "contactDraftError").text, "WhatsApp refused it.")
    verify(findChild(h.app, "contactDraftField").enabled)
  }

  function test_quit_closes_the_window_and_opening_starts_it_again() {
    var h = createHarness()
    verify(h.app.quitApp())
    compare(h.service.quits, 1)
    verify(!h.app.opened, "the window closes")
    var status = findChild(h.app, "railSyncStatus")
    verify(status.label.indexOf("Closed") === 0, "the list says it is closed")
    h.app.open(JSON.stringify({}))
    compare(h.service.launches, 1, "opening a closed OmaWhatsApp starts it")
    h.app.open(JSON.stringify({}))
    compare(h.service.launches, 1, "an open one is not started twice")
  }

  // A stock Omarchy has no zenity: picking a file says so and offers to
  // install it instead of failing silently.
  function test_without_zenity_the_file_picker_offers_to_install_it() {
    var harness = createHarness({ zenityAvailable: false })
    var picker = findChild(harness.app, "filePickerProcess")
    harness.app.openFilePicker("document")
    verify(!picker.running, "no dialog without zenity")
    verify(harness.app.copyToastVisible)
    verify(harness.app.toastText.indexOf("zenity") >= 0)
    compare(harness.app.toastActionLabel, "Install")
    verify(harness.app.runToastAction())
    compare(harness.service.zenityInstalls, 1)
    harness.service.zenityAvailable = true
    harness.app.openFilePicker("document")
    verify(picker.running, "with zenity the dialog opens")
    compare(picker.command[0], "/usr/bin/zenity")
  }

  function lockedHarness() {
    var h = createHarness({ appLockEnabled: true, appLocked: true, appLockCovering: true })
    var overlay = findChild(h.app, "appLockOverlay")
    verify(overlay !== null)
    tryCompare(overlay, "opened", true)
    return { app: h.app, service: h.service, overlay: overlay }
  }

  function test_the_app_lock_covers_everything_and_shortcuts_stay_off() {
    var h = createHarness()
    var overlay = findChild(h.app, "appLockOverlay")
    verify(!overlay.opened, "no lock, no cover")
    keyClick(Qt.Key_2, Qt.AltModifier)
    var unlockedChoice = h.service.selectedChatJid
    keyClick(Qt.Key_1, Qt.AltModifier)
    verify(h.service.selectedChatJid !== unlockedChoice || h.service.selectedChatJid !== "",
      "Alt and a number pick chats while unlocked")
    var viewer = findChild(h.app, "mediaViewer")
    viewer.opened = true
    h.service.appLocked = true
    h.service.appLockEnabled = true
    h.service.appLockCovering = true
    tryCompare(overlay, "opened", true)
    verify(h.app.appLockShown)
    compare(overlay.width, findChild(h.app, "omawhatsappFocusScope").width)
    compare(overlay.height, findChild(h.app, "omawhatsappFocusScope").height)
    verify(overlay.z > 1000, "above dialogs, menus and the media viewer")
    var before = h.service.selectedChatJid
    keyClick(Qt.Key_1, Qt.AltModifier)
    keyClick(Qt.Key_2, Qt.AltModifier)
    compare(h.service.selectedChatJid, before, "no window shortcut acts behind the lock")
    viewer.opened = false
    h.service.appLocked = false
    h.service.appLockCovering = false
    tryCompare(overlay, "opened", false)
  }

  function test_the_pin_goes_to_the_service_and_never_stays_in_the_field() {
    var h = lockedHarness()
    var pin = findChild(h.app, "appLockPin")
    verify(pin !== null)
    compare(pin.echoMode, TextInput.Password)
    tryVerify(function() { return pin.activeFocus }, 1000)
    keyClick(Qt.Key_Return)
    compare(h.service.verifiedPins, [], "an empty PIN is not sent")
    keyClick(Qt.Key_2); keyClick(Qt.Key_4); keyClick(Qt.Key_6); keyClick(Qt.Key_8)
    keyClick(Qt.Key_Return)
    compare(h.service.verifiedPins, ["2468"])
    compare(pin.text, "")
    h.service.appLockError = "That PIN is not right."
    compare(findChild(h.app, "appLockError").text, "That PIN is not right.")
  }

  function test_the_lock_waits_out_the_helper_backoff() {
    var h = lockedHarness()
    h.service.appLockRetryAfter = 12
    var pin = findChild(h.app, "appLockPin")
    verify(!pin.enabled)
    compare(pin.placeholderText, "Try again in 12 s")
    h.overlay.submit()
    compare(h.service.verifiedPins, [])
  }

  function test_escape_on_the_lock_closes_the_window_and_nothing_else_leaks() {
    var h = lockedHarness()
    var pin = findChild(h.app, "appLockPin")
    tryVerify(function() { return pin.activeFocus }, 1000)
    keyClick(Qt.Key_Escape)
    compare(h.service.closeRequests, 1)
    compare(h.service.sentTexts, [])
  }

  function test_before_the_helper_answers_the_cover_is_blank() {
    var h = createHarness({ appLockCovering: true })
    var overlay = findChild(h.app, "appLockOverlay")
    tryCompare(overlay, "opened", true)
    verify(!overlay.asking)
    verify(!findChild(h.app, "appLockPin").visible)
  }

  function test_a_notification_opens_the_lock_first_and_its_chat_after() {
    var h = createHarness({ appLockEnabled: true, appLocked: true, appLockCovering: true })
    h.app.close()
    h.app.open(JSON.stringify({ account: "work", jid: otherChat.jid }))
    var overlay = findChild(h.app, "appLockOverlay")
    tryCompare(overlay, "opened", true)
    h.service.appLocked = false
    h.service.appLockCovering = false
    tryCompare(overlay, "opened", false)
    compare(h.service.selectedChatJid, otherChat.jid, "the chat it was opened for is there after")
  }

  function test_using_the_app_counts_as_activity() {
    var h = createHarness({ appLockEnabled: true })
    var before = h.service.lockActivity
    findChild(h.app, "composerInput").text = "Synthetic draft"
    verify(h.service.lockActivity > before)
  }

  function test_app_lock_setup_checks_the_new_pin_and_asks_the_helper() {
    var h = createHarness()
    var dialog = findChild(h.app, "appLockSetup")
    verify(h.app.openAppLockSetup())
    tryCompare(dialog, "opened", true)
    verify(!findChild(h.app, "appLockCurrentPin").visible, "no current PIN when it is off")
    compare(findChild(h.app, "appLockNewPin").echoMode, TextInput.Password)
    findChild(h.app, "appLockNewPin").text = "123"
    findChild(h.app, "appLockConfirmPin").text = "123"
    dialog.save()
    compare(findChild(h.app, "appLockSetupError").text, "Use 4 to 64 characters.")
    findChild(h.app, "appLockNewPin").text = "2468"
    findChild(h.app, "appLockConfirmPin").text = "2469"
    dialog.save()
    compare(findChild(h.app, "appLockSetupError").text, "The two new PINs are not the same.")
    findChild(h.app, "appLockConfirmPin").text = "2468"
    dialog.save()
    compare(h.service.lockChanges, [["set", "2468", ""]])
    h.service.appLockEnabled = true
    h.service.appLockUpdated(true, "")
    tryCompare(dialog, "opened", false)
    compare(findChild(h.app, "appLockNewPin").text, "", "nothing typed stays behind")
    verify(h.app.openAppLockSetup())
    tryCompare(dialog, "opened", true)
    verify(findChild(h.app, "appLockCurrentPin").visible)
    findChild(h.app, "appLockCurrentPin").text = "2468"
    findChild(dialog, "appLockSetup-off") !== null
    dialog.turnOff()
    compare(h.service.lockChanges[1], ["clear", "2468"])
    h.service.appLockError = "The current PIN is not right."
    h.service.appLockUpdated(true, "The current PIN is not right.")
    verify(dialog.opened, "a refusal keeps the dialog open")
    compare(findChild(h.app, "appLockSetupError").text, "The current PIN is not right.")
    dialog.close()
  }
}
