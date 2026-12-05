import QtMultimedia

AudioOutput {
  // Qt resolves an implicit device at construction. Follow changes made
  // in the desktop audio menu even if this player is already open.
  readonly property MediaDevices audioDevices: MediaDevices {}
  // The desktop default, overridable so tests can stand in for a change.
  property audioDevice systemDefault: audioDevices.defaultAudioOutput
  device: systemDefault
}
