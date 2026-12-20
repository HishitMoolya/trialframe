//! Single-threaded byte buffer shared with the browser. No raw pointer dereferences.
use std::cell::RefCell;

thread_local! {
    static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn reserve_input(len: usize) -> *mut u8 {
    if len > crate::MAX_BYTES {
        return std::ptr::null_mut();
    }
    BUFFER.with(|b| {
        let mut buf = b.borrow_mut();
        buf.resize(len, 0);
        buf.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn score() -> usize {
    BUFFER.with(|b| {
        let mut buf = b.borrow_mut();
        let response = match crate::score_json(&buf) {
            Ok(report) => serde_json::to_vec(&report),
            Err(error) => serde_json::to_vec(&serde_json::json!({"error":error})),
        };
        *buf = response.unwrap_or_else(|_| br#"{"error":"Serialization failed"}"#.to_vec());
        buf.len()
    })
}

#[no_mangle]
pub extern "C" fn result_ptr() -> *const u8 {
    BUFFER.with(|b| b.borrow().as_ptr())
}
