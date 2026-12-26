// Modified by Tiago Santos since 2026-11-25 (see NOTICE).
import GLib from 'gi://GLib';

import {listNames, readText} from './asyncIo.js';
import {parseNvidiaPower, parseNvidiaProcesses, parseNvidiaTemperature} from './outputParsers.js';
import Provider from './provider.js';

const LEAVE_ALONE_USEC = 30 * GLib.USEC_PER_SEC;

export default class NvidiaUtil extends Provider {
    constructor(onUpdate) {
        super('nvidia-smi', onUpdate);
        this._directory = '/proc/driver/nvidia/gpus';
        // By PCI address: the last reading, and until when a card that could
        // go to sleep is not asked again.
        this._cards = new Map();
    }

    async read(cancellable) {
        const program = await this.program('nvidia-smi', cancellable);
        const addresses = await listNames(this._directory, cancellable);
        for (const address of this._cards.keys()) {
            if (!addresses.includes(address))
                this._cards.delete(address);
        }
        return {gpu: await this.readEach(addresses, address => this._readCard(program, address, cancellable))};
    }

    async _readCard(program, address, cancellable) {
        const {asleep, canSleep} = parseNvidiaPower(await readText(`${this._directory}/${address}/power`, cancellable));
        const last = this._cards.get(address);

        // Asking a sleeping card for its temperature wakes it up.
        if (last && asleep) {
            last.until = 0;
            return this._describe(address, last.name, null);
        }
        if (last && GLib.get_monotonic_time() < last.until)
            return this._describe(address, last.name, last.temp);

        const {output} = await this.run([program, '--query-gpu=name,temperature.gpu', '--format=csv,noheader',
            `--id=${address}`]);
        const {name, temp} = parseNvidiaTemperature(output);

        // Even listing the processes keeps the card awake, so leave it alone
        // for a while when nothing but the display server uses it.
        const until = canSleep && await this._isUnused(program, address)
            ? GLib.get_monotonic_time() + LEAVE_ALONE_USEC
            : 0;
        this._cards.set(address, {name, temp, until});
        return this._describe(address, name, temp);
    }

    // The temperature is there already, so a failure here does not undo it.
    async _isUnused(program, address) {
        try {
            const {output} = await this.run([program, 'pmon', '--count=1', `--id=${address}`]);
            return parseNvidiaProcesses(output);
        } catch (e) {
            this._problems.push(e);
            return false;
        }
    }

    // The PCI address identifies the card, also next to one of the same model.
    _describe(address, name, temp) {
        return [{
            key: `nvidia/${address}`,
            label: name,
            temp,
            device: {id: `nvidia:${address}`, kind: 'gpu', name, provider: 'nvidia'},
        }];
    }
}
