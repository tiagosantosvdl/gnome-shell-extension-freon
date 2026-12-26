"""Run the sensor providers under GJS against stand-in programs, sysfs files and a private D-Bus."""
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
TIMEOUT_SECONDS = 60


@unittest.skipUnless(shutil.which('gjs'), 'gjs not installed')
class ProvidersTest(unittest.TestCase):
    def test_providers(self):
        command = [shutil.which('gjs'), '-m', str(ROOT / 'tests/providers.mjs')]
        daemon = shutil.which('dbus-daemon')
        if daemon and shutil.which('dbus-run-session'):
            command = [shutil.which('dbus-run-session'), f'--dbus-daemon={daemon}', '--', '/bin/sh', '-c',
                       'DBUS_SYSTEM_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS exec "$@"', 'sh', *command]
        with tempfile.TemporaryDirectory(prefix='freon-providers-') as root:
            # The stand-ins are the only programs the providers can find.
            process = subprocess.Popen(
                command, env=dict(os.environ, TEST_ROOT=root, PATH=f'{root}/bin', GIO_USE_VFS='local'),
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, start_new_session=True,
            )
            try:
                output, _ = process.communicate(timeout=TIMEOUT_SECONDS)
            finally:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait()
        self.assertEqual(process.returncode, 0, output)
        self.assertIn('Provider checks passed', output)


if __name__ == '__main__':
    unittest.main()
