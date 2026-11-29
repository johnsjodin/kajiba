'use strict';
// Makes SoundFont files (.sf2) for the tests, as the format's description says.
//
// A font is { name, presets: [{ name, bank, program, zones }], instruments: [{ name, zones }], samples }. A zone is
// { set: [[number, amount]], to (which instrument, or which sample) }, and without `to` it is what the others begin with. A sample
// is { name, data (-1 to 1), rate, root, cents, loop: [from, to], link, type (1 mono, 2 right, 4 left) }.

const INSTRUMENT = 41, SAMPLE = 53;
const keys = (low, high) => [43, low + 256 * high], strengths = (low, high) => [44, low + 256 * high];

const chunk = (id, data) => Buffer.concat([Buffer.from(id, 'latin1'), u32(data.length), data, Buffer.alloc(data.length % 2)]);
const list = (id, ...chunks) => chunk('LIST', Buffer.concat([Buffer.from(id, 'latin1'), ...chunks]));
const u16 = (x) => { const b = Buffer.alloc(2); b.writeUInt16LE(x < 0 ? x + 65536 : x); return b; };
const u32 = (x) => { const b = Buffer.alloc(4); b.writeUInt32LE(x); return b; };
const text = (name) => { const b = Buffer.alloc(20); b.write(name.slice(0, 20), 'latin1'); return b; };

// The zones of all presets, or all instruments: { firsts (each one's first zone), bags, gens }.
function zonesOf(all, target) {
  const firsts = [], bags = [], gens = [];
  for (const { zones } of all) {
    firsts.push(bags.length);
    for (const { set = [], to } of zones) {
      bags.push(Buffer.concat([u16(gens.length), u16(0)]));
      for (const [id, amount] of to === undefined ? set : [...set, [target, to]]) gens.push(Buffer.concat([u16(id), u16(amount)]));
    }
  }
  firsts.push(bags.length);
  bags.push(Buffer.concat([u16(gens.length), u16(0)]));
  gens.push(Buffer.alloc(4));
  return { firsts, bags: Buffer.concat(bags), gens: Buffer.concat(gens) };
}

function makeFont({ name = 'Test font', presets, instruments, samples }) {
  const outer = zonesOf(presets, INSTRUMENT), inner = zonesOf(instruments, SAMPLE), data = [], heads = [];
  let at = 0;
  for (const { name: called, data: wave, rate = 44100, root = 60, cents = 0, loop = [0, 0], link = 0, type = 1 } of samples) {
    const ints = Int16Array.from(wave, (x) => Math.round(x * 32767)), signed = Buffer.alloc(1);
    signed.writeInt8(cents);
    heads.push(Buffer.concat([text(called), u32(at), u32(at + ints.length), u32(at + loop[0]), u32(at + loop[1]), u32(rate), Buffer.from([root]), signed, u16(link), u16(type)]));
    data.push(Buffer.from(ints.buffer), Buffer.alloc(92)); // 46 samples of silence after each
    at += ints.length + 46;
  }
  const preset = ({ name: called, bank = 0, program = 0 }, i) => Buffer.concat([text(called), u16(program), u16(bank), u16(outer.firsts[i]), Buffer.alloc(12)]);
  const instrument = ({ name: called }, i) => Buffer.concat([text(called), u16(inner.firsts[i])]);
  const body = Buffer.concat([
    Buffer.from('sfbk', 'latin1'),
    list('INFO', chunk('ifil', Buffer.from([2, 0, 1, 0])), chunk('INAM', Buffer.from(name + '\0', 'latin1'))),
    list('sdta', chunk('smpl', Buffer.concat(data))),
    list('pdta', chunk('phdr', Buffer.concat([...presets, { name: 'EOP' }].map(preset))), chunk('pbag', outer.bags), chunk('pmod', Buffer.alloc(10)), chunk('pgen', outer.gens),
      chunk('inst', Buffer.concat([...instruments, { name: 'EOI' }].map(instrument))), chunk('ibag', inner.bags), chunk('imod', Buffer.alloc(10)), chunk('igen', inner.gens),
      chunk('shdr', Buffer.concat([...heads, Buffer.concat([text('EOS'), Buffer.alloc(26)])]))),
  ]);
  return Buffer.concat([Buffer.from('RIFF', 'latin1'), u32(body.length), body]);
}

// Reads from a file that is in memory, and counts how much.
function reader(file) {
  const read = async (from, length) => {
    read.bytes += length;
    return new Uint8Array(file.buffer, file.byteOffset + from, length);
  };
  read.bytes = 0;
  return read;
}

module.exports = { makeFont, reader, keys, strengths };
