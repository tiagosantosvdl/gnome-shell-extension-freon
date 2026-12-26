// Run through providers_test.py: the providers under GJS, with stand-ins for
// the programs, sysfs and UDisks2.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import BatteryUtil from '../extension/batteryUtil.js';
import FreeipmiUtil from '../extension/freeipmiUtil.js';
import LiquidctlUtil from '../extension/liquidctlUtil.js';
import NvidiaUtil from '../extension/nvidiaUtil.js';
import NvmecliUtil from '../extension/nvmecliUtil.js';
import SensorsUtil from '../extension/sensorsUtil.js';
import SmartctlUtil from '../extension/smartctlUtil.js';
import Udisks2Util from '../extension/udisks2.js';

const root = GLib.getenv('TEST_ROOT');
const bin = `${root}/bin`;
const logged = [];
// Everything that reaches the journal, warnings of GLib included.
GLib.log_set_writer_func((_level, fields) => {
    logged.push(new TextDecoder().decode(fields.MESSAGE));
    return GLib.LogWriterOutput.HANDLED;
});

function equal(actual, expected, message) {
    const [a, b] = [actual, expected].map(value => JSON.stringify(value));
    if (a !== b)
        throw new Error(`${message}: ${a?.slice(0, 500)} instead of ${b}`);
}

const pause = milliseconds => new Promise(resolve => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    });
});

async function eventually(condition, message) {
    const end = GLib.get_monotonic_time() + 8 * GLib.USEC_PER_SEC;
    while (!condition()) {
        if (GLib.get_monotonic_time() > end)
            throw new Error(`waited too long: ${message}`);
        await pause(20);
    }
}

function write(path, text) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
    GLib.file_set_contents(path, text);
}

function program(name, script) {
    write(`${bin}/${name}`, `#!/bin/sh\nPATH=/usr/bin:/bin\necho "$$ $*" >> '${root}/${name}.calls'\n${script}\n`);
    GLib.chmod(`${bin}/${name}`, 0o755);
    GLib.unlink(`${root}/${name}.calls`);
}

function calls(name) {
    try {
        const text = new TextDecoder().decode(GLib.file_get_contents(`${root}/${name}.calls`)[1]);
        return text.trim().split('\n').map(line => line.split(' '));
    } catch {
        return [];
    }
}

const isRunning = pid => GLib.file_test(`/proc/${pid}`, GLib.FileTest.EXISTS);

// A provider that counts its updates, and refresh() with the result awaited.
function create(ProviderClass) {
    const provider = new ProviderClass(() => {
        provider.updates++;
    });
    provider.updates = 0;
    provider.next = async () => {
        const {updates} = provider;
        provider.refresh();
        await eventually(() => provider.updates > updates && !provider._reading, `${provider.name} update`);
        return provider.data;
    };
    return provider;
}

const values = (readings, property = 'temp') => readings.map(r => [r.label, r.failed ? 'failed' : r[property]]);

const GOOD = JSON.stringify({
    'k10temp-pci-00c3': {Tctl: {temp1_input: 41.5}},
    'nct6775-isa-0290': {fan1: {fan1_input: 900}, in0: {in0_input: 1.02}},
    'amdgpu-pci-0300': {edge: {temp1_input: 38}, PPT: {power1_average: 7}},
    'nvme-pci-0100': {Composite: {temp1_input: 35}},
});

const tests = {
    async 'lm-sensors gives readings of every kind'() {
        program('sensors', `cat <<'END'\n${GOOD}\nEND`);
        const sensors = create(SensorsUtil);
        equal([sensors.answered, sensors.data], [false, null], 'before the first answer');
        const data = await sensors.next();
        equal(values(data.temp), [['Tctl', 41.5]], 'temperatures');
        equal(values(data.gpu), [['edge', 38]], 'graphics card');
        equal(values(data.disks), [['Composite', 35]], 'drives');
        equal(values(data.rpm, 'rpm'), [['fan1', 900]], 'fans');
        equal(values(data.volt, 'volt'), [['in0', 1.02]], 'voltages');
        equal(values(data.power, 'power'), [['PPT', 7]], 'power');
        equal(data.temp[0].device.name, 'CPU', 'device');
        equal(logged, [], 'nothing to log');
    },

    async 'chips are described from sysfs'() {
        const sysfs = `${root}/sys`;
        write(`${sysfs}/bus/pci/devices/0000:01:00.0/class`, '0x010802\n');
        write(`${sysfs}/bus/pci/devices/0000:01:00.0/nvme/nvme0/model`, 'Example SSD 1TB  \n');
        write(`${sysfs}/bus/pci/devices/0000:03:00.0/vendor`, '0x1002\n');
        write(`${sysfs}/class/hwmon/hwmon0/name`, 'drivetemp\n');
        write(`${sysfs}/class/hwmon/hwmon0/device/model`, 'Example HDD\n');
        GLib.mkdir_with_parents(`${sysfs}/bus/scsi`, 0o755);
        Gio.File.new_for_path(`${sysfs}/class/hwmon/hwmon0/device/subsystem`)
            .make_symbolic_link('../../../../bus/scsi', null);
        program('sensors', `cat <<'END'\n${JSON.stringify({
            'nvme-pci-0100': {Composite: {temp1_input: 35}},
            'amdgpu-pci-0300': {edge: {temp1_input: 38}},
            'drivetemp-scsi-0-0': {temp1: {temp1_input: 30}},
        })}\nEND`);
        const sensors = create(SensorsUtil);
        sensors._sysfs = sysfs;
        const {gpu, disks} = await sensors.next();
        equal(gpu.map(r => r.device.name), ['AMD GPU'], 'vendor of the graphics card');
        equal(disks.map(r => r.device.name), ['Example SSD 1TB', 'Example HDD'], 'models of the drives');
    },

    async 'a failed reading is not shown as current, and logged once'() {
        program('sensors', `cat <<'END'\n${GOOD}\nEND`);
        const sensors = create(SensorsUtil);
        await sensors.next();
        program('sensors', 'echo "broken"; exit 1');
        equal(await sensors.next(), null, 'no readings');
        await sensors.next();
        await sensors.next();
        equal(logged.length, 1, `one message: ${logged}`);
        program('sensors', `cat <<'END'\n${GOOD}\nEND`);
        equal(values((await sensors.next()).temp), [['Tctl', 41.5]], 'readings are back');
    },

    async 'no sensors at all is an answer, not a failure'() {
        program('sensors', 'echo "No sensors found!" >&2; exit 1');
        const sensors = create(SensorsUtil);
        equal((await sensors.next()).temp, [], 'empty');
        equal(sensors.missing, false, 'installed');
        equal(logged, [], 'nothing to log');
    },

    async 'text that is not UTF-8 does not stop the readings'() {
        program('sensors', `printf '{"x-isa-0000":{"caf\\351":{"temp1_input":20}}}'`);
        const data = await create(SensorsUtil).next();
        equal(data.temp.map(r => r.temp), [20], 'reading');
    },

    async 'a program that hangs runs once, and is ended after the time limit'() {
        program('sensors', 'exec sleep 60');
        const sensors = create(SensorsUtil);
        sensors._commandSeconds = 2;
        sensors.refresh();
        await eventually(() => calls('sensors').length === 1, 'the start');
        for (let i = 0; i < 5; i++) {
            sensors.refresh();
            await pause(50);
        }
        equal(calls('sensors').length, 1, 'number of processes');
        const [[pid]] = calls('sensors');
        equal(isRunning(pid), true, 'before the limit');
        await eventually(() => sensors.updates === 1, 'the limit');
        equal(sensors.data, null, 'readings');
        await eventually(() => !isRunning(pid), 'its end');
        equal(logged.length, 1, 'logged');
    },

    async 'the whole reading has a time limit too'() {
        const sensors = create(SensorsUtil);
        sensors._readingSeconds = 1;
        sensors.read = () => new Promise(() => {});
        sensors.refresh();
        await eventually(() => sensors.updates === 1, 'the limit');
        equal([sensors.answered, sensors.data], [true, null], 'given up');
        sensors.refresh();
        await pause(50);
        equal(sensors.updates, 1, 'not started again while the first one is still there');
    },

    async 'destroying a provider ends its program, and the next one reads at once'() {
        program('sensors', `[ -e '${root}/slow' ] && exec sleep 60\ncat <<'END'\n${GOOD}\nEND`);
        write(`${root}/slow`, '');
        const first = create(SensorsUtil);
        first.refresh();
        await eventually(() => calls('sensors').length === 1, 'the start');
        const [[pid]] = calls('sensors');
        GLib.unlink(`${root}/slow`);
        first.destroy();
        const second = create(SensorsUtil);
        equal(values((await second.next()).temp), [['Tctl', 41.5]], 'second provider');
        equal(isRunning(pid), false, 'first program');
        await pause(100);
        first.refresh();
        await pause(100);
        equal(first.updates, 0, 'updates of the first provider');
        equal(calls('sensors').length, 2, 'number of processes');
        equal(logged, [], 'nothing to log');
    },

    async 'a program left hanging by an earlier provider is ended at the limit'() {
        program('liquidctl', `[ -e '${root}/hang' ] && exec sleep 60\necho '[]'`);
        write(`${root}/hang`, '');
        const first = create(LiquidctlUtil);
        first.refresh();
        await eventually(() => calls('liquidctl').length === 1, 'the start');
        const [[pid]] = calls('liquidctl');
        first.destroy();
        await pause(100);
        equal(isRunning(pid), true, 'not ended in the middle');
        GLib.unlink(`${root}/hang`);
        const second = create(LiquidctlUtil);
        second._commandSeconds = 1;
        equal(await second.next(), null, 'waits for the first one');
        await eventually(() => !isRunning(pid), 'its end');
        equal(calls('liquidctl').length, 1, 'number of processes');
        equal((await second.next()).temp, [], 'then reads');
    },

    async 'ipmi-sensors is never ended, so that its cache is complete'() {
        program('ipmi-sensors', `if [ ! -e '${root}/cache' ]; then sleep 2; echo done > '${root}/cache'; fi
echo '1,CPU,Temperature,40.00,C,OK'`);
        const slow = create(FreeipmiUtil);
        slow._commandSeconds = 1;
        equal(await slow.next(), null, 'too slow');
        equal(GLib.file_test(`${root}/cache`, GLib.FileTest.EXISTS), false, 'still busy');
        slow.destroy();
        const next = create(FreeipmiUtil);
        equal(values((await next.next()).temp), [['CPU', 40]], 'after the first one is done');
        equal(calls('ipmi-sensors').length, 2, 'number of processes');
    },

    async 'endless output is cut off'() {
        program('sensors', 'exec yes');
        const sensors = create(SensorsUtil);
        equal(await sensors.next(), null, 'no readings');
        const [[pid]] = calls('sensors');
        await eventually(() => !isRunning(pid), 'its end');
        equal(/bytes of output/.test(logged[0]), true, 'reason');
    },

    async 'a missing program is not looked for at every update'() {
        GLib.unlink(`${bin}/sensors`);
        const sensors = create(SensorsUtil);
        equal(await sensors.next(), null, 'no readings');
        equal(sensors.missing, true, 'missing');
        program('sensors', `cat <<'END'\n${GOOD}\nEND`);
        sensors.refresh();
        await pause(100);
        equal(sensors.updates, 1, 'not yet');
        sensors._missingSince -= 60;
        equal(values((await sensors.next()).temp), [['Tctl', 41.5]], 'found when installed');
        equal(sensors.missing, false, 'no longer missing');
    },

    async 'a program that was replaced by another path is found again'() {
        program('sensors', `cat <<'END'\n${GOOD}\nEND`);
        const sensors = create(SensorsUtil);
        await sensors.next();
        GLib.unlink(`${bin}/sensors`);
        equal(await sensors.next(), null, 'gone');
        equal(await sensors.next(), null, 'looked up');
        equal(sensors.missing, true, 'missing');
    },

    async 'repeated readings leave no open files behind'() {
        program('sensors', `cat <<'END'\n${GOOD}\nEND`);
        const providers = [create(SensorsUtil), create(BatteryUtil)];
        const count = () => {
            const dir = GLib.Dir.open('/proc/self/fd', 0);
            let n = 0;
            while (dir.read_name() !== null)
                n++;
            dir.close();
            return n;
        };
        for (const provider of providers)
            await provider.next();
        const before = count();
        for (let i = 0; i < 20; i++) {
            for (const provider of providers)
                await provider.next();
        }
        equal(count() <= before + 2, true, `open files: ${before}, then ${count()}`);
    },

    async 'FreeIPMI: names of object properties, repeated names, no value'() {
        program('ipmi-sensors', `cat <<'END'
ID,Name,Type,Reading,Units,Event
1,constructor,Temperature,40.00,C,'OK'
2,length,Temperature,41.00,C,'OK'
3,FAN,Fan,900.00,RPM,'OK'
4,FAN,Fan,950.00,RPM,'OK'
5,12V,Voltage,12.10,V,'OK'
6,PSU,Power Supply,N/A,N/A,'Presence detected'
END`);
        const data = await create(FreeipmiUtil).next();
        equal(values(data.temp), [['constructor', 40], ['length', 41]], 'temperatures');
        equal(values(data.rpm, 'rpm'), [['FAN', 950]], 'fans');
        equal(values(data.volt, 'volt'), [['12V', 12.1]], 'voltages');
        equal(calls('ipmi-sensors').map(([, ...args]) => args), [['--comma-separated-output']], 'command');
    },

    async 'liquidctl: values of the wrong type are left out'() {
        program('liquidctl', `cat <<'END'
[{"description": "NZXT Kraken X (X53, X63 or X73)", "status": [
  {"key": "Liquid temperature", "value": 30.5, "unit": "°C"},
  {"key": "Pump speed", "value": 1900, "unit": "rpm"},
  {"key": "Pump duty", "value": 60, "unit": "%"},
  {"key": "Fan speed", "value": "fast", "unit": "rpm"},
  {"key": "Odd", "value": 1, "unit": "constructor"}]}, null, {"description": 5}]
END`);
        const data = await create(LiquidctlUtil).next();
        equal(values(data.temp), [['Kraken X Liquid', 30.5]], 'temperatures');
        equal(data.temp[0].device.name, 'Kraken X', 'device');
        equal(values(data.rpm, 'rpm'), [['Kraken X Pump', 1900]], 'fans');
    },

    async 'smartctl: a drive that hangs or refuses does not hide the others'() {
        program('smartctl', `case "$*" in
*--scan*) echo '{"devices":[{"name":"/dev/a"},{"name":"/dev/b"},{"name":"/dev/c"},{"name":"--test=long"}]}' ;;
*/dev/a*) echo '{"model_name":"Disk","temperature":{"current":31}}' ;;
*/dev/b*) if [ -e '${root}/hang' ]; then exec sleep 60; fi
          echo '{"model_name":"Disk","temperature":{"current":32}}'; exit 64 ;;
*/dev/c*) if [ -e '${root}/asleep' ]; then echo '{}'; exit 3; fi
          echo '{"model_name":"Old","temperature":{"current":33}}' ;;
esac`);
        const smartctl = create(SmartctlUtil);
        smartctl._commandSeconds = 1;
        equal(values((await smartctl.next()).disks), [['Disk', 31], ['Disk', 32], ['Old', 33]], 'all');
        equal(logged, [], 'old errors of a drive are no failure');
        write(`${root}/hang`, '');
        write(`${root}/asleep`, '');
        equal(values((await smartctl.next()).disks), [['Disk', 31], ['Disk', 'failed'], ['Old', null]],
            'one hangs, one sleeps');
        GLib.unlink(`${root}/hang`);
        GLib.unlink(`${root}/asleep`);
        equal(values((await smartctl.next()).disks), [['Disk', 31], ['Disk', 32], ['Old', 33]], 'all again');
        equal(calls('smartctl').filter(line => line.includes('--scan')).length, 1, 'scans');
        equal(calls('smartctl').filter(line => line.includes('--test=long')).length, 0, 'options from outside');
        equal(calls('smartctl').every(line => line.includes('--scan') || line.includes('standby,3')), true, 'standby');
    },

    async 'every drive without access is logged, once'() {
        program('smartctl', `case "$*" in
*--scan*) echo '{"devices":[{"name":"/dev/a"},{"name":"/dev/b"},{"name":"/dev/c"}]}' ;;
*/dev/a*) echo '{}' ;;
*/dev/b*) if [ -e '${root}/refused' ]; then echo '{}'; else echo '{"model_name":"B","temperature":{"current":32}}'; fi ;;
*/dev/c*) echo '{"model_name":"C","temperature":{"current":33}}' ;;
esac`);
        const smartctl = create(SmartctlUtil);
        equal(values((await smartctl.next()).disks), [['B', 32], ['C', 33]], 'the first one is refused');
        write(`${root}/refused`, '');
        for (let i = 0; i < 3; i++) {
            smartctl._loggedTime -= 61;
            equal(values((await smartctl.next()).disks), [['B', 'failed'], ['C', 33]], 'the second one as well');
        }
        equal(logged.map(message => message.match(/\/dev\/./)?.[0]), ['/dev/a', '/dev/b'], 'messages');
        GLib.unlink(`${root}/refused`);
    },

    async 'a failure that comes back later is logged again'() {
        const sensors = create(SensorsUtil);
        const read = async script => {
            program('sensors', script);
            await sensors.next();
        };
        await read('echo broken');
        await read('echo "{}"');
        await read('echo broken');
        equal(logged.length, 1, 'soon after');
        for (const [message, time] of sensors._logged)
            sensors._logged.set(message, time - 601);
        sensors._loggedTime -= 601;
        await read('echo broken');
        equal(logged.length, 1, 'still the same failure');
        await read('echo "{}"');
        await read('echo broken');
        equal(logged.length, 2, 'after it was solved');
    },

    async 'two failures that take turns are logged once each'() {
        const sensors = create(SensorsUtil);
        for (let i = 0; i < 4; i++) {
            program('sensors', i % 2 ? 'echo broken' : 'kill -9 $$');
            equal(await sensors.next(), null, 'no readings');
            sensors._loggedTime -= 61;
        }
        equal(logged.length, 2, `two messages: ${logged}`);
    },

    async 'liquidctl: a device without a value does not stop the others'() {
        program('liquidctl', `echo '[{"description":"NZXT X (y)","status":[
{"key":"Pump voltage","value":null,"unit":"V"},{"key":"Fan speed","value":null,"unit":"rpm"},
{"key":"Liquid temperature","value":30.5,"unit":"°C"}]}]'`);
        const data = await create(LiquidctlUtil).next();
        equal([values(data.temp), data.rpm, data.volt], [[['X Liquid', 30.5]], [], []], 'readings');
    },

    async 'nvme-cli: refused access is a failure of that drive only'() {
        const list = JSON.stringify({Devices: [
            {DevicePath: '/dev/nvme0n1', ModelNumber: 'One'}, {DevicePath: '/dev/nvme1n1', ModelNumber: 'Two'}]});
        program('nvme', `case "$1 $2" in
'list -o') echo '${list}' ;;
'smart-log /dev/nvme0n1') echo '{"temperature":310,"temperature_sensor_1":311,"temperature_sensor_2":320}' ;;
*) echo 'Permission denied' >&2; exit 1 ;;
esac`);
        const nvme = create(NvmecliUtil);
        const data = await nvme.next();
        equal(data.disks.map(r => [r.label, Math.round(r.temp)]), [['One S1', 38], ['One S2', 47]], 'readings');
        equal(logged.length, 1, 'the other one is logged');
        program('nvme', `[ "$1" = list ] && echo '${list}'; exit 1`);
        equal(values((await nvme.next()).disks), [['One S1', 'failed'], ['One S2', 'failed']], 'refused later');
        equal(await create(NvmecliUtil).next(), null, 'refused from the start');
    },

    async 'NVIDIA: identical cards, a sleeping card, one that may go to sleep'() {
        const directory = `${root}/nvidia`;
        const power = (d3, memory) =>
            `Runtime D3 status:          ${d3}\nTegra iGPU Rail-Gating:     Disabled\nVideo Memory:               ${memory}\n`;
        write(`${directory}/0000:01:00.0/power`, power('Disabled by default', 'Active'));
        write(`${directory}/0000:02:00.0/power`, power('Enabled (fine-grained)', 'Active'));
        program('nvidia-smi', `case "$*" in
pmon*) printf '# gpu pid type sm command\\n# Idx # C/G %% name\\n 0 - - - - \\n' ;;
*01:00.0) echo 'NVIDIA X, 50'; echo 'WARNING: infoROM is corrupted' ;;
*) echo 'NVIDIA X, 60' ;;
esac`);
        const nvidia = create(NvidiaUtil);
        nvidia._directory = directory;
        const {gpu} = await nvidia.next();
        equal(gpu.map(r => [r.key, r.label, r.temp]),
            [['nvidia/0000:01:00.0', 'NVIDIA X', 50], ['nvidia/0000:02:00.0', 'NVIDIA X', 60]], 'readings');
        equal(calls('nvidia-smi').filter(line => line[1] === 'pmon').length, 1, 'only for the card that can sleep');

        program('nvidia-smi', 'echo "NVIDIA X, 70"');
        equal((await nvidia.next()).gpu.map(r => r.temp), [70, 60], 'left alone for a while');
        write(`${directory}/0000:02:00.0/power`, power('Enabled (fine-grained)', 'Off'));
        equal((await nvidia.next()).gpu.map(r => r.temp), [70, null], 'asleep');
        equal(calls('nvidia-smi').every(line => line.at(-1) === '--id=0000:01:00.0'), true, 'not woken up');
        write(`${directory}/0000:02:00.0/power`, power('Enabled (fine-grained)', 'Active'));
        equal((await nvidia.next()).gpu.map(r => r.temp), [70, 70], 'awake again');
        equal(logged, [], 'nothing to log');
    },

    async 'NVIDIA: one failing card keeps its name, and no driver is no failure'() {
        const directory = `${root}/nvidia-2`;
        write(`${directory}/0000:01:00.0/power`, '');
        write(`${directory}/0000:02:00.0/power`, '');
        program('nvidia-smi', 'echo "NVIDIA X, 50"');
        const nvidia = create(NvidiaUtil);
        nvidia._directory = directory;
        await nvidia.next();
        program('nvidia-smi', `case "$*" in *01:00.0) echo 'Unknown Error'; exit 1 ;; *) echo 'NVIDIA X, 51' ;; esac`);
        equal(values((await nvidia.next()).gpu), [['NVIDIA X', 'failed'], ['NVIDIA X', 51]], 'one fails');
        logged.length = 0;
        const none = create(NvidiaUtil);
        none._directory = `${root}/absent`;
        equal((await none.next()).gpu, [], 'no driver');
        equal(logged, [], 'nothing to log');
    },

    async 'batteries are read again at every update'() {
        const directory = `${root}/power_supply`;
        write(`${directory}/AC/online`, '1\n');
        write(`${directory}/BAT0/power_now`, '7250000\n');
        write(`${directory}/BAT0/status`, 'Discharging\n');
        const battery = create(BatteryUtil);
        battery._directory = directory;
        equal(values((await battery.next()).battery, 'power'), [['BAT0 Power', -7.25]], 'first');
        write(`${directory}/BAT0/power_now`, '9000000\n');
        write(`${directory}/BAT0/status`, 'Charging\n');
        write(`${directory}/BAT1/current_now`, '1500000\n');
        write(`${directory}/BAT1/voltage_now`, '10000000\n');
        equal(values((await battery.next()).battery, 'power'), [['BAT0 Power', 9], ['BAT1 Power', 15]], 'second');
        battery._directory = `${root}/absent`;
        equal((await battery.next()).battery, [], 'none');
    },

    async 'UDisks2: drives come, go and warm up'() {
        // providers_test.py starts a private bus and makes it the system bus.
        const address = GLib.getenv('DBUS_SYSTEM_BUS_ADDRESS');
        if (!address || address !== GLib.getenv('DBUS_SESSION_BUS_ADDRESS')) {
            print('No private bus, skipped');
            return;
        }
        const connection = Gio.DBusConnection.new_for_address_sync(address,
            Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION, null, null);
        const service = new Drives(connection);
        service.add('b', 'Same', 300.15);
        service.add('a', 'Same', 310.15);
        service.add('usb', 'Stick', null);
        Gio.bus_own_name_on_connection(connection, 'org.freedesktop.UDisks2', Gio.BusNameOwnerFlags.NONE, null, null);

        const udisks = create(Udisks2Util);
        const disks = async () => ((await udisks.next())?.disks ?? []).map(r => [r.label, Math.round(r.temp)]);
        const settle = async expected => {
            let found = null;
            for (let i = 0; i < 100 && JSON.stringify(found) !== JSON.stringify(expected); i++) {
                found = await disks();
                await pause(20);
            }
            return found;
        };
        const both = [['Same', 37], ['Same', 27]];
        equal(await settle(both), both, 'by object path');
        service.setTemperature('b', 303.15);
        const warmer = [['Same', 37], ['Same', 30]];
        equal(await settle(warmer), warmer, 'a new temperature');
        service.remove('a');
        equal(await settle([['Same', 30]]), [['Same', 30]], 'a drive taken out');
        service.add('c', '', 320.15, 'By-Id-1');
        const added = [['Same', 30], ['By-Id-1', 47]];
        equal(await settle(added), added, 'a new drive');
        udisks.destroy();
        connection.close_sync(null);
    },
};

// A small UDisks2.
class Drives {
    static xml = Gio.DBusNodeInfo.new_for_xml(`<node>
        <interface name="org.freedesktop.UDisks2.Drive">
            <property type="s" name="Model" access="read"/><property type="s" name="Id" access="read"/>
        </interface>
        <interface name="org.freedesktop.UDisks2.Drive.Ata">
            <property type="d" name="SmartTemperature" access="read"/>
        </interface></node>`);

    constructor(connection) {
        this._connection = connection;
        this._drives = new Map();
        const manager = Gio.DBusNodeInfo.new_for_xml(`<node>
            <interface name="org.freedesktop.DBus.ObjectManager">
                <method name="GetManagedObjects"><arg type="a{oa{sa{sv}}}" direction="out"/></method>
            </interface></node>`).interfaces[0];
        const objects = () => Object.fromEntries(
            [...this._drives].map(([name, drive]) => [this._path(name), this._interfaces(drive)]));
        this._register('/org/freedesktop/UDisks2', manager, {},
            () => new GLib.Variant('(a{oa{sa{sv}}})', [objects()]));
    }

    _path = name => `/org/freedesktop/UDisks2/drives/${name}`;

    _register(path, info, properties, call) {
        return this._connection.register_object(path, info,
            (_connection, _sender, _path, _interface, _method, _args, invocation) => invocation.return_value(call()),
            (_connection, _sender, _path, _interface, property) => properties()[property], null);
    }

    _interfaces({model, id, temperature}) {
        const interfaces = {'org.freedesktop.UDisks2.Drive':
            {Model: new GLib.Variant('s', model), Id: new GLib.Variant('s', id)}};
        if (temperature !== null)
            interfaces['org.freedesktop.UDisks2.Drive.Ata'] = {SmartTemperature: new GLib.Variant('d', temperature)};
        return interfaces;
    }

    _emit(path, name, signal, parameters) {
        this._connection.emit_signal(null, path, name, signal, parameters);
    }

    add(name, model, temperature, id = '') {
        const drive = {model, id, temperature};
        this._drives.set(name, drive);
        drive.ids = Object.keys(this._interfaces(drive)).map(interfaceName => this._register(this._path(name),
            Drives.xml.lookup_interface(interfaceName), () => this._interfaces(drive)[interfaceName]));
        this._emit('/org/freedesktop/UDisks2', 'org.freedesktop.DBus.ObjectManager', 'InterfacesAdded',
            new GLib.Variant('(oa{sa{sv}})', [this._path(name), this._interfaces(drive)]));
    }

    remove(name) {
        const drive = this._drives.get(name);
        this._drives.delete(name);
        drive.ids.forEach(id => this._connection.unregister_object(id));
        this._emit('/org/freedesktop/UDisks2', 'org.freedesktop.DBus.ObjectManager', 'InterfacesRemoved',
            new GLib.Variant('(oas)', [this._path(name), Object.keys(this._interfaces(drive))]));
    }

    setTemperature(name, temperature) {
        this._drives.get(name).temperature = temperature;
        this._emit(this._path(name), 'org.freedesktop.DBus.Properties', 'PropertiesChanged',
            new GLib.Variant('(sa{sv}as)', ['org.freedesktop.UDisks2.Drive.Ata',
                {SmartTemperature: new GLib.Variant('d', temperature)}, []]));
    }
}

const loop = new GLib.MainLoop(null, false);
let failures = 0;
(async () => {
    for (const [name, test] of Object.entries(tests)) {
        if (System.programArgs.length > 0 && !System.programArgs.some(part => name.includes(part)))
            continue;
        logged.length = 0;
        try {
            await test();
            print(`ok ${name}`);
        } catch (e) {
            failures++;
            print(`FAILED ${name}: ${e.message}\n${e.stack}\nLogged: ${logged.join('\n').slice(0, 2000)}`);
        }
    }
})().finally(() => loop.quit());
loop.run();
print(failures ? `${failures} failed` : 'Provider checks passed');
System.exit(failures ? 1 : 0);
