"""Runs gallery-dl with one fix for reading a Chromium-family login on Linux.

Every Electron app stores its own key in the keyring under the same label,
"Chromium Safe Storage". gallery-dl takes the first one it finds, which is often
another app's key, so the browser's cookies fail to decrypt and Instagram sees
nobody logged in. Here the key is picked by the application it belongs to.
Nothing is printed or written: the key only ever goes back to gallery-dl.
"""
import sys

from gallery_dl import cookies, main

_by_label = cookies._get_gnome_keyring_password


def _by_application(browser_keyring_name):
    try:
        import secretstorage

        con = secretstorage.dbus_init()
        try:
            label = browser_keyring_name + " Safe Storage"
            application = browser_keyring_name.lower()
            for item in secretstorage.get_default_collection(con).get_all_items():
                if item.get_label() == label and item.get_attributes().get("application") == application:
                    return item.get_secret()
        finally:
            con.close()
    except Exception:
        pass
    return _by_label(browser_keyring_name)


cookies._get_gnome_keyring_password = _by_application

if __name__ == "__main__":
    sys.exit(main())
