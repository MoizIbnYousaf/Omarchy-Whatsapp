import QtQuick
import QtTest
import "../plugins/omawhatsapp" as Oma

// The app lock as the Service keeps it: covered until the helper has spoken,
// locked on start when it is on, locked again after the chosen idle time or
// on close, and unlocked only by the helper's verdict on a PIN. While it is
// shown nothing behind it counts as read.
TestCase {
  id: testCase
  name: "ServiceAppLock"

  Component { id: serviceComponent; Oma.Service {} }

  function createService() {
    var service = createTemporaryObject(serviceComponent, testCase)
    verify(service !== null)
    return service
  }

  function answerStatus(service, fields) {
    var status = findChild(service, "statusProcess")
    var payload = { ok: true, account: "", authenticated: true, database_ready: true }
    for (var key in fields) payload[key] = fields[key]
    status.stdout.text = JSON.stringify(payload)
    status.exited(0)
  }

  // The helper's answer to the request the Service has in flight.
  function answerLock(service, reply, exitCode) {
    var process = findChild(service, "appLockProcess")
    verify(process.running, "a request is in flight")
    var request = JSON.parse(process.payload)
    process.running = false
    process.stdout.text = JSON.stringify(reply)
    process.exited(exitCode === undefined ? 0 : exitCode)
    return request
  }

  function lockedService() {
    var service = createService()
    answerStatus(service, { app_lock_enabled: true, app_lock_locked: false,
                            app_lock_retry_after: 0, app_lock_timeout: 15 })
    compare(answerLock(service, { ok: true, app_lock_enabled: true, app_lock_locked: true }).action,
      "lock")
    return service
  }

  function test_covered_until_the_helper_says_whether_the_lock_is_on() {
    var service = createService()
    verify(service.appLockCovering, "a lock that survives a restart never shows a chat first")
    verify(!service.appLocked)
    answerStatus(service, { app_lock_enabled: false, app_lock_locked: false })
    verify(service.appLockKnown)
    verify(!service.appLockCovering)
    verify(!findChild(service, "appLockProcess").running, "nothing to engage when it is off")
  }

  function test_an_enabled_lock_engages_on_start_and_tells_the_helper() {
    var service = lockedService()
    verify(service.appLocked)
    verify(service.appLockCovering)
    // Later status answers that still say unlocked do not undo the lock.
    answerStatus(service, { app_lock_enabled: true, app_lock_locked: false })
    verify(service.appLocked)
  }

  function test_a_helper_already_locked_needs_no_second_request() {
    var service = createService()
    answerStatus(service, { app_lock_enabled: true, app_lock_locked: true })
    verify(service.appLocked)
    verify(!findChild(service, "appLockProcess").running)
  }

  function test_a_failed_status_uncovers_onboarding() {
    var service = createService()
    var status = findChild(service, "statusProcess")
    status.stdout.text = JSON.stringify({ ok: false, installed: false, error: "wacli missing" })
    status.exited(1)
    verify(!service.appLockCovering)
  }

  function test_a_wrong_pin_keeps_it_locked() {
    var service = lockedService()
    verify(service.verifyAppLock("1357"))
    verify(service.appLockBusy)
    var request = answerLock(service, { ok: true, verified: false, app_lock_enabled: true,
                                        app_lock_locked: true, app_lock_retry_after: 0 })
    compare(request.action, "verify")
    compare(request.pin, "1357")
    verify(service.appLocked)
    verify(!service.appLockBusy)
    compare(service.appLockError, "That PIN is not right.")
  }

  function test_the_right_pin_unlocks() {
    var service = lockedService()
    verify(service.verifyAppLock("2468"))
    answerLock(service, { ok: true, verified: true, app_lock_enabled: true,
                          app_lock_locked: false, app_lock_retry_after: 0 })
    verify(!service.appLocked)
    verify(!service.appLockCovering)
    compare(service.appLockError, "")
  }

  function test_the_helper_backoff_blocks_new_guesses_and_counts_down() {
    var service = lockedService()
    verify(service.verifyAppLock("0000"))
    answerLock(service, { ok: true, verified: false, app_lock_enabled: true,
                          app_lock_locked: true, app_lock_retry_after: 2 })
    compare(service.appLockRetryAfter, 2)
    compare(service.appLockError, "Too many wrong PINs. Wait, then try again.")
    verify(!service.verifyAppLock("2468"), "no request while the helper says wait")
    verify(!findChild(service, "appLockProcess").running)
    tryCompare(service, "appLockRetryAfter", 0, 4000)
    verify(service.verifyAppLock("2468"))
  }

  function test_nothing_behind_the_lock_counts_as_read() {
    var service = lockedService()
    service.appConversationVisible = true
    verify(!service.conversationOnScreen, "no automatic read, receipt or badge clearing")
    service.verifyAppLock("2468")
    answerLock(service, { ok: true, verified: true, app_lock_enabled: true,
                          app_lock_locked: false })
    verify(service.conversationOnScreen)
    service.dropdownConversationVisible = true
    service.lockApp()
    verify(!service.conversationOnScreen)
  }

  function test_it_locks_after_the_idle_time() {
    var service = lockedService()
    service.verifyAppLock("2468")
    answerLock(service, { ok: true, verified: true, app_lock_enabled: true, app_lock_locked: false })
    var timer = findChild(service, "appLockInactivityTimer")
    verify(timer.running)
    compare(timer.interval, 15 * 60 * 1000)
    service.appLockTimeout = 1
    compare(timer.interval, 60 * 1000)
    timer.triggered()
    verify(service.appLocked)
    verify(!timer.running, "a locked app does not count idle time")
    compare(answerLock(service, { ok: true, app_lock_enabled: true, app_lock_locked: true }).action,
      "lock")
  }

  function test_when_closed_locks_as_soon_as_both_surfaces_close() {
    var service = lockedService()
    service.verifyAppLock("2468")
    answerLock(service, { ok: true, verified: true, app_lock_enabled: true, app_lock_locked: false })
    service.appLockTimeout = 0
    verify(!findChild(service, "appLockInactivityTimer").running)
    service.appOpen = true
    service.dropdownOpen = true
    service.appOpen = false
    verify(!service.appLocked, "the dropdown is still open")
    service.dropdownOpen = false
    verify(service.appLocked)
  }

  function test_closing_with_an_idle_time_does_not_lock_at_once() {
    var service = lockedService()
    service.verifyAppLock("2468")
    answerLock(service, { ok: true, verified: true, app_lock_enabled: true, app_lock_locked: false })
    service.appOpen = true
    service.appOpen = false
    verify(!service.appLocked)
    verify(findChild(service, "appLockInactivityTimer").running)
  }

  function test_lock_now_while_a_pin_check_runs_waits_its_turn() {
    var service = lockedService()
    service.verifyAppLock("2468")
    answerLock(service, { ok: true, verified: true, app_lock_enabled: true, app_lock_locked: false })
    verify(service.setAppLock("13579", "2468"))
    verify(service.lockApp())
    verify(service.appLocked)
    compare(answerLock(service, { ok: true, app_lock_enabled: true, app_lock_locked: false }).action,
      "set")
    tryVerify(function() { return findChild(service, "appLockProcess").running }, 1000)
    compare(answerLock(service, { ok: true, app_lock_enabled: true, app_lock_locked: true }).action,
      "lock")
  }

  function unlockedService() {
    var service = lockedService()
    verify(service.verifyAppLock("2468"))
    answerLock(service, { ok: true, verified: true, app_lock_enabled: true,
                          app_lock_locked: false, app_lock_retry_after: 0 })
    verify(!service.appLocked)
    return service
  }

  function test_an_open_window_notices_another_client_engaging_the_lock() {
    var service = unlockedService()
    var poll = findChild(service, "appLockPoll")
    verify(!poll.running, "nothing to watch while no window shows chats")
    service.appOpen = true
    verify(poll.running)
    poll.triggered()
    compare(answerLock(service, { ok: true, kind: "app-lock", app_lock_enabled: true,
                                  app_lock_locked: false, app_lock_retry_after: 0 }).action, "status")
    verify(!service.appLocked, "still unlocked: nothing changes")
    compare(service.appLockError, "")
    // The terminal's Lock now engaged the shared lock: the next look covers the window.
    poll.triggered()
    answerLock(service, { ok: true, kind: "app-lock", app_lock_enabled: true,
                          app_lock_locked: true, app_lock_retry_after: 0 })
    verify(service.appLocked)
    verify(service.appLockCovering)
    verify(!poll.running, "locked, the look stops")
    verify(!findChild(service, "appLockProcess").running, "the helper already knows: no second request")
  }

  function test_a_failed_look_is_silent_and_a_pin_change_waits_behind_it() {
    var service = unlockedService()
    service.dropdownOpen = true
    var poll = findChild(service, "appLockPoll")
    verify(poll.running)
    poll.triggered()
    verify(!service.appLockBusy, "a background look shows no progress")
    // A PIN change typed while the look runs waits its turn instead of being dropped.
    verify(service.setAppLock("13579", "2468"))
    compare(answerLock(service, { ok: false, error: "busy" }, 1).action, "status")
    compare(service.appLockError, "", "a failed look says nothing")
    tryVerify(function() { return findChild(service, "appLockProcess").running }, 1000)
    compare(answerLock(service, { ok: true, app_lock_enabled: true, app_lock_locked: false }).action,
      "set")
  }

  function test_turning_it_off_unlocks_and_a_refusal_reports() {
    var service = lockedService()
    service.verifyAppLock("2468")
    answerLock(service, { ok: true, verified: true, app_lock_enabled: true, app_lock_locked: false })
    var updates = []
    service.appLockUpdated.connect(function(enabled, error) { updates.push([enabled, error]) })
    verify(service.clearAppLock("0000"))
    answerLock(service, { ok: false, error: "The current PIN is not right." }, 1)
    compare(updates[0], [true, "The current PIN is not right."])
    verify(service.appLockEnabled)
    verify(service.clearAppLock("2468"))
    compare(answerLock(service, { ok: true, app_lock_enabled: false, app_lock_locked: false })
      .current_pin, "2468")
    compare(updates[1], [false, ""])
    verify(!service.appLockEnabled)
    verify(!service.lockApp(), "nothing to lock once it is off")
    verify(!service.appLockCovering)
  }
}
