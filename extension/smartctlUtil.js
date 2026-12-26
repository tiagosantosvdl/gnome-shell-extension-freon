// Modified by Tiago Santos since 2026-11-25 (see NOTICE).
import GLib from 'gi://GLib';

import {parseSmartctl, parseSmartctlScan} from './outputParsers.js';
import Provider from './provider.js';
import {assignDevices} from './sensorLogic.js';

const SCAN_AGAIN_USEC = 60 * GLib.USEC_PER_SEC;
// Exit status asked for when a drive is asleep; smartctl uses 1 and 2 itself.
const ASLEEP_STATUS = 3;

export default class SmartctlUtil extends Provider {
    constructor(onUpdate) {
        super('smartctl', onUpdate);
        this._drives = [];
        this._scanned = 0;
    }

    async read(cancellable) {
        const program = await this.program('smartctl', cancellable);
        const time = GLib.get_monotonic_time();
        if (!this._scanned || time - this._scanned > SCAN_AGAIN_USEC) {
            const {output} = await this.run([program, '--scan', '-j']);
            this._drives = parseSmartctlScan(output);
            this._scanned = time;
        }
        const disks = await this.readEach(this._drives, drive => this._readDrive(program, drive));
        return {disks: assignDevices(disks, 'smartctl', 'drive')};
    }

    // Does not wake up a drive that is asleep; its temperature is not available.
    async _readDrive(program, drive) {
        const {output, status} = await this.run([program, '--nocheck', `standby,${ASLEEP_STATUS}`,
            '--info', '--attributes', drive, '-j']);
        if (status === ASLEEP_STATUS)
            return this.lastReadings(drive).map(reading => ({...reading, temp: null}));
        return parseSmartctl(output, drive);
    }
}
