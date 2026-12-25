/// Pure-Rust ITU-T T.6 (CCITT Group 4, `/K -1`, `BlackIs1 = false`) encoder and decoder.
use std::sync::OnceLock;
///
/// Convention matches PDF `CCITTFaxDecode` with `/BlackIs1 false`:
///   pixel bit `0` = black (ink), pixel bit `1` = white (paper) in PDF polarity,
///   OR in our row slice: `true` = white (paper >= 128), `false` = black (ink < 128).
///   With `/BlackIs1 false`, white is decoded as 1 (255 in DeviceGray) and black as 0 (0 in DeviceGray).

// White terminating codes (runs 0..=63): (code_bits, bit_len)
const WHITE_TERM: [(u16, u8); 64] = [
    (0b00110101, 8), (0b000111, 6), (0b0111, 4), (0b1000, 4),
    (0b1011, 4), (0b1100, 4), (0b1110, 4), (0b1111, 4),
    (0b10011, 5), (0b10100, 5), (0b00111, 5), (0b01000, 5),
    (0b001000, 6), (0b000011, 6), (0b110100, 6), (0b110101, 6),
    (0b101010, 6), (0b101011, 6), (0b0100111, 7), (0b0001100, 7),
    (0b0001000, 7), (0b0010111, 7), (0b0000011, 7), (0b0000100, 7),
    (0b0101000, 7), (0b0101011, 7), (0b0010011, 7), (0b0100100, 7),
    (0b0011000, 7), (0b00000010, 8), (0b00000011, 8), (0b00011010, 8),
    (0b00011011, 8), (0b00010010, 8), (0b00010011, 8), (0b00010100, 8),
    (0b00010101, 8), (0b00010110, 8), (0b00010111, 8), (0b00101000, 8),
    (0b00101001, 8), (0b00101010, 8), (0b00101011, 8), (0b00101100, 8),
    (0b00101101, 8), (0b00000100, 8), (0b00000101, 8), (0b00001010, 8),
    (0b00001011, 8), (0b01010010, 8), (0b01010011, 8), (0b01010100, 8),
    (0b01010101, 8), (0b00100100, 8), (0b00100101, 8), (0b01011000, 8),
    (0b01011001, 8), (0b01011010, 8), (0b01011011, 8), (0b01001010, 8),
    (0b01001011, 8), (0b00110010, 8), (0b00110011, 8), (0b00110100, 8),
];

// White make-up codes for 64, 128, ..., 1728 (index 0 => 64, index 26 => 1728)
const WHITE_MAKEUP: [(u16, u8); 27] = [
    (0b11011, 5), (0b10010, 5), (0b010111, 6), (0b0110111, 7),
    (0b00110110, 8), (0b00110111, 8), (0b01100100, 8), (0b01100101, 8),
    (0b01101000, 8), (0b01100111, 8), (0b011001100, 9), (0b011001101, 9),
    (0b011010010, 9), (0b011010011, 9), (0b011010100, 9), (0b011010101, 9),
    (0b011010110, 9), (0b011010111, 9), (0b011011000, 9), (0b011011001, 9),
    (0b011011010, 9), (0b011011011, 9), (0b010011000, 9), (0b010011001, 9),
    (0b010011010, 9), (0b011000, 6), (0b010011011, 9),
];

// Black terminating codes (runs 0..=63)
const BLACK_TERM: [(u16, u8); 64] = [
    (0b0000110111, 10), (0b010, 3), (0b11, 2), (0b10, 2),
    (0b011, 3), (0b0011, 4), (0b0010, 4), (0b00011, 5),
    (0b000101, 6), (0b000100, 6), (0b0000100, 7), (0b0000101, 7),
    (0b0000111, 7), (0b00000100, 8), (0b00000111, 8), (0b000011000, 9),
    (0b0000010111, 10), (0b0000011000, 10), (0b0000001000, 10), (0b00001100111, 11),
    (0b00001101000, 11), (0b00001101100, 11), (0b00000110111, 11), (0b00000101000, 11),
    (0b00000010111, 11), (0b00000011000, 11), (0b000011001010, 12), (0b000011001011, 12),
    (0b000011001100, 12), (0b000011001101, 12), (0b000001101000, 12), (0b000001101001, 12),
    (0b000001101010, 12), (0b000001101011, 12), (0b000011010010, 12), (0b000011010011, 12),
    (0b000011010100, 12), (0b000011010101, 12), (0b000011010110, 12), (0b000011010111, 12),
    (0b000001101100, 12), (0b000001101101, 12), (0b000011011010, 12), (0b000011011011, 12),
    (0b000001010100, 12), (0b000001010101, 12), (0b000001010110, 12), (0b000001010111, 12),
    (0b000001100100, 12), (0b000001100101, 12), (0b000001010010, 12), (0b000001010011, 12),
    (0b000000100100, 12), (0b000000110111, 12), (0b000000111000, 12), (0b000000100111, 12),
    (0b000000101000, 12), (0b000001011000, 12), (0b000001011001, 12), (0b000000101011, 12),
    (0b000000101100, 12), (0b000001011010, 12), (0b000001100110, 12), (0b000001100111, 12),
];

// Black make-up codes for 64, 128, ..., 1728 (index 0 => 64, index 26 => 1728)
const BLACK_MAKEUP: [(u16, u8); 27] = [
    (0b0000001111, 10), (0b000011001000, 12), (0b000011001001, 12), (0b000001011011, 12),
    (0b000000110011, 12), (0b000000110100, 12), (0b000000110101, 12), (0b0000001101100, 13),
    (0b0000001101101, 13), (0b0000001001010, 13), (0b0000001001011, 13), (0b0000001001100, 13),
    (0b0000001001101, 13), (0b0000001110010, 13), (0b0000001110011, 13), (0b0000001110100, 13),
    (0b0000001110101, 13), (0b0000001110110, 13), (0b0000001110111, 13), (0b0000001010010, 13),
    (0b0000001010011, 13), (0b0000001010100, 13), (0b0000001010101, 13), (0b0000001011010, 13),
    (0b0000001011011, 13), (0b0000001100100, 13), (0b0000001100101, 13),
];

// Shared extended make-up codes for 1792, 1856, ..., 2560 (index 0 => 1792, index 12 => 2560)
const EXT_MAKEUP: [(u16, u8); 13] = [
    (0b00000001000, 11), (0b00000001100, 11), (0b00000001101, 11), (0b000000010010, 12),
    (0b000000010011, 12), (0b000000010100, 12), (0b000000010101, 12), (0b000000010110, 12),
    (0b000000010111, 12), (0b000000011100, 12), (0b000000011101, 12), (0b000000011110, 12),
    (0b000000011111, 12),
];

struct BitWriter {
    out: Vec<u8>,
    acc: u64,
    bits: u32,
}

impl BitWriter {
    fn new(cap: usize) -> Self {
        Self {
            out: Vec::with_capacity(cap),
            acc: 0,
            bits: 0,
        }
    }

    #[inline(always)]
    fn write_bits(&mut self, code: u32, len: u8) {
        self.acc = (self.acc << (len as u32)) | (code as u64);
        self.bits += len as u32;
        while self.bits >= 8 {
            self.bits -= 8;
            self.out.push((self.acc >> self.bits) as u8);
        }
    }

    #[inline]
    fn write_run(&mut self, mut run: usize, is_white: bool) {
        while run >= 2560 {
            let (c, l) = EXT_MAKEUP[12];
            self.write_bits(c as u32, l);
            run -= 2560;
        }
        if run >= 1792 {
            let idx = (run - 1792) / 64;
            let (c, l) = EXT_MAKEUP[idx];
            self.write_bits(c as u32, l);
            run -= 1792 + idx * 64;
        } else if run >= 64 {
            let idx = (run / 64) - 1;
            let (c, l) = if is_white {
                WHITE_MAKEUP[idx]
            } else {
                BLACK_MAKEUP[idx]
            };
            self.write_bits(c as u32, l);
            run -= (idx + 1) * 64;
        }
        let (c, l) = if is_white {
            WHITE_TERM[run]
        } else {
            BLACK_TERM[run]
        };
        self.write_bits(c as u32, l);
    }

    fn finish(mut self) -> Vec<u8> {
        // Write standard ITU-T T.6 EOFB (two 12-bit EOL codes: 0x001 0x001)
        self.write_bits(0x001, 12);
        self.write_bits(0x001, 12);
        if self.bits > 0 {
            self.out.push((self.acc << (8 - self.bits)) as u8);
        }
        self.out
    }
}

/// Extract changing-element column positions (run transitions) for a row where `1` = white, `0` = black.
/// Returns indices `x in 0..=w` where `row[x]` differs from `row[x-1]` (with imaginary `row[-1] = 1` white).
/// Always appends `w` as sentinel at the end (twice for safe `b2` lookup).
fn build_transitions(row: &[u8], out: &mut Vec<usize>) {
    out.clear();
    let w = row.len();
    let mut prev = 1u8; // imaginary white pixel at x = -1
    let mut x = 0usize;
    while x < w {
        let word_target: u64 = if prev != 0 {
            0x0101_0101_0101_0101
        } else {
            0x0000_0000_0000_0000
        };
        while x + 8 <= w {
            let chunk = u64::from_ne_bytes([
                row[x],
                row[x + 1],
                row[x + 2],
                row[x + 3],
                row[x + 4],
                row[x + 5],
                row[x + 6],
                row[x + 7],
            ]);
            if chunk == word_target {
                x += 8;
            } else {
                break;
            }
        }
        while x < w {
            let v = row[x];
            if v != prev {
                out.push(x);
                prev = v;
                x += 1;
                break;
            }
            x += 1;
        }
    }
    out.push(w);
    out.push(w);
}

/// Streaming ITU-T T.6 CCITT Group 4 encoder.
/// Feed one row at a time with `1 = white` and `0 = black` (so PDF `/BlackIs1 false` decodes 1 as white=255).
pub struct Ccitt4Encoder {
    width: usize,
    ref_trans: Vec<usize>,
    cur_trans: Vec<usize>,
    writer: BitWriter,
}

impl Ccitt4Encoder {
    pub fn new(width: usize, height: usize) -> Self {
        let ref_trans = vec![width, width]; // imaginary all-white reference line
        Self {
            width,
            ref_trans,
            cur_trans: Vec::with_capacity(256),
            writer: BitWriter::new((width * height / 64).max(1024)),
        }
    }

    /// Encode one row (`row.len() == width`, `1` = white, `0` = black).
    pub fn encode_row(&mut self, row: &[u8]) {
        debug_assert_eq!(row.len(), self.width);
        build_transitions(row, &mut self.cur_trans);

        let w = self.width;
        let cur = &self.cur_trans;
        let rtr = &self.ref_trans;
        let mut a0_is_initial = true;
        let mut a0 = 0usize;
        let mut a0_white = true; // imaginary pixel before x=0 is white
        let mut cur_idx = 0usize; // index into `cur` of next transition >= a0
        let mut ref_idx = 0usize; // index into `rtr`

        while a0 < w {
            // Find a1: next changing element strictly right of a0 (or >= 0 when a0 is imaginary -1)
            let a1 = if a0_is_initial {
                cur[0]
            } else {
                while cur[cur_idx] <= a0 {
                    cur_idx += 1;
                }
                cur[cur_idx]
            };

            // Find b1: first changing element on ref line strictly right of a0 with opposite color to a0
            // Note: in `rtr`, even indices (0, 2, 4, ...) are white->black transitions (color becomes black),
            // odd indices (1, 3, 5, ...) are black->white transitions (color becomes white)!
            // So if a0 is white, we need an EVEN index in `rtr` (where ref becomes black)!
            // If a0 is black, we need an ODD index in `rtr` (where ref becomes white)!
            let need_parity = if a0_white { 0usize } else { 1usize };
            while ref_idx > 0 && rtr[ref_idx - 1] > a0 {
                ref_idx -= 1;
            }
            if a0_is_initial {
                // a0 is at -1 (white): any ref transition >= 0 with even index (white->black) is strictly right of -1
                while rtr[ref_idx] < w && (ref_idx & 1) != need_parity {
                    ref_idx += 1;
                }
            } else {
                while rtr[ref_idx] < w && (rtr[ref_idx] <= a0 || (ref_idx & 1) != need_parity) {
                    ref_idx += 1;
                }
            }
            let b1 = rtr[ref_idx];
            let b2 = if b1 < w { rtr[ref_idx + 1] } else { w };

            if b2 < a1 {
                // Pass mode: 0001
                self.writer.write_bits(0b0001, 4);
                a0 = b2;
                a0_is_initial = false;
            } else {
                let diff = (a1 as isize) - (b1 as isize);
                if (-3..=3).contains(&diff) {
                    // Vertical mode
                    match diff {
                        0 => self.writer.write_bits(0b1, 1),
                        1 => self.writer.write_bits(0b011, 3),
                        2 => self.writer.write_bits(0b000011, 6),
                        3 => self.writer.write_bits(0b0000011, 7),
                        -1 => self.writer.write_bits(0b010, 3),
                        -2 => self.writer.write_bits(0b000010, 6),
                        -3 => self.writer.write_bits(0b0000010, 7),
                        _ => unreachable!(),
                    }
                    a0 = a1;
                    a0_is_initial = false;
                    a0_white = !a0_white;
                } else {
                    // Horizontal mode: 001 + M(a0a1) + M(a1a2)
                    self.writer.write_bits(0b001, 3);
                    let a2 = if a1 < w {
                        let next_i = if a0_is_initial { 1 } else { cur_idx + 1 };
                        cur[next_i]
                    } else {
                        w
                    };
                    let run1 = a1 - a0;
                    let run2 = a2 - a1;
                    self.writer.write_run(run1, a0_white);
                    self.writer.write_run(run2, !a0_white);
                    a0 = a2;
                    a0_is_initial = false;
                }
            }
        }

        std::mem::swap(&mut self.ref_trans, &mut self.cur_trans);
    }

    pub fn finish(self) -> Vec<u8> {
        self.writer.finish()
    }
}

#[derive(Clone, Copy)]
struct ModeEntry {
    kind: u8, // 0=invalid, 1=Pass, 2=Horiz, 3=V0, 4=VR1, 5=VR2, 6=VR3, 7=VL1, 8=VL2, 9=VL3, 10=EOFB/Ext
    bits: u8,
}

#[derive(Clone, Copy)]
struct RunEntry {
    run: u16,
    bits: u8,
    is_makeup: bool,
}

struct DecodeTables {
    mode: [ModeEntry; 128],
    white: Vec<RunEntry>, // 4096 entries (12-bit lookup)
    black: Vec<RunEntry>, // 8192 entries (13-bit lookup)
}

fn fill_lut<T: Copy>(lut: &mut [T], max_bits: u8, code: u16, len: u8, entry: T) {
    let shift = (max_bits - len) as usize;
    let base = (code as usize) << shift;
    let count = 1usize << shift;
    for i in 0..count {
        lut[base + i] = entry;
    }
}

fn decode_tables() -> &'static DecodeTables {
    static TABLES: OnceLock<DecodeTables> = OnceLock::new();
    TABLES.get_or_init(|| {
        let mut mode = [ModeEntry { kind: 0, bits: 0 }; 128];
        fill_lut(&mut mode, 7, 0b1, 1, ModeEntry { kind: 3, bits: 1 });
        fill_lut(&mut mode, 7, 0b011, 3, ModeEntry { kind: 4, bits: 3 });
        fill_lut(&mut mode, 7, 0b010, 3, ModeEntry { kind: 7, bits: 3 });
        fill_lut(&mut mode, 7, 0b001, 3, ModeEntry { kind: 2, bits: 3 });
        fill_lut(&mut mode, 7, 0b0001, 4, ModeEntry { kind: 1, bits: 4 });
        fill_lut(&mut mode, 7, 0b000011, 6, ModeEntry { kind: 5, bits: 6 });
        fill_lut(&mut mode, 7, 0b000010, 6, ModeEntry { kind: 8, bits: 6 });
        fill_lut(&mut mode, 7, 0b0000011, 7, ModeEntry { kind: 6, bits: 7 });
        fill_lut(&mut mode, 7, 0b0000010, 7, ModeEntry { kind: 9, bits: 7 });
        fill_lut(&mut mode, 7, 0b0000000, 7, ModeEntry { kind: 10, bits: 7 });

        let mut white = vec![
            RunEntry {
                run: 0,
                bits: 0,
                is_makeup: false,
            };
            4096
        ];
        for (r, &(code, len)) in WHITE_TERM.iter().enumerate() {
            fill_lut(
                &mut white,
                12,
                code,
                len,
                RunEntry {
                    run: r as u16,
                    bits: len,
                    is_makeup: false,
                },
            );
        }
        for (idx, &(code, len)) in WHITE_MAKEUP.iter().enumerate() {
            fill_lut(
                &mut white,
                12,
                code,
                len,
                RunEntry {
                    run: ((idx + 1) * 64) as u16,
                    bits: len,
                    is_makeup: true,
                },
            );
        }
        for (idx, &(code, len)) in EXT_MAKEUP.iter().enumerate() {
            fill_lut(
                &mut white,
                12,
                code,
                len,
                RunEntry {
                    run: (1792 + idx * 64) as u16,
                    bits: len,
                    is_makeup: true,
                },
            );
        }

        let mut black = vec![
            RunEntry {
                run: 0,
                bits: 0,
                is_makeup: false,
            };
            8192
        ];
        for (r, &(code, len)) in BLACK_TERM.iter().enumerate() {
            fill_lut(
                &mut black,
                13,
                code,
                len,
                RunEntry {
                    run: r as u16,
                    bits: len,
                    is_makeup: false,
                },
            );
        }
        for (idx, &(code, len)) in BLACK_MAKEUP.iter().enumerate() {
            fill_lut(
                &mut black,
                13,
                code,
                len,
                RunEntry {
                    run: ((idx + 1) * 64) as u16,
                    bits: len,
                    is_makeup: true,
                },
            );
        }
        for (idx, &(code, len)) in EXT_MAKEUP.iter().enumerate() {
            fill_lut(
                &mut black,
                13,
                code,
                len,
                RunEntry {
                    run: (1792 + idx * 64) as u16,
                    bits: len,
                    is_makeup: true,
                },
            );
        }

        DecodeTables { mode, white, black }
    })
}

struct BitReader<'a> {
    data: &'a [u8],
    pos: usize,
    buf: u64,
    avail: u32,
}

impl<'a> BitReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        let mut r = Self {
            data,
            pos: 0,
            buf: 0,
            avail: 0,
        };
        r.refill();
        r
    }

    #[inline(always)]
    fn refill(&mut self) {
        while self.avail <= 56 && self.pos < self.data.len() {
            self.buf |= (self.data[self.pos] as u64) << (56 - self.avail);
            self.pos += 1;
            self.avail += 8;
        }
    }

    #[inline(always)]
    fn peek(&mut self, n: u32) -> usize {
        if self.avail < n {
            self.refill();
        }
        (self.buf >> (64 - n)) as usize
    }

    #[inline(always)]
    fn consume(&mut self, n: u32) {
        self.buf <<= n;
        self.avail = self.avail.saturating_sub(n);
    }

    #[inline(always)]
    fn read_run(&mut self, is_white: bool, tables: &DecodeTables) -> Result<usize, &'static str> {
        let mut total = 0usize;
        if is_white {
            loop {
                let entry = tables.white[self.peek(12)];
                if entry.bits == 0 {
                    return Err("invalid white CCITT4 code");
                }
                self.consume(entry.bits as u32);
                total += entry.run as usize;
                if !entry.is_makeup {
                    return Ok(total);
                }
                if total > 131_072 {
                    return Err("CCITT4 run overflow");
                }
            }
        } else {
            loop {
                let entry = tables.black[self.peek(13)];
                if entry.bits == 0 {
                    return Err("invalid black CCITT4 code");
                }
                self.consume(entry.bits as u32);
                total += entry.run as usize;
                if !entry.is_makeup {
                    return Ok(total);
                }
                if total > 131_072 {
                    return Err("CCITT4 run overflow");
                }
            }
        }
    }
}

/// Decode an ITU-T T.6 (`K = -1`) CCITT Group 4 bitstream row by row, invoking `on_row(y, &trans)`
/// where `trans` holds sorted changing-element indices `[b_start0, b_end0, ..., w, w]`
/// (assuming white before x = 0).
pub fn decode_ccitt4_rows<F>(
    data: &[u8],
    w: usize,
    h: usize,
    mut on_row: F,
) -> Result<(), &'static str>
where
    F: FnMut(usize, &[usize]),
{
    if w == 0 || h == 0 {
        return Err("empty dimensions");
    }
    let tables = decode_tables();
    let mut br = BitReader::new(data);
    let mut ref_trans: Vec<usize> = vec![w, w];
    let mut cur_trans: Vec<usize> = Vec::with_capacity(256);

    for y in 0..h {
        cur_trans.clear();
        let mut a0: usize = 0;
        let mut a0_is_initial = true;
        let mut a0_white = true;
        let mut ref_idx: usize = 0;
        let rtr = &ref_trans;

        while a0 < w {
            let m = tables.mode[br.peek(7)];
            if m.kind == 0 {
                return Err("invalid CCITT4 2D mode code");
            }
            if m.kind == 10 {
                // Possible premature EOFB (000000000001 000000000001) -> fall back cleanly
                return Err("premature CCITT4 EOFB/extension");
            }
            br.consume(m.bits as u32);

            if m.kind == 2 {
                // Horizontal mode: run1 (a0_white), run2 (!a0_white)
                let run1 = br.read_run(a0_white, tables)?;
                let run2 = br.read_run(!a0_white, tables)?;
                let a1 = a0 + run1;
                let a2 = a1 + run2;
                if a2 > w {
                    return Err("CCITT4 horizontal run exceeds width");
                }
                if a1 < w {
                    if (!a0_is_initial && run1 == 0) || run2 == 0 {
                        return Err("CCITT4 zero run mid-line");
                    }
                    cur_trans.push(a1);
                    if a2 < w {
                        cur_trans.push(a2);
                    }
                } else if run2 != 0 {
                    return Err("CCITT4 nonzero second run past EOL");
                }
                a0 = a2;
                a0_is_initial = false;
                continue;
            }

            // Pass or Vertical mode requires b1 (and b2 for Pass)
            let need_parity = if a0_white { 0usize } else { 1usize };
            while ref_idx > 0 && rtr[ref_idx - 1] > a0 {
                ref_idx -= 1;
            }
            if a0_is_initial {
                while rtr[ref_idx] < w && (ref_idx & 1) != need_parity {
                    ref_idx += 1;
                }
            } else {
                while rtr[ref_idx] < w && (rtr[ref_idx] <= a0 || (ref_idx & 1) != need_parity) {
                    ref_idx += 1;
                }
            }
            let b1 = rtr[ref_idx];

            if m.kind == 1 {
                // Pass mode
                let b2 = if b1 < w { rtr[ref_idx + 1] } else { w };
                if b2 > w || (!a0_is_initial && b2 <= a0) {
                    return Err("CCITT4 invalid pass mode");
                }
                a0 = b2;
                a0_is_initial = false;
            } else {
                // Vertical mode
                let delta: isize = match m.kind {
                    3 => 0,
                    4 => 1,
                    5 => 2,
                    6 => 3,
                    7 => -1,
                    8 => -2,
                    9 => -3,
                    _ => unreachable!(),
                };
                let a1_i = (b1 as isize) + delta;
                if a1_i < 0 || (a1_i as usize) > w {
                    return Err("CCITT4 vertical mode out of range");
                }
                let a1 = a1_i as usize;
                if !a0_is_initial && a1 <= a0 {
                    return Err("CCITT4 non-advancing vertical mode");
                }
                if a1 < w {
                    cur_trans.push(a1);
                }
                a0 = a1;
                a0_is_initial = false;
                a0_white = !a0_white;
            }
        }

        cur_trans.push(w);
        cur_trans.push(w);
        on_row(y, &cur_trans);
        std::mem::swap(&mut ref_trans, &mut cur_trans);
    }

    Ok(())
}

/// Decode ITU-T T.6 CCITT4 directly into an 8-bit grayscale buffer (`255` white, `0` black).
/// If `invert == true` (e.g. PDF `/BlackIs1 true` without inverted `/Decode`), swaps 0 and 255.
pub fn decode_ccitt4_to_u8(
    data: &[u8],
    w: usize,
    h: usize,
    invert: bool,
) -> Result<Vec<u8>, &'static str> {
    let white_val: u8 = if invert { 0 } else { 255 };
    let black_val: u8 = if invert { 255 } else { 0 };
    let mut out = vec![white_val; w * h];
    decode_ccitt4_rows(data, w, h, |y, trans| {
        let row = &mut out[y * w..(y + 1) * w];
        let mut i = 0usize;
        while trans[i] < w {
            let x0 = trans[i];
            let x1 = trans[i + 1];
            if x1 > x0 {
                row[x0..x1].fill(black_val);
            }
            i += 2;
        }
    })?;
    Ok(out)
}

/// Decode ITU-T T.6 CCITT4 directly into a box-downsampled `(dst_w, dst_h)` grayscale buffer
/// WITHOUT ever allocating the full-resolution raster!
pub fn decode_ccitt4_downsampled(
    data: &[u8],
    src_w: usize,
    src_h: usize,
    dst_w: usize,
    dst_h: usize,
    invert: bool,
) -> Result<Vec<u8>, &'static str> {
    if src_w < dst_w || src_h < dst_h || dst_w == 0 || dst_h == 0 {
        return Err("CCITT4 direct downsample requires src >= dst");
    }
    let mut x_bounds = Vec::with_capacity(dst_w + 1);
    for ox in 0..=dst_w {
        x_bounds.push((ox * src_w) / dst_w);
    }
    let mut src_to_dst_x = vec![0u16; src_w];
    for ox in 0..dst_w {
        let x0 = x_bounds[ox];
        let x1 = x_bounds[ox + 1];
        for sx in x0..x1 {
            src_to_dst_x[sx] = ox as u16;
        }
    }
    let mut y_bounds = Vec::with_capacity(dst_h + 1);
    for oy in 0..=dst_h {
        y_bounds.push((oy * src_h) / dst_h);
    }

    let mut out = vec![0u8; dst_w * dst_h];
    let mut black_acc = vec![0u32; dst_w];
    let mut cur_oy = 0usize;

    decode_ccitt4_rows(data, src_w, src_h, |sy, trans| {
        while cur_oy + 1 < dst_h && sy >= y_bounds[cur_oy + 1] {
            cur_oy += 1;
        }
        let mut i = 0usize;
        while trans[i] < src_w {
            let bx0 = trans[i];
            let bx1 = trans[i + 1];
            if bx1 > bx0 {
                let ox0 = src_to_dst_x[bx0] as usize;
                let ox1 = src_to_dst_x[bx1 - 1] as usize;
                if ox0 == ox1 {
                    black_acc[ox0] += (bx1 - bx0) as u32;
                } else {
                    black_acc[ox0] += (x_bounds[ox0 + 1] - bx0) as u32;
                    for ox in (ox0 + 1)..ox1 {
                        black_acc[ox] += (x_bounds[ox + 1] - x_bounds[ox]) as u32;
                    }
                    black_acc[ox1] += (bx1 - x_bounds[ox1]) as u32;
                }
            }
            i += 2;
        }
        if sy + 1 == y_bounds[cur_oy + 1] {
            let row_cnt = (y_bounds[cur_oy + 1] - y_bounds[cur_oy]) as u32;
            let dst_row = &mut out[cur_oy * dst_w..(cur_oy + 1) * dst_w];
            if !invert {
                for ox in 0..dst_w {
                    let tot = ((x_bounds[ox + 1] - x_bounds[ox]) as u32) * row_cnt;
                    let blk = black_acc[ox];
                    dst_row[ox] = (((tot - blk) * 255 + (tot >> 1)) / tot) as u8;
                    black_acc[ox] = 0;
                }
            } else {
                for ox in 0..dst_w {
                    let tot = ((x_bounds[ox + 1] - x_bounds[ox]) as u32) * row_cnt;
                    let blk = black_acc[ox];
                    dst_row[ox] = ((blk * 255 + (tot >> 1)) / tot) as u8;
                    black_acc[ox] = 0;
                }
            }
            cur_oy += 1;
        }
    })?;

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roundtrip_case(w: usize, h: usize, rows: &[Vec<u8>]) {
        let mut enc = Ccitt4Encoder::new(w, h);
        for r in rows {
            enc.encode_row(r);
        }
        let encoded = enc.finish();
        let dec = decode_ccitt4_to_u8(&encoded, w, h, false).expect("decode failed");
        for (y, r) in rows.iter().enumerate() {
            for x in 0..w {
                let exp = if r[x] != 0 { 255u8 } else { 0u8 };
                assert_eq!(dec[y * w + x], exp, "mismatch at ({x}, {y})");
            }
        }
    }

    #[test]
    fn encodes_and_decodes_edge_cases_bit_exact() {
        roundtrip_case(100, 4, &[
            vec![1u8; 100],
            vec![0u8; 100],
            (0..100).map(|i| (i % 2) as u8).collect(),
            vec![1u8; 100],
        ]);
        // x=0 black border + long runs > 2560
        let mut long_row = vec![1u8; 5800];
        long_row[0] = 0;
        for x in 10..3100 {
            long_row[x] = 0;
        }
        for x in 5750..5800 {
            long_row[x] = 0;
        }
        roundtrip_case(5800, 3, &[long_row.clone(), vec![1u8; 5800], long_row]);
    }
}
