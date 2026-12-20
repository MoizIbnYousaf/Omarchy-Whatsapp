import QtQuick
import QtTest
import "../plugins/omawhatsapp" as Oma

// Every option in the settings view writes through the service call that owns
// it; demo mode writes nothing; the narrow layout shows sections, then a page.
TestCase {
  id: testCase
  name: "SettingsView"
  width: 1000
  height: 700
  visible: true
  when: windowShown

  Component {
    id: serviceComponent
    Item {
      property var shortcuts: ({})
      signal settingsCompleted()
      signal settingsFailed(string message)
      property bool settingsWriting: false
      property bool controlWriting: false
      property bool statusReady: true
      property bool offlineMode: false
      property bool multiAccount: false
      property bool senderReadReceipts: false
      property bool sendReadReceipts: true
      property bool readOnReply: true
      property bool enterSends: true
      property bool showAvatars: true
      property bool autoRefreshAvatars: true
      property bool autoDownloadMedia: true
      property bool notificationsEnabled: true
      property bool notificationsPreview: true
      property string notificationsContent: "generic"
      property bool notificationsSound: true
      property bool notifyAvailable: true
      property bool showUnreadCount: true
      property bool barIconStatus: true
      property int dropdownRows: 7
      property string railDensity: "comfortable"
      property var accounts: [{ account: "", label: "primary", authenticated: true, online: true, sync_active: true }]
      property var about: ({ app_version: "0.14.0", install_mode: "standalone", wacli_version: "0.18.3",
        stores: [{ account: "", label: "primary", database_bytes: 2097152, message_count: 42, media_bytes: 1048576, media_files: 3 }],
        avatar_cache_bytes: 4096 })
      property bool aboutLoading: false
      property var accountOperations: QtObject {
        property bool linkBusy: false
        property bool avatarBusy: false
        property string statusMessage: ""
        property int refreshes: 0
        property string linked: ""
        function refreshAvatars() { refreshes += 1; return true }
        function linkAccount(name) { linked = name; return true }
        function linkMainAccount(name) { linked = "main:" + name; return true }
      }
      property var calls: []
      function record(name, args) { calls = calls.concat([{ name: name, args: args }]) }
      function setPreference(key, value, account) {
        record("setPreference", account === undefined ? [key, value] : [key, value, account]); return true }
      function setNotifications(enabled, preview, sound, content, confirmed) {
        var args = [enabled, preview, sound === undefined ? null : sound]
        if (content !== undefined) args.push(content, confirmed === true)
        record("setNotifications", args); return true }
      function setAutoDownloadMedia(enabled) { record("setAutoDownloadMedia", [enabled]); return true }
      function setOnline(online, account) {
        record("setOnline", account === undefined ? [online] : [online, account]); return true }
      function unlinkAccount(name, confirm) { record("unlinkAccount", [name, confirm]); return true }
      property bool setupAgents: true
      property bool setupKnown: true
      property bool setupWriting: false
      property var lastTeardown: null
      property string pluginId: "io.github.moizibnyousaf.omawhatsapp"
      function runSetup(agents, replaceOriginal) { record("runSetup", [agents, replaceOriginal]); return true }
      function removeFromComputer() { record("removeFromComputer", []); return true }
      function removePlugin() { record("removePlugin", []); return true }
      property bool startAtLogin: true
      property string launcherState: "ok"
      property string launcherPath: "/synthetic/applications/io.github.moizibnyousaf.omawhatsapp.desktop"
      function quitApp() { record("quitApp", []); return true }
      property int aboutRequests: 0
      function refreshAbout() { aboutRequests += 1; return true }
    }
  }

  Component {
    id: appStub
    Item {
      property string demoTimeFormat: "auto"
      property string timeFormat: "auto"
      property int composerMaxLines: 6
      property int quits: 0
      function quitApp() { quits += 1; return true }
      property var shortcutOverrides: ({})
      function shortcutSequences(id) { return shortcutOverrides[id] || [] }
    }
  }

  Component {
    id: viewComponent
    Oma.SettingsView { width: 1000; height: 700 }
  }

  function create(extra) {
    var service = createTemporaryObject(serviceComponent, testCase)
    var app = createTemporaryObject(appStub, testCase)
    var props = { service: service, app: app }
    for (var key in (extra || {})) props[key] = extra[key]
    var view = createTemporaryObject(viewComponent, testCase, props)
    verify(view !== null)
    return { view: view, service: service, app: app }
  }

  function last(service) { return service.calls[service.calls.length - 1] }

  function test_navigate_sections_and_activate_a_setting_data() {
    return [{tag: "wide", narrow: false}, {tag: "narrow", narrow: true}]
  }

  function test_navigate_sections_and_activate_a_setting(data) {
    var h = create({ narrow: data.narrow })
    h.view.visible = false
    h.view.visible = true
    var list = findChild(h.view, "settingsSections")
    verify(list.activeFocus)
    keyClick(Qt.Key_J)
    keyClick(Qt.Key_L)
    compare(h.view.current, "notifications")
    var toggle = findChild(h.view, "setting-notify")
    verify(toggle.activeFocus)
    keyClick(Qt.Key_Space)
    compare(last(h.service).name, "setNotifications")
    keyClick(Qt.Key_J)
    h.service.notificationsSound = false
    verify(findChild(h.view, "settingChoice-notify_content-generic").activeFocus, "a settings refresh keeps keyboard focus")
    keyClick(Qt.Key_Up)
    verify(toggle.activeFocus)
    keyClick(Qt.Key_H)
    verify(list.activeFocus)
    compare(list.currentIndex, 1)
    keyClick(Qt.Key_K)
    keyClick(Qt.Key_Return)
    compare(h.view.current, "reading")
    keyClick(Qt.Key_Escape)
    verify(list.activeFocus)
  }

  function test_tab_stays_inside_settings_at_the_first_and_last_control() {
    var h = create()
    h.view.openSection("about")
    var close = findChild(h.view, "settingsCloseButton")
    close.forceActiveFocus()
    keyClick(Qt.Key_Tab, Qt.ShiftModifier)
    verify(findChild(h.view, "settingsSections").activeFocus)
    keyClick(Qt.Key_Tab)
    verify(close.activeFocus)
  }

  function test_editors_keep_navigation_letters_and_can_return_to_sections() {
    var h = create({ narrow: true })
    h.view.openSection("accounts")
    var editor = findChild(h.view, "settingsLinkName")
    editor.forceActiveFocus()
    for (var key of [Qt.Key_H, Qt.Key_J, Qt.Key_K, Qt.Key_L]) keyClick(key)
    compare(editor.text, "hjkl")
    keyClick(Qt.Key_Escape)
    verify(findChild(h.view, "settingsSections").activeFocus)
  }

  function test_pane_shortcuts_apply_only_when_the_user_assigns_them() {
    var h = create({ narrow: true })
    var list = findChild(h.view, "settingsSections")
    h.view.openSection("accounts")
    var editor = findChild(h.view, "settingsLinkName")
    editor.forceActiveFocus()
    // Unassigned by default: Ctrl+H is not claimed inside Settings.
    keyClick(Qt.Key_H, Qt.ControlModifier)
    verify(editor.activeFocus)
    verify(!list.activeFocus)
    h.app.shortcutOverrides = { panePrevious: ["Ctrl+H"], paneNext: ["Alt+Right"] }
    keyClick(Qt.Key_H, Qt.ControlModifier)
    verify(list.activeFocus, "a user's binding is honoured")
    keyClick(Qt.Key_Right, Qt.AltModifier)
    compare(h.view.current, "accounts")
    verify(!list.activeFocus)
  }

  function test_arrows_move_between_choice_chips_before_leaving_the_row() {
    var h = create()
    h.view.openSection("notifications")
    wait(0)
    var five = findChild(h.view, "settingChoice-dropdown_rows-5")
    var seven = findChild(h.view, "settingChoice-dropdown_rows-7")
    var nine = findChild(h.view, "settingChoice-dropdown_rows-9")
    verify(five !== null && seven !== null && nine !== null)
    five.forceActiveFocus()
    keyClick(Qt.Key_Right)
    verify(seven.activeFocus)
    keyClick(Qt.Key_Right)
    verify(nine.activeFocus)
    keyClick(Qt.Key_Left)
    verify(seven.activeFocus)
    keyClick(Qt.Key_Left)
    verify(five.activeFocus)
    keyClick(Qt.Key_Left)
    verify(findChild(h.view, "settingsSections").activeFocus, "Left at the first chip returns to the sections")
    compare(h.service.calls.length, 0, "moving between chips chooses nothing")
  }

  function test_someone_elses_launcher_is_explained_not_blocking() {
    var h = create()
    var notes = function() {
      return h.view.rowsFor("sync").filter(function(row) {
        return row.kind === "note" && String(row.text).indexOf("Apps menu entry") >= 0 })
    }
    compare(notes().length, 0)
    h.service.launcherState = "foreign"
    compare(notes().length, 1)
    verify(notes()[0].text.indexOf(h.service.launcherPath) >= 0)
    h.service.launcherState = "unavailable"
    compare(notes().length, 1)
    verify(notes()[0].text.indexOf("cannot be written") >= 0)
  }

  // The confirmation rows come and go under the keyboard. Focus must follow
  // them and stay in Settings, so J/K, Escape and Enter keep working.
  function test_popup_content_confirmation_keeps_keyboard_focus() {
    var h = create()
    h.view.visible = false
    h.view.visible = true
    h.view.openSection("notifications")
    var win = h.view.Window.window
    var inside = function() { return h.view.containsItem(h.view, win.activeFocusItem) }
    var sender = findChild(h.view, "settingChoice-notify_content-sender")
    sender.forceActiveFocus()
    var countBefore = h.view.rowsFor("notifications").length
    keyClick(Qt.Key_Return)
    compare(h.view.notifyContentConfirming, "sender")
    compare(h.view.rowsFor("notifications").length, countBefore, "the row count stays put")
    tryVerify(function() {
      var confirm = findChild(h.view, "setting-notify_content_confirm")
      return confirm !== null && confirm.activeFocus
    }, 1000, "the new confirmation takes keyboard focus")
    // J and K still move between the page's controls.
    keyClick(Qt.Key_J)
    verify(findChild(h.view, "setting-notify_content_cancel").activeFocus)
    keyClick(Qt.Key_Space)
    compare(h.view.notifyContentConfirming, "")
    compare(h.service.calls.length, 0)
    tryVerify(function() { return findChild(h.view, "settingChoice-notify_content-generic").activeFocus },
      1000, "Cancel returns focus to the current level")
    compare(findChild(h.view, "setting-notify_content_cancel"), null)
    // Again with Enter on the chip, then Show previews from the keyboard.
    keyClick(Qt.Key_Right)
    keyClick(Qt.Key_Right)
    verify(findChild(h.view, "settingChoice-notify_content-preview").activeFocus)
    keyClick(Qt.Key_Return)
    tryVerify(function() {
      var confirm = findChild(h.view, "setting-notify_content_confirm")
      return confirm !== null && confirm.activeFocus
    }, 1000)
    keyClick(Qt.Key_Space)
    compare(last(h.service).args, [null, null, null, "preview", true])
    tryVerify(function() { return findChild(h.view, "settingChoice-notify_content-preview").activeFocus },
      1000, "Show previews returns focus to the chosen level")
    verify(inside())
    // Escape still leaves the page, then closes Settings.
    var closed = 0
    h.view.closeRequested.connect(function() { closed += 1 })
    keyClick(Qt.Key_Escape)
    verify(findChild(h.view, "settingsSections").activeFocus)
    keyClick(Qt.Key_Escape)
    compare(closed, 1)
  }

  function test_popup_content_asks_before_showing_more_and_lowers_at_once() {
    var h = create()
    h.view.openSection("notifications")
    wait(0)
    var notify = function() {
      return h.view.rowsFor("notifications").filter(function(row) { return row.key === "notify" })[0]
    }
    verify(notify().subtitle.indexOf("hide chat names") >= 0)
    var sender = findChild(h.view, "settingChoice-notify_content-sender")
    verify(sender !== null)
    sender.chosenByUser()
    compare(JSON.stringify(h.service.calls), "[]", "showing more never writes without a yes")
    compare(h.view.notifyContentConfirming, "sender")
    wait(0)
    var cancel = findChild(h.view, "setting-notify_content_cancel")
    verify(cancel !== null)
    cancel.clicked()
    compare(h.view.notifyContentConfirming, "")
    compare(h.service.calls.length, 0)
    findChild(h.view, "settingChoice-notify_content-preview").chosenByUser()
    wait(0)
    var confirm = findChild(h.view, "setting-notify_content_confirm")
    compare(confirm.text, "Show previews")
    confirm.clicked()
    compare(last(h.service).name, "setNotifications")
    compare(last(h.service).args, [null, null, null, "preview", true])
    h.service.notificationsContent = "preview"
    verify(notify().subtitle.indexOf("start of the message") >= 0)
    // Lowering applies at once, with no confirmation.
    findChild(h.view, "settingChoice-notify_content-generic").chosenByUser()
    compare(last(h.service).args, [null, null, null, "generic", false])
    compare(h.view.notifyContentConfirming, "")
    // Leaving the section drops a pending confirmation.
    findChild(h.view, "settingChoice-notify_content-sender").chosenByUser()
    h.service.notificationsContent = "generic"
    findChild(h.view, "settingChoice-notify_content-sender").chosenByUser()
    compare(h.view.notifyContentConfirming, "sender")
    h.view.openSection("chats")
    compare(h.view.notifyContentConfirming, "")
  }

  function test_sections_cover_every_area() {
    var h = create()
    compare(h.view.sections.map(function(item) { return item.id }),
      ["reading", "notifications", "chats", "media", "sync", "accounts", "updates", "shortcuts", "about"])
    for (var i = 0; i < h.view.sections.length; i++)
      verify(h.view.rowsFor(h.view.sections[i].id).length > 0, h.view.sections[i].id)
  }

  function test_each_toggle_writes_through_its_owner() {
    var h = create()
    var cases = [
      ["reading", "send_read_receipts", "setPreference", ["send_read_receipts", false]],
      ["reading", "sender_read_receipts", "setPreference", ["sender_read_receipts", true]],
      ["reading", "read_on_reply", "setPreference", ["read_on_reply", false]],
      ["notifications", "notify", "setNotifications", [false, null, null]],
      ["notifications", "notify_sound", "setNotifications", [null, null, false]],
      ["notifications", "show_unread_count", "setPreference", ["show_unread_count", false]],
      ["notifications", "bar_icon_status", "setPreference", ["bar_icon_status", false]],
      ["chats", "enter_sends", "setPreference", ["enter_sends", false]],
      ["chats", "show_avatars", "setPreference", ["show_avatars", false]],
      ["media", "auto_download_media", "setAutoDownloadMedia", [false]],
      ["media", "auto_refresh_avatars", "setPreference", ["auto_refresh_avatars", false]],
      ["sync", "online", "setOnline", [false]],
      ["sync", "start_at_login", "setPreference", ["start_at_login", false]]
    ]
    for (var i = 0; i < cases.length; i++) {
      h.view.openSection(cases[i][0])
      wait(0)
      var toggle = findChild(h.view, "setting-" + cases[i][1])
      verify(toggle !== null, cases[i][1])
      toggle.toggled()
      compare(last(h.service).name, cases[i][2], cases[i][1])
      compare(last(h.service).args, cases[i][3], cases[i][1])
    }
  }

  function test_shortcut_editor_survives_save_busy_and_failure_transitions() {
    var h = create()
    h.view.openSection("shortcuts")
    wait(0)
    var editor = findChild(h.view, "shortcutSettings")
    verify(editor !== null)
    editor.edit("find", 0)
    editor.candidate = "Alt+F"
    verify(editor.save())
    h.service.settingsWriting = true
    wait(0)
    compare(findChild(h.view, "shortcutSettings"), editor)
    compare(editor.pending, true)
    h.service.settingsWriting = false
    h.service.settingsFailed("Synthetic save failure")
    wait(0)
    compare(findChild(h.view, "shortcutSettings"), editor)
    compare(editor.candidate, "Alt+F")
    compare(editor.error, "Synthetic save failure")
    compare(editor.editing, "find")
  }

  function test_sender_receipts_default_off_and_demo_does_not_write() {
    var h = create()
    var row = h.view.rowsFor("reading").filter(function(item) {
      return item.key === "sender_read_receipts"
    })[0]
    compare(row.checked, false)
    h.service.senderReadReceipts = true
    compare(h.view.rowsFor("reading").filter(function(item) {
      return item.key === "sender_read_receipts"
    })[0].checked, true)
    var demo = create({ demoMode: true })
    demo.view.openSection("reading")
    wait(0)
    findChild(demo.view, "setting-sender_read_receipts").toggled()
    compare(demo.service.calls.length, 0)
  }

  function test_choices_write_their_value() {
    var h = create()
    h.view.openSection("chats")
    wait(0)
    var compact = findChild(h.view, "settingChoice-rail_density-compact")
    verify(compact !== null)
    mouseClick(compact, compact.width / 2, compact.height / 2)
    compare(last(h.service).args, ["rail_density", "compact"])
    var lines = findChild(h.view, "composerLineLimit10")
    mouseClick(lines, lines.width / 2, lines.height / 2)
    compare(last(h.service).args, ["composer_max_lines", 10])
    h.view.openSection("notifications")
    wait(0)
    var rows = findChild(h.view, "settingChoice-dropdown_rows-9")
    var previous = findChild(h.view, "settingChoice-dropdown_rows-7")
    tryVerify(function() { return rows.x >= previous.x + previous.width })
    mouseClick(rows, rows.width / 2, rows.height / 2)
    compare(last(h.service).args, ["dropdown_rows", 9])
  }

  function test_media_action_and_account_link_reach_account_operations() {
    var h = create()
    h.view.openSection("media")
    wait(0)
    findChild(h.view, "setting-refresh_avatars").clicked()
    compare(h.service.accountOperations.refreshes, 1)
    h.view.openSection("accounts")
    wait(0)
    findChild(h.view, "settingsLinkName").text = "work"
    findChild(h.view, "setting-link").clicked()
    compare(h.service.accountOperations.linked, "work")
  }

  function test_storage_and_versions_come_from_about() {
    var h = create()
    h.view.openSection("sync")
    verify(h.service.aboutRequests >= 1)
    var titles = h.view.rowsFor("sync").map(function(row) { return row.title + "=" + (row.value || "") })
    verify(titles.indexOf("Messages=2.0 MB · 42 messages") >= 0, titles.join(" | "))
    verify(titles.indexOf("Downloaded media=1.0 MB · 3 files") >= 0, titles.join(" | "))
    var about = h.view.rowsFor("about").map(function(row) { return row.value || "" })
    verify(about[0].indexOf("0.14.0") === 0)
    verify(about[1].indexOf("0.18.3") === 0)
  }

  function test_demo_mode_writes_nothing_and_keeps_time_format_local() {
    var h = create({ demoMode: true })
    h.view.openSection("chats")
    wait(0)
    findChild(h.view, "setting-enter_sends").toggled()
    var option = findChild(h.view, "timeFormatChoice24h")
    mouseClick(option, option.width / 2, option.height / 2)
    compare(h.service.calls.length, 0)
    compare(h.app.demoTimeFormat, "24h")
  }

  function test_demo_mode_shows_demo_storage_not_this_machine() {
    var h = create({ demoMode: true })
    var values = h.view.rowsFor("sync").map(function(row) { return row.value || "" })
    verify(values.indexOf("18.0 MB · 12345 messages") >= 0, values.join(" | "))
    verify(values.indexOf("2.0 MB · 42 messages") < 0, "the service's real figures stay out of demo captures")
  }

  function test_the_message_count_is_singular_zero_or_left_out_data() {
    return [
      { tag: "one", count: 1, expected: "2.0 MB · 1 message" },
      { tag: "empty", count: 0, expected: "2.0 MB · 0 messages" },
      { tag: "unavailable", count: null, expected: "2.0 MB" }
    ]
  }
  function test_the_message_count_is_singular_zero_or_left_out(data) {
    var h = create()
    h.service.about = { stores: [{ account: "", label: "primary", database_bytes: 2097152,
      message_count: data.count, media_bytes: 0, media_files: 0 }] }
    var row = h.view.rowsFor("sync").find(function(entry) { return entry.title === "Messages" })
    compare(row.value, data.expected)
  }

  function test_reopening_the_narrow_view_starts_at_the_section_list() {
    var h = create({ narrow: true })
    h.view.openSection("about")
    h.view.visible = false
    h.view.visible = true
    verify(findChild(h.view, "settingsSections").visible)
  }

  function test_narrow_layout_shows_sections_then_a_page() {
    var h = create({ narrow: true })
    var sections = findChild(h.view, "settingsSections")
    var page = findChild(h.view, "settingsPage")
    verify(sections.visible)
    verify(!page.visible)
    h.view.openSection("media")
    verify(!sections.visible)
    verify(page.visible)
  }

  function test_start_at_login_names_the_apps_menu_only_when_it_has_the_entry() {
    var h = create()
    h.service.startAtLogin = false
    var subtitle = function() {
      return h.view.rowsFor("sync").filter(function(row) { return row.key === "start_at_login" })[0].subtitle
    }
    verify(subtitle().indexOf("Apps menu") >= 0)
    for (var state of ["managed", "foreign", "unavailable", "missing", ""]) {
      h.service.launcherState = state
      compare(subtitle().indexOf("Apps menu"), -1, state)
      verify(subtitle().indexOf("the bar or with Super+Shift+W") >= 0, state)
    }
  }

  function test_quit_lives_with_sync_and_goes_through_the_app() {
    var h = create()
    h.view.openSection("sync")
    wait(0)
    verify(h.view.runRow({ key: "quit" }, true))
    compare(h.app.quits, 1, "the app closes its window and quits")
  }

  readonly property var twoAccounts: [
    { account: "work", label: "work", main: true, authenticated: true, online: true,
      sync_active: true, notifications_muted: false },
    { account: "home", label: "home", main: false, authenticated: true, online: true,
      sync_active: true, notifications_muted: false }
  ]

  function test_each_account_has_its_own_card_and_switches() {
    var h = create()
    h.service.accounts = twoAccounts
    h.view.openSection("accounts")
    wait(0)
    verify(findChild(h.view, "accountCard-work") !== null)
    verify(findChild(h.view, "accountCard-home") !== null)
    var workDot = findChild(h.view, "accountDot-work")
    var homeDot = findChild(h.view, "accountDot-home")
    verify(workDot.visible && homeDot.visible, "several accounts show their color")
    verify(!Qt.colorEqual(workDot.color, homeDot.color), "each account keeps its own color")
    findChild(h.view, "accountSync-home").toggled()
    compare(last(h.service).name, "setOnline")
    compare(last(h.service).args, [false, "home"], "only that account pauses")
    findChild(h.view, "accountNotify-home").toggled()
    compare(last(h.service).name, "setPreference")
    compare(last(h.service).args, ["account_notifications", false, "home"])
  }

  function test_link_identifier_is_clipboard_safe_and_submits_typed_name() {
    var h = create()
    h.view.openSection("accounts")
    wait(0)
    var input = findChild(h.view, "settingsLinkName")
    verify(input !== null)
    compare(input.readOnly, true)
    input.forceActiveFocus()
    tryCompare(input, "activeFocus", true)
    keyClick("w"); keyClick("o"); keyClick("r"); keyClick("k")
    compare(input.text, "work")
    input.applyPaste({ok:false}, input.revision)
    compare(input.text, "work")
    verify(findChild(h.view, "settingsLinkError").visible)
    findChild(h.view, "setting-link").clicked()
    compare(h.service.accountOperations.linked, "work")
    compare(input.text, "")
    compare(input.undoStates.length, 0)
    compare(input.readOnly, true)
  }

  function test_one_account_has_no_color_or_notification_switch() {
    var h = create()
    h.view.openSection("accounts")
    wait(0)
    verify(!findChild(h.view, "accountDot-").visible)
    verify(!findChild(h.view, "accountNotify-").visible, "the Notifications section already covers it")
    verify(findChild(h.view, "accountSync-").visible)
  }

  function test_unlink_asks_first_and_names_the_account() {
    var h = create()
    h.service.accounts = twoAccounts
    h.view.openSection("accounts")
    wait(0)
    var calls = h.service.calls.length
    findChild(h.view, "accountUnlink-home").clicked()
    compare(h.service.calls.length, calls, "the first click only asks")
    verify(findChild(h.view, "accountConfirm-home").visible)
    verify(!findChild(h.view, "accountConfirm-work").visible, "only that account asks")
    compare(findChild(h.view, "accountUnlinkConfirm-home").text, "Unlink home")
    findChild(h.view, "accountUnlinkCancel-home").clicked()
    verify(!findChild(h.view, "accountConfirm-home").visible)
    compare(h.service.calls.length, calls)
    findChild(h.view, "accountUnlink-home").clicked()
    findChild(h.view, "accountUnlinkConfirm-home").clicked()
    compare(last(h.service).name, "unlinkAccount")
    compare(last(h.service).args, ["home", "home"])
    verify(!findChild(h.view, "accountConfirm-home").visible)
  }

  function test_leaving_the_section_drops_a_pending_unlink() {
    var h = create()
    h.service.accounts = twoAccounts
    h.view.openSection("accounts")
    wait(0)
    findChild(h.view, "accountUnlink-home").clicked()
    compare(h.view.unlinkConfirming, "home")
    h.view.openSection("sync")
    compare(h.view.unlinkConfirming, "", "no confirmation waits out of sight")
  }

  function test_an_account_that_is_not_linked_offers_to_link_it() {
    var h = create()
    h.service.accounts = [
      { account: "primary", label: "primary", main: true, authenticated: false, online: true },
      { account: "home", label: "home", main: false, authenticated: false, online: true }
    ]
    h.view.openSection("accounts")
    wait(0)
    compare(findChild(h.view, "accountState-home").text, "Not linked")
    verify(!findChild(h.view, "accountSync-home").visible)
    findChild(h.view, "accountLink-primary").clicked()
    compare(h.service.accountOperations.linked, "main:primary", "the main account links with wacli auth")
    findChild(h.view, "accountLink-home").clicked()
    compare(h.service.accountOperations.linked, "home")
  }

  function test_agents_can_be_turned_off_from_settings() {
    var h = create()
    h.view.openSection("sync")
    wait(0)
    var toggle = findChild(h.view, "setting-agents")
    verify(toggle.checked)
    toggle.toggled()
    compare(last(h.service).name, "runSetup")
    compare(last(h.service).args, [false, false])
  }

  function test_removing_from_this_computer_asks_first() {
    var h = create()
    h.view.openSection("sync")
    wait(0)
    var calls = h.service.calls.length
    verify(!h.view.runRow({ key: "remove_setup" }, true), "the first click only asks")
    compare(h.service.calls.length, calls)
    verify(h.view.removeConfirming)
    verify(h.view.runRow({ key: "remove_setup" }, true))
    compare(last(h.service).name, "removeFromComputer")
    verify(!h.view.removeConfirming)
    verify(findChild(h.view, "setting-remove_plugin") === null, "the app itself only after that")
    h.service.lastTeardown = { ok: true, remove_command: "omarchy plugin remove io.github.moizibnyousaf.omawhatsapp" }
    wait(0)
    findChild(h.view, "setting-remove_plugin").clicked()
    compare(last(h.service).name, "removePlugin")
  }

  function test_files_the_removal_left_are_named() {
    var h = create()
    function notes() {
      return h.view.rowsFor("sync").filter(function(row) { return row.kind === "note" })
        .map(function(row) { return row.text }).join("\n")
    }
    h.service.lastTeardown = { ok: true, kept: [] }
    verify(notes().indexOf("Left as they were") < 0, "nothing is named when nothing was left")
    h.service.lastTeardown = { ok: true, kept: ["/home/u/.config/systemd/user/wacli-sync@.service"] }
    verify(notes().indexOf("Left as they were") >= 0, notes())
    verify(notes().indexOf("/home/u/.config/systemd/user/wacli-sync@.service") >= 0, notes())
  }

  function test_a_pending_removal_is_dropped_when_leaving() {
    var h = create()
    h.view.openSection("sync")
    wait(0)
    h.view.runRow({ key: "remove_setup" }, true)
    verify(h.view.removeConfirming)
    h.view.openSection("reading")
    verify(!h.view.removeConfirming)
  }
}
