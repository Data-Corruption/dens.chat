// tone.mjs LEFT RIGHT DB [SECONDS] writes a sine to standard output as
// 16-bit stereo at 48 kHz, LEFT hertz on the left and RIGHT on the right,
// 0 for a silent side, at DB dBFS, for SECONDS or until its reader goes:
// a test app's sound, which pacat plays under a name of its own. A tone
// of SECONDS fades in and out over 10 ms: cut off square it would spread
// across the spectrum, into the other tones' filters.
const [, , left = '440', right = left, db = '-20', seconds = '0'] = process.argv;
const RATE = 48000;
const amp = 32767 * 10 ** (Number(db) / 20);
const steps = [Number(left), Number(right)].map((hz) => (2 * Math.PI * hz) / RATE);
const phase = [0, 0];
// 100 ms a block, which pacat paces.
const block = Buffer.alloc((RATE / 10) * 4);
let left100ms = Number(seconds) > 0 ? Math.round(Number(seconds) * 10) : Infinity;
const frames = left100ms * (RATE / 10);
const FADE = RATE / 100;
let at = 0;

function fill() {
    for (let i = 0; i < block.length; i += 4, at++) {
        const edge = Math.min(at, frames - 1 - at);
        const gain = edge >= FADE ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * edge) / FADE);
        for (const side of [0, 1]) {
            block.writeInt16LE(steps[side] ? Math.round(amp * gain * Math.sin(phase[side])) : 0, i + 2 * side);
            phase[side] = (phase[side] + steps[side]) % (2 * Math.PI);
        }
    }
}

function write() {
    while (left100ms-- > 0) {
        fill();
        if (!process.stdout.write(Buffer.from(block))) return void process.stdout.once('drain', write);
    }
    process.stdout.end();
}
process.stdout.on('error', () => process.exit(0));
write();
