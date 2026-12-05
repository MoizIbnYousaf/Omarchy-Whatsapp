import QtQuick

Rectangle {
  id: root
  property string iconText: ""
  property string tooltipText: ""
  property color foreground: "#eeeeee"
  property color hoverColor: foreground
  property string fontFamily: "monospace"
  property real fontSize: 20
  property real size: 22
  property bool focusable: false
  property bool hasCursor: false
  property bool bordered: false
  activeFocusOnTab: focusable
  Keys.onReturnPressed: if (focusable) root.clicked()
  Keys.onEnterPressed: if (focusable) root.clicked()
  Keys.onSpacePressed: if (focusable) root.clicked()
  signal clicked()
  signal hovered(bool isHovered)
  implicitWidth: size
  implicitHeight: size
  color: "transparent"
  Text { anchors.centerIn: parent; text: root.iconText }
  // As the shell's button: a focusable button takes focus on click.
  MouseArea {
    anchors.fill: parent
    onClicked: {
      if (root.focusable) root.forceActiveFocus()
      root.clicked()
    }
  }
}
