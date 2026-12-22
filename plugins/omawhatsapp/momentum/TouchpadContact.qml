pragma Singleton
import QtQuick
import Quickshell.Io

// One process per QML engine, shared by all views and importing plugin clones.
QtObject {
  id: contacts
  signal grabbed()
  property string status: "starting"
  property Process listener: Process {
    command: ["python3", String(Qt.resolvedUrl("../../../bin/omawhatsapp_touchpad_contact.py")).replace(/^file:\/\//, "")]
    // Only while momentum is on; the helper itself still needs contact_stop.
    running: Preferences.enabled
    stdout: SplitParser {
      onRead: function(data) {
        if (data === "grab") contacts.grabbed()
        else if (data === "ready" || data === "disabled" || data === "permission-denied")
          contacts.status = data
      }
    }
  }
}
