import QtQuick
import QtTest
import "../plugins/omawhatsapp" as Oma
import "../plugins/omawhatsapp/momentum" as Momentum
import "../plugins/omawhatsapp/momentum/Fling.js" as Fling

// Touchpad momentum: a flick coasts, anything else is left to Qt. Events and
// the clock are synthetic, so nothing here depends on the machine's speed.
TestCase {
  id: testCase
  name: "KineticScroll"
  width: 300
  height: 400
  visible: true
  when: windowShown

  // Settings → Chats → Touchpad momentum; each test chooses it.
  function init() { Momentum.Preferences.enabled = true }
  function cleanup() { Momentum.Preferences.enabled = false }

  Component {
    id: viewComponent
    Flickable {
      id: view
      property alias kinetic: handler
      width: 300; height: 400
      contentWidth: 300; contentHeight: 8000
      boundsBehavior: Flickable.StopAtBounds
      Oma.KineticScroll { id: handler; flickable: view; driveFrames: false }
    }
  }

  function wheel(phase, y, modifiers) {
    return { phase: phase, pixelDelta: { x: 0, y: y }, modifiers: modifiers || Qt.NoModifier }
  }
  // Fingers move up by `step` px every 10 ms, then lift after `rest` ms.
  function flick(view, step, rest, modifiers) {
    var now = 1000
    view.kinetic.observe(wheel(Qt.ScrollBegin, 0, modifiers), now)
    for (var i = 0; i < 6; i++) {
      now += 10
      view.kinetic.observe(wheel(Qt.ScrollUpdate, -step, modifiers), now)
    }
    view.kinetic.observe(wheel(Qt.ScrollEnd, 0, modifiers), now + rest)
  }
  function open(y) {
    var view = createTemporaryObject(viewComponent, testCase)
    view.contentY = y
    return view
  }

  function test_a_flick_coasts_on_and_slows_to_a_stop() {
    var view = open(1000)
    flick(view, 15, 8)
    tryCompare(view.kinetic, "coasting", true)
    view.kinetic.advance(50)
    var early = view.contentY - 1000
    verify(early > 0, "it keeps going the way the fingers went")
    view.kinetic.advance(100)
    verify(view.contentY - 1000 - early < early, "and slows down")
    view.kinetic.advance(5000)
    verify(!view.kinetic.coasting)
    verify(view.contentY - 1000 <= view.height * Fling.BOUNDS_MULTIPLIER + 1)
  }

  function test_only_a_flick_coasts_data() {
    return [
      { tag: "fingers rested before lifting", rest: 250, modifiers: Qt.NoModifier },
      { tag: "zooming", rest: 8, modifiers: Qt.ControlModifier }
    ]
  }
  function test_only_a_flick_coasts(data) {
    var view = open(1000)
    flick(view, 15, data.rest, data.modifiers)
    wait(0)
    verify(!view.kinetic.coasting)
    compare(view.contentY, 1000)
  }

  function test_off_by_default_nothing_coasts_and_no_helper_runs() {
    Momentum.Preferences.enabled = false
    var view = open(1000)
    verify(!view.kinetic.enabled)
    flick(view, 15, 8)
    wait(0)
    verify(!view.kinetic.coasting)
    compare(view.contentY, 1000, "Qt's own scrolling is left untouched")
    verify(!Momentum.TouchpadContact.listener.running, "the touchpad helper does not start")
    Momentum.Preferences.enabled = true
    verify(view.kinetic.enabled)
    verify(Momentum.TouchpadContact.listener.running)
  }

  function test_turning_it_off_drops_a_coast() {
    var view = open(1000)
    flick(view, 15, 8)
    tryCompare(view.kinetic, "coasting", true)
    Momentum.Preferences.enabled = false
    verify(!view.kinetic.coasting)
  }

  function test_a_mouse_wheel_stops_the_coast_and_starts_none() {
    var view = open(1000)
    flick(view, 15, 8)
    tryCompare(view.kinetic, "coasting", true)
    view.kinetic.observe(wheel(Qt.NoScrollPhase, 0), 2000)
    wait(0)
    verify(!view.kinetic.coasting)
  }

  function test_touching_the_touchpad_stops_the_coast() {
    var view = open(1000)
    flick(view, 15, 8)
    tryCompare(view.kinetic, "coasting", true)
    view.kinetic.advance(50)
    var y = view.contentY
    view.kinetic.grab(2000)
    verify(!view.kinetic.coasting)
    view.kinetic.advance(100)
    compare(view.contentY, y)
  }

  function test_the_coast_stops_at_the_end() {
    var view = open(7590)
    flick(view, 30, 8)
    tryCompare(view.kinetic, "coasting", true)
    view.kinetic.advance(500)
    compare(view.contentY, 7600)
    verify(!view.kinetic.coasting)
  }

  function test_a_hidden_view_drops_its_coast() {
    var view = open(1000)
    flick(view, 15, 8)
    tryCompare(view.kinetic, "coasting", true)
    view.visible = false
    verify(!view.kinetic.coasting)
  }
}
