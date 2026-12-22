.pragma library

// Touchpad fling math ported from Chromium's Linux/Wayland path, which is what
// Chrome and Chromium web apps (X, etc.) use:
//   ui/ozone/platform/wayland/host/wayland_event_source.cc  (release velocity)
//   ui/events/gestures/physics_based_fling_curve.cc         (fling curve)
//   ui/events/blink/fling_booster.cc                         (repeat-flick boost)
// Units: positions in logical pixels, times in milliseconds, velocities in
// pixels per second. Velocity signs follow the wheel event's pixelDelta.

// wayland_event_source.cc: no fling when the fingers rested this long before
// lifting.
var FLING_START_TIMEOUT_MS = 200

// Chromium regresses the last three frames. Our clock is the event's arrival
// time in whole milliseconds, and Qt merges frames that queue up while the
// main thread is busy, so extend the window back until it spans this much time.
var MIN_SAMPLE_SPAN_MS = 20
var MAX_SAMPLE_SPAN_MS = 100

// physics_based_fling_curve.cc
var P1X = 0.2
var P1Y = 1.0
var P2X = 0.55
var P2Y = 1.0
var PIXEL_DECELERATION = 2300           // duration = |v| / this, in seconds
var MAX_DURATION_S = 2.0
var DECELERATION = 2.7559e-5 * 96       // inch/ms² × default 96 px/inch → px/ms²
var BOUNDS_MULTIPLIER = 3               // a fling travels at most 3 viewports

// fling_booster.cc
var BOOST_TIMEOUT_MS = 50
var MIN_BOOST_FLING_SPEED = 350
var MIN_BOOST_SCROLL_SPEED = 150

// samples: [{ t: ms, d: px }, ...], oldest first. Returns px/s.
function releaseVelocity(samples, now) {
  var n = samples.length
  if (n < 2) return 0
  var last = samples[n - 1]
  if (now - last.t > FLING_START_TIMEOUT_MS) return 0
  var first = Math.max(0, n - 3)
  while (first > 0 && last.t - samples[first].t < MIN_SAMPLE_SPAN_MS
         && last.t - samples[first - 1].t <= MAX_SAMPLE_SPAN_MS)
    first--
  // Least-squares slope of cumulative displacement against time, as in
  // Chromium's ComputeFlingVelocity (libgestures' RegressScrollVelocity).
  var m = n - first, position = 0
  var st = 0, sp = 0, stt = 0, stp = 0
  for (var i = first; i < n; i++) {
    var t = samples[i].t - last.t
    position += samples[i].d
    st += t; sp += position; stt += t * t; stp += t * position
  }
  var det = m * stt - st * st
  if (!(det > 0)) return 0
  return (m * stp - st * sp) / det * 1000
}

// Returns null when the fling would not move at least half a pixel.
function curve(velocity, maxDistance) {
  var speed = Math.abs(velocity)
  if (!(speed > 0)) return null
  var perMs = speed / 1000
  var stopAfter = perMs / DECELERATION
  var distance = (perMs - DECELERATION * stopAfter * 0.5) * stopAfter
  if (maxDistance > 0 && distance > maxDistance) distance = Math.floor(maxDistance)
  var duration = Math.min(MAX_DURATION_S, speed / PIXEL_DECELERATION)
  if (distance < 0.5 || !(duration > 0)) return null
  // Bend the first control point so the curve starts at the release velocity.
  var slope = speed * duration / distance
  var p1x = P1X, p1y = P1Y
  if (slope * p1x < 1) p1y = p1x * slope
  else p1x = p1y / slope
  return {
    distance: velocity < 0 ? -distance : distance,
    duration: duration * 1000,
    cx: 3 * p1x, bx: 3 * (P2X - p1x) - 3 * p1x, ax: 1 - 3 * p1x - (3 * (P2X - p1x) - 3 * p1x),
    cy: 3 * p1y, by: 3 * (P2Y - p1y) - 3 * p1y, ay: 1 - 3 * p1y - (3 * (P2Y - p1y) - 3 * p1y)
  }
}

function _x(c, t) { return ((c.ax * t + c.bx) * t + c.cx) * t }
function _y(c, t) { return ((c.ay * t + c.by) * t + c.cy) * t }
function _dx(c, t) { return (3 * c.ax * t + 2 * c.bx) * t + c.cx }
function _dy(c, t) { return (3 * c.ay * t + 2 * c.by) * t + c.cy }

// The bezier parameter at which x(t) == x (gfx::CubicBezier::SolveCurveX).
function _solve(c, x) {
  var t = x
  for (var i = 0; i < 8; i++) {
    var error = _x(c, t) - x
    if (Math.abs(error) < 1e-7) return t
    var slope = _dx(c, t)
    if (Math.abs(slope) < 1e-6) break
    t -= error / slope
  }
  var lo = 0, hi = 1
  t = x
  while (lo < hi) {
    var value = _x(c, t)
    if (Math.abs(value - x) < 1e-7) return t
    if (x > value) lo = t
    else hi = t
    t = (hi + lo) / 2
    if (hi - lo < 1e-9) break
  }
  return t
}

// { offset: px from the release point, velocity: px/s, done: bool }
function sample(c, elapsed) {
  if (!(elapsed > 0)) return { offset: 0, velocity: c.distance / c.duration * 1000 * (c.cy / c.cx), done: false }
  var x = elapsed / c.duration
  if (x >= 1) return { offset: c.distance, velocity: 0, done: true }
  var t = _solve(c, x)
  var dxdt = _dx(c, t)
  var slope = dxdt > 1e-9 ? _dy(c, t) / dxdt : 0
  return { offset: c.distance * _y(c, t), velocity: c.distance * slope / c.duration * 1000, done: false }
}
