// Modified by Tiago Santos since 2026-11-25 (see NOTICE).
import GLib from 'gi://GLib';

import {parseNvmeList, parseNvmeSmartLog} from './outputParsers.js';
import Provider from './provider.js';
import {assignDevices} from './sensorLogic.js';

const LIST_AGAIN_USEC = 60 * GLib.USEC_PER_SEC;

export default class NvmecliUtil extends Provider {
    constructor(onUpdate) {
        super('nvme-cli', onUpdate);
        // Map from device file to model.
        this._drives = new Map();
        this._listed = 0;
    }

    async read(cancellable) {
        const program = await this.program('nvme', cancellable);
        const time = GLib.get_monotonic_time();
        if (!this._listed || time - this._listed > LIST_AGAIN_USEC) {
            const {output} = await this.run([program, 'list', '-o', 'json']);
            this._drives = parseNvmeList(output);
            this._listed = time;
        }
        const disks = await this.readEach([...this._drives.keys()], async drive => {
            const {output} = await this.run([program, 'smart-log', drive, '-o', 'json']);
            return parseNvmeSmartLog(output, this._drives.get(drive), drive);
        });
        return {disks: assignDevices(disks, 'nvme-cli', 'drive')};
    }
}
