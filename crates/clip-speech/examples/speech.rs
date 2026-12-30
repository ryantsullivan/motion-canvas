//! Try the models from a terminal, away from the canvas:
//!
//!   ffmpeg -i talk.mp4 -f f32le -ar 48000 -ac 2 - | speech hear encoder.onnx decoder.onnx [language]
//!   speech read model.onnx af_heart.bin "What to say" > said.f32   (24,000 samples a second)

use std::io::{Read, Write};
use std::path::Path;
use std::time::Instant;

use clip_speech::{Ear, Failed, Voice, spoken};

fn main() -> Result<(), Failed> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let io = |e: std::io::Error| Failed::Because(e.to_string());
    let began = Instant::now();
    match args[..] {
        ["hear", encoder, decoder, ref language @ ..] => {
            let mut bytes = Vec::new();
            std::io::stdin().read_to_end(&mut bytes).map_err(io)?;
            let sample = |b: &[u8]| f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
            let samples: Vec<[f32; 2]> = bytes
                .as_chunks::<8>()
                .0
                .iter()
                .map(|two| [sample(two), sample(&two[4..])])
                .collect();
            let ear = Ear::open(Path::new(encoder), Path::new(decoder))?;
            eprintln!("open after {:.1?}", began.elapsed());
            let (heard, lines) = ear.hear(&samples, language.first().copied(), &mut |_| true)?;
            for it in spoken(&lines) {
                println!("{:7.2} {:7.2}  {}", it.at, it.until, it.text);
            }
            let long = samples.len() as f64 / 48_000.0;
            eprintln!("{heard}, {long:.1} s of sound in {:.1?}", began.elapsed());
        }
        ["read", model, style, text] => {
            let voice = Voice::open(Path::new(model), Path::new(style))?;
            eprintln!("open after {:.1?}", began.elapsed());
            let read = voice.read(text, 1.0, &mut |_| true)?;
            let bytes: Vec<u8> = read.samples.iter().flat_map(|s| s.to_le_bytes()).collect();
            std::io::stdout().write_all(&bytes).map_err(io)?;
            let long = read.samples.len() as f64 / f64::from(clip_speech::VOICE_RATE);
            eprintln!(
                "{long:.1} s of sound in {:.1?}, unsure of {:?}",
                began.elapsed(),
                read.unsure
            );
        }
        _ => eprintln!(
            "speech hear <encoder> <decoder> [language], or speech read <model> <voice> <text>"
        ),
    }
    Ok(())
}
