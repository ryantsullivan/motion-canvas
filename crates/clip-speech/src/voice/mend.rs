//! Two steps in the file of the voice are changed as it is loaded. The file on the disk stays as published.
//!
//! It asks for `FusedMatMul`, which rten 0.28 makes itself but cannot read from a file.
//! It is used once, to turn a table over and multiply it, so two plain steps that rten knows take its
//! place. They fill the same room in the file, which is a protobuf, so nothing around them changes.
//!
//! It also works out the angle of a sound wave with `Greater` than zero where the model was taught with zero
//! counted in. At exactly zero, which rten often gets and other runtimes seldom, the angle came out half
//! a turn below instead of above. That was heard as a ringing at 4,800 and 9,600 Hz.

const TABLE: &str = "/encoder/predictor/text_encoder/Concat_4_output_0";
const TIMES: &str = "/encoder/Cast_4_output_0";
const RESULT: &str = "/encoder/MatMul_output_0";
/// The bytes of the step, with the three that say how long it is.
const STEP: usize = 261;

const INPUT: u8 = 0x0a;
const OUTPUT: u8 = 0x12;
const NAME: u8 = 0x1a;
const KIND: u8 = 0x22;
const DETAIL: u8 = 0x2a;
const NOTE: u8 = 0x32;
/// A step in the list of all steps.
const NODE: u8 = 0x0a;

/// A field of a protobuf that holds fewer than 16,384 bytes.
fn field(tag: u8, bytes: &[u8]) -> Vec<u8> {
    let long = bytes.len();
    let head = match long {
        0..128 => vec![tag, long as u8],
        _ => vec![tag, 0x80 | (long & 0x7f) as u8, (long >> 7) as u8],
    };
    [head, bytes.to_vec()].concat()
}

fn begin() -> Vec<u8> {
    // 258 bytes follow.
    let long = vec![NODE, 0x82, 0x02];
    [long, field(INPUT, TABLE.as_bytes()), field(INPUT, TIMES.as_bytes())].concat()
}

/// The two steps that stand in for it.
fn plain() -> Vec<u8> {
    // The list `perm` of whole numbers: 0, 2, 1.
    let turn = [&field(0x0a, b"perm")[..], &[0x40, 0, 0x40, 2, 0x40, 1, 0xa0, 0x01, 7]].concat();
    let turned = [
        field(INPUT, TABLE.as_bytes()),
        field(OUTPUT, b"turned"),
        field(KIND, b"Transpose"),
        field(DETAIL, &turn),
    ];
    let mut out = field(NODE, &turned.concat());
    let mut multiplied = [
        field(INPUT, b"turned"),
        field(INPUT, TIMES.as_bytes()),
        field(OUTPUT, RESULT.as_bytes()),
        field(KIND, b"MatMul"),
    ]
    .concat();
    // A note takes the room that is left, beside the 2 and 3 bytes that begin the note and the step.
    let left = STEP - out.len() - multiplied.len() - 5;
    multiplied.extend(field(NOTE, &vec![b' '; left]));
    out.extend(field(NODE, &multiplied));
    out
}

/// The name of the step that compares, and its kind.
fn compare(name: &str, kind: &str) -> Vec<u8> {
    [field(NAME, name.as_bytes()), field(KIND, kind.as_bytes())].concat()
}

/// Mend both steps. A file without them stays as it is.
pub fn mend(file: &mut [u8]) {
    let begin = begin();
    if let Some(step) = find(file, &begin).and_then(|at| file.get_mut(at..at + STEP)) {
        step.copy_from_slice(&plain());
    }
    let above = compare("/decoder/decoder/generator/Greater", "Greater");
    // The name is shorter by as much as the kind is longer.
    let from = compare("/decoder/decoder/generator/", "GreaterOrEqual");
    if let Some(at) = find(file, &above) {
        file[at..at + from.len()].copy_from_slice(&from);
    }
}

fn find(file: &[u8], what: &[u8]) -> Option<usize> {
    file.windows(what.len()).position(|part| part == what)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn puts_two_plain_steps_in_the_same_room() {
        let step: Vec<u8> = begin().into_iter().chain(std::iter::repeat(9)).take(STEP).collect();
        let mut file = [&[1, 2, 3][..], &step, &[4, 5, 6]].concat();
        mend(&mut file);
        assert_eq!((&file[..3], &file[3 + STEP..]), (&[1, 2, 3][..], &[4, 5, 6][..]));
        // Two steps, one after the other, fill the room to the last byte.
        let first = usize::from(file[4]) + 2;
        let [tag, low, high] = [0, 1, 2].map(|n| usize::from(file[3 + first + n]));
        assert_eq!(tag, usize::from(NODE));
        assert_eq!(first + 3 + (low & 0x7f) + (high << 7), STEP);
        let has = |name: &[u8]| file.windows(name.len()).any(|part| part == name);
        assert!(has(b"Transpose") && has(b"MatMul") && has(RESULT.as_bytes()));

        let mut other = vec![7; 1000];
        mend(&mut other);
        assert_eq!(other, vec![7; 1000]);
    }

    #[test]
    fn counts_zero_in_where_the_angle_is_worked_out() {
        let step = compare("/decoder/decoder/generator/Greater", "Greater");
        let mut file = [&[1, 2, 3][..], &step, &[4, 5, 6]].concat();
        let long = file.len();
        mend(&mut file);
        assert_eq!(file.len(), long);
        assert!(find(&file, &field(KIND, b"GreaterOrEqual")).is_some());
        assert_eq!((&file[..3], &file[long - 3..]), (&[1, 2, 3][..], &[4, 5, 6][..]));
    }
}
