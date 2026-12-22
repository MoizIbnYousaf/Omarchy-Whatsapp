pragma Singleton
import QtQuick

// Settings → Chats → Touchpad momentum, shared by every view in this QML
// engine. Off until the service reads the saved preference.
QtObject {
  property bool enabled: false
}
