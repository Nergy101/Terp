//! Turning data into the text people read in a terminal.
use super::data::StatusReport;
use super::style::Style;
use crate::common::HistoryEntry;
use crate::status::SessionInfo;

/// `45s`, `4m`, `2h`, `3d`.
pub fn age(secs: i64) -> String {
    match secs {
        s if s < 60 => format!("{s}s"),
        s if s < 3600 => format!("{}m", s / 60),
        s if s < 86_400 => format!("{}h", s / 3600),
        s => format!("{}d", s / 86_400),
    }
}

/// The one-line summary used by `terp` and `status`.
pub fn summary_line(report: &StatusReport) -> String {
    let needs = report.needs_you.len();
    let mut parts = vec![format!(
        "{} agent{} running",
        report.agents_running,
        if report.agents_running == 1 { "" } else { "s" }
    )];
    if needs > 0 {
        parts.push(format!(
            "{needs} need{} you",
            if needs == 1 { "s" } else { "" }
        ));
    }
    parts.push(format!("{} repos need attention", report.repos_attention));
    parts.join(" · ")
}

pub fn status_text(report: &StatusReport, style: Style) -> String {
    let mut out = String::new();
    if !report.app_running {
        out.push_str(&style.dim("Terp isn't running; showing what the database knows.\n"));
    }
    out.push_str(&summary_line(report));
    out.push('\n');
    for who in &report.needs_you {
        out.push_str(&format!(
            "  {} {} · {} · {}\n",
            style.yellow("●"),
            style.bold(&format!("#{} {}", who.id, who.agent)),
            who.project,
            style.dim(&format!("waiting {}", age(who.since_secs)))
        ));
    }
    out
}

pub fn sessions_table(
    sessions: &[SessionInfo],
    history: &[HistoryEntry],
    now_secs: i64,
    style: Style,
) -> String {
    let mut rows: Vec<[String; 6]> = sessions
        .iter()
        .map(|s| {
            [
                s.id.to_string(),
                s.agent.clone(),
                s.project.clone(),
                s.state.clone(),
                age((now_secs - s.started_at).max(0)),
                s.goal.clone().unwrap_or_default(),
            ]
        })
        .collect();
    rows.extend(history.iter().map(|h| {
        [
            "-".to_string(),
            h.cli.clone(),
            crate::status::project_name(&h.cwd),
            "history".to_string(),
            age((now_secs - h.started_at).max(0)),
            h.goal.clone().unwrap_or_default(),
        ]
    }));
    if rows.is_empty() {
        return style.dim("No sessions.\n");
    }
    let header = ["ID", "AGENT", "PROJECT", "STATE", "AGE", "GOAL"];
    let widths: Vec<usize> = (0..5)
        .map(|c| {
            rows.iter()
                .map(|r| r[c].chars().count())
                .chain([header[c].len()])
                .max()
                .unwrap_or(0)
        })
        .collect();
    let line = |cells: &[String; 6], paint: &dyn Fn(&str) -> String| {
        let mut out = String::new();
        for (c, cell) in cells.iter().enumerate().take(5) {
            out.push_str(&paint(&format!("{cell:<width$}", width = widths[c])));
            out.push_str("  ");
        }
        out.push_str(&cells[5]);
        out.push('\n');
        out
    };
    let mut out = line(&header.map(String::from), &|t| style.dim(t));
    for row in &rows {
        let paint: &dyn Fn(&str) -> String = match row[3].as_str() {
            "needs-you" => &|t| style.yellow(t),
            "working" => &|t| style.green(t),
            "history" | "exited" => &|t| style.dim(t),
            _ => &|t| t.to_string(),
        };
        out.push_str(&line(row, paint));
    }
    out
}

/// The shell-prompt segment: `⛵2 ●1`, empty when nothing runs.
pub fn prompt_segment(agents_running: usize, needs_you: usize) -> String {
    let mut parts = Vec::new();
    if agents_running > 0 {
        parts.push(format!("⛵{agents_running}"));
    }
    if needs_you > 0 {
        parts.push(format!("●{needs_you}"));
    }
    parts.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLAIN: Style = Style { color: false };

    fn report(running: usize, needs: usize) -> StatusReport {
        StatusReport {
            app_running: true,
            agents_running: running,
            needs_you: (0..needs as u64)
                .map(|id| super::super::data::NeedsYou {
                    id,
                    agent: "claude".into(),
                    project: "terp".into(),
                    since_secs: 90,
                })
                .collect(),
            repos_attention: 3,
            scene: "calm".into(),
        }
    }

    #[test]
    fn ages_pick_the_coarsest_unit() {
        assert_eq!(age(5), "5s");
        assert_eq!(age(125), "2m");
        assert_eq!(age(7300), "2h");
        assert_eq!(age(200_000), "2d");
    }

    #[test]
    fn prompt_is_empty_when_idle() {
        assert_eq!(prompt_segment(0, 0), "");
        assert_eq!(prompt_segment(2, 0), "⛵2");
        assert_eq!(prompt_segment(2, 1), "⛵2 ●1");
    }

    #[test]
    fn summary_names_who_waits() {
        assert_eq!(
            summary_line(&report(1, 0)),
            "1 agent running · 3 repos need attention"
        );
        let text = status_text(&report(2, 1), PLAIN);
        assert!(text.contains("2 agents running · 1 needs you"));
        assert!(text.contains("#0 claude · terp · waiting 1m"));
    }

    #[test]
    fn table_lists_live_sessions_then_history_without_colour_codes() {
        let live = SessionInfo {
            id: 4,
            agent: "claude".into(),
            is_agent: true,
            cwd: "/c/terp".into(),
            project: "terp".into(),
            state: "working".into(),
            started_at: 0,
            last_output_at: 0,
            goal: Some("fix login".into()),
        };
        let table = sessions_table(&[live], &[], 120, PLAIN);
        assert!(table.starts_with("ID"));
        assert!(table.contains("working"));
        assert!(table.contains("2m"));
        assert!(table.contains("fix login"));
        assert!(!table.contains('\x1b'));
        assert_eq!(sessions_table(&[], &[], 0, PLAIN), "No sessions.\n");
    }
}
