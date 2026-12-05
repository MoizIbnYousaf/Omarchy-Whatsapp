"""Every untrusted image/container must cross the resource-limited worker."""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]

class MediaInventory(unittest.TestCase):
    def test_no_direct_image_or_media_decoder(self):
        for path in (ROOT / 'plugins/omawhatsapp').rglob('*.qml'):
            text = path.read_text()
            for match in re.finditer(r'(?m)^\s*(?:(\w+)\.)?(Image|BorderImage|AnimatedImage|AnimatedSprite|SpriteSequence|MediaPlayer)\s*\{', text):
                with self.subTest(file=path.name, primitive=match.group(2)):
                    allowed = (path.name in {'SafeImage.qml', 'SafeAnimatedImage.qml'} and match.groups() == ('Native', 'AnimatedImage')) or (path.name == 'SafeMediaPlayer.qml' and match.groups() == (None, 'MediaPlayer'))
                    self.assertTrue(allowed, 'Route external media through the bounded worker')
    def test_audio_devices_follow_the_desktop_default(self):
        # Qt binds an implicit device once, at construction. Long-lived
        # players and the shared recorder must use the wrappers that follow
        # the desktop's current output and microphone.
        wrappers = {'SystemAudioOutput.qml': 'AudioOutput', 'SystemAudioInput.qml': 'AudioInput'}
        for path in (ROOT / 'plugins/omawhatsapp').rglob('*.qml'):
            text = path.read_text()
            for match in re.finditer(r'(?m)^\s*(?:\w+\.)?(AudioOutput|AudioInput)\s*\{', text):
                with self.subTest(file=path.name, primitive=match.group(1)):
                    self.assertEqual(wrappers.get(path.name), match.group(1),
                                     'Use SystemAudioOutput/SystemAudioInput instead')
        for name, primitive in wrappers.items():
            text = (ROOT / 'plugins/omawhatsapp' / name).read_text()
            self.assertRegex(text, r'(?m)^%s\s*\{' % primitive)
            self.assertIn('MediaDevices', text)
            # A live binding to the desktop default, not a one-off choice:
            # the device follows systemDefault, which follows MediaDevices.
            kind = 'Output' if primitive == 'AudioOutput' else 'Input'
            self.assertRegex(text, r'(?m)^\s*property audioDevice systemDefault: '
                                   r'audioDevices\.defaultAudio%s\s*$' % kind)
            if primitive == 'AudioOutput':
                self.assertRegex(text, r'(?m)^\s*device: systemDefault\s*$')
            else:
                # Held only while a recording runs.
                self.assertRegex(text, r'(?s)Binding on device \{\s*when: root\.followDefault\s*'
                                       r'value: root\.systemDefault\s')
    def test_shell_native_code_contains_no_file_decoder(self):
        for name in ('inputs.cpp', 'media_items.h'):
            text = (ROOT/'native'/name).read_text()
            self.assertNotRegex(text, r'QImageReader|QMovie|QPixmap|QImage::fromData|\.load\(')
    def test_notification_icon_is_only_a_public_constant(self):
        text = (ROOT/'bin/omawhatsapp_core.py').read_text()
        start=text.index('    def _notification_command(')
        body=text[start:text.index('\n    @staticmethod',start)]
        self.assertIn('NOTIFY_APP_ICON',body)
        self.assertNotIn('avatar',body)
