//! Telling real terminal activity from idle chatter. A blinking cursor or a redrawn status bar sends
//! bytes forever (Vibe: ~50 bytes every half second while it waits for you), but draws nothing new.
//! Only output that puts a visible character on screen counts as activity.

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
enum State {
    #[default]
    Text,
    Escape,
    /// Inside `ESC [ … <final byte>`.
    Csi,
    /// Inside `ESC ] … BEL` or `ESC ] … ESC \`.
    Osc,
    OscEscape,
}

/// Streaming filter: feed it each chunk in order; escape sequences may be split across chunks.
#[derive(Debug, Default)]
pub struct VisibleOutput {
    state: State,
}

impl VisibleOutput {
    /// True when `chunk` contains at least one visible character outside escape sequences.
    pub fn feed(&mut self, chunk: &[u8]) -> bool {
        let mut visible = false;
        for &byte in chunk {
            self.state = match (self.state, byte) {
                (State::Text, 0x1b) => State::Escape,
                (State::Text, b) => {
                    // Spaces and control bytes are invisible; UTF-8 lead/continuation bytes (>= 0x80) are glyphs.
                    visible |= b > 0x20 && b != 0x7f;
                    State::Text
                }
                (State::Escape, b'[') => State::Csi,
                (State::Escape, b']') => State::Osc,
                (State::Escape, _) => State::Text,
                (State::Csi, 0x40..=0x7e) => State::Text,
                (State::Csi, _) => State::Csi,
                (State::Osc, 0x07) => State::Text,
                (State::Osc, 0x1b) => State::OscEscape,
                (State::Osc, _) => State::Osc,
                (State::OscEscape, b'\\') => State::Text,
                (State::OscEscape, _) => State::Osc,
            };
        }
        visible
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_blinking_cursor_is_not_activity() {
        // Real chunks from an idle Vibe prompt: reverse-video space on, then off.
        let mut filter = VisibleOutput::default();
        assert!(!filter.feed(
            b"\x1b[?2026h\x1b[38;3H\x1b[7m \x1b[39m\x1b[49m\x1b[59m\x1b[0m\x1b[38;3H\x1b[?2026l"
        ));
        assert!(!filter
            .feed(b"\x1b[?2026h\x1b[38;3H \x1b[39m\x1b[49m\x1b[59m\x1b[0m\x1b[38;3H\x1b[?2026l"));
    }

    #[test]
    fn printed_text_is_activity() {
        let mut filter = VisibleOutput::default();
        assert!(filter.feed(b"hello"));
        assert!(filter.feed("\u{280b} thinking".as_bytes()));
        assert!(filter.feed(b"\x1b[1;32mDone\x1b[0m"));
    }

    #[test]
    fn whitespace_and_control_bytes_are_not_activity() {
        let mut filter = VisibleOutput::default();
        assert!(!filter.feed(b"  \r\n\t\x08\x07"));
        assert!(!filter.feed(b""));
    }

    #[test]
    fn escape_sequences_split_across_chunks_stay_invisible() {
        let mut filter = VisibleOutput::default();
        assert!(!filter.feed(b"\x1b[38;"));
        assert!(!filter.feed(b"3H \x1b]0;window title"));
        assert!(!filter.feed(b" more\x07 "));
        assert!(filter.feed(b"x"));
    }

    #[test]
    fn window_titles_ending_with_st_are_skipped() {
        let mut filter = VisibleOutput::default();
        assert!(!filter.feed(b"\x1b]0;title\x1b\\ "));
    }
}
