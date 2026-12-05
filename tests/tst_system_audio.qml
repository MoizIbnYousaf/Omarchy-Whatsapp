import QtQuick
import QtTest
import QtMultimedia
import "../plugins/omawhatsapp" as Oma

TestCase {
  id: testCase
  name: "SystemAudio"

  MediaDevices { id: devices }

  // A device id is a byte array, which reaches JavaScript as an
  // ArrayBuffer: === compares references and compare() sees two empty
  // objects. Compare the bytes. A machine with no audio device (CI) has
  // null devices whose id is an empty ArrayBuffer, and the QML engine throws
  // on a typed array over an empty buffer, so give those an empty key.
  function key(device) {
    if (!device || !device.id || device.id.byteLength === 0)
      return ""
    return Array.prototype.join.call(new Uint8Array(device.id), ",")
  }

  Component { id: outputComponent; Oma.SystemAudioOutput {} }
  Component { id: inputComponent; Oma.SystemAudioInput {} }
  Component {
    id: recorderComponent
    Oma.VoiceRecorder {}
  }

  function test_output_tracks_the_desktop_default_and_passes_settings() {
    var output = createTemporaryObject(outputComponent, testCase,
                                       { volume: 0.35, muted: true })
    verify(output !== null)
    compare(key(output.device), key(devices.defaultAudioOutput))
    compare(key(output.device), key(output.audioDevices.defaultAudioOutput))
    fuzzyCompare(output.volume, 0.35, 0.001)
    verify(output.muted)
    output.muted = false
    verify(!output.muted)
  }

  // The desktop default changing while a player is open moves its output.
  // A plain AudioOutput also starts on the default; only a live binding
  // follows the change that #37 is about. With one output nothing here could
  // fail; test_media_inventory checks the binding itself.
  function test_output_follows_a_changed_desktop_default() {
    if (devices.audioOutputs.length < 2)
      skip("fewer than two audio outputs on this machine")
    var output = createTemporaryObject(outputComponent, testCase)
    var outputs = output.audioDevices.audioOutputs
    var other = key(outputs[0]) === key(output.device) ? outputs[1] : outputs[0]
    verify(key(other) !== key(output.device))
    output.systemDefault = other
    compare(key(output.device), key(other))
    output.systemDefault = output.audioDevices.defaultAudioOutput
    compare(key(output.device), key(devices.defaultAudioOutput))
  }

  function test_input_tracks_the_desktop_default_and_passes_settings() {
    var input = createTemporaryObject(inputComponent, testCase,
                                      { volume: 0.6, muted: false })
    verify(input !== null)
    compare(key(input.device), key(devices.defaultAudioInput))
    fuzzyCompare(input.volume, 0.6, 0.001)
    verify(!input.muted)
  }

  function test_input_keeps_its_device_while_not_following() {
    // With one microphone every device is the same one and nothing here
    // could fail; test_media_inventory checks the binding itself.
    if (devices.audioInputs.length < 2)
      skip("fewer than two audio inputs on this machine")
    var input = createTemporaryObject(inputComponent, testCase)
    var first = input.audioDevices.audioInputs[0]
    var second = input.audioDevices.audioInputs[1]
    // Stand in for the desktop changing its default microphone.
    input.followDefault = true
    input.systemDefault = first
    compare(key(input.device), key(first))
    // A recording holds its device even if the default moves meanwhile.
    input.followDefault = false
    input.systemDefault = second
    compare(key(input.device), key(first))
    // Once idle again it picks up the new default.
    input.followDefault = true
    compare(key(input.device), key(second))
  }

  function test_recorder_freezes_the_microphone_only_while_capturing() {
    var recorder = createTemporaryObject(recorderComponent, testCase)
    verify(recorder !== null)
    var microphone = findChild(recorder, "voiceRecorderMicrophone")
    verify(microphone !== null)
    verify(microphone.followDefault)
    var states = { idle: true, error: true, review: true, sending: true,
                   discarding: true, preparing: false, recording: false,
                   finalizing: false }
    for (var state in states) {
      recorder.state = state
      compare(microphone.followDefault, states[state], state)
    }
    recorder.state = "idle"
  }
}
