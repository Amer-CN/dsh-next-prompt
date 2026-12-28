//! Pure policy core. No DSH, filesystem, network or provider credentials.

pub fn eligible(flags: u32, age_ms: u32, used: u32, limit: u32) -> bool {
    flags == 127 && age_ms <= 1_000 && limit > 0 && limit <= 20 && used < limit
}

pub fn safe_text(text: &str, candidate: bool) -> bool {
    if text.trim().is_empty() || text.len() > 16_384 { return false; }
    if candidate && text.chars().count() > 80 { return false; }
    if text.chars().any(|c| (c.is_control() && (candidate || c != '\n'))
        || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')) {
        return false;
    }
    let lower = text.to_lowercase();
    let forbidden = ["api_key", "apikey", "api-key", "bearer ", "password", "passwd",
        "secret=", "secret:", "access_token", "refresh_token", "sk-", "密钥", "私钥", "密码",
        "-----begin ", "<tool", "</tool", "<function", "```", "http://", "https://", "www.",
        ":\\", "/home/", "/users/", "/tmp/", "/etc/", "ssh-", "authorization:"];
    !forbidden.iter().any(|needle| lower.contains(needle)) && !text.contains('@')
}

#[no_mangle]
pub extern "C" fn np_eligible(flags: u32, age_ms: u32, used: u32, limit: u32) -> u32 {
    eligible(flags, age_ms, used, limit) as u32
}

#[no_mangle]
pub extern "C" fn np_alloc(len: usize) -> *mut u8 {
    if len == 0 || len > 16_384 { return std::ptr::null_mut(); }
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

/// Only the trusted JS wrapper calls the ABI with an allocation from np_alloc.
#[no_mangle]
pub unsafe extern "C" fn np_release(ptr: *mut u8, len: usize) {
    if !ptr.is_null() && len > 0 && len <= 16_384 {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
    }
}

#[no_mangle]
pub unsafe extern "C" fn np_text(ptr: *const u8, len: usize, candidate: u32) -> u32 {
    if ptr.is_null() || len == 0 || len > 16_384 { return 0; }
    match std::str::from_utf8(std::slice::from_raw_parts(ptr, len)) {
        Ok(text) => safe_text(text, candidate != 0) as u32,
        Err(_) => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normal_completed_turn_is_eligible() {
        assert!(eligible(127, 999, 19, 20));
    }
    #[test]
    fn every_required_fact_and_fixed_cap_are_enforced() {
        for bit in 0..7 { assert!(!eligible(127 ^ (1 << bit), 0, 0, 20)); }
        assert!(!eligible(127, 1001, 0, 20));
        assert!(!eligible(127, 0, 20, 20));
        assert!(!eligible(127, 0, 0, 21));
        assert!(!eligible(127, 0, 0, 0));
    }
    #[test]
    fn ordinary_multilingual_text_is_allowed() {
        assert!(safe_text("把这次改动跑一遍回归测试", true));
        assert!(safe_text("Explain the trade-off in two sentences.", true));
        assert!(safe_text("讨论背景\n本轮已完成测试。", false));
    }
    #[test]
    fn unsafe_context_and_payloads_are_rejected() {
        for value in ["api_key=abcdefgh", "Bearer abcdef", "C:\\Users\\me\\secret", "mail@example.com", "https://secret.test/", "<tool_call>run</tool_call>", "-----BEGIN PRIVATE KEY-----", "password: abc", "我的密钥是 abc"] {
            assert!(!safe_text(value, false), "{value}");
            assert!(!safe_text(value, true), "{value}");
        }
        assert!(!safe_text("one\ntwo", true));
        assert!(!safe_text("\u{202e}hidden", true));
        assert!(!safe_text("\u{200b}", true));
        assert!(!safe_text(&"文".repeat(81), true));
        assert!(safe_text(&"文".repeat(80), true));
        assert!(!safe_text("   ", true));
    }
}
