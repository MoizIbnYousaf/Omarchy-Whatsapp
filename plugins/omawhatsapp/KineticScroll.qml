import QtQuick
import "momentum" as Momentum
import "momentum/Fling.js" as Fling

// Touchpad momentum for a Flickable, ListView or GridView, modelled on
// Chromium's Linux touchpad fling (see momentum/Fling.js). Qt keeps doing the
// direct scrolling while the fingers move (pixel deltas, wheel notches, bounds,
// reversed ListViews); this handler only observes it and, once the fingers lift
// mid-flick, coasts the view along Chromium's curve.
WheelHandler {
  id: handler
  required property Flickable flickable
  // Tests advance the curve by hand instead of on every frame.
  property bool driveFrames: true
  // Contact is reported when the fingers land, before libinput has seen
  // enough movement to start a scroll, so give a re-flick a little longer
  // than Chromium's 50 ms to begin after a grab.
  property int contactBoostWindow: 150
  readonly property bool coasting: fling !== null

  property var samples: []
  property bool scrolling: false
  property bool nativeMomentum: false
  property real alongTotal: 0
  property real acrossTotal: 0
  property var fling: null
  property var boost: null
  property int generation: 0

  property QtObject contactConnection: Connections {
    target: Momentum.TouchpadContact
    function onGrabbed() { handler.grab(Date.now()) }
  }
  // Anything Qt itself starts moving (a mouse drag, a Qt flick, the next
  // scroll gesture) takes over from the coast.
  property QtObject viewConnection: Connections {
    target: handler.flickable
    function onMovementStarted() { handler.stopFling() }
    function onDraggingChanged() { if (handler.flickable.dragging) handler.stopFling() }
  }
  property FrameAnimation ticker: FrameAnimation {
    onTriggered: handler.advance(elapsedTime * 1000)
  }

  target: null
  blocking: false
  acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
  // Settings → Chats → Touchpad momentum; off, Qt scrolls on its own.
  enabled: Momentum.Preferences.enabled && flickable.visible && flickable.interactive
  onEnabledChanged: if (!enabled) cancel()
  onFlickableChanged: cancel()

  function horizontal() { return orientation === Qt.Horizontal }

  function cancel() {
    generation += 1
    stopFling()
    boost = null
    samples = []
    scrolling = false
    nativeMomentum = false
  }

  function stopFling() {
    if (ticker.running) ticker.stop()
    fling = null
  }

  // Chromium's FlingCancel: remember the fling so a quick re-flick in the same
  // direction can add to it (fling_booster.cc).
  function holdForBoost(now, window) {
    boost = { start: fling.start, current: fling.current, cutoff: now + window, last: -1 }
  }

  // Two fingers landed on the touchpad: stop like grabbing the page.
  function grab(now) {
    generation += 1 // drop a coast queued for the next event-loop turn
    if (fling) {
      holdForBoost(now, contactBoostWindow)
      stopFling()
    } else if (flickable.flicking) {
      flickable.cancelFlick()
    }
  }

  function beginGesture(now) {
    generation += 1
    if (fling) {
      holdForBoost(now, Fling.BOOST_TIMEOUT_MS)
      stopFling()
    } else if (flickable.flicking) {
      flickable.cancelFlick()
    }
    if (boost) {
      if (now > boost.cutoff) boost = null
      else { boost.cutoff = now + Fling.BOOST_TIMEOUT_MS; boost.last = -1 }
    }
    scrolling = true
    nativeMomentum = false
    samples = []
    alongTotal = 0
    acrossTotal = 0
  }

  function observeBoost(delta, now) {
    if (!boost) return
    if (now > boost.cutoff || delta * boost.start <= 0) { boost = null; return }
    if (boost.last >= 0 && now - boost.last >= 1
        && Math.abs(delta) * 1000 / (now - boost.last) < Fling.MIN_BOOST_SCROLL_SPEED) {
      boost = null
      return
    }
    boost.last = now
    boost.cutoff = now + Fling.BOOST_TIMEOUT_MS
  }

  function release(now) {
    let velocity = scrolling && !nativeMomentum && alongTotal >= acrossTotal
      ? Fling.releaseVelocity(samples, now) : 0
    scrolling = false
    samples = []
    let start = velocity
    if (boost && velocity !== 0 && now <= boost.cutoff && boost.start * velocity > 0
        && Math.abs(boost.current) >= Fling.MIN_BOOST_FLING_SPEED
        && Math.abs(velocity) >= Fling.MIN_BOOST_FLING_SPEED)
      start += boost.start
    boost = null
    if (velocity === 0) return
    let token = ++generation
    // The Flickable must finish handling ScrollEnd first.
    Qt.callLater(function() {
      if (token === handler.generation && handler.enabled) handler.startFling(start, velocity, Date.now())
    })
  }

  function viewportExtent() {
    let f = flickable
    let own = horizontal() ? f.width : f.height
    let window = 0
    try { window = horizontal() ? f.Window.width : f.Window.height } catch (error) {}
    return Math.max(own, window || 0)
  }

  function startFling(velocity, unboosted, now) {
    stopFling()
    let curve = Fling.curve(velocity,
      viewportExtent() * Fling.BOUNDS_MULTIPLIER * Math.max(1, Math.abs(velocity / unboosted)))
    if (!curve) return
    fling = { curve: curve, start: velocity, current: velocity, offset: 0 }
    if (driveFrames) ticker.restart()
  }

  // Move the view by `amount` px along the axis; false when a bound stops it.
  function scrollBy(amount) {
    let f = flickable
    let h = horizontal()
    if (amount < 0 ? (h ? f.atXBeginning : f.atYBeginning) : (h ? f.atXEnd : f.atYEnd)) return false
    let low = h ? f.originX - f.leftMargin : f.originY - f.topMargin
    let span = h ? f.contentWidth + f.leftMargin + f.rightMargin - f.width
                 : f.contentHeight + f.topMargin + f.bottomMargin - f.height
    let high = low + Math.max(0, span)
    let current = h ? f.contentX : f.contentY
    let next = Math.max(low, Math.min(high, current + amount))
    if (next !== current) {
      if (h) f.contentX = next
      else f.contentY = next
    }
    return next === current + amount
  }

  function advance(elapsed) {
    if (!fling) return
    let point = Fling.sample(fling.curve, elapsed)
    let delta = point.offset - fling.offset
    fling.offset = point.offset
    fling.current = point.velocity
    // Content moves against the wheel's pixel delta.
    let free = delta === 0 || scrollBy(-delta)
    if (!free) {
      stopFling()
      flickable.returnToBounds()
    } else if (point.done) {
      stopFling()
    }
  }

  // Separate from the clock so regression tests are deterministic.
  function observe(event, now) {
    if (event.modifiers !== Qt.NoModifier || event.phase === Qt.NoScrollPhase) {
      // Zooming, or a mouse wheel: Qt's own behavior, no momentum.
      cancel()
      return
    }
    if (event.phase === Qt.ScrollMomentum) {
      nativeMomentum = true // the platform already coasts
      return
    }
    if (event.phase === Qt.ScrollEnd) {
      release(now)
      return
    }
    if (event.phase === Qt.ScrollBegin || !scrolling) beginGesture(now)
    let along = horizontal() ? event.pixelDelta.x : event.pixelDelta.y
    let across = horizontal() ? event.pixelDelta.y : event.pixelDelta.x
    if (nativeMomentum || (along === 0 && across === 0)) return
    alongTotal += Math.abs(along)
    acrossTotal += Math.abs(across)
    if (along === 0) return
    observeBoost(along, now)
    let kept = samples.filter(function(s) { return now - s.t <= Fling.FLING_START_TIMEOUT_MS })
    kept.push({ t: now, d: along })
    samples = kept.slice(-16)
  }

  onWheel: function(event) { observe(event, Date.now()) }
}
