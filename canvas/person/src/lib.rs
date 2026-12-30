//! Which parts of a small picture are a person. The page calls these four functions, in a worker
//! (`canvas/src/blur.worker.ts`).

use rten::{Model, ModelOptions, NodeId, OpRegistry, Value, ValueOrView, op_types as op};
use rten_tensor::NdTensorView;
use rten_tensor::prelude::*;

/// The size of the picture that the model takes, and of its answer.
const SIZE: [usize; 2] = [144, 256];

pub struct Finder {
    model: Model,
    input: NodeId,
    output: NodeId,
    picture: Vec<f32>,
    mask: Vec<f32>,
}

/// Room for the model's file, for the page to write it to.
#[unsafe(no_mangle)]
pub extern "C" fn room(bytes: usize) -> *mut u8 {
    Box::leak(vec![0u8; bytes].into_boxed_slice()).as_mut_ptr()
}

/// Read the model. Nothing when it cannot be.
///
/// # Safety
/// `file` comes from [`room`] with the same `bytes`, and is not used again.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn open(file: *mut u8, bytes: usize) -> *mut Finder {
    let file = unsafe { Vec::from_raw_parts(file, bytes, bytes) };
    // Only what this model does, so that nothing else is in the file.
    let ops = OpRegistry::with_ops(&[
        &op::Add,
        &op::Conv,
        &op::ConvTranspose,
        &op::GlobalAveragePool,
        &op::HardSwish,
        &op::Mul,
        &op::ReduceMean,
        &op::Relu,
        &op::Reshape,
        &op::Resize,
        &op::Sigmoid,
        &op::Transpose,
    ]);
    let Ok(model) = ModelOptions::with_ops(ops).load(file) else { return std::ptr::null_mut() };
    let (&[input], &[output]) = (model.input_ids(), model.output_ids()) else {
        return std::ptr::null_mut();
    };
    let picture = vec![0.0; SIZE[0] * SIZE[1] * 3];
    Box::into_raw(Box::new(Finder { model, input, output, picture, mask: Vec::new() }))
}

/// Where the page writes the picture: red, green and blue of each point, from 0 to 1.
///
/// # Safety
/// `finder` comes from [`open`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn picture(finder: *mut Finder) -> *mut f32 {
    unsafe { (*finder).picture.as_mut_ptr() }
}

/// How surely each point is a person, from 0 to 1. Nothing when it could not be found out.
///
/// # Safety
/// `finder` comes from [`open`]. The answer is there until the next call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mask(finder: *mut Finder) -> *const f32 {
    let finder = unsafe { &mut *finder };
    let view = NdTensorView::from_data([1, SIZE[0], SIZE[1], 3], &finder.picture[..]);
    let input: ValueOrView = view.as_dyn().into();
    let Ok(out) = finder.model.run(vec![(finder.input, input)], &[finder.output], None) else {
        return std::ptr::null();
    };
    let mask = out.into_iter().next().and_then(|out: Value| out.into_tensor::<f32>());
    let Some(mask) = mask.filter(|mask| mask.len() == SIZE[0] * SIZE[1]) else {
        return std::ptr::null();
    };
    finder.mask = mask.to_vec();
    finder.mask.as_ptr()
}
