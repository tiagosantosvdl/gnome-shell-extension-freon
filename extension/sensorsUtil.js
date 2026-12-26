// Modified by Tiago Santos since 2026-11-25 (see NOTICE).
import GLib from 'gi://GLib';

import {linkTarget, listNames, readText} from './asyncIo.js';
import {parseSensors} from './outputParsers.js';
import Provider from './provider.js';
import {chipDriver, chipPciAddress, describeChips, parseSensorsData} from './sensorLogic.js';

const DESCRIBE_AGAIN_USEC = 60 * GLib.USEC_PER_SEC;

export default class SensorsUtil extends Provider {
    constructor(onUpdate) {
        super('lm-sensors', onUpdate);
        this._sysfs = '/sys';
        this._devices = new Map();
        this._devicesOf = null;
        this._devicesTime = 0;
    }

    async read(cancellable) {
        const program = await this.program('sensors', cancellable);
        // -A: Do not show adapter -j: JSON output
        const {output, status} = await this.run([program, '-A', '-j']);
        if (status < 0)
            throw new Error('sensors: ended by a signal');
        const chips = parseSensors(output);
        await this._describe(Object.keys(chips).sort(), cancellable);

        const readings = (filter, type, family) => parseSensorsData(chips, filter, type, family, this._devices);
        return {
            temp: readings(/^temp\d+_input/, 'temp', 'generic'),
            gpu: readings(/^temp\d+_input/, 'temp', 'gpu'),
            disks: readings(/^temp\d+_input/, 'temp', 'disk'),
            rpm: readings(/^fan\d+_input/, 'rpm', 'generic'),
            volt: readings(/^in\d+_input/, 'volt', 'generic'),
            power: readings(/^power\d+_average/, 'power', 'gpu'),
        };
    }

    // Devices of the chips in the current output, described from sysfs when
    // the set of chips changes, and again every minute: a chip name is tied to
    // a bus address, not to the device in it (for example a swapped drive).
    async _describe(chips, cancellable) {
        const signature = chips.join('\n');
        const time = GLib.get_monotonic_time();
        if (this._devicesOf === signature && time - this._devicesTime < DESCRIBE_AGAIN_USEC)
            return;

        const hwmons = chips.some(chip => !chipPciAddress(chip)) ? await this._hwmons(cancellable) : new Map();
        const facts = new Map(await Promise.all(
            chips.map(async chip => [chip, await this._chipFacts(chip, hwmons, cancellable)])));
        this._devices = describeChips(chips, chip => facts.get(chip));
        this._devicesOf = signature;
        this._devicesTime = time;
    }

    // Map from driver name to its hwmon directories.
    async _hwmons(cancellable) {
        const hwmons = new Map();
        const parent = `${this._sysfs}/class/hwmon`;
        const directories = (await listNames(parent, cancellable)).map(name => `${parent}/${name}`);
        const drivers = await Promise.all(directories.map(directory => readText(`${directory}/name`, cancellable)));
        directories.forEach((directory, i) => {
            hwmons.set(drivers[i], [...hwmons.get(drivers[i]) ?? [], directory]);
        });
        return hwmons;
    }

    // Kernel facts about a chip's device: PCI class and vendor for PCI chips,
    // otherwise the sysfs subsystem of the only hwmon with that driver name.
    // Missing attributes are left out.
    async _chipFacts(chip, hwmons, cancellable) {
        const facts = {};
        const pci = chipPciAddress(chip);
        if (pci) {
            const directory = `${this._sysfs}/bus/pci/devices/${pci}`;
            facts.pciClass = await readText(`${directory}/class`, cancellable);
            facts.vendor = await readText(`${directory}/vendor`, cancellable);
            const [nvme] = await listNames(`${directory}/nvme`, cancellable);
            if (nvme)
                facts.model = await readText(`${directory}/nvme/${nvme}/model`, cancellable);
            return facts;
        }

        const directories = hwmons.get(chipDriver(chip)) ?? [];
        if (directories.length !== 1)
            return facts;
        const device = `${directories[0]}/device`;
        facts.subsystem = (await linkTarget(`${device}/subsystem`, cancellable)).split('/').pop();
        if (facts.subsystem === 'scsi' || facts.subsystem === 'nvme')
            facts.model = await readText(`${device}/model`, cancellable);
        if (facts.subsystem === 'power_supply')
            facts.psType = await readText(`${device}/type`, cancellable);
        return facts;
    }
}
