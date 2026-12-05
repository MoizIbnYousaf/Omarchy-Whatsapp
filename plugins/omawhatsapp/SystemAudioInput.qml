import QtQuick
import QtMultimedia

AudioInput {
  id: root

  // Qt resolves an implicit microphone at construction, and VoiceRecorder
  // lives as long as the shell. Follow the desktop default while idle, but
  // keep the device an active recording started with: switching it under a
  // running MediaRecorder would cut or corrupt the voice note.
  property bool followDefault: true
  readonly property MediaDevices audioDevices: MediaDevices {}
  property audioDevice systemDefault: audioDevices.defaultAudioInput

  Binding on device {
    when: root.followDefault
    value: root.systemDefault
    restoreMode: Binding.RestoreNone
  }
}
