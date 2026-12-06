import QtQuick
import QtQuick.Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// Shared PIN lock screen for both the full app window and the bar dropdown.
Rectangle {
  id: overlay
  property var service: null
  property bool demoMode: false
  property color background: Commons.Color.background
  property color foreground: Commons.Color.foreground
  property color accent: Commons.Color.accent
  property color urgent: Commons.Color.urgent
  property string fontFamily: ""
  property bool compact: false

  visible: !demoMode && !!(service && service.appLocked)
  color: background

  onVisibleChanged: {
    if (visible) {
      unlockPinField.text = ""
      Qt.callLater(function() { unlockPinField.forceActiveFocus() })
    }
  }

  MouseArea { anchors.fill: parent }

  Column {
    anchors.centerIn: parent
    width: Math.min(parent.width - Style.space(overlay.compact ? 32 : 48), Style.space(340))
    spacing: Style.space(overlay.compact ? 10 : 12)

    Text {
      textFormat: Text.PlainText
      anchors.horizontalCenter: parent.horizontalCenter
      text: "󰌾"
      color: overlay.accent
      font.family: overlay.fontFamily
      font.pixelSize: overlay.compact ? Style.font.iconLarge * 1.5 : Style.font.iconLarge * 2
    }

    Text {
      textFormat: Text.PlainText
      anchors.horizontalCenter: parent.horizontalCenter
      text: "OmaWhatsApp is locked"
      color: overlay.foreground
      font.family: overlay.fontFamily
      font.pixelSize: overlay.compact ? Style.font.heading : Style.font.title
      font.weight: Font.DemiBold
    }

    TextField {
      id: unlockPinField
      width: parent.width
      placeholderText: "Enter PIN to unlock"
      echoMode: TextInput.Password
      font.family: overlay.fontFamily
      onAccepted: {
        if (overlay.service && !overlay.service.appLockBusy)
          overlay.service.verifyAppLock(unlockPinField.text)
      }
    }

    Text {
      textFormat: Text.PlainText
      visible: text !== ""
      width: parent.width
      horizontalAlignment: Text.AlignHCenter
      wrapMode: Text.WordWrap
      text: overlay.service ? overlay.service.appLockError : ""
      color: overlay.urgent
      font.family: overlay.fontFamily
      font.pixelSize: Style.font.caption
    }

    Button {
      anchors.horizontalCenter: parent.horizontalCenter
      text: overlay.service && overlay.service.appLockBusy ? "Checking…" : "Unlock"
      enabled: !(overlay.service && overlay.service.appLockBusy)
      foreground: overlay.foreground
      accent: overlay.accent
      fontFamily: overlay.fontFamily
      bordered: true
      onClicked: {
        if (overlay.service) overlay.service.verifyAppLock(unlockPinField.text)
      }
    }
  }
}
