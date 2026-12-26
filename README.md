# Freon (modified version)

[![GNOME 45–51](https://img.shields.io/badge/GNOME-45--51-blue.svg)](extension/metadata.json)
[![License: GPL v2](https://img.shields.io/badge/License-GPLv2-blue.svg)](LICENSE)

A modified version of [Freon](https://github.com/UshakovVasilii/gnome-shell-extension-freon), a GNOME Shell extension
that shows temperatures, fan speeds, voltages and power readings in the panel.

This repository is a published copy. It takes no issues or contributions.

## What is different

- Readings are grouped and named by device: CPU, GPU, memory, drive model, Wi-Fi, motherboard and so on.
- Sensors are read in the background, and only while a reading is on the panel or the menu is open.
- A selected reading that is not available shows ⚠ and stays selected until you click it.
- Drives and NVIDIA cards that are asleep are not woken up.
- The sources Bumblebee, Catalyst and hddtemp are removed, and no program runs with extra rights.

## Installation

Download the package and `SHA256SUMS` from the
[latest release](https://github.com/tiagosantosvdl/gnome-shell-extension-freon/releases/latest), and check it with
`sha256sum --check --ignore-missing SHA256SUMS`.

- **Debian and Ubuntu:** `sudo apt install ./gnome-shell-extension-freon-tiagosantosvdl_<version>_all.deb`
- **Other distributions:** install lm-sensors, then run
  `gnome-extensions install gnome-shell-extension-freon-tiagosantosvdl_<version>.zip`

This version uses the settings of the original Freon, so disable the original first. Log out and back in, then run:

```sh
gnome-extensions disable freon@UshakovVasilii_Github.yahoo.com
gnome-extensions enable freon@tiagosantosvdl.github.io
```

## Use

Click a reading in the menu to show it in the panel or to take it off. For the other settings:

```sh
gnome-extensions prefs freon@tiagosantosvdl.github.io
```

lm-sensors is the source that is on by default. liquidctl, FreeIPMI, NVIDIA, UDisks2, smartctl and nvme-cli can be
switched on in the settings and need their own programs. smartctl, nvme-cli and ipmi-sensors normally need root; their
readings are unavailable where you have no access.

The original Freon can install a polkit policy for FreeIPMI ("pkexec" mode) that allows any user to run
`/usr/sbin/ipmi-sensors` as root. This version does not use it. If it is there and you no longer use the original,
remove it:

```sh
sudo rm -f /usr/share/polkit-1/actions/com.github.UshakovVasilii.freon.ipmi-sensors.policy
```

Messages are in the journal:

```sh
journalctl --user --boot --grep '[Ff]reon'
```

## Build from source

On Debian and Ubuntu:

```sh
sudo apt install git gettext libglib2.0-bin make python3 dpkg-dev
git clone https://github.com/tiagosantosvdl/gnome-shell-extension-freon.git
cd gnome-shell-extension-freon
make release
```

The packages are written to `dist/`. `make install` installs the extension for your user only.

## Credits and license

Freon is by [UshakovVasilii and contributors](https://github.com/UshakovVasilii/gnome-shell-extension-freon) and is based
on [gnome-shell-extension-sensors](https://github.com/xtranophilist/gnome-shell-extension-sensors). The
[wiki of the original](https://github.com/UshakovVasilii/gnome-shell-extension-freon/wiki) describes the sensor sources.

Licensed under [GPL-2.0](LICENSE). [NOTICE](NOTICE) lists the authors, the changes and the licenses of the parts.
