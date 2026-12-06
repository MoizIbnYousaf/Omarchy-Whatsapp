import QtQuick
import QtQuick.Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// The app lock's screen, shared by the full app and the bar dropdown. It is a
// popup on the window's top layer, so it also covers open dialogs, menus and
// the media viewer; the surfaces disable their window shortcuts while it
// shows. Until the helper has said whether the lock is on it is a plain cover.
// The PIN goes to the helper, which checks it; nothing here compares it.
Popup {
  id: overlay
  objectName: "appLockOverlay"
  property var service: null
  property bool demoMode: false
  // The item to cover: the app's content, or the dropdown's panel.
  property Item target: null
  property color fill: Commons.Color.background
  property color foreground: Commons.Color.foreground
  property color accent: Commons.Color.accent
  property color urgent: Commons.Color.urgent
  property color muted: Qt.rgba(foreground.r, foreground.g, foreground.b, 0.62)
  property string fontFamily: Style.font.family
  property bool compact: false

  // Escape still closes the surface; nothing else gets through.
  signal closeRequested()
  readonly property bool shown: !demoMode && !!service && service.appLockCovering === true
  readonly property bool asking: shown && service.appLocked === true
  readonly property int retryAfter: service ? Number(service.appLockRetryAfter || 0) : 0
  readonly property bool busy: !!service && service.appLockBusy === true

  parent: target
  x: 0
  y: 0
  width: target ? target.width : 0
  height: target ? target.height : 0
  padding: 0
  margins: 0
  z: 10000
  modal: false
  focus: true
  closePolicy: Popup.NoAutoClose
  visible: shown

  function submit() {
    if (!service || busy || retryAfter > 0 || pinField.text === "") return
    if (service.verifyAppLock(pinField.text)) pinField.text = ""
  }

  onAskingChanged: if (asking) {
    pinField.text = ""
    Qt.callLater(function() { pinField.forceActiveFocus() })
  }
  onOpened: if (asking) Qt.callLater(function() { pinField.forceActiveFocus() })

  background: Rectangle { color: overlay.fill }

  contentItem: Item {
    // Nothing behind the lock takes a key or a click.
    Keys.onPressed: function(event) {
      event.accepted = true
      if (event.key === Qt.Key_Escape) overlay.closeRequested()
    }
    MouseArea {
      anchors.fill: parent
      acceptedButtons: Qt.AllButtons
      hoverEnabled: true
      onWheel: function(wheel) { wheel.accepted = true }
    }

    Column {
      id: lockColumn
      visible: overlay.asking
      anchors.centerIn: parent
      width: Math.min(parent.width - Style.space(overlay.compact ? 32 : 48), Style.space(320))
      spacing: Style.space(overlay.compact ? 10 : 14)

      Text {
        textFormat: Text.PlainText
        anchors.horizontalCenter: parent.horizontalCenter
        text: "󰌾"
        color: overlay.accent
        font.family: overlay.fontFamily
        font.pixelSize: Style.font.iconLarge * (overlay.compact ? 1.4 : 1.8)
      }

      Text {
        textFormat: Text.PlainText
        objectName: "appLockTitle"
        anchors.horizontalCenter: parent.horizontalCenter
        text: "OmaWhatsApp is locked"
        color: overlay.foreground
        font.family: overlay.fontFamily
        font.pixelSize: overlay.compact ? Style.font.heading : Style.font.title
        font.weight: Font.DemiBold
      }

      SafeTextField {
        id: pinField
        objectName: "appLockPin"
        width: parent.width
        password: true
        enabled: overlay.retryAfter === 0
        placeholderText: overlay.retryAfter > 0 ? "Try again in " + overlay.retryAfter + " s" : "PIN"
        horizontalAlignment: TextInput.AlignHCenter
        foreground: overlay.foreground
        accent: overlay.accent
        font.family: overlay.fontFamily
        maximumLength: 64
        Keys.onReturnPressed: overlay.submit()
        Keys.onEnterPressed: overlay.submit()
        Keys.onEscapePressed: overlay.closeRequested()
      }

      Text {
        textFormat: Text.PlainText
        objectName: "appLockError"
        visible: text !== ""
        width: parent.width
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        text: overlay.service ? String(overlay.service.appLockError || "") : ""
        color: overlay.urgent
        font.family: overlay.fontFamily
        font.pixelSize: Style.font.caption
      }

      Rectangle {
        id: unlockButton
        objectName: "appLockUnlock"
        anchors.horizontalCenter: parent.horizontalCenter
        readonly property bool usable: !overlay.busy && overlay.retryAfter === 0 && pinField.text !== ""
        width: unlockLabel.implicitWidth + Style.space(32)
        height: Style.space(34)
        radius: Style.cornerRadius
        color: usable ? overlay.accent : Style.normalFillFor(overlay.foreground, overlay.accent)
        Text {
          textFormat: Text.PlainText
          id: unlockLabel
          anchors.centerIn: parent
          text: overlay.busy ? "Checking…" : "Unlock"
          color: unlockButton.usable ? overlay.fill : overlay.muted
          font.family: overlay.fontFamily
          font.pixelSize: Style.font.caption
        }
        HoverHandler { cursorShape: unlockButton.usable ? Qt.PointingHandCursor : Qt.ArrowCursor }
        TapHandler { onTapped: overlay.submit() }
      }

      Text {
        textFormat: Text.PlainText
        objectName: "appLockForgot"
        width: parent.width
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        text: "Forgot it? Remove app-lock.json from OmaWhatsApp's state folder (~/.local/state/omawhatsapp)."
        color: overlay.muted
        font.family: overlay.fontFamily
        font.pixelSize: Style.font.caption
      }
    }
  }
}
